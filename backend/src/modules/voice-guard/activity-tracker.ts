import { prisma } from '../../database/prisma.js';

export type ActivityKey = {
    guildId: string;
    channelId: string;
    userId: string;
};

export type VoiceEventType = 'JOIN' | 'LEAVE' | 'MOVE';

export type IgnoreReason =
    | 'DUPLICATE_EVENT'
    /** legacy — แถวเก่าจากตอนที่ยังมี grace period ระบบไม่เขียนค่านี้อีกแล้ว */
    | 'GRACE_PERIOD_REJOIN'
    | 'MODERATOR_MOVE'
    /** bot เป็นผู้ย้ายเอง เช่น auto move ไปห้อง AFK */
    | 'SYSTEM_MOVE'
    | 'MODERATOR_DISCONNECT'
    | 'EXEMPT_MEMBER'
    | 'RULE_DISABLED'
    | 'MOVE_NOT_COUNTED';

/**
 * บันทึกเหตุการณ์ voice — **เรียกทุกครั้งเสมอ**
 *
 * ## หลักการ
 *
 * การบันทึกกับการลงโทษเป็นเรื่องต่างกัน แม้สมาชิกจะถูกยกเว้น กฎจะปิด หรือ
 * moderator เป็นผู้ย้าย เหตุการณ์ก็ยังต้องอยู่ในประวัติให้ผู้ดูแลดูย้อนหลังได้
 * สิ่งที่เปลี่ยนคือ `ignoredReason` ซึ่งบอกว่าทำไมแถวนี้ไม่ถูกนำไปนับ
 *
 * เดิมโค้ด `return` ออกก่อนบันทึกเมื่อสมาชิกถูกยกเว้น ทำให้ประวัติของคนกลุ่มนั้น
 * ว่างเปล่าทั้งหมด — ข้อมูลหายไปเงียบ ๆ โดยไม่มีอะไรบอก
 */
export async function recordVoiceActivity(
    input: ActivityKey & {
        eventType: VoiceEventType;
        occurredAt: Date;
        wasMove?: boolean;
        ignoredReason?: IgnoreReason;
    },
): Promise<string> {
    const created = await prisma.voiceActivityEvent.create({
        data: {
            guildId: input.guildId,
            channelId: input.channelId,
            userId: input.userId,
            eventType: input.eventType,
            wasMove: input.wasMove ?? false,
            occurredAt: input.occurredAt,
            ignoredAt: input.ignoredReason ? new Date() : null,
            ignoredReason: input.ignoredReason ?? null,
        },
        select: { id: true },
    });

    return created.id;
}

/**
 * BR-06 — จุดเริ่มของ sliding window
 *
 * ปกติคือ `now - windowSeconds` แต่ถ้าเคยถูกระงับหลังจากเวลานั้น ให้ยกจุดเริ่ม
 * มาที่ `lockedAt` ของครั้งล่าสุด เพื่อไม่ให้ประวัติที่เคยทำให้ถูกระงับแล้ว
 * ถูกนับซ้ำและระงับทันทีในรอบใหม่
 */
export async function resolveWindowStart(
    input: ActivityKey & { windowSeconds: number; now: Date },
): Promise<Date> {
    const rollingStart = new Date(input.now.getTime() - input.windowSeconds * 1000);

    const lastCooldown = await prisma.voiceCooldown.findFirst({
        where: { guildId: input.guildId, channelId: input.channelId, userId: input.userId },
        orderBy: { lockedAt: 'desc' },
        select: { lockedAt: true },
    });

    if (lastCooldown && lastCooldown.lockedAt > rollingStart) {
        return lastCooldown.lockedAt;
    }

    return rollingStart;
}

/**
 * เงื่อนไข "แถวไหนนับได้" — **อยู่ที่นี่ที่เดียว**
 *
 * นับเฉพาะการออกและการย้ายออก (BR-01) ที่ยังไม่ถูกตัดออกด้วยเหตุผลใด ๆ
 * การเข้าห้องไม่ถูกนับตามนิยามของ BR-02 จึงกรองด้วย `eventType` ไม่ใช่ด้วย
 * การไม่บันทึก — ถ้ากรองด้วยการไม่บันทึกจะเสียประวัติไปด้วย
 */
const COUNTABLE_TYPES = ['LEAVE', 'MOVE'] as const;

export async function countCountableLeaves(
    input: ActivityKey & { since: Date },
): Promise<number> {
    return prisma.voiceActivityEvent.count({
        where: {
            guildId: input.guildId,
            channelId: input.channelId,
            userId: input.userId,
            occurredAt: { gte: input.since },
            eventType: { in: [...COUNTABLE_TYPES] },
            ignoredAt: null,
        },
    });
}

/**
 * ประวัติทั้งหมดในช่วงเวลา — ใช้ใน Dashboard, `/my-voice-history` และ Explain Lock
 *
 * ค่าเริ่มต้นคืนทุกประเภทและทุกแถวรวมที่ไม่ถูกนับ เพราะจุดประสงค์คือแสดงว่า
 * "เกิดอะไรขึ้นจริง" ไม่ใช่ "อะไรถูกนำไปลงโทษ"
 */
export async function listActivitySince(
    input: ActivityKey & {
        since: Date;
        types?: VoiceEventType[];
        countableOnly?: boolean;
    },
) {
    return prisma.voiceActivityEvent.findMany({
        where: {
            guildId: input.guildId,
            channelId: input.channelId,
            userId: input.userId,
            occurredAt: { gte: input.since },
            ...(input.types ? { eventType: { in: input.types } } : {}),
            ...(input.countableOnly
                ? { eventType: { in: [...COUNTABLE_TYPES] }, ignoredAt: null }
                : {}),
        },
        orderBy: { occurredAt: 'asc' },
    });
}
