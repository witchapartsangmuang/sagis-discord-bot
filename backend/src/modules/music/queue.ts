import { randomUUID } from 'node:crypto';
import type { TrackInfo } from './resolver.js';

/** เพลงที่ผ่านการ resolve แล้วแต่ยังไม่ได้เข้าคิว — ยังไม่มี id */
export type TrackRequest = TrackInfo & {
    /** ใครสั่ง — ใช้แสดงในคิวและใน `/queue` */
    requestedByUserId: string;
    /** true = สั่งจาก Dashboard ไม่ใช่จาก slash command ในห้อง */
    fromDashboard: boolean;
};

export type QueuedTrack = TrackRequest & {
    /**
     * id ที่คงที่ตลอดอายุของแถวในคิว
     *
     * ## ทำไมต้องมี ทั้งที่ `/queue` ใน Discord ใช้แค่ลำดับก็พอ
     *
     * Dashboard สั่งลบและเลื่อนลำดับได้ ซึ่งเป็นคำสั่งที่เดินทางข้าม process
     * (เว็บ → API → bot) ระหว่างทางเพลงที่กำลังเล่นอาจจบลงแล้วคิวเลื่อนขึ้นมาหนึ่งช่อง
     * ถ้าอ้างด้วยลำดับ คำสั่ง "ลบลำดับที่ 1" จะไปโดนเพลงที่ผู้ใช้ไม่ได้เล็งไว้
     * โดยไม่มีทางรู้เลยว่าโดนผิดตัว — การอ้างด้วย id ทำให้กรณีนั้นกลายเป็น
     * "ไม่พบเพลงนี้แล้ว" ซึ่งบอกความจริงและไม่ทำอะไรผิดพลาด
     */
    id: string;
    queuedAt: Date;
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
 *
 * ผลที่ตามมาคือ **Dashboard อ่านคิวเองไม่ได้** เพราะ API เป็นคนละ process กับ bot
 * ทางเดียวที่เห็นคิวได้คือถาม process นี้ผ่าน `control-server.ts`
 */
const queues = new Map<string, QueuedTrack[]>();

export type EnqueueResult =
    | { ok: true; track: QueuedTrack; position: number }
    | { ok: false; reason: string };

export function enqueue(guildId: string, request: TrackRequest, maxSize: number): EnqueueResult {
    const items = queues.get(guildId) ?? [];

    if (items.length >= maxSize) {
        return { ok: false, reason: `คิวเต็มแล้ว (เพดาน ${maxSize} เพลง)` };
    }

    const track: QueuedTrack = { ...request, id: randomUUID(), queuedAt: new Date() };

    items.push(track);
    queues.set(guildId, items);

    return { ok: true, track, position: items.length };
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

/**
 * ลบเพลงที่ยังไม่ได้เล่นออกหนึ่งเพลง
 *
 * แตะเฉพาะคิวที่รออยู่ **ไม่แตะเพลงที่กำลังเล่น** เพราะเพลงที่กำลังเล่นถูก
 * `dequeue()` ออกไปแล้วตั้งแต่ตอนเริ่มเล่น การหยุดมันเป็นคนละคำสั่ง (`skip`)
 * ที่ต้องไปปิดท่อ ffmpeg/yt-dlp ด้วย ซึ่งเป็นงานของ `player.ts`
 */
export function removeById(guildId: string, trackId: string): QueuedTrack | null {
    const items = queues.get(guildId);
    if (!items) return null;

    const index = items.findIndex((item) => item.id === trackId);
    if (index === -1) return null;

    return items.splice(index, 1)[0] ?? null;
}

export type MoveResult =
    | { ok: true; track: QueuedTrack; from: number; to: number }
    | { ok: false; reason: string };

/**
 * ย้ายเพลงไปยังลำดับที่ต้องการ (0 = เล่นถัดไป)
 *
 * บีบปลายทางเข้าช่วงที่มีจริงด้วย `Math.min` แทนการปฏิเสธเมื่อเกิน เพราะคิวสั้นลง
 * ได้ระหว่างที่คำสั่งเดินทางมา การตอบ error ให้ผู้ใช้ที่กด "ย้ายไปท้ายสุด" เพียง
 * เพราะเพลงหนึ่งเพิ่งเล่นจบ เป็นความล้มเหลวที่ไม่ได้ป้องกันอะไรเลย
 */
export function moveById(guildId: string, trackId: string, toIndex: number): MoveResult {
    const items = queues.get(guildId);
    if (!items || items.length === 0) return { ok: false, reason: 'คิวว่างอยู่' };

    const from = items.findIndex((item) => item.id === trackId);
    if (from === -1) return { ok: false, reason: 'ไม่พบเพลงนี้ในคิวแล้ว — อาจถูกเล่นหรือลบไปก่อน' };

    const to = Math.max(0, Math.min(toIndex, items.length - 1));

    const [track] = items.splice(from, 1);
    if (!track) return { ok: false, reason: 'ไม่พบเพลงนี้ในคิวแล้ว' };

    items.splice(to, 0, track);

    return { ok: true, track, from, to };
}

/**
 * สลับลำดับคิวที่รออยู่
 *
 * Fisher–Yates ไม่ใช่ `sort(() => Math.random() - 0.5)` เพราะอย่างหลังให้การ
 * กระจายที่ไม่สม่ำเสมอและผลลัพธ์ขึ้นกับ algorithm ของ engine — เพลงที่อยู่ท้าย ๆ
 * มีโอกาสค้างอยู่ท้ายสูงกว่าที่ควร ซึ่งอ่านออกได้จริงเมื่อคิวยาว
 *
 * ไม่แตะเพลงที่กำลังเล่น ด้วยเหตุผลเดียวกับ `removeById()` — มันไม่ได้อยู่ในคิวแล้ว
 */
export function shuffleQueue(guildId: string): number {
    const items = queues.get(guildId);
    if (!items || items.length < 2) return items?.length ?? 0;

    for (let index = items.length - 1; index > 0; index -= 1) {
        const swapWith = Math.floor(Math.random() * (index + 1));
        const current = items[index] as QueuedTrack;
        const other = items[swapWith] as QueuedTrack;

        items[index] = other;
        items[swapWith] = current;
    }

    return items.length;
}

/**
 * ต่อเพลงกลับเข้าท้ายคิว — ใช้เฉพาะ loop แบบทั้งคิว
 *
 * ไม่ผ่าน `enqueue()` เพราะที่นี่ไม่ควรติดเพดานคิว เพลงที่วนกลับมาเป็นเพลงที่
 * เคยผ่านเพดานไปแล้วตอนถูกสั่ง การปฏิเสธมันตอนวนกลับจะทำให้คิวหดลงเรื่อย ๆ
 * ทุกรอบจนหมด ซึ่งไม่ใช่พฤติกรรมของคำว่า "วนซ้ำ"
 *
 * `id` ใหม่ทุกรอบเพราะแถวเดิมถูก dequeue ออกไปแล้ว ถ้าใช้ id เดิม คำสั่งลบที่
 * กำลังเดินทางมาจาก Dashboard สำหรับรอบก่อนจะไปโดนแถวของรอบใหม่
 */
export function pushBack(guildId: string, track: QueuedTrack): QueuedTrack {
    const items = queues.get(guildId) ?? [];
    const recycled: QueuedTrack = { ...track, id: randomUUID(), queuedAt: new Date() };

    items.push(recycled);
    queues.set(guildId, items);

    return recycled;
}
