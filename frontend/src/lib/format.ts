/**
 * เปอร์เซ็นต์ที่เปลี่ยนไปจากช่วงก่อนหน้า — null = เทียบไม่ได้
 *
 * ช่วงก่อนหน้าเป็นศูนย์แล้วหารไม่ได้ ซึ่งไม่ใช่ "เพิ่มขึ้นอนันต์" แต่คือ "ไม่มีฐาน
 * ให้เทียบ" ฝั่งเรียกจึงต้องเขียนข้อความเองแทนที่จะได้ตัวเลขหลอก ๆ ไปแสดง
 */
export function percentChange(value: number, previous: number): number | null {
    if (previous === 0) return null;

    return Math.round(((value - previous) / previous) * 100);
}

export function formatDuration(seconds: number): string {
    if (seconds <= 0) return "0s";

    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const rest = seconds % 60;

    const parts: string[] = [];
    if (hours > 0) parts.push(`${hours}h`);
    if (minutes > 0) parts.push(`${minutes}m`);
    if (rest > 0 && hours === 0) parts.push(`${rest}s`);

    return parts.join(" ");
}

/**
 * NFR-04 — เวลาใน DB เป็น UTC แล้วแปลงตาม timezone ที่หน้าเว็บ
 * ปล่อยให้ browser ใช้ locale ของเครื่องผู้ใช้เอง
 */
export function formatDateTime(iso: string): string {
    return new Date(iso).toLocaleString("en-GB", {
        dateStyle: "medium",
        timeStyle: "short",
    });
}

export function formatRelative(iso: string): string {
    const diffMs = Date.now() - new Date(iso).getTime();
    const minutes = Math.round(diffMs / 60_000);

    if (minutes < 1) return "just now";
    if (minutes < 60) return `${minutes}m ago`;

    const hours = Math.round(minutes / 60);
    if (hours < 24) return `${hours}h ago`;

    return `${Math.round(hours / 24)}d ago`;
}

/**
 * นับถอยหลังแบบความกว้างคงที่ เพื่อไม่ให้ตัวเลขกระตุกทุกวินาที
 *
 * รับ ISO string ของ `expiresAt` ไม่ใช่จำนวนวินาทีที่เหลือ เพราะการนับลด
 * จากเลขก้อนเดียวจะเพี้ยนทันทีที่ browser พักแท็บแล้วหยุด timer ชั่วคราว
 * การคำนวณจากเวลาสิ้นสุดทุก tick ทำให้กลับมาแล้วยังตรงเสมอ
 */
export function countdownFrom(expiresAtIso: string, now: number): {
    seconds: number;
    label: string;
    expired: boolean;
} {
    const seconds = Math.max(0, Math.round((new Date(expiresAtIso).getTime() - now) / 1000));

    const hours = Math.floor(seconds / 3600);
    const minutes = Math.floor((seconds % 3600) / 60);
    const rest = seconds % 60;

    const pad = (value: number) => String(value).padStart(2, "0");
    const label =
        hours > 0 ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${pad(minutes)}:${pad(rest)}`;

    return { seconds, label, expired: seconds === 0 };
}

/**
 * ความยาวแบบนาฬิกา `m:ss` / `h:mm:ss`
 *
 * ต่างจาก `formatDuration()` ที่อ่านว่า "3m 20s" — อันนั้นเหมาะกับค่าที่เป็น
 * "ระยะเวลาของกฎ" ซึ่งอ่านเป็นคำแล้วเข้าใจง่ายกว่า ส่วนความยาวเพลงทุกที่ในโลก
 * เขียนเป็นนาฬิกา การใช้รูปแบบเดียวกันทั้งสองอย่างจะทำให้อันหนึ่งอ่านผิดที่เสมอ
 */
export function formatClock(seconds: number): string {
    const safe = Math.max(0, Math.floor(seconds));

    const hours = Math.floor(safe / 3600);
    const minutes = Math.floor((safe % 3600) / 60);
    const rest = safe % 60;

    const pad = (value: number) => String(value).padStart(2, "0");

    return hours > 0 ? `${hours}:${pad(minutes)}:${pad(rest)}` : `${minutes}:${pad(rest)}`;
}

export const DAY_LABELS = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** 0-1439 -> "HH:MM" — schedule เก็บเป็นนาทีจากเที่ยงคืนตาม timezone ของ guild */
export function formatMinuteOfDay(minute: number): string {
    const hours = Math.floor(minute / 60);
    const rest = minute % 60;
    return `${String(hours).padStart(2, "0")}:${String(rest).padStart(2, "0")}`;
}

/** "HH:MM" -> 0-1439, คืน null เมื่อรูปแบบไม่ถูกต้อง */
export function parseMinuteOfDay(value: string): number | null {
    const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
    if (!match) return null;

    const hours = Number(match[1]);
    const minutes = Number(match[2]);
    if (hours > 23 || minutes > 59) return null;

    return hours * 60 + minutes;
}
