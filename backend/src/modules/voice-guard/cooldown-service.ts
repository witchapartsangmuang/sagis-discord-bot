import { Prisma } from '@prisma/client';
import type { Client } from 'discord.js';
import { prisma } from '../../database/prisma.js';
import { env } from '../../shared/env.js';
import { logger } from '../../shared/logger.js';
import { AuditAction, recordAudit } from '../audit/audit-service.js';
import { AlertKind, raiseAlert } from '../monitoring/alert-service.js';
import { notifyLocked, notifyUnlocked } from '../notifications/member-notifier.js';
import { postModLog } from '../notifications/mod-log.js';
import { resolveVoiceChannel } from './channel-resolver.js';
import { checkBotCapability, denyConnect, readConnectState, restoreConnect } from './permission-service.js';

const log = logger.child({ component: 'cooldown' });

/** ใช้เป็น unique key เพื่อบังคับว่ามี cooldown ACTIVE ได้ครั้งละ 1 ต่อ guild+channel+user */
const activeKeyOf = (guildId: string, channelId: string, userId: string): string =>
    `${guildId}:${channelId}:${userId}`;

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * ข้อความของสิ่งที่ถูก throw — ใช้ลงคอลัมน์ `failureReason`
 *
 * ## ทำไมไม่ใช้ `String(error)` ตรง ๆ
 *
 * `throw` ใน JavaScript โยนอะไรก็ได้ ไม่จำเป็นต้องเป็น `Error` — Discord REST และ
 * `fetch` โยน object เปล่าออกมาได้จริง ซึ่ง `String()` แปลงเป็น `[object Object]`
 * แล้วเก็บลง DB ทำให้ `failureReason` ที่มีไว้อธิบายว่าล้มเพราะอะไร ไม่เหลือข้อมูล
 * อะไรเลย ต้องไปเปิด log ประกอบทุกครั้ง — ซึ่งเป็นสิ่งที่คอลัมน์นี้มีไว้เพื่อเลี่ยง
 *
 * `JSON.stringify` เก็บเนื้อในของ object ไว้ได้ และหุ้ม try ไว้เพราะ object ที่มี
 * วงแหวนอ้างอิงตัวเองจะทำให้มันโยน error ซ้อนออกมาอีกชั้น
 */
function describeError(error: unknown): string {
    if (error instanceof Error) return error.message;

    try {
        return JSON.stringify(error) ?? 'unknown error';
    } catch {
        return 'unknown error';
    }
}

/** exponential backoff: base * 2^(attempt-1) */
const backoffMs = (attempt: number): number =>
    env.RETRY_BASE_DELAY_SECONDS * 1000 * Math.pow(2, Math.max(0, attempt - 1));

export async function findActiveCooldown(guildId: string, channelId: string, userId: string) {
    return prisma.voiceCooldown.findUnique({
        where: { activeKey: activeKeyOf(guildId, channelId, userId) },
    });
}

/**
 * cooldown ที่ถึงเวลาปลดแล้ว และไม่ได้อยู่ในช่วงหน่วง retry
 *
 * แถวที่ปลดไม่สำเร็จจะมี `nextRetryAt` ในอนาคต จึงถูกข้ามไปจนครบเวลา
 * ไม่ให้ sweeper ยิง Discord API ซ้ำทุกๆ 15 วินาที (DEC-07)
 */
export async function findDueCooldowns(now: Date, limit = 100) {
    return prisma.voiceCooldown.findMany({
        where: {
            status: 'ACTIVE',
            expiresAt: { lte: now },
            OR: [{ nextRetryAt: null }, { nextRetryAt: { lte: now } }],
        },
        orderBy: { expiresAt: 'asc' },
        take: limit,
    });
}

export type LockInput = {
    client: Client;
    guildId: string;
    channelId: string;
    userId: string;
    cooldownSeconds: number;
    leaveCount: number;
    ruleVersion: number;
    /** Phase 4B — ระดับ progressive cooldown ของครั้งนี้ */
    escalationLevel: number;
    atCeiling: boolean;
    /** เวลาที่ออกครั้งที่ทำให้เข้าเงื่อนไข — BR-05 ให้เริ่มนับ cooldown จากจุดนี้ */
    triggeredAt: Date;
};

export type LockResult =
    | { status: 'LOCKED'; cooldownId: string; expiresAt: Date }
    | { status: 'ALREADY_ACTIVE' }
    | { status: 'CHANNEL_UNAVAILABLE' }
    | { status: 'MISSING_PERMISSION'; missing: string[] }
    | { status: 'FAILED' };

/**
 * BR-03 — ระงับสิทธิ์ Connect ของสมาชิกใน channel ที่เกิดเหตุ
 *
 * ลำดับสำคัญ: เขียนแถวลง DB **ก่อน** แก้ Permission เพื่อให้ AC-05 ทำงานได้
 * ถ้า process ตายกลางทาง sweeper รอบถัดไปยังเห็นแถว ACTIVE และจัดการต่อได้
 * ถ้าแก้ Permission ไม่สำเร็จจนครบ `LOCK_MAX_ATTEMPTS` จึงย้อนแถวเป็น FAILED
 * และปล่อย activeKey คืนเพื่อให้เหตุการณ์ถัดไปประเมินใหม่ได้
 */
export async function lockMember(input: LockInput): Promise<LockResult> {
    const { client, guildId, channelId, userId } = input;

    const channel = await resolveVoiceChannel(client, guildId, channelId);
    if (!channel) {
        log.warn({ guildId, channelId, userId }, 'cannot lock: channel unavailable');
        await recordAudit({
            guildId,
            channelId,
            targetUserId: userId,
            action: AuditAction.CooldownLockFailed,
            result: 'FAILED',
            detail: 'voice channel ไม่พบหรือ bot เข้าถึงไม่ได้',
        });
        return { status: 'CHANNEL_UNAVAILABLE' };
    }

    const capability = checkBotCapability(channel);
    if (!capability.ok) {
        log.warn({ guildId, channelId, userId, missing: capability.missing }, 'cannot lock: missing permission');

        await recordAudit({
            guildId,
            channelId,
            targetUserId: userId,
            action: AuditAction.PermissionCheckFailed,
            result: 'FAILED',
            detail: `bot ขาด permission: ${capability.missing.join(', ')}`,
        });

        await raiseAlert({
            kind: AlertKind.MissingPermission,
            severity: 'CRITICAL',
            guildId,
            channelId,
            message: `Bot ขาด permission ที่ห้อง <#${channelId}> จึงบังคับใช้กฎไม่ได้`,
            detail: capability.missing.join(', '),
            notify: true,
            client,
        });

        return { status: 'MISSING_PERMISSION', missing: capability.missing };
    }

    const originalConnectState = readConnectState(channel, userId);
    const expiresAt = new Date(input.triggeredAt.getTime() + input.cooldownSeconds * 1000);

    let cooldownId: string;
    try {
        const created = await prisma.voiceCooldown.create({
            data: {
                guildId,
                channelId,
                userId,
                lockedAt: input.triggeredAt,
                expiresAt,
                status: 'ACTIVE',
                originalConnectState,
                triggerLeaveCount: input.leaveCount,
                ruleVersion: input.ruleVersion,
                escalationLevel: input.escalationLevel,
                activeKey: activeKeyOf(guildId, channelId, userId),
            },
        });
        cooldownId = created.id;
    } catch (error) {
        if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
            // มี cooldown ACTIVE อยู่แล้ว — ถือว่าสำเร็จไปแล้ว ไม่ต้องทำซ้ำ (FR-CD-05)
            log.debug({ guildId, channelId, userId }, 'cooldown already active');
            return { status: 'ALREADY_ACTIVE' };
        }
        throw error;
    }

    const reason = `Voice Guard: ออกจากห้อง ${input.leaveCount} ครั้งเกินเกณฑ์ที่กำหนด`;
    let lastError: unknown = null;

    for (let attempt = 1; attempt <= env.LOCK_MAX_ATTEMPTS; attempt += 1) {
        try {
            await denyConnect(channel, userId, reason);
            lastError = null;
            break;
        } catch (error) {
            lastError = error;
            log.warn(
                { err: error, guildId, channelId, userId, attempt, max: env.LOCK_MAX_ATTEMPTS },
                'deny Connect failed, retrying',
            );
            if (attempt < env.LOCK_MAX_ATTEMPTS) await sleep(backoffMs(attempt));
        }
    }

    if (lastError !== null) {
        const message = describeError(lastError);

        await prisma.voiceCooldown.update({
            where: { id: cooldownId },
            data: { status: 'FAILED', activeKey: null, failureReason: message },
        });

        log.error({ err: lastError, guildId, channelId, userId }, 'failed to deny Connect');

        await recordAudit({
            guildId,
            channelId,
            targetUserId: userId,
            action: AuditAction.CooldownLockFailed,
            result: 'FAILED',
            detail: `ตั้ง Connect = Deny ไม่สำเร็จหลังลอง ${env.LOCK_MAX_ATTEMPTS} ครั้ง: ${message}`,
        });

        await raiseAlert({
            kind: AlertKind.MissingPermission,
            severity: 'CRITICAL',
            guildId,
            channelId,
            message: `ระงับสิทธิ์สมาชิกที่ห้อง <#${channelId}> ไม่สำเร็จ`,
            detail: message,
            notify: true,
            client,
        });

        return { status: 'FAILED' };
    }

    log.info(
        { guildId, channelId, userId, leaveCount: input.leaveCount, expiresAt, originalConnectState },
        'member locked',
    );

    await recordAudit({
        guildId,
        channelId,
        targetUserId: userId,
        action: AuditAction.CooldownLocked,
        result: 'SUCCESS',
        detail:
            `leaveCount=${input.leaveCount} ruleVersion=${input.ruleVersion} ` +
            `escalationLevel=${input.escalationLevel} cooldownSeconds=${input.cooldownSeconds} ` +
            `originalConnectState=${originalConnectState} expiresAt=${expiresAt.toISOString()}`,
    });

    // Phase 4A item 5 — แจ้งสมาชิกแบบ fire-and-forget ห้ามให้กระทบผลของการ lock
    notifyLocked(client, {
        guildId,
        channelId,
        userId,
        expiresAt,
        leaveCount: input.leaveCount,
        cooldownSeconds: input.cooldownSeconds,
        escalationLevel: input.escalationLevel,
        atCeiling: input.atCeiling,
    });

    // ทีมผู้ดูแลต้องเห็นด้วย ไม่ใช่แค่เจ้าตัวที่ได้ DM
    postModLog({
        kind: 'LOCKED',
        guildId,
        channelId,
        userId,
        expiresAt,
        leaveCount: input.leaveCount,
        escalationLevel: input.escalationLevel,
    });

    return { status: 'LOCKED', cooldownId, expiresAt };
}

export type ReleaseInput = {
    client: Client;
    cooldownId: string;
    mode: 'AUTO' | 'MANUAL';
    /** userId ของผู้ดูแลที่สั่งปลด — ใช้กับ mode MANUAL เท่านั้น (AC-06) */
    actorUserId?: string;
    /** เหตุผลที่ผู้ดูแลกรอก (Phase 3 item 7) */
    reason?: string;
};

export type ReleaseResult = 'RELEASED' | 'NOT_ACTIVE' | 'CHANNEL_GONE' | 'RETRY_SCHEDULED' | 'EXHAUSTED';

/**
 * BR-05 / FR-CD-02, FR-CD-03 — คืน Permission เดิมและปิด cooldown
 *
 * เรียกซ้ำได้อย่างปลอดภัย (FR-CD-05): ถ้าแถวไม่ ACTIVE แล้วจะไม่ทำอะไร
 * ถ้าคืน Permission ไม่สำเร็จจะคงสถานะ ACTIVE ไว้ ตั้ง `nextRetryAt` แบบ backoff
 * และเมื่อครบ `UNLOCK_MAX_ATTEMPTS` จึงปิดเป็น FAILED พร้อมยิง alert (DEC-07)
 */
export async function releaseCooldown(input: ReleaseInput): Promise<ReleaseResult> {
    const cooldown = await prisma.voiceCooldown.findUnique({ where: { id: input.cooldownId } });

    if (!cooldown || cooldown.status !== 'ACTIVE') {
        return 'NOT_ACTIVE';
    }

    const { guildId, channelId, userId } = cooldown;
    const closedStatus = input.mode === 'MANUAL' ? 'MANUALLY_RELEASED' : 'EXPIRED';
    const action =
        input.mode === 'MANUAL' ? AuditAction.CooldownManuallyReleased : AuditAction.CooldownAutoUnlocked;

    const channel = await resolveVoiceChannel(input.client, guildId, channelId);

    // channel ถูกลบไปแล้ว — override หายไปพร้อมกัน ถือว่าไม่มีอะไรต้องคืน
    if (!channel) {
        await closeCooldown(cooldown.id, closedStatus, input.actorUserId, input.reason, 'voice channel ไม่พบแล้ว');
        log.warn({ guildId, channelId, userId }, 'released cooldown but channel is gone');

        await recordAudit({
            guildId,
            channelId,
            targetUserId: userId,
            actorUserId: input.actorUserId ?? null,
            action,
            result: 'SUCCESS',
            detail: 'ปิด cooldown โดยไม่คืน permission เพราะ channel ถูกลบแล้ว',
        });

        return 'CHANNEL_GONE';
    }

    const reason =
        input.mode === 'MANUAL'
            ? `Voice Guard: ผู้ดูแลปลดระงับก่อนกำหนด${input.reason ? ` — ${input.reason}` : ''}`
            : 'Voice Guard: ครบกำหนด cooldown คืน permission เดิม';

    try {
        await restoreConnect(channel, userId, cooldown.originalConnectState, reason);
    } catch (error) {
        return handleReleaseFailure(cooldown.id, cooldown.unlockAttempts, error, {
            guildId,
            channelId,
            userId,
            originalConnectState: cooldown.originalConnectState,
            actorUserId: input.actorUserId,
            client: input.client,
        });
    }

    const closed = await closeCooldown(cooldown.id, closedStatus, input.actorUserId, input.reason, null);
    if (!closed) {
        // มีคนปิดไปก่อนแล้ว — permission ถูกคืนซ้ำก็ไม่เสียหาย เพราะเป็น idempotent
        return 'NOT_ACTIVE';
    }

    log.info(
        { guildId, channelId, userId, mode: input.mode, restoredTo: cooldown.originalConnectState },
        'cooldown released',
    );

    await recordAudit({
        guildId,
        channelId,
        targetUserId: userId,
        actorUserId: input.actorUserId ?? null,
        action,
        result: 'SUCCESS',
        detail:
            `คืน Connect = ${cooldown.originalConnectState}` +
            (input.reason ? ` — เหตุผล: ${input.reason}` : ''),
    });

    notifyUnlocked(input.client, {
        guildId,
        channelId,
        userId,
        mode: input.mode,
        reason: input.reason ?? null,
    });

    postModLog({
        kind: 'RELEASED',
        guildId,
        channelId,
        userId,
        mode: input.mode,
        actorUserId: input.actorUserId ?? null,
        reason: input.reason ?? null,
    });

    return 'RELEASED';
}

async function handleReleaseFailure(
    cooldownId: string,
    previousAttempts: number,
    error: unknown,
    context: {
        guildId: string;
        channelId: string;
        userId: string;
        originalConnectState: string;
        actorUserId?: string;
        client: Client;
    },
): Promise<'RETRY_SCHEDULED' | 'EXHAUSTED'> {
    const message = describeError(error);
    const attempts = previousAttempts + 1;
    const exhausted = attempts >= env.UNLOCK_MAX_ATTEMPTS;

    await prisma.voiceCooldown.update({
        where: { id: cooldownId },
        data: exhausted
            ? { status: 'FAILED', activeKey: null, unlockAttempts: attempts, failureReason: message }
            : {
                    unlockAttempts: attempts,
                    failureReason: message,
                    nextRetryAt: new Date(Date.now() + backoffMs(attempts)),
                },
    });

    log.error(
        { err: error, ...context, attempts, max: env.UNLOCK_MAX_ATTEMPTS, exhausted },
        exhausted ? 'unlock retries exhausted' : 'unlock failed, retry scheduled',
    );

    await recordAudit({
        guildId: context.guildId,
        channelId: context.channelId,
        targetUserId: context.userId,
        actorUserId: context.actorUserId ?? null,
        action: AuditAction.CooldownUnlockFailed,
        result: 'FAILED',
        detail:
            `คืน Connect = ${context.originalConnectState} ไม่สำเร็จ ` +
            `(ครั้งที่ ${attempts}/${env.UNLOCK_MAX_ATTEMPTS}): ${message}`,
    });

    if (exhausted) {
        await raiseAlert({
            kind: AlertKind.UnlockRetryExhausted,
            severity: 'CRITICAL',
            guildId: context.guildId,
            channelId: context.channelId,
            message:
                `ปลดระงับ <@${context.userId}> ที่ห้อง <#${context.channelId}> ไม่สำเร็จ ` +
                `หลังลอง ${env.UNLOCK_MAX_ATTEMPTS} ครั้ง — ต้องแก้ permission override ด้วยมือ`,
            detail: message,
            notify: true,
            client: context.client,
        });
    }

    return exhausted ? 'EXHAUSTED' : 'RETRY_SCHEDULED';
}

async function closeCooldown(
    id: string,
    status: 'EXPIRED' | 'MANUALLY_RELEASED',
    releasedBy: string | undefined,
    releaseReason: string | undefined,
    failureReason: string | null,
): Promise<boolean> {
    const result = await prisma.voiceCooldown.updateMany({
        where: { id, status: 'ACTIVE' },
        data: {
            status,
            activeKey: null,
            releasedAt: new Date(),
            releasedBy: releasedBy ?? null,
            releaseReason: releaseReason ?? null,
            nextRetryAt: null,
            failureReason,
        },
    });

    return result.count > 0;
}
