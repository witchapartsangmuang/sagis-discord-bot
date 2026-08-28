import { env, musicControlBlockers } from '../../shared/env.js';
import { logger } from '../../shared/logger.js';

const log = logger.child({ component: 'music-control-client' });

/**
 * ฝั่งที่ **API** ใช้คุยกับ process ของ bot
 *
 * คู่กับ `control-server.ts` ซึ่งอยู่คนละ process — ที่นี่ไม่มีสิทธิ์แตะคิวหรือ
 * `VoiceConnection` เลย ทำได้แค่ฝากคำสั่งไป
 *
 * ## ทำไมทุกฟังก์ชันคืน `ControlResult` แทนการ throw
 *
 * "bot ปิดอยู่" เป็นสถานะปกติของระบบนี้ ไม่ใช่ความผิดพลาด — `bun run dev:api`
 * รันได้โดยไม่ต้องมี bot และตอน deploy จริง bot ก็ restart เป็นครั้งคราว หน้าเว็บ
 * ต้องบอกผู้ดูแลได้ว่า "ยังต่อกับ bot ไม่ได้" ซึ่งเป็นคนละเรื่องกับ 500 ที่แปลว่า
 * ระบบพัง การให้ผู้เรียกทุกที่ต้อง `try/catch` เพื่อแยกสองกรณีนี้เองมีแต่จะทำให้
 * บางที่ลืมแยก
 */

/** คำขออ่านสถานะต้องเร็ว เพราะหน้าเว็บ poll ค่านี้เป็นระยะ */
const READ_TIMEOUT_MS = 5_000;

/**
 * การเติมเพลงต้องรอ yt-dlp อ่าน metadata ซึ่งฝั่ง resolver ตั้ง timeout ไว้ 20 วินาที
 * ค่านี้จึงต้องมากกว่านั้น ไม่งั้นเราจะตัดสายทิ้งทั้งที่อีกฝั่งกำลังจะตอบพอดี
 * แล้วเพลงจะเข้าคิวไปเงียบ ๆ โดยที่หน้าเว็บขึ้นว่าล้มเหลว
 */
const ENQUEUE_TIMEOUT_MS = 30_000;

export type ControlResult<T> =
    | { ok: true; data: T }
    | { ok: false; unreachable: true; message: string }
    | { ok: false; unreachable: false; message: string };

async function call<T>(
    path: string,
    init: { method: string; body?: unknown; timeoutMs?: number },
): Promise<ControlResult<T>> {
    const blockers = musicControlBlockers();

    if (blockers.length > 0) {
        return { ok: false, unreachable: true, message: blockers.join(' · ') };
    }

    /**
     * ต้องมี timeout เสมอ — `fetch` ที่ไม่มี signal จะค้างตามค่าเริ่มต้นของ OS
     * ซึ่งหมายถึง request ของ Dashboard ค้างยาวเมื่อ bot ตายกลางคัน
     */
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), init.timeoutMs ?? READ_TIMEOUT_MS);

    try {
        const response = await fetch(`${env.MUSIC_CONTROL_URL}${path}`, {
            method: init.method,
            signal: controller.signal,
            headers: {
                authorization: `Bearer ${env.MUSIC_CONTROL_TOKEN as string}`,
                ...(init.body === undefined ? {} : { 'content-type': 'application/json' }),
            },
            ...(init.body === undefined ? {} : { body: JSON.stringify(init.body) }),
        });

        if (!response.ok) {
            /**
             * 401 ที่นี่แปลว่า token สองฝั่งไม่ตรงกัน ซึ่งเป็นความผิดพลาดของการ
             * ตั้งค่าที่ต้องบอกให้ตรง ไม่ใช่ปล่อยเป็น "bot ไม่ตอบ" ที่ทำให้ไปไล่หา
             * ผิดที่ทั้งวัน
             */
            const message =
                response.status === 401
                    ? 'MUSIC_CONTROL_TOKEN ของ API กับของ bot ไม่ตรงกัน'
                    : `bot ตอบกลับด้วยสถานะ ${response.status}`;

            log.warn({ status: response.status, path }, 'music control call failed');

            return { ok: false, unreachable: false, message };
        }

        return { ok: true, data: (await response.json()) as T };
    } catch (error) {
        log.warn({ err: error, path }, 'ติดต่อ music control server ไม่ได้');

        return {
            ok: false,
            unreachable: true,
            message: 'ติดต่อ process ของ bot ไม่ได้ — ตรวจว่า bot รันอยู่และ MUSIC_CONTROL_URL ถูกต้อง',
        };
    } finally {
        clearTimeout(timer);
    }
}

/** ตรงกับที่ `queue.ts` ส่งออกมา แต่ `Date` กลายเป็น ISO string เพราะผ่าน JSON */
export type ControlTrack = {
    id: string;
    webpageUrl: string;
    title: string;
    durationSeconds: number;
    uploader: string | null;
    requestedByUserId: string;
    fromDashboard: boolean;
    queuedAt: string;
};

export type LoopMode = 'OFF' | 'TRACK' | 'QUEUE';

export type ControlState = {
    availability: { available: boolean; blockers: string[]; systemLevel: boolean };
    binaryProblems: string[];
    limits: { maxQueueSize: number; idleDisconnectSeconds: number; maxDurationSeconds: number };
    player: {
        connected: boolean;
        channelId: string | null;
        status: 'PLAYING' | 'PAUSED' | 'BUFFERING' | 'IDLE' | 'DISCONNECTED';
        current: ControlTrack | null;
        playbackDurationMs: number;
        loopMode: LoopMode;
        volumePercent: number;
        queue: ControlTrack[];
    };
};

/** ผลของคำสั่งที่ `player.ts` ตัดสินเอง — `ok: false` คือถูกปฏิเสธ ไม่ใช่ระบบพัง */
export type ActionOutcome = { ok: true; [key: string]: unknown } | { ok: false; reason: string };

export function fetchState(guildId: string): Promise<ControlResult<ControlState>> {
    return call(`/internal/music/${guildId}/state`, { method: 'GET' });
}

export function enqueueTrack(
    guildId: string,
    body: { query: string; requestedByUserId: string },
): Promise<ControlResult<ActionOutcome & { track?: ControlTrack; startedNow?: boolean; position?: number }>> {
    return call(`/internal/music/${guildId}/tracks`, {
        method: 'POST',
        body,
        timeoutMs: ENQUEUE_TIMEOUT_MS,
    });
}

export function skipCurrent(guildId: string): Promise<ControlResult<ActionOutcome>> {
    return call(`/internal/music/${guildId}/skip`, { method: 'POST' });
}

export function stopPlayback(guildId: string): Promise<ControlResult<ActionOutcome>> {
    return call(`/internal/music/${guildId}/stop`, { method: 'POST' });
}

export function removeTrack(
    guildId: string,
    trackId: string,
): Promise<ControlResult<ActionOutcome & { removed?: ControlTrack }>> {
    return call(`/internal/music/${guildId}/tracks/${trackId}`, { method: 'DELETE' });
}

export function moveTrack(
    guildId: string,
    trackId: string,
    toIndex: number,
): Promise<ControlResult<ActionOutcome & { track?: ControlTrack; from?: number; to?: number }>> {
    return call(`/internal/music/${guildId}/tracks/${trackId}/move`, {
        method: 'POST',
        body: { toIndex },
    });
}

export function clearQueue(
    guildId: string,
): Promise<ControlResult<ActionOutcome & { clearedCount?: number }>> {
    return call(`/internal/music/${guildId}/tracks`, { method: 'DELETE' });
}

export function pausePlayback(guildId: string): Promise<ControlResult<ActionOutcome>> {
    return call(`/internal/music/${guildId}/pause`, { method: 'POST' });
}

export function resumePlayback(guildId: string): Promise<ControlResult<ActionOutcome>> {
    return call(`/internal/music/${guildId}/resume`, { method: 'POST' });
}

export function setLoopMode(
    guildId: string,
    mode: LoopMode,
): Promise<ControlResult<ActionOutcome & { mode?: LoopMode }>> {
    return call(`/internal/music/${guildId}/loop`, { method: 'POST', body: { mode } });
}

export function shuffleQueueOrder(
    guildId: string,
): Promise<ControlResult<ActionOutcome & { count?: number }>> {
    return call(`/internal/music/${guildId}/shuffle`, { method: 'POST' });
}

export function setVolumeLevel(
    guildId: string,
    percent: number,
): Promise<ControlResult<ActionOutcome & { volumePercent?: number }>> {
    return call(`/internal/music/${guildId}/volume`, { method: 'POST', body: { percent } });
}

/**
 * timeout ยาวกว่าคำสั่งอ่าน เพราะ seek ต้องสร้างท่อเสียงใหม่ทั้งชุด
 *
 * ฝั่ง bot ต้อง spawn yt-dlp กับ ffmpeg ใหม่แล้วรอให้ ffmpeg อ่านผ่านช่วงที่ข้าม
 * ก่อนจะเริ่มคายเสียง — นานกว่าคำสั่งที่แค่เปลี่ยนค่าใน memory หลายเท่า
 */
const SEEK_TIMEOUT_MS = 15_000;

export function seekTo(
    guildId: string,
    positionSeconds: number,
): Promise<ControlResult<ActionOutcome & { positionSeconds?: number }>> {
    return call(`/internal/music/${guildId}/seek`, {
        method: 'POST',
        body: { positionSeconds },
        timeoutMs: SEEK_TIMEOUT_MS,
    });
}
