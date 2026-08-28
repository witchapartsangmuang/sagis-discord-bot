import { Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma.js';
import { logger } from '../../shared/logger.js';
import { AuditAction, recordAudit } from '../audit/audit-service.js';
import { postModLog } from '../notifications/mod-log.js';

const log = logger.child({ component: 'appeal' });

export type SubmitResult =
    | { status: 'SUBMITTED'; appealId: string }
    | { status: 'NO_ACTIVE_COOLDOWN' }
    | { status: 'ALREADY_PENDING' };

/**
 * Phase 4A item 4 — สมาชิกยื่นคำร้องพร้อมเหตุผล
 *
 * **การยื่นไม่ปลดล็อกอะไรเลย** — สร้างแถว PENDING แล้วจบ ตาม Gate ของ Phase 4
 * ที่ระบุว่า Appeal ต้องไม่ปลดล็อกอัตโนมัติโดยไม่มีผู้ดูแลอนุมัติ
 *
 * `pendingKey` เป็น unique nullable ที่เก็บ cooldownId ขณะรอพิจารณา จึงกันการ
 * ยื่นซ้ำสำหรับ cooldown เดียวกันได้ที่ระดับฐานข้อมูล ไม่ต้องพึ่งการเช็คใน code
 */
export async function submitAppeal(input: {
    guildId: string;
    userId: string;
    reason: string;
    /** ถ้าไม่ระบุ จะหา cooldown ที่ยัง ACTIVE ของผู้ยื่นเอง */
    channelId?: string;
}): Promise<SubmitResult> {
    const cooldown = await prisma.voiceCooldown.findFirst({
        where: {
            guildId: input.guildId,
            userId: input.userId,
            status: 'ACTIVE',
            ...(input.channelId ? { channelId: input.channelId } : {}),
        },
        orderBy: { lockedAt: 'desc' },
    });

    if (!cooldown) return { status: 'NO_ACTIVE_COOLDOWN' };

    try {
        const appeal = await prisma.voiceAppeal.create({
            data: {
                guildId: input.guildId,
                channelId: cooldown.channelId,
                userId: input.userId,
                cooldownId: cooldown.id,
                reason: input.reason,
                status: 'PENDING',
                pendingKey: cooldown.id,
            },
            select: { id: true },
        });

        await recordAudit({
            guildId: input.guildId,
            channelId: cooldown.channelId,
            targetUserId: input.userId,
            actorUserId: input.userId,
            action: AuditAction.AppealSubmitted,
            result: 'SUCCESS',
            detail: `appealId=${appeal.id} cooldownId=${cooldown.id}`,
        });

        /**
         * แจ้งทีมผู้ดูแลทันทีที่มีคำร้องเข้ามา
         *
         * ไม่งั้นคำร้องจะรอจนกว่าจะมีคนนึกขึ้นได้ว่าต้องเปิด `/appeals` ไปดู
         * ซึ่งเป็นสาเหตุที่คำร้องค้างนานที่สุด
         */
        postModLog({
            kind: 'APPEAL_SUBMITTED',
            guildId: input.guildId,
            channelId: cooldown.channelId,
            userId: input.userId,
            appealId: appeal.id,
            reason: input.reason,
        });

        log.info({ appealId: appeal.id, userId: input.userId }, 'appeal submitted');
        return { status: 'SUBMITTED', appealId: appeal.id };
    } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
            return { status: 'ALREADY_PENDING' };
        }
        throw error;
    }
}

/** ปลด cooldown ตามกลไกของ process ที่เรียก — bot ใช้ gateway, API ใช้ REST */
export type UnlockPerformer = (cooldownId: string, reason: string) => Promise<boolean>;

export type ReviewResult =
    | { status: 'REVIEWED'; unlocked: boolean }
    | { status: 'NOT_PENDING' }
    | { status: 'NOT_FOUND' };

/**
 * Phase 4B item 3 — ผู้ดูแลพิจารณาคำร้อง
 *
 * อนุมัติแล้วจึงปลด cooldown จริง โดยฉีดกลไกปลดเข้ามาเป็น callback เพราะ
 * bot กับ API แก้ permission ด้วยวิธีต่างกัน แต่ตรรกะการพิจารณาต้องเหมือนกัน
 *
 * ถ้าปลดไม่สำเร็จ คำร้องยังถูกบันทึกว่า APPROVED — การตัดสินของผู้ดูแลไม่ควรหาย
 * เพราะปัญหาทางเทคนิคของ Discord ส่วน cooldown ที่ค้างจะถูก sweeper จัดการต่อ
 */
export async function reviewAppeal(input: {
    appealId: string;
    guildId: string;
    reviewerId: string;
    decision: 'APPROVE' | 'REJECT';
    note?: string;
    performUnlock: UnlockPerformer;
}): Promise<ReviewResult> {
    const appeal = await prisma.voiceAppeal.findUnique({ where: { id: input.appealId } });

    // เทียบ guildId ซ้ำ กันการพิจารณาคำร้องของ server อื่นด้วย id ที่เดามา
    if (!appeal || appeal.guildId !== input.guildId) return { status: 'NOT_FOUND' };
    if (appeal.status !== 'PENDING') return { status: 'NOT_PENDING' };

    const claimed = await prisma.voiceAppeal.updateMany({
        where: { id: appeal.id, status: 'PENDING' },
        data: {
            status: input.decision === 'APPROVE' ? 'APPROVED' : 'REJECTED',
            reviewedBy: input.reviewerId,
            reviewNote: input.note ?? null,
            reviewedAt: new Date(),
            pendingKey: null,
        },
    });

    if (claimed.count === 0) return { status: 'NOT_PENDING' };

    let unlocked = false;

    if (input.decision === 'APPROVE' && appeal.cooldownId) {
        unlocked = await input
            .performUnlock(appeal.cooldownId, `คำร้องได้รับอนุมัติ${input.note ? ` — ${input.note}` : ''}`)
            .catch((error: unknown) => {
                log.error({ err: error, appealId: appeal.id }, 'unlock after appeal approval failed');
                return false;
            });
    }

    await recordAudit({
        guildId: input.guildId,
        channelId: appeal.channelId,
        targetUserId: appeal.userId,
        actorUserId: input.reviewerId,
        action:
            input.decision === 'APPROVE' ? AuditAction.AppealApproved : AuditAction.AppealRejected,
        result: 'SUCCESS',
        detail:
            `appealId=${appeal.id} unlocked=${String(unlocked)}` +
            (input.note ? ` note=${input.note}` : ''),
    });

    postModLog({
        kind: 'APPEAL_REVIEWED',
        guildId: input.guildId,
        channelId: appeal.channelId,
        userId: appeal.userId,
        appealId: appeal.id,
        approved: input.decision === 'APPROVE',
        reviewerUserId: input.reviewerId,
        note: input.note ?? null,
    });

    log.info(
        { appealId: appeal.id, decision: input.decision, reviewerId: input.reviewerId, unlocked },
        'appeal reviewed',
    );

    return { status: 'REVIEWED', unlocked };
}

export async function listAppeals(input: {
    guildId: string;
    status?: 'PENDING' | 'APPROVED' | 'REJECTED';
    limit?: number;
}) {
    return prisma.voiceAppeal.findMany({
        where: { guildId: input.guildId, ...(input.status ? { status: input.status } : {}) },
        orderBy: [{ status: 'asc' }, { createdAt: 'desc' }],
        take: input.limit ?? 50,
    });
}

/** สมาชิกเห็นเฉพาะคำร้องของตนเองเท่านั้น (Gate ของ Phase 4) */
export async function listOwnAppeals(guildId: string, userId: string, limit = 10) {
    return prisma.voiceAppeal.findMany({
        where: { guildId, userId },
        orderBy: { createdAt: 'desc' },
        take: limit,
    });
}
