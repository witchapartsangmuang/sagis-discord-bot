import type { TrackInfo } from './resolver.js';

export type QueuedTrack = TrackInfo & {
    /** ใครสั่ง — ใช้แสดงในคิวและใน `/nowplaying` */
    requestedByUserId: string;
};

/**
 * คิวอยู่ใน memory ไม่ลง DB โดยเจตนา
 *
 * ## ทำไมไม่ทำตามแบบ cooldown ที่เขียน DB ก่อน
 *
 * AC-05 บังคับให้เขียน DB ก่อนแก้ Discord permission เพราะสถานะการลงโทษต้อง
 * reconcile กลับมาได้หลัง restart — ถ้าหายไป จะมีคนถูกระงับค้างโดยไม่มีใครปลด
 *
 * คิวเพลงไม่มีคุณสมบัตินั้นเลย restart แล้วเพลงหยุดคือพฤติกรรมที่ถูกต้องและเป็น
 * สิ่งที่ผู้ใช้คาดหวังอยู่แล้ว การเอา DB มาเก็บจะเพิ่ม migration, reconcile path
 * และงานลบข้อมูลเก่า โดยไม่ได้ป้องกันความเสียหายอะไรเลย
 */
const queues = new Map<string, QueuedTrack[]>();

export type EnqueueResult =
    | { ok: true; position: number }
    | { ok: false; reason: string };

export function enqueue(guildId: string, track: QueuedTrack, maxSize: number): EnqueueResult {
    const items = queues.get(guildId) ?? [];

    if (items.length >= maxSize) {
        return { ok: false, reason: `คิวเต็มแล้ว (เพดาน ${maxSize} เพลง)` };
    }

    items.push(track);
    queues.set(guildId, items);

    return { ok: true, position: items.length };
}

export function dequeue(guildId: string): QueuedTrack | null {
    const items = queues.get(guildId);
    if (!items || items.length === 0) return null;

    return items.shift() ?? null;
}

export function listQueue(guildId: string): readonly QueuedTrack[] {
    return queues.get(guildId) ?? [];
}

export function queueSize(guildId: string): number {
    return queues.get(guildId)?.length ?? 0;
}

export function clearQueue(guildId: string): number {
    const removed = queueSize(guildId);
    queues.delete(guildId);

    return removed;
}
