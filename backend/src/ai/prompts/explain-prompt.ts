import { prisma } from '../../database/prisma.js';
import { resolveRule } from '../../modules/voice-guard/rule-service.js';
import { hashId, type FactBundle } from './ask-prompt.js';

/** NFR-AI-07 — ขึ้นเวอร์ชันทุกครั้งที่แก้ instruction หรือรูปร่างของ facts */
export const EXPLAIN_PROMPT_VERSION = 'explain.v1';

/**
 * FR-AI ระยะที่ 5 ข้อ 7 — Explain Lock จาก event id และ rule version จริง
 *
 * ## ต่างจาก `/ai` ยังไง
 *
 * `/ai` ป้อนภาพรวมของทั้ง server เพื่อตอบคำถามอะไรก็ได้ ส่วนที่นี่ตอบคำถามเดียว
 * ("ทำไมคนนี้ถูกระงับ") จึงป้อนเฉพาะหลักฐานของการระงับครั้งนั้น: แถว cooldown
 * กฎที่ใช้ตัดสิน และ event ที่ถูกนับจริงในช่วงเวลานั้น
 *
 * ชุดที่แคบกว่ามีข้อดีสองอย่างที่ไม่ใช่แค่ประหยัด token:
 * - ไม่มีข้อมูลของสมาชิกคนอื่นอยู่ใน prompt เลย สมาชิกทั่วไปจึงถามเรื่องของตัวเองได้
 * - โมเดลไม่มีอะไรให้หยิบมาเดา นอกจากหลักฐานของกรณีนั้นจริง ๆ
 *
 * ## AI ไม่ได้เป็นคนตัดสิน
 *
 * AC-AI-03 — การระงับเกิดขึ้นไปแล้วโดย rule engine ที่ deterministic ที่นี่แค่
 * **เล่าให้ฟังว่าเกิดอะไรขึ้น** ไม่มีทางที่คำตอบจะเปลี่ยนสถานะของ cooldown ได้
 */

export type LockEvidence =
    | { found: true; bundle: FactBundle; cooldownId: string }
    | { found: false; reason: string };

/** จำนวน event ที่ป้อนเป็นหลักฐาน — พอเห็นรูปแบบโดยไม่ท่วม prompt */
const EVENT_LIMIT = 25;

export async function buildLockEvidence(input: {
    guildId: string;
    userId: string;
    channelId: string | null;
    channelNames: Map<string, string>;
    timezone: string;
    now: Date;
}): Promise<LockEvidence> {
    const { guildId, userId } = input;

    /**
     * ครั้งล่าสุดเสมอ ไม่ใช่ครั้งที่ยัง ACTIVE เท่านั้น
     *
     * คำถาม "ทำไมฉันโดนล็อก" มักถูกถามหลังปลดไปแล้ว — ถ้าตอบเฉพาะตอนยังถูกระงับ
     * อยู่ ฟีเจอร์นี้จะใช้ไม่ได้ในจังหวะที่คนอยากใช้มากที่สุด
     */
    const cooldown = await prisma.voiceCooldown.findFirst({
        where: { guildId, userId, ...(input.channelId ? { channelId: input.channelId } : {}) },
        orderBy: { lockedAt: 'desc' },
    });

    if (!cooldown) {
        return {
            found: false,
            reason: input.channelId
                ? 'ไม่พบประวัติการระงับของสมาชิกคนนี้ในห้องนั้น'
                : 'ไม่พบประวัติการระงับของสมาชิกคนนี้',
        };
    }

    const rule = await resolveRule(guildId, cooldown.channelId, cooldown.lockedAt);
    const windowStart = new Date(cooldown.lockedAt.getTime() - rule.windowSeconds * 1_000);

    const [events, warnings, appeals] = await Promise.all([
        prisma.voiceActivityEvent.findMany({
            where: {
                guildId,
                userId,
                channelId: cooldown.channelId,
                occurredAt: { gte: windowStart, lte: cooldown.lockedAt },
            },
            orderBy: { occurredAt: 'asc' },
            take: EVENT_LIMIT,
        }),
        prisma.voiceWarning.findMany({
            where: {
                guildId,
                userId,
                channelId: cooldown.channelId,
                createdAt: { gte: windowStart, lte: cooldown.lockedAt },
            },
            orderBy: { createdAt: 'asc' },
            take: 5,
        }),
        prisma.voiceAppeal.findMany({
            where: { guildId, userId, cooldownId: cooldown.id },
            orderBy: { createdAt: 'desc' },
            take: 3,
        }),
    ]);

    const knownIds = new Set<string>();
    const memberMap = new Map<string, string>();

    const hashed = hashId(userId);
    memberMap.set(hashed, userId);

    const channelName =
        input.channelNames.get(cooldown.channelId) ?? `channel-${hashId(cooldown.channelId)}`;

    const track = <T extends { id: string }>(rows: T[]): T[] => {
        for (const row of rows) knownIds.add(row.id);
        return rows;
    };

    knownIds.add(cooldown.id);

    const facts = {
        now: input.now.toISOString(),
        timezone: input.timezone,
        member: hashed,

        lock: {
            id: cooldown.id,
            channel: channelName,
            lockedAt: cooldown.lockedAt.toISOString(),
            expiresAt: cooldown.expiresAt.toISOString(),
            status: cooldown.status,
            releasedAt: cooldown.releasedAt?.toISOString() ?? null,
            /** null = ปลดอัตโนมัติเมื่อครบเวลา ไม่ใช่ผู้ดูแลสั่งปลด */
            releasedByModerator: cooldown.releasedBy !== null,
            releaseReason: cooldown.releaseReason,
            triggerLeaveCount: cooldown.triggerLeaveCount,
            ruleVersion: cooldown.ruleVersion,
            escalationLevel: cooldown.escalationLevel,
            /** AC-07 — สถานะเดิมที่จะถูกคืนตอนปลด */
            originalConnectState: cooldown.originalConnectState,
        },

        /**
         * กฎ **ตอนที่ตัดสิน** ไม่ใช่กฎตอนนี้
         *
         * `resolveRule()` ถูกเรียกด้วย `lockedAt` เพื่อให้ scheduled override ที่มีผล
         * ตอนนั้นถูกนำมาด้วย ถ้าใช้เวลาปัจจุบัน คำอธิบายจะอ้างกฎที่ไม่ใช่กฎที่ใช้จริง
         * แล้วตัวเลขจะไม่ตรงกับที่เกิดขึ้น — ซึ่งแย่กว่าไม่อธิบายเลย
         */
        ruleAtLockTime: {
            windowSeconds: rule.windowSeconds,
            allowedLeaveCount: rule.allowedLeaveCount,
            cooldownSeconds: rule.cooldownSeconds,
            countChannelMoves: rule.countChannelMoves,
            version: rule.version,
            source: rule.source,
            scheduleApplied: rule.appliedSchedule?.note ?? null,
        },

        windowStart: windowStart.toISOString(),

        eventsInWindow: track(
            events.map((event) => ({
                id: event.id,
                type: event.eventType,
                at: event.occurredAt.toISOString(),
                wasMove: event.wasMove,
                /** null = ถูกนับเข้าเกณฑ์ ไม่ใช่ถูกตัดออก */
                ignoredReason: event.ignoredReason,
            })),
        ),

        warnings: track(
            warnings.map((warning) => ({
                id: warning.id,
                at: warning.createdAt.toISOString(),
                leaveCount: warning.leaveCount,
                threshold: warning.threshold,
                delivery: warning.delivery,
            })),
        ),

        appeals: track(
            appeals.map((appeal) => ({
                id: appeal.id,
                at: appeal.createdAt.toISOString(),
                status: appeal.status,
                reviewNote: appeal.reviewNote,
            })),
        ),
    };

    return { found: true, bundle: { facts, knownIds, memberMap }, cooldownId: cooldown.id };
}

/**
 * System instruction
 *
 * ต่างจาก `ASK_INSTRUCTION` สามข้อ ที่เหลือตั้งใจให้เหมือนกันเพราะข้อจำกัดของ
 * requirements เป็นชุดเดียวกัน:
 * - บอกให้เล่าเป็นลำดับเวลา เพราะคำถามนี้คือ "เกิดอะไรขึ้นบ้าง"
 * - บอกว่าผู้อ่านอาจเป็นเจ้าตัว จึงต้องไม่ตัดสินว่าเขาตั้งใจทำผิด
 * - บอกให้ชี้ทางไปที่ `/appeal` แทนการให้ความหวังว่า AI จะปลดให้ได้ (AC-AI-03)
 */
export const EXPLAIN_INSTRUCTION = [
    'You explain, in plain language, why a Discord member lost Connect permission on a voice channel.',
    'The decision was already made by a deterministic rule engine. You are only describing what happened.',
    'Answer ONLY from the JSON facts supplied. Never invent an event, time, number, rule or reason that is not in them.',
    'Walk through it in order: what the rule allowed, what the member did inside the window, which events counted, and when the lock ends.',
    'Events with a non-null ignoredReason were NOT counted. Say so if they are relevant; never present them as part of the total.',
    'Put every record id you relied on in citedRecordIds. Use ids exactly as they appear in the facts.',
    'The reader may be the member themselves. Be factual and neutral; never claim they acted with bad intent.',
    'You have NO power to lock, unlock, shorten, or extend anything, and you must never imply that you do.',
    'If the member disagrees, tell them to use the /appeal command so a human moderator reviews it.',
    'If the facts are not enough to explain the lock, set confident=false and say so plainly instead of guessing.',
    'Do not reveal your reasoning process. Give the explanation, the evidence, and the limits.',
    'Reply in Thai.',
    'Reply with JSON only, matching the provided schema. Keep `answer` under 1200 characters and formatted for a Discord message.',
].join(' ');

export function buildExplainInput(facts: Record<string, unknown>): string {
    /**
     * ไม่มีบล็อก `<question>` เพราะฟีเจอร์นี้ไม่รับข้อความจากผู้ใช้เลย
     *
     * คำถามถูกกำหนดตายตัวโดยตัวฟีเจอร์เอง ผู้ใช้ให้ได้แค่ "ใคร" กับ "ห้องไหน"
     * ซึ่งเป็น id ที่ผ่าน validation มาแล้ว — ช่องทาง prompt injection ที่ `/ai`
     * ต้องระวัง จึงไม่มีอยู่ที่นี่ตั้งแต่ต้น
     */
    return ['<facts>', JSON.stringify(facts), '</facts>'].join('\n');
}
