import type { FastifyPluginAsync, FastifyReply } from 'fastify';
import { z } from 'zod';
import { AuditAction, recordAudit } from '../../modules/audit/audit-service.js';
import { resolveChannelNames, resolveUserDisplays } from '../../modules/discord/display-names.js';
import {
    clearQueue,
    enqueueTrack,
    fetchState,
    moveTrack,
    pausePlayback,
    removeTrack,
    resumePlayback,
    seekTo,
    setLoopMode,
    setVolumeLevel,
    shuffleQueueOrder,
    skipCurrent,
    stopPlayback,
    type ActionOutcome,
    type ControlResult,
    type ControlState,
    type ControlTrack,
} from '../../modules/music/control-client.js';
import type { SessionUser } from '../../modules/auth/session-service.js';
import { MAX_VOLUME_PERCENT } from '../../modules/music/resolver.js';
import { parse, snowflakeRegex } from '../lib/validate.js';
import { requireGuildAccess } from '../plugins/auth.js';

/**
 * Phase 7 — หน้าจัดการคิวเพลงบน Dashboard
 *
 * ## ที่นี่ไม่มีตรรกะของคิวเลยแม้แต่บรรทัดเดียว
 *
 * คิวอยู่ใน memory ของ process bot ทุก endpoint ในไฟล์นี้จึงเป็นแค่สามอย่าง
 * ต่อกัน: ตรวจสิทธิ์ → ฝากคำสั่งผ่าน `control-client` → บันทึก audit
 * การเผลอเอาตรรกะคิวมาไว้ที่นี่จะทำให้มีคิวสองก้อนที่ไม่ตรงกัน
 *
 * ## ทำไม `requireGuildAccess` ต้องอยู่ทุก endpoint
 *
 * FR-AUTH-02 — `guildId` มาจาก URL ที่ client ควบคุมได้ทั้งหมด และปลายทางฝั่ง bot
 * ไม่ได้ตรวจสิทธิ์ให้เลย (โดยตั้งใจ ดูหมายเหตุใน `control-server.ts`) ด่านนี้จึง
 * เป็นด่านเดียวที่กันไม่ให้ใครก็ได้สั่งหยุดเพลงของ server ที่ตัวเองไม่เกี่ยวข้อง
 */

const guildParams = z.object({ guildId: z.string().regex(snowflakeRegex) });
const trackParams = guildParams.extend({ trackId: z.string().uuid() });

const enqueueBody = z.object({
    /** ลิงก์ YouTube หรือคำค้น — ฝั่ง bot เป็นคนตัดสินว่าเป็นอะไร */
    query: z.string().min(1).max(500),
});

const loopBody = z.object({ mode: z.enum(['OFF', 'TRACK', 'QUEUE']) });
const volumeBody = z.object({ percent: z.number().int().min(0).max(MAX_VOLUME_PERCENT) });
const seekBody = z.object({ positionSeconds: z.number().int().min(0).max(86_400) });

const moveBody = z.object({
    /** 0 = เล่นเป็นเพลงถัดไป */
    toIndex: z.number().int().min(0).max(500),
});

/**
 * แปลงผลจาก bot เป็น HTTP response
 *
 * แยก 3 กรณีให้ชัด เพราะหน้าเว็บต้องแสดงต่างกัน:
 *     `unreachable`     → 503 bot ไม่ตอบ ผู้ดูแลต้องไปดูว่า process ยังอยู่ไหม
 *     `ok: false`         → 409 bot ตอบแล้วว่าทำไม่ได้ เช่นคิวว่างหรือไม่ได้อยู่ในห้อง
 *     `ok: true`            → 200
 *
 * ถ้ายุบ 503 กับ 409 เป็นก้อนเดียว ผู้ดูแลจะแยกไม่ออกระหว่าง "ระบบมีปัญหา" กับ
 * "สั่งไม่ได้เพราะสถานะตอนนี้เป็นแบบนี้" ซึ่งนำไปสู่การไล่หาปัญหาผิดที่
 */
function sendOutcome(reply: FastifyReply, result: ControlResult<ActionOutcome>): FastifyReply {
    if (!result.ok) {
        return reply
            .code(result.unreachable ? 503 : 502)
            .send({ error: 'bot_unavailable', message: result.message });
    }

    if (!result.data.ok) {
        return reply.code(409).send({ error: 'rejected', message: result.data.reason });
    }

    return reply.send(result.data);
}

/**
 * เขียน audit หลังทำสำเร็จเท่านั้น
 *
 * FR-AUD-01 บันทึก "การกระทำที่เกิดขึ้นจริง" ไม่ใช่ทุกครั้งที่มีคนกดปุ่ม การกด
 * skip ตอนคิวว่างไม่ได้เปลี่ยนอะไรเลย ถ้าบันทึกด้วยจะทำให้ log เต็มไปด้วยแถวที่
 * อ่านเหมือนมีคนสั่งอะไรไป ทั้งที่ไม่มีอะไรเกิดขึ้น
 */
function auditMusic(guildId: string, user: SessionUser, detail: string): void {
    void recordAudit({
        guildId,
        actorUserId: user.discordUserId,
        action: AuditAction.MusicControlled,
        result: 'SUCCESS',
        detail,
    });
}

/** ชื่อเพลงในการบันทึก audit — ตัดสั้นเพื่อไม่ให้ชื่อคลิปยาว ๆ ครองทั้งแถว */
const label = (track: ControlTrack | undefined): string =>
    track ? track.title.slice(0, 80) : '(ไม่ทราบชื่อ)';

export const musicRoutes: FastifyPluginAsync = async (app) => {
    /**
     * สถานะทั้งหน้าในคำขอเดียว
     *
     * เติมชื่อผู้ใช้และชื่อห้องให้ตรงนี้ ไม่ปล่อยให้หน้าเว็บไปถามเอง — ฝั่ง bot
     * เก็บแต่ snowflake และ Dashboard ก็ไม่มีสิทธิ์เรียก Discord REST เอง
     * รูปแบบเดียวกับที่หน้า Suspended และ Appeals ทำอยู่แล้ว
     */
    app.get('/api/guilds/:guildId/music/state', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const state = await fetchState(params.guildId);

        if (!state.ok) {
            /**
             * ตอบ 200 พร้อม `botReachable: false` ไม่ใช่ 503
             *
             * หน้านี้ต้องเรนเดอร์ได้แม้ bot ปิดอยู่ เพื่อบอกผู้ดูแลว่าติดต่อ bot
             * ไม่ได้ ถ้าตอบ error หน้าเว็บจะขึ้นแค่กล่องแดงที่ไม่ต่างจากตอน API
             * ล่ม ซึ่งชี้ไปคนละที่กับต้นเหตุจริง
             */
            return reply.send({
                botReachable: false,
                unreachableReason: state.message,
                availability: null,
                limits: null,
                player: null,
            });
        }

        const data: ControlState = state.data;
        const tracks = [...(data.player.current ? [data.player.current] : []), ...data.player.queue];

        const [displays, channelNames] = await Promise.all([
            resolveUserDisplays(
                params.guildId,
                tracks.map((track) => track.requestedByUserId),
            ),
            resolveChannelNames(params.guildId),
        ]);

        const withRequester = (track: ControlTrack) => ({
            ...track,
            requestedBy: displays.get(track.requestedByUserId) ?? null,
        });

        return reply.send({
            botReachable: true,
            unreachableReason: null,
            availability: data.availability,
            binaryProblems: data.binaryProblems,
            limits: data.limits,
            player: {
                ...data.player,
                channelName: data.player.channelId
                    ? (channelNames.get(data.player.channelId) ?? null)
                    : null,
                current: data.player.current ? withRequester(data.player.current) : null,
                queue: data.player.queue.map(withRequester),
            },
        });
    });

    /**
     * เติมเพลงเข้าคิวจากหน้าเว็บ
     *
     * บันทึกผู้สั่งเป็นผู้ดูแลที่ login อยู่ ไม่ใช่ค่าที่ client ส่งมา — ไม่งั้น
     * ใครก็อ้างชื่อคนอื่นในคิวได้ ซึ่งทำให้แถว "สั่งโดย" เชื่อถือไม่ได้ทั้งคอลัมน์
     */
    app.post('/api/guilds/:guildId/music/tracks', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const body = parse(enqueueBody, request.body, reply);
        if (!body) return reply;

        const result = await enqueueTrack(params.guildId, {
            query: body.query,
            requestedByUserId: user.discordUserId,
        });

        if (result.ok && result.data.ok) {
            auditMusic(params.guildId, user, `enqueue "${label(result.data.track)}"`);
        }

        return sendOutcome(reply, result);
    });

    app.post('/api/guilds/:guildId/music/skip', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const result = await skipCurrent(params.guildId);

        if (result.ok && result.data.ok) {
            const skipped = (result.data as { skipped?: ControlTrack }).skipped;
            auditMusic(params.guildId, user, `skip "${label(skipped)}"`);
        }

        return sendOutcome(reply, result);
    });

    app.post('/api/guilds/:guildId/music/stop', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const result = await stopPlayback(params.guildId);

        if (result.ok && result.data.ok) {
            const cleared = (result.data as { clearedCount?: number }).clearedCount ?? 0;
            auditMusic(params.guildId, user, `stop — ล้างคิวออก ${cleared} เพลง`);
        }

        return sendOutcome(reply, result);
    });

    app.delete('/api/guilds/:guildId/music/tracks/:trackId', async (request, reply) => {
        const params = parse(trackParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const result = await removeTrack(params.guildId, params.trackId);

        if (result.ok && result.data.ok) {
            auditMusic(
                params.guildId,
                user,
                `remove "${label((result.data as { removed?: ControlTrack }).removed)}"`,
            );
        }

        return sendOutcome(reply, result);
    });

    app.post('/api/guilds/:guildId/music/tracks/:trackId/move', async (request, reply) => {
        const params = parse(trackParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const body = parse(moveBody, request.body, reply);
        if (!body) return reply;

        const result = await moveTrack(params.guildId, params.trackId, body.toIndex);

        if (result.ok && result.data.ok) {
            const moved = result.data as { track?: ControlTrack; from?: number; to?: number };
            auditMusic(
                params.guildId,
                user,
                `move "${label(moved.track)}" ${(moved.from ?? 0) + 1} → ${(moved.to ?? 0) + 1}`,
            );
        }

        return sendOutcome(reply, result);
    });

    /** ล้างเฉพาะคิวที่รออยู่ เพลงปัจจุบันเล่นต่อจนจบ */
    app.delete('/api/guilds/:guildId/music/tracks', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const result = await clearQueue(params.guildId);

        if (result.ok && result.data.ok) {
            const cleared = (result.data as { clearedCount?: number }).clearedCount ?? 0;

            // ล้างคิวว่างเปล่าไม่ได้เปลี่ยนอะไร จึงไม่ต้องมีแถวใน audit
            if (cleared > 0) {
                auditMusic(params.guildId, user, `clear queue — ${cleared} เพลง`);
            }
        }

        return sendOutcome(reply, result);
    });

    /**
     * กลุ่มควบคุมการเล่น — pause, resume, loop, shuffle, volume, seek
     *
     * ทุกตัวมีโครงเดียวกันหมด: ตรวจสิทธิ์ → ฝากคำสั่ง → บันทึก audit เมื่อสำเร็จ
     * เขียนแยกทีละ endpoint แทนการวนลูปสร้าง route เพราะแต่ละตัวมี body คนละแบบ
     * และข้อความ audit คนละแบบ การยุบรวมจะได้ abstraction ที่ต้องแตกกลับทันทีที่
     * มีตัวใดตัวหนึ่งต่างจากพวก
     */
    app.post('/api/guilds/:guildId/music/pause', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const result = await pausePlayback(params.guildId);

        if (result.ok && result.data.ok) {
            auditMusic(params.guildId, user, `pause "${label((result.data as { track?: ControlTrack }).track)}"`);
        }

        return sendOutcome(reply, result);
    });

    app.post('/api/guilds/:guildId/music/resume', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const result = await resumePlayback(params.guildId);

        if (result.ok && result.data.ok) {
            auditMusic(params.guildId, user, `resume "${label((result.data as { track?: ControlTrack }).track)}"`);
        }

        return sendOutcome(reply, result);
    });

    app.post('/api/guilds/:guildId/music/loop', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const body = parse(loopBody, request.body, reply);
        if (!body) return reply;

        const result = await setLoopMode(params.guildId, body.mode);

        if (result.ok && result.data.ok) {
            auditMusic(params.guildId, user, `loop → ${body.mode}`);
        }

        return sendOutcome(reply, result);
    });

    app.post('/api/guilds/:guildId/music/shuffle', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const result = await shuffleQueueOrder(params.guildId);

        if (result.ok && result.data.ok) {
            const count = (result.data as { count?: number }).count ?? 0;
            auditMusic(params.guildId, user, `shuffle — ${count} เพลง`);
        }

        return sendOutcome(reply, result);
    });

    app.post('/api/guilds/:guildId/music/volume', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const body = parse(volumeBody, request.body, reply);
        if (!body) return reply;

        const result = await setVolumeLevel(params.guildId, body.percent);

        if (result.ok && result.data.ok) {
            auditMusic(params.guildId, user, `volume → ${body.percent}%`);
        }

        return sendOutcome(reply, result);
    });

    app.post('/api/guilds/:guildId/music/seek', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const body = parse(seekBody, request.body, reply);
        if (!body) return reply;

        const result = await seekTo(params.guildId, body.positionSeconds);

        if (result.ok && result.data.ok) {
            auditMusic(params.guildId, user, `seek → ${body.positionSeconds}s`);
        }

        return sendOutcome(reply, result);
    });
};
