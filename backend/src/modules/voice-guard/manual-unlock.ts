import { prisma } from '../../database/prisma.js';
import { logger } from '../../shared/logger.js';
import { computeRestorePlan } from '../../shared/permission-bits.js';
import { AuditAction, recordAudit } from '../audit/audit-service.js';
import {
    DiscordRestError,
    deleteChannelOverwrite,
    getChannel,
    putChannelOverwrite,
} from '../discord/discord-rest.js';

const log = logger.child({ component: 'manual-unlock' });

export type ManualUnlockResult =
    | { status: 'RELEASED' }
    | { status: 'NOT_ACTIVE' }
    | { status: 'CHANNEL_GONE' }
    | { status: 'FAILED'; message: string };

/**
 * AC-06 — ผู้ดูแลปลดระงับจาก Dashboard
 *
 * ## ทำไมไม่เรียก releaseCooldown ตัวเดียวกับ bot
 *
 * API รันแยก process จาก bot จึงไม่มี discord.js client ให้ใช้ ต้องแก้ override
 * ผ่าน Discord REST แทน ส่วนความหมายของการคืนค่า (AC-07) ใช้ `computeRestorePlan`
 * ตัวเดียวกับฝั่ง bot จึงไม่มีทางตีความต่างกัน
 */
export async function manualUnlock(input: {
    cooldownId: string;
    guildId: string;
    actorUserId: string;
    reason: string;
}): Promise<ManualUnlockResult> {
    const cooldown = await prisma.voiceCooldown.findUnique({ where: { id: input.cooldownId } });

    // ตรวจ guildId ซ้ำ กัน actor ปลด cooldown ของ server ที่ตนไม่มีสิทธิ์ (FR-AUTH-02)
    if (!cooldown || cooldown.guildId !== input.guildId || cooldown.status !== 'ACTIVE') {
        return { status: 'NOT_ACTIVE' };
    }

    const reason = `Voice Guard: ผู้ดูแล ${input.actorUserId} ปลดระงับ — ${input.reason}`;

    try {
        const channel = await getChannel(cooldown.channelId);

        const overwrite = channel.permission_overwrites?.find(
            (entry) => entry.id === cooldown.userId && entry.type === 1,
        );

        const plan = computeRestorePlan(
            BigInt(overwrite?.allow ?? '0'),
            BigInt(overwrite?.deny ?? '0'),
            cooldown.originalConnectState,
        );

        if (plan.action === 'DELETE_OVERWRITE') {
            await deleteChannelOverwrite(cooldown.channelId, cooldown.userId, reason);
        } else {
            await putChannelOverwrite(
                cooldown.channelId,
                cooldown.userId,
                { allow: plan.allow, deny: plan.deny },
                reason,
            );
        }
    } catch (error) {
        if (error instanceof DiscordRestError && error.status === 404) {
            await closeRow(cooldown.id, input, 'voice channel ไม่พบแล้ว');
            await recordAudit({
                guildId: input.guildId,
                channelId: cooldown.channelId,
                targetUserId: cooldown.userId,
                actorUserId: input.actorUserId,
                action: AuditAction.CooldownManuallyReleased,
                result: 'SUCCESS',
                detail: `ปิด cooldown โดยไม่คืน permission เพราะ channel ถูกลบแล้ว — เหตุผล: ${input.reason}`,
            });
            return { status: 'CHANNEL_GONE' };
        }

        const message = error instanceof Error ? error.message : String(error);
        log.error({ err: error, cooldownId: cooldown.id }, 'manual unlock failed');

        await recordAudit({
            guildId: input.guildId,
            channelId: cooldown.channelId,
            targetUserId: cooldown.userId,
            actorUserId: input.actorUserId,
            action: AuditAction.CooldownUnlockFailed,
            result: 'FAILED',
            detail: `manual unlock ไม่สำเร็จ: ${message}`,
        });

        return { status: 'FAILED', message };
    }

    const closed = await closeRow(cooldown.id, input, null);
    if (!closed) return { status: 'NOT_ACTIVE' };

    log.info(
        { cooldownId: cooldown.id, actorUserId: input.actorUserId, restoredTo: cooldown.originalConnectState },
        'cooldown manually released',
    );

    await recordAudit({
        guildId: input.guildId,
        channelId: cooldown.channelId,
        targetUserId: cooldown.userId,
        actorUserId: input.actorUserId,
        action: AuditAction.CooldownManuallyReleased,
        result: 'SUCCESS',
        detail: `คืน Connect = ${cooldown.originalConnectState} — เหตุผล: ${input.reason}`,
    });

    return { status: 'RELEASED' };
}

async function closeRow(
    id: string,
    input: { actorUserId: string; reason: string },
    failureReason: string | null,
): Promise<boolean> {
    const result = await prisma.voiceCooldown.updateMany({
        where: { id, status: 'ACTIVE' },
        data: {
            status: 'MANUALLY_RELEASED',
            activeKey: null,
            releasedAt: new Date(),
            releasedBy: input.actorUserId,
            releaseReason: input.reason,
            nextRetryAt: null,
            failureReason,
        },
    });

    return result.count > 0;
}
