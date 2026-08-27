import { env } from '../../shared/env.js';

/**
 * Phase 2 item 5 — ป้องกัน Duplicate Voice Event
 *
 * Discord Gateway ส่ง event ซ้ำได้เมื่อ reconnect หรือ resume session
 * ถ้าไม่กันไว้ การออก 1 ครั้งจะถูกนับหลายครั้งและทำให้ถูกระงับผิด
 *
 * เก็บใน memory เพราะหน้าต่างสั้นระดับวินาที ถ้า process restart แล้วลืม
 * ก็ไม่เป็นปัญหา — event ที่ค้างอยู่ก็หายไปพร้อมกัน
 */
const seenAt = new Map<string, number>();

const MAX_ENTRIES = 5_000;

function prune(now: number, windowMs: number): void {
    for (const [key, timestamp] of seenAt) {
        if (now - timestamp > windowMs) seenAt.delete(key);
    }
}

/**
 * คืน true เมื่อ event นี้เคยเห็นมาแล้วภายในหน้าต่างเวลา
 * และบันทึกเวลาที่เห็นล่าสุดไว้เสมอ
 */
export function isDuplicateEvent(key: string, now = Date.now()): boolean {
    const windowMs = env.DUPLICATE_EVENT_WINDOW_MS;
    if (windowMs === 0) return false;

    if (seenAt.size > MAX_ENTRIES) prune(now, windowMs);

    const previous = seenAt.get(key);
    seenAt.set(key, now);

    return previous !== undefined && now - previous <= windowMs;
}

/** ใช้ในเทสต์เพื่อให้แต่ละเคสเริ่มจากสถานะว่าง */
export function resetDedupeCache(): void {
    seenAt.clear();
}
