import { accessSync, constants } from 'node:fs';
import type { GuildMember } from 'discord.js';
import { env, systemMusicBlockers } from '../../shared/env.js';
import type { GuildSettingsView } from '../settings/guild-settings-service.js';

export type MusicAvailability = {
    available: boolean;
    /** เหตุผลที่ยังใช้ไม่ได้ — ว่างเมื่อพร้อมใช้ */
    blockers: string[];
    /** true เมื่อติดที่ระดับระบบ ซึ่งผู้ดูแล server แก้เองไม่ได้ */
    systemLevel: boolean;
};

/**
 * ประตูชั้นเดียวที่ทุกคำสั่งเพลงต้องผ่าน
 *
 * โครงเดียวกับ `resolveAiAvailability()` โดยเจตนา — ทั้งสองฟีเจอร์เป็นของเสริมที่
 * ต้องปิดได้ทั้งระดับระบบและระดับ server และต้องบอกได้ว่าติดอะไรเพื่อให้ผู้ดูแล
 * ไปแก้ต่อได้ ไม่ใช่ขึ้นแค่ "ใช้ไม่ได้"
 */
export function resolveMusicAvailability(settings: GuildSettingsView): MusicAvailability {
    const systemBlockers = systemMusicBlockers();

    if (systemBlockers.length > 0) {
        return { available: false, blockers: systemBlockers, systemLevel: true };
    }

    const blockers: string[] = [];
    if (!settings.musicEnabled) blockers.push('ยังไม่ได้เปิดฟีเจอร์เพลงให้ server นี้');

    return { available: blockers.length === 0, blockers, systemLevel: false };
}

/**
 * ใครสั่งเพลงได้
 *
 * `musicAllowedRoleIds` ว่าง = ทุกคนสั่งได้ ต่างจาก AI ที่ว่าง = เฉพาะ Manage Server
 * เพราะเพลงเป็นกิจกรรมร่วมของห้อง ไม่ใช่ข้อมูลที่ต้องหวง ส่วนการ "ต้องอยู่ในห้อง
 * voice เดียวกัน" เป็นด่านคนละชั้นที่ตรวจใน command เพราะเป็นเรื่องบริบทไม่ใช่สิทธิ์
 */
export function canUseMusic(member: GuildMember | null, allowedRoleIds: string[]): boolean {
    if (allowedRoleIds.length === 0) return true;
    if (!member) return false;

    return allowedRoleIds.some((roleId) => member.roles.cache.has(roleId));
}

/**
 * เพดานความยาวที่ใช้จริงกับ guild นี้
 *
 * ค่าของ guild ถูกจำกัดด้วยค่าของระบบเสมอ ไม่ใช่ทับได้อิสระ — ถ้า guild ตั้งได้
 * เกินเพดานระบบ ตัวแปร env ก็ไม่ได้ทำหน้าที่เป็นเพดานอีกต่อไป
 */
export function effectiveMaxDurationSeconds(settings: GuildSettingsView): number {
    const systemMax = env.MUSIC_MAX_DURATION_SECONDS;
    if (settings.musicMaxDurationSeconds === null) return systemMax;

    return Math.min(settings.musicMaxDurationSeconds, systemMax);
}

export const musicLimits = () => ({
    maxQueueSize: env.MUSIC_MAX_QUEUE_SIZE,
    idleDisconnectSeconds: env.MUSIC_IDLE_DISCONNECT_SECONDS,
});

/**
 * พาธของ binary — เรียกได้เมื่อ availability ผ่านแล้วเท่านั้น
 *
 * throw ถ้ายังไม่ได้ตั้งค่า เพื่อไม่ให้ที่เรียกต้องมานั่งเช็ค null ซ้ำกับ
 * `resolveMusicAvailability()` ที่ตรวจให้แล้ว
 */
export function requireBinaries(): { ytdlp: string; ffmpeg: string; jsRuntime: string } {
    const ytdlp = env.MUSIC_YTDLP_PATH;
    const ffmpeg = env.MUSIC_FFMPEG_PATH;
    const jsRuntime = env.MUSIC_YTDLP_JS_RUNTIME;

    if (!ytdlp || !ffmpeg || !jsRuntime) {
        throw new Error('MUSIC_YTDLP_PATH, MUSIC_FFMPEG_PATH หรือ MUSIC_YTDLP_JS_RUNTIME ยังไม่ได้ตั้งค่า');
    }

    return { ytdlp, ffmpeg, jsRuntime };
}

/**
 * แยกพาธออกจากค่า `RUNTIME[:PATH]` ของ `MUSIC_YTDLP_JS_RUNTIME`
 *
 * ตัดที่ `:` **ตัวแรก** เท่านั้น เพราะพาธบน Windows มี `:` ของ drive letter อยู่ในตัว
 * (`deno:C:\...\deno.exe`) การ split ทั้งสตริงจะได้พาธที่ขาดหัว
 *
 * คืน `null` เมื่อไม่ได้ระบุพาธ (`deno` เปล่า ๆ) ซึ่งหมายถึงให้ yt-dlp ไปหาใน `PATH` เอง
 * — รองรับไว้เพราะเป็นรูปแบบที่ yt-dlp ยอมรับ แต่ไม่ใช่รูปแบบที่เราแนะนำ
 */
export function jsRuntimeExecutable(spec: string): string | null {
    const separator = spec.indexOf(':');
    if (separator === -1) return null;

    const path = spec.slice(separator + 1).trim();

    return path.length > 0 ? path : null;
}

/**
 * ตรวจว่าไฟล์ binary มีจริง — เรียกครั้งเดียวตอน boot
 *
 * ## ทำไมไม่ทำให้ boot ล้ม
 *
 * NFR-01 กำหนดว่า bot ต้องอยู่ยาวและ FR-AI-05 วางหลักไว้แล้วว่าฟีเจอร์เสริมที่
 * ตั้งค่าไม่ครบต้องไม่ทำให้ rule engine ไม่ทำงาน ที่นี่จึงคืนรายการปัญหาให้
 * ผู้เรียกไป log แล้วปล่อยให้ bot boot ต่อ โดยฟีเจอร์เพลงใช้ไม่ได้เท่านั้น
 */
export function verifyMusicBinaries(): string[] {
    if (!env.MUSIC_ENABLED) return [];

    const problems: string[] = [];

    for (const [name, path] of [
        ['MUSIC_YTDLP_PATH', env.MUSIC_YTDLP_PATH],
        ['MUSIC_FFMPEG_PATH', env.MUSIC_FFMPEG_PATH],
    ] as const) {
        if (!path) {
            problems.push(`${name} ยังไม่ได้ตั้งค่า`);
            continue;
        }

        try {
            accessSync(path, constants.X_OK);
        } catch {
            problems.push(`${name} ชี้ไปที่ไฟล์ที่เปิดใช้ไม่ได้: ${path}`);
        }
    }

    problems.push(...verifyJsRuntime());

    return problems;
}

/**
 * ตรวจ JS runtime แยกจากลูปของอีกสองพาธ
 *
 * ค่าของมันเป็น `RUNTIME[:PATH]` ไม่ใช่พาธล้วน และรูปแบบที่ไม่ระบุพาธ (`deno` เปล่า ๆ)
 * ก็ถูกต้องตามที่ yt-dlp รับ — ยัดเข้าลูปเดียวกันจะแยกไม่ออกระหว่าง "ไม่ได้ตั้งค่า"
 * กับ "ตั้งค่าแบบให้ไปหาใน PATH เอง" แล้วรายงานผิดเป็นอย่างแรก
 *
 * ที่ต้องตรวจตอน boot เพราะความล้มเหลวของ runtime ไม่โผล่เป็น ENOENT ตอน spawn
 * (เราไม่ได้เรียกมันเอง yt-dlp เรียกต่อ) แต่โผล่เป็น `HTTP 403` ตอนโหลดสื่อ ซึ่ง
 * ผู้ใช้เห็นแค่ bot เข้าห้องแล้วเงียบ
 */
function verifyJsRuntime(): string[] {
    const spec = env.MUSIC_YTDLP_JS_RUNTIME;

    if (!spec) return ['MUSIC_YTDLP_JS_RUNTIME ยังไม่ได้ตั้งค่า'];

    const path = jsRuntimeExecutable(spec);

    // ไม่ระบุพาธ = ยอมให้ yt-dlp ไปหาใน PATH เอง จึงไม่มีอะไรให้ตรวจที่นี่
    if (!path) return [];

    try {
        accessSync(path, constants.X_OK);

        return [];
    } catch {
        return [`MUSIC_YTDLP_JS_RUNTIME ชี้ไปที่ไฟล์ที่เปิดใช้ไม่ได้: ${path}`];
    }
}
