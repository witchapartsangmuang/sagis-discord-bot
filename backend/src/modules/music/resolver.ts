import { spawn } from 'node:child_process';
import type { ChildProcessByStdio } from 'node:child_process';
import type { Readable } from 'node:stream';
import { logger } from '../../shared/logger.js';
import { requireBinaries } from './config.js';

const log = logger.child({ component: 'music-resolver' });

/** timeout ของการถาม metadata — ไม่ใช่ของการเล่น */
const METADATA_TIMEOUT_MS = 20_000;

export type TrackInfo = {
    /** URL ที่ใช้ตอนจะเล่นจริง — มาจาก yt-dlp ไม่ใช่ค่าที่ผู้ใช้พิมพ์ */
    webpageUrl: string;
    title: string;
    durationSeconds: number;
    uploader: string | null;
};

export type ResolveResult = { ok: true; track: TrackInfo } | { ok: false; reason: string };

/**
 * host ที่ยอมให้ส่งต่อไปให้ yt-dlp
 *
 * ## ทำไมต้องมี allowlist
 *
 * ค่าที่ผู้ใช้พิมพ์ถูกส่งเป็น argv ให้ process ภายนอก การใช้ `spawn` แบบไม่มี shell
 * กัน shell injection ได้แล้ว แต่ **ไม่ได้กันตัว yt-dlp เอง** — มันรองรับ extractor
 * เป็นพันเจ้าและรับ `file://` กับ IP ภายในได้ ถ้าไม่จำกัด host ฟีเจอร์เพลงจะกลายเป็น
 * ช่องให้ใครก็ได้สั่งให้ bot ไปอ่านไฟล์ในเครื่องหรือยิง request เข้า network
 * ภายในแทนตัวเอง (SSRF) ซึ่งเป็นปลายทางที่ §11 ไม่ได้อนุญาตไว้
 */
const ALLOWED_HOSTS = new Set([
    'youtube.com',
    'www.youtube.com',
    'm.youtube.com',
    'music.youtube.com',
    'youtu.be',
    'www.youtu.be',
]);

export function validateYouTubeUrl(input: string): { ok: true; url: string } | { ok: false; reason: string } {
    let parsed: URL;

    try {
        parsed = new URL(input.trim());
    } catch {
        return { ok: false, reason: 'ต้องเป็นลิงก์ YouTube เต็ม ๆ (ยังค้นด้วยคำไม่ได้)' };
    }

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        return { ok: false, reason: 'รับเฉพาะลิงก์ http/https' };
    }

    if (!ALLOWED_HOSTS.has(parsed.hostname.toLowerCase())) {
        return { ok: false, reason: `รับเฉพาะลิงก์จาก YouTube — ${parsed.hostname} ใช้ไม่ได้` };
    }

    return { ok: true, url: parsed.toString() };
}

/** stdin ปิด (`ignore`) แต่ stdout/stderr เปิด — รูปแบบของ process ที่เราแค่อ่านผลจาก */
type ReadOnlyChild = ChildProcessByStdio<null, Readable, Readable>;

/** รวบ stdout ของ child process พร้อม timeout ที่ฆ่า process ทิ้งจริง */
function collectOutput(
    child: ReadOnlyChild,
    timeoutMs: number,
): Promise<{ code: number | null; stdout: string; stderr: string }> {
    return new Promise((resolve, reject) => {
        let stdout = '';
        let stderr = '';
        let settled = false;

        const timer = setTimeout(() => {
            if (settled) return;
            settled = true;
            child.kill('SIGKILL');
            reject(new Error(`yt-dlp ไม่ตอบภายใน ${timeoutMs} ms`));
        }, timeoutMs);

        child.stdout.on('data', (chunk: Buffer) => {
            stdout += chunk.toString();
        });
        child.stderr.on('data', (chunk: Buffer) => {
            stderr += chunk.toString();
        });

        child.on('error', (error) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            reject(error);
        });

        child.on('close', (code) => {
            if (settled) return;
            settled = true;
            clearTimeout(timer);
            resolve({ code, stdout, stderr });
        });
    });
}

type YtDlpJson = {
    title?: string;
    duration?: number;
    uploader?: string;
    webpage_url?: string;
    is_live?: boolean;
    live_status?: string;
};

/**
 * ถาม metadata ก่อนเล่นเสมอ
 *
 * ## ทำไมไม่เล่นเลยแล้วค่อยตัดตอนเกินเวลา
 *
 * เพดานความยาวต้องตัดสิน **ก่อน** spawn ffmpeg ไม่ใช่ตอนเล่นไปแล้ว เพราะการปล่อยให้
 * live stream เริ่มเล่นแล้วค่อยไปฆ่าทีหลัง หมายถึงมี process คู่หนึ่งกินทรัพยากรของ
 * process เดียวกับ rule engine ไปแล้ว และผู้ใช้ก็เห็นว่าเพลงขึ้นแล้วค่อยหายไป
 * ซึ่งอ่านไม่ออกว่าถูกปฏิเสธเพราะอะไร
 */
export async function resolveTrack(input: {
    url: string;
    maxDurationSeconds: number;
}): Promise<ResolveResult> {
    const validated = validateYouTubeUrl(input.url);
    if (!validated.ok) return { ok: false, reason: validated.reason };

    const { ytdlp } = requireBinaries();

    const child = spawn(
        ytdlp,
        [
            '--dump-single-json',
            '--no-playlist',
            '--no-warnings',
            '--quiet',
            '--skip-download',
            // กันค่าที่ขึ้นต้นด้วย '-' ถูกอ่านเป็น flag ของ yt-dlp
            '--',
            validated.url,
        ],
        { stdio: ['ignore', 'pipe', 'pipe'] },
    );

    let result: { code: number | null; stdout: string; stderr: string };

    try {
        result = await collectOutput(child, METADATA_TIMEOUT_MS);
    } catch (error) {
        log.warn({ err: error }, 'yt-dlp metadata failed');
        return { ok: false, reason: 'อ่านข้อมูลลิงก์นี้ไม่สำเร็จ ลองอีกครั้งภายหลัง' };
    }

    if (result.code !== 0) {
        // stderr ของ yt-dlp มีรายละเอียดที่ผู้ใช้ทั่วไปไม่ต้องเห็น จึงลง log เท่านั้น
        log.warn({ code: result.code, stderr: result.stderr.slice(0, 500) }, 'yt-dlp exited non-zero');
        return { ok: false, reason: 'เปิดลิงก์นี้ไม่ได้ — อาจเป็นคลิปส่วนตัว ถูกลบ หรือถูกจำกัดพื้นที่' };
    }

    let info: YtDlpJson;

    try {
        info = JSON.parse(result.stdout) as YtDlpJson;
    } catch {
        return { ok: false, reason: 'yt-dlp ตอบมาในรูปแบบที่อ่านไม่ได้' };
    }

    if (info.is_live === true || info.live_status === 'is_live') {
        return { ok: false, reason: 'เล่น live stream ไม่ได้ เพราะไม่มีจุดจบให้คิวเดินต่อ' };
    }

    const duration = typeof info.duration === 'number' ? Math.round(info.duration) : null;

    if (duration === null || duration <= 0) {
        return { ok: false, reason: 'อ่านความยาวของคลิปนี้ไม่ได้ จึงตรวจเพดานความยาวไม่ได้' };
    }

    if (duration > input.maxDurationSeconds) {
        return {
            ok: false,
            reason:
                `คลิปนี้ยาว ${formatDuration(duration)} เกินเพดาน ${formatDuration(input.maxDurationSeconds)}`,
        };
    }

    return {
        ok: true,
        track: {
            webpageUrl: info.webpage_url ?? validated.url,
            title: info.title ?? '(ไม่มีชื่อ)',
            durationSeconds: duration,
            uploader: info.uploader ?? null,
        },
    };
}

export type AudioPipeline = {
    /** Ogg/Opus ที่พร้อมส่งเข้า `createAudioResource` ได้ตรง ๆ */
    stream: Readable;
    /** ฆ่าทั้งสอง process — ต้องเรียกทุกครั้งที่หยุดเล่น ไม่ว่าจบปกติหรือถูก skip */
    kill: () => void;
};

/**
 * ต่อท่อ yt-dlp → ffmpeg → Ogg/Opus
 *
 * ## ทำไมให้ ffmpeg คาย Ogg/Opus ไม่ใช่ PCM
 *
 * ถ้าส่ง PCM เข้าไป `@discordjs/voice` ต้องหา opus encoder ฝั่ง JS ซึ่งคือ
 * `@discordjs/opus` (native addon) หรือ `opusscript` (ช้า) — spike พิสูจน์แล้วว่า
 * การให้ ffmpeg encode เองแล้วส่ง `StreamType.OggOpus` ทำให้ไม่ต้องมี native addon
 * เลย ซึ่งเป็นเงื่อนไขที่ทำให้ฟีเจอร์นี้รันบน Bun ได้
 *
 * 48 kHz stereo คือรูปแบบที่ Discord รับ ไม่ใช่ค่าที่เลือกได้ตามใจ
 */
export function createAudioPipeline(track: TrackInfo): AudioPipeline {
    const { ytdlp, ffmpeg } = requireBinaries();

    const source = spawn(
        ytdlp,
        [
            '--no-playlist',
            '--no-warnings',
            '--quiet',
            '-f',
            'bestaudio[ext=webm]/bestaudio/best',
            '-o',
            '-',
            '--',
            track.webpageUrl,
        ],
        { stdio: ['ignore', 'pipe', 'pipe'] },
    );

    const encoder = spawn(
        ffmpeg,
        [
            '-hide_banner',
            '-loglevel',
            'error',
            '-i',
            'pipe:0',
            '-vn',
            '-c:a',
            'libopus',
            '-b:a',
            '96k',
            '-ar',
            '48000',
            '-ac',
            '2',
            '-f',
            'ogg',
            'pipe:1',
        ],
        { stdio: ['pipe', 'pipe', 'pipe'] },
    );

    source.stdout.pipe(encoder.stdin);

    /**
     * EPIPE เกิดตามปกติเมื่อปลายทางถูกปิดก่อน เช่นตอน skip
     *
     * ถ้าไม่ดักไว้ มันจะกลายเป็น unhandled error event ที่ทำให้ process ทั้งตัวตาย
     * ซึ่งจะพา rule engine ตายไปด้วย — นี่คือทางที่ฟีเจอร์เสริมจะไปล้ม NFR-01 ได้
     */
    source.stdout.on('error', () => {});
    encoder.stdin.on('error', () => {});

    for (const [name, child] of [
        ['yt-dlp', source],
        ['ffmpeg', encoder],
    ] as const) {
        child.on('error', (error) => {
            log.warn({ err: error, child: name, title: track.title }, 'audio child process error');
        });

        child.stderr.on('data', (chunk: Buffer) => {
            const message = chunk.toString().trim();
            if (message) log.debug({ child: name, message: message.slice(0, 300) }, 'child stderr');
        });
    }

    let killed = false;

    return {
        stream: encoder.stdout,
        kill: () => {
            if (killed) return;
            killed = true;

            // ฆ่าปลายท่อก่อนต้นท่อ เพื่อไม่ให้ yt-dlp เขียนใส่ stdin ที่ปิดไปแล้ว
            encoder.kill('SIGKILL');
            source.kill('SIGKILL');
        },
    };
}

export function formatDuration(totalSeconds: number): string {
    const hours = Math.floor(totalSeconds / 3_600);
    const minutes = Math.floor((totalSeconds % 3_600) / 60);
    const seconds = totalSeconds % 60;

    const pad = (value: number) => value.toString().padStart(2, '0');

    return hours > 0 ? `${hours}:${pad(minutes)}:${pad(seconds)}` : `${minutes}:${pad(seconds)}`;
}
