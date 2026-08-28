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

/**
 * client ของ YouTube ที่ยอมให้ yt-dlp สวมรอย เรียงตามลำดับที่ให้ลอง
 *
 * ## ทำไมต้องระบุ ไม่ปล่อยให้ yt-dlp เลือกเอง
 *
 * ค่าเริ่มต้นของ yt-dlp เลือก client ตระกูล `android`/`tv` ซึ่งประกาศ format เสียงล้วน
 * (DASH opus) ออกมาสวย ๆ แต่ปัจจุบัน YouTube บังคับ **PO Token** กับ format กลุ่มนั้น
 * ผลคือ metadata อ่านผ่าน คิวขึ้นชื่อเพลงเรียบร้อย แล้วตายตอนโหลดจริงเป็น `HTTP 403`
 * — bot เข้าห้องแล้วเงียบโดยไม่มีใครเห็น error
 *
 * สาม client นี้คือกลุ่มที่ยังโหลดได้โดยไม่ต้องมี PO Token แลกกับการที่ format เสียง
 * ล้วนไม่มีให้เลือก จึงต้องยอมรับ stream ที่มีวิดีโอปนแล้วให้ ffmpeg ตัดทิ้งด้วย `-vn`
 *
 * ค่านี้อยู่ในโค้ดไม่ใช่ env เพราะเป็นรายละเอียดของการดึงข้อมูลจาก YouTube ที่ต้อง
 * เปลี่ยนตามที่ YouTube เปลี่ยน ไม่ใช่ค่าที่ต่างกันตามเครื่องที่ deploy
 */
const PLAYER_CLIENTS = 'web_safari,mweb,tv_simply';

/**
 * ลำดับความชอบของ format
 *
 * เสียงล้วนมาก่อนเสมอเพื่อไม่ให้โหลดวิดีโอทิ้งเปล่า ๆ ถ้าวันหนึ่ง PO Token ใช้ได้หรือ
 * YouTube เลิกบังคับ ทางนี้จะกลับมาเดินเองโดยไม่ต้องแก้โค้ด
 *
 * `18` คือ mp4 640x360 ที่มีเสียง AAC-LC 44.1 kHz stereo ปนมา — ระบุ id ตรง ๆ เพราะ
 * เป็น format เดียวที่ทั้งเป็น progressive HTTP (ไม่ใช่ HLS ที่ต้องต่อ fragment) และ
 * โหลดได้โดยไม่ต้องมี PO Token ปล่อยให้ `best` เลือกเองจะได้ HLS 1080p ที่กินแบนด์วิดท์
 * หลายเท่าเพื่อเสียงคุณภาพเท่ากัน
 */
const FORMAT_SELECTOR = 'bestaudio[ext=webm]/bestaudio/18/best';

/**
 * argument ที่ทั้งขา metadata และขาเล่นจริงต้องใช้ตรงกัน
 *
 * ## ทำไมต้องเป็นชุดเดียวกัน
 *
 * ถ้าขา metadata ใช้ client ชุดหนึ่งแล้วขาเล่นใช้อีกชุด ทั้งสองจะเห็น format คนละชุดกัน
 * แล้วด่านเพดานความยาวก็ตัดสินจากคลิปที่ไม่ใช่ตัวที่จะเล่นจริง ความไม่ตรงกันแบบนี้
 * โผล่เป็น "ผ่านการตรวจแล้วแต่เล่นไม่ได้" ซึ่งเป็นอาการที่ debug ยากที่สุด
 */
function sharedYtdlpArgs(jsRuntime: string): string[] {
    return [
        '--no-playlist',
        '--no-warnings',
        '--quiet',
        /**
         * ไม่มี runtime = ถอดลายเซ็น URL ไม่ได้ = โหลดจริงตาย 403
         *
         * YouTube เซ็น URL สื่อด้วยฟังก์ชัน JS ที่ต้องรันจริงเพื่อถอด (`n`/`nsig`)
         * yt-dlp ทำเองไม่ได้ ต้องยืม runtime ภายนอก และมันจะ **ไม่ล้ม** ตอนอ่าน
         * metadata ด้วย จึงเงียบจนถึงตอนเล่น
         */
        '--js-runtimes',
        jsRuntime,
        '--extractor-args',
        `youtube:player_client=${PLAYER_CLIENTS}`,
    ];
}

export function validateYouTubeUrl(input: string): { ok: true; url: string } | { ok: false; reason: string } {
    let parsed: URL;

    try {
        parsed = new URL(input.trim());
    } catch {
        return { ok: false, reason: 'อ่านค่านี้เป็นลิงก์ไม่ได้' };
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

    const { ytdlp, jsRuntime } = requireBinaries();

    const child = spawn(
        ytdlp,
        [
            '--dump-single-json',
            ...sharedYtdlpArgs(jsRuntime),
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
export function createAudioPipeline(track: TrackInfo, options: PipelineOptions = {}): AudioPipeline {
    const { ytdlp, ffmpeg, jsRuntime } = requireBinaries();

    const source = spawn(
        ytdlp,
        [
            ...sharedYtdlpArgs(jsRuntime),
            '-f',
            FORMAT_SELECTOR,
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
            ...seekArgs(options.startSeconds ?? 0),
            '-i',
            'pipe:0',
            '-vn',
            ...volumeArgs(options.volumePercent ?? 100),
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

/* ────────────────────────────────────────────────────────────────────────────
   ตัวเลือกของท่อเสียง — ใช้ตอนต้องเริ่มเพลงเดิมใหม่ที่ตำแหน่งอื่นหรือดังไม่เท่าเดิม
   ──────────────────────────────────────────────────────────────────────────── */

export type PipelineOptions = {
    /** เริ่มเล่นที่วินาทีที่เท่าไร — 0 = ตั้งแต่ต้น */
    startSeconds?: number;
    /** 100 = เสียงเท่าต้นฉบับ */
    volumePercent?: number;
};

/**
 * `-ss` วางไว้**ก่อน** `-i` โดยเจตนา
 *
 * วางหลัง `-i` คือ output seeking ซึ่ง ffmpeg ต้องถอดรหัสทุกเฟรมตั้งแต่ต้นแล้ว
 * ทิ้ง — ช้าขึ้นตามตำแหน่งที่ข้าม ส่วนวางก่อน `-i` บน stream ที่ seek ไม่ได้
 * (pipe) ffmpeg จะอ่านผ่านแล้วข้ามโดยไม่ถอดรหัส ซึ่งเร็วกว่ามากและแม่นพอสำหรับเสียง
 */
function seekArgs(startSeconds: number): string[] {
    if (startSeconds <= 0) return [];

    return ['-ss', startSeconds.toFixed(3)];
}

/**
 * ปรับความดังที่ ffmpeg ไม่ใช่ `inlineVolume` ของ `@discordjs/voice`
 *
 * `inlineVolume` ทำงานได้เฉพาะกับ stream ที่ยังไม่ได้ encode เป็น Opus — แต่ท่อนี้
 * ให้ ffmpeg คาย Ogg/Opus มาแล้วโดยเจตนา (เหตุผลอยู่ที่ `createAudioPipeline`)
 * ทางเดียวที่เหลือคือปรับก่อน encode ซึ่งแปลว่าการเปลี่ยนความดังต้องเริ่มท่อใหม่
 * `player.ts` จึงเริ่มเพลงเดิมซ้ำที่ตำแหน่งเดิมเมื่อมีคนสั่ง `/volume`
 */
function volumeArgs(volumePercent: number): string[] {
    if (volumePercent === 100) return [];

    const factor = Math.max(0, Math.min(volumePercent, MAX_VOLUME_PERCENT)) / 100;

    return ['-af', `volume=${factor.toFixed(3)}`];
}

/** เพดานความดัง — เกินนี้เสียงจะแตกโดยไม่ได้ดังขึ้นจริง */
export const MAX_VOLUME_PERCENT = 200;

/* ────────────────────────────────────────────────────────────────────────────
   ค้นด้วยคำ
   ──────────────────────────────────────────────────────────────────────────── */

export type SearchResult = {
    webpageUrl: string;
    title: string;
    /** null เมื่อ YouTube ไม่ได้ส่งความยาวมากับผลค้นหา — ยังไม่ตัดสินเพดานที่นี่ */
    durationSeconds: number | null;
    uploader: string | null;
};

/**
 * timeout ของการค้น สั้นกว่า metadata มาก
 *
 * ผลค้นหาถูกใช้ตอบ autocomplete ซึ่ง Discord ให้เวลา **3 วินาที** และ defer ไม่ได้
 * ตัดที่ 2.5 วินาทีเพื่อให้ยังมีเวลาเหลือส่งคำตอบกลับ ช้ากว่านั้นถือว่าไม่ทัน
 * แล้วปล่อยให้ผู้ใช้พิมพ์เอง ดีกว่าปล่อยให้ตัวเลือกค้างจนหมดเวลา
 */
const SEARCH_TIMEOUT_MS = 2_500;

/**
 * ค้น YouTube ด้วยคำ
 *
 * ## ทำไมใช้ `--flat-playlist`
 *
 * ถ้าไม่ใส่ yt-dlp จะเข้าไปอ่าน metadata ของทุกผลลัพธ์ทีละคลิป ซึ่งใช้เวลาเป็น
 * สิบวินาทีสำหรับผลห้ารายการ — เกินเวลาของ autocomplete หลายเท่า โหมด flat
 * อ่านจากหน้าผลค้นหาโดยตรงจึงจบใน ~1 วินาที แลกกับการที่บาง field หายไป
 * ซึ่งไม่เป็นไรเพราะ **เพดานความยาวยังตัดสินที่ `resolveTrack()` อยู่ดี**
 * ก่อนเพลงจะเข้าคิวจริง ที่นี่เป็นเพียงตัวช่วยเลือก ไม่ใช่ด่านอนุญาต
 *
 * ## ทำไมไม่ส่ง `--js-runtimes` มาด้วย
 *
 * runtime จำเป็นตอนถอดลายเซ็น URL ของสื่อเท่านั้น การอ่านรายชื่อผลค้นหาไม่แตะ
 * ส่วนนั้นเลย การไม่ spawn มันช่วยลดเวลาที่ autocomplete มีไม่มากอยู่แล้ว
 */
export async function searchTracks(query: string, limit: number): Promise<SearchResult[]> {
    const cleaned = query.replace(/[\r\n]+/g, ' ').trim().slice(0, 200);
    if (cleaned.length === 0) return [];

    const { ytdlp } = requireBinaries();
    const count = Math.max(1, Math.min(limit, 10));

    const child = spawn(
        ytdlp,
        [
            '--dump-json',
            '--flat-playlist',
            '--no-warnings',
            '--quiet',
            '--extractor-args',
            `youtube:player_client=${PLAYER_CLIENTS}`,
            // กันคำค้นที่ขึ้นต้นด้วย '-' ถูกอ่านเป็น flag
            '--',
            `ytsearch${count}:${cleaned}`,
        ],
        { stdio: ['ignore', 'pipe', 'pipe'] },
    );

    let result: { code: number | null; stdout: string; stderr: string };

    try {
        result = await collectOutput(child, SEARCH_TIMEOUT_MS);
    } catch (error) {
        log.debug({ err: error, query: cleaned }, 'ค้นไม่ทันเวลา');
        return [];
    }

    if (result.code !== 0) {
        log.warn({ code: result.code, stderr: result.stderr.slice(0, 300) }, 'yt-dlp search exited non-zero');
        return [];
    }

    const found: SearchResult[] = [];

    // โหมด flat คาย JSON บรรทัดละรายการ ไม่ใช่ array ก้อนเดียว
    for (const line of result.stdout.split('\n')) {
        const trimmed = line.trim();
        if (trimmed.length === 0) continue;

        let entry: (YtDlpJson & { id?: string; channel?: string }) | null = null;

        try {
            entry = JSON.parse(trimmed) as YtDlpJson & { id?: string; channel?: string };
        } catch {
            continue;
        }

        if (!entry.id) continue;

        found.push({
            // ประกอบ URL จาก id เอง ไม่ใช้ `url` ที่ yt-dlp ส่งมา เพราะโหมด flat
            // ส่งรูปแบบไม่แน่นอน และ URL ที่เราประกอบเองผ่าน allowlist ของเราแน่นอน
            webpageUrl: `https://www.youtube.com/watch?v=${entry.id}`,
            title: entry.title ?? '(ไม่มีชื่อ)',
            durationSeconds: typeof entry.duration === 'number' ? Math.round(entry.duration) : null,
            uploader: entry.channel ?? entry.uploader ?? null,
        });
    }

    return found;
}

/**
 * รับได้ทั้งลิงก์และคำค้น — ทางเข้าเดียวของ `/play`
 *
 * ลำดับการตัดสินสำคัญ: ถ้าค่าที่พิมพ์มาเป็น URL แต่ไม่ใช่ YouTube ต้องตอบเหตุผล
 * ของ URL นั้นตรง ๆ ไม่ใช่เอาทั้งลิงก์ไปค้นเป็นคำ ซึ่งจะได้คลิปมั่วที่ไม่มีใครสั่ง
 */
export async function resolveInput(input: {
    input: string;
    maxDurationSeconds: number;
}): Promise<ResolveResult> {
    const raw = input.input.trim();
    const asUrl = validateYouTubeUrl(raw);

    if (asUrl.ok) {
        return resolveTrack({ url: asUrl.url, maxDurationSeconds: input.maxDurationSeconds });
    }

    if (/^https?:\/\//i.test(raw)) {
        return { ok: false, reason: asUrl.reason };
    }

    const [first] = await searchTracks(raw, 1);

    if (!first) {
        return { ok: false, reason: `ค้นไม่พบผลลัพธ์สำหรับ "${raw.slice(0, 60)}"` };
    }

    return resolveTrack({ url: first.webpageUrl, maxDurationSeconds: input.maxDurationSeconds });
}
