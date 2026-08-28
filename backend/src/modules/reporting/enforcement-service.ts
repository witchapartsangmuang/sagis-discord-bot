import { Prisma, type LeaveIgnoreReason, type WarningDelivery } from '@prisma/client';
import { prisma } from '../../database/prisma.js';
import { getGuildSettings } from '../settings/guild-settings-service.js';
import { listRules } from '../voice-guard/rule-service.js';
import type { ReportRange } from './report-service.js';

/**
 * รายงานผลของการบังคับใช้กฎ
 *
 * ## ทำไมต้องมีรายงานนี้แยกจาก Voice Activity
 *
 * รายงานเดิมตอบว่า "คนใช้ห้อง voice แค่ไหน" ซึ่งเป็นข้อมูลของ `VoiceSession`
 * แต่คำถามที่ผู้ดูแลต้องตอบก่อนจะแตะกฎคือ "กฎที่ตั้งไว้ได้ผลไหม" ซึ่งอยู่คนละ
 * ตาราง (`VoiceActivityEvent`, `VoiceWarning`, `VoiceCooldown`, `VoiceAppeal`)
 * และไม่เคยถูกรวมให้ดูที่ไหนเลย — ตัวเลขพวกนี้เดิมอ่านได้ทีละใบผ่านหน้า
 * Suspended เท่านั้น
 *
 * ## ฐานเวลาของทุกตัวเลขคือ "เวลาที่เหตุการณ์เกิด"
 *
 * event ใช้ `occurredAt` · คำเตือนใช้ `createdAt` · การระงับใช้ `lockedAt` ·
 * คำร้องใช้ `createdAt` การใช้ฐานเดียวกันทั้งหมดแปลว่ากรวยอ่านได้ตรงไปตรงมา
 * ว่า "ในช่วงนี้เกิดอะไรขึ้นบ้าง" ไม่ใช่ "ของที่ปิดจ๊อบในช่วงนี้"
 *
 * ข้อแลกเปลี่ยนที่ต้องรู้: คำร้องที่ยื่นปลายช่วงอาจยังไม่ถูกตัดสินตอนดูรายงาน
 * อัตราอนุมัติของช่วงล่าสุดจึงต่ำกว่าความจริงเสมอ — หน้าเว็บบอกเรื่องนี้ไว้ใต้กรวย
 */

export type EnforcementFunnel = {
    /** LEAVE/MOVE ที่ผ่านตัวกรองแล้วถูกนำไปนับตามกฎจริง */
    countedLeaves: number;
    warnings: number;
    suspensions: number;
    appeals: number;
    appealsApproved: number;
    appealsPending: number;
};

export type ChannelEnforcement = {
    channelId: string;
    rule: {
        windowSeconds: number;
        allowedLeaveCount: number;
        cooldownSeconds: number;
        enabled: boolean;
    } | null;
    warnings: number;
    suspensions: number;
    appeals: number;
    appealsApproved: number;
};

export type RepeatOffender = {
    userId: string;
    suspensions: number;
    maxEscalationLevel: number;
    lastLockedAt: string;
};

export type EnforcementReport = {
    range: {
        from: string;
        to: string;
        timezone: string;
        /**
         * อายุของ `VoiceActivityEvent` ที่ตั้งไว้
         *
         * รายงานนี้อ่าน event เป็นฐานของกรวย ช่วงที่ยาวกว่าอายุข้อมูลจึงได้ยอดที่
         * ต่ำกว่าความจริงโดยไม่มีอะไรบอก — หน้าเว็บใช้ค่านี้ขึ้นเตือน
         */
        eventRetentionDays: number;
    };
    funnel: EnforcementFunnel;
    warningDelivery: { delivery: WarningDelivery; count: number }[];
    ignoredLeaves: { total: number; byReason: { reason: LeaveIgnoreReason; count: number }[] };
    byChannel: ChannelEnforcement[];
    repeatOffenders: RepeatOffender[];
    reliability: {
        /** cooldown ที่จบรอบแล้วในช่วงนี้ ไม่ว่าจะจบด้วยวิธีไหน */
        resolved: number;
        failedReleases: number;
        retryAttempts: number;
        cooldownsNeedingRetry: number;
        /** วินาทีที่ห่างจาก `expiresAt` กว่าจะปลดจริง — null เมื่อยังไม่มีข้อมูลพอ */
        medianReleaseDelaySeconds: number | null;
    };
};

/** จำนวนอันดับที่ส่งกลับ — เท่ากับรายงาน voice เพื่อให้สองหน้าอ่านเหมือนกัน */
const TOP_LIMIT = 10;

export async function buildEnforcementReport(input: {
    guildId: string;
    range: ReportRange;
}): Promise<EnforcementReport> {
    const { guildId } = input;
    const { from, to } = input.range;

    const inRange = { gte: from, lt: to };
    const lockedInRange = { guildId, lockedAt: inRange };

    const [
        settings,
        rules,
        countedLeaves,
        ignoredGroups,
        warnings,
        deliveryGroups,
        suspensions,
        appealGroups,
        warningsByChannel,
        locksByChannel,
        appealsByChannel,
        approvedByChannel,
        repeats,
        resolved,
        failedReleases,
        retryTotals,
        cooldownsNeedingRetry,
        releaseDelay,
    ] = await Promise.all([
        getGuildSettings(guildId),
        listRules(guildId),

        prisma.voiceActivityEvent.count({
            where: { guildId, occurredAt: inRange, eventType: { in: ['LEAVE', 'MOVE'] }, ignoredAt: null },
        }),
        prisma.voiceActivityEvent.groupBy({
            by: ['ignoredReason'],
            where: { guildId, occurredAt: inRange, ignoredAt: { not: null } },
            _count: { ignoredReason: true },
        }),

        prisma.voiceWarning.count({ where: { guildId, createdAt: inRange } }),
        prisma.voiceWarning.groupBy({
            by: ['delivery'],
            where: { guildId, createdAt: inRange },
            _count: { delivery: true },
        }),

        prisma.voiceCooldown.count({ where: lockedInRange }),

        prisma.voiceAppeal.groupBy({
            by: ['status'],
            where: { guildId, createdAt: inRange },
            _count: { status: true },
        }),

        prisma.voiceWarning.groupBy({
            by: ['channelId'],
            where: { guildId, createdAt: inRange },
            _count: { channelId: true },
        }),
        prisma.voiceCooldown.groupBy({
            by: ['channelId'],
            where: lockedInRange,
            _count: { channelId: true },
        }),
        prisma.voiceAppeal.groupBy({
            by: ['channelId'],
            where: { guildId, createdAt: inRange },
            _count: { channelId: true },
        }),
        prisma.voiceAppeal.groupBy({
            by: ['channelId'],
            where: { guildId, createdAt: inRange, status: 'APPROVED' },
            _count: { channelId: true },
        }),

        /**
         * คนที่ถูกระงับซ้ำ
         *
         * `having` กรองที่ฐานข้อมูล ไม่ใช่ดึงทุกคนมานับใน JS — server ที่ระงับ
         * วันละหลายสิบครั้งจะได้ไม่ต้องขนแถวทั้งเดือนเข้ามาเพื่อหาคนสี่ห้าคน
         */
        prisma.voiceCooldown.groupBy({
            by: ['userId'],
            where: lockedInRange,
            _count: { userId: true },
            _max: { escalationLevel: true, lockedAt: true },
            having: { userId: { _count: { gt: 1 } } },
            orderBy: { _count: { userId: 'desc' } },
            take: TOP_LIMIT,
        }),

        prisma.voiceCooldown.count({
            where: { ...lockedInRange, status: { in: ['EXPIRED', 'MANUALLY_RELEASED', 'FAILED'] } },
        }),
        prisma.voiceCooldown.count({ where: { ...lockedInRange, status: 'FAILED' } }),
        prisma.voiceCooldown.aggregate({ where: lockedInRange, _sum: { unlockAttempts: true } }),
        prisma.voiceCooldown.count({ where: { ...lockedInRange, unlockAttempts: { gt: 0 } } }),
        medianReleaseDelaySeconds(guildId, from, to),
    ]);

    const appealsTotal = appealGroups.reduce((sum, row) => sum + row._count.status, 0);
    const countOfStatus = (status: 'APPROVED' | 'PENDING') =>
        appealGroups.find((row) => row.status === status)?._count.status ?? 0;

    const ignoredByReason = ignoredGroups
        // `ignoredReason` เป็น nullable ในสคีมา แต่แถวที่ ignoredAt ไม่ null ต้องมีเหตุผลเสมอ
        .filter((row): row is typeof row & { ignoredReason: LeaveIgnoreReason } => row.ignoredReason !== null)
        .map((row) => ({ reason: row.ignoredReason, count: row._count.ignoredReason }))
        .sort((a, b) => b.count - a.count);

    return {
        range: {
            from: from.toISOString(),
            to: to.toISOString(),
            timezone: settings.timezone,
            eventRetentionDays: settings.leaveEventRetentionDays,
        },
        funnel: {
            countedLeaves,
            warnings,
            suspensions,
            appeals: appealsTotal,
            appealsApproved: countOfStatus('APPROVED'),
            appealsPending: countOfStatus('PENDING'),
        },
        warningDelivery: deliveryGroups
            .map((row) => ({ delivery: row.delivery, count: row._count.delivery }))
            .sort((a, b) => b.count - a.count),
        ignoredLeaves: {
            total: ignoredByReason.reduce((sum, row) => sum + row.count, 0),
            byReason: ignoredByReason,
        },
        byChannel: mergeByChannel({
            rules,
            warnings: warningsByChannel,
            locks: locksByChannel,
            appeals: appealsByChannel,
            approved: approvedByChannel,
        }),
        repeatOffenders: repeats.map((row) => ({
            userId: row.userId,
            suspensions: row._count.userId,
            maxEscalationLevel: row._max.escalationLevel ?? 1,
            lastLockedAt: (row._max.lockedAt ?? from).toISOString(),
        })),
        reliability: {
            resolved,
            failedReleases,
            retryAttempts: retryTotals._sum.unlockAttempts ?? 0,
            cooldownsNeedingRetry,
            medianReleaseDelaySeconds: releaseDelay,
        },
    };
}

type ChannelCount = { channelId: string; _count: { channelId: number } };

/**
 * รวมยอดสี่ชุดเข้าเป็นแถวเดียวต่อห้อง
 *
 * ห้องที่มีกฎแต่ไม่มีเหตุการณ์เลยก็ต้องมีแถว เพราะ "กฎที่ไม่เคยทำงาน" คือคำตอบ
 * ที่ผู้ดูแลต้องเห็น ไม่ใช่ข้อมูลที่ไม่มีค่าพอจะแสดง
 */
function mergeByChannel(input: {
    rules: Awaited<ReturnType<typeof listRules>>;
    warnings: ChannelCount[];
    locks: ChannelCount[];
    appeals: ChannelCount[];
    approved: ChannelCount[];
}): ChannelEnforcement[] {
    const toMap = (rows: ChannelCount[]) =>
        new Map(rows.map((row) => [row.channelId, row._count.channelId]));

    const warnings = toMap(input.warnings);
    const locks = toMap(input.locks);
    const appeals = toMap(input.appeals);
    const approved = toMap(input.approved);

    const channelIds = new Set<string>([
        ...input.rules.map((rule) => rule.channelId),
        ...warnings.keys(),
        ...locks.keys(),
        ...appeals.keys(),
    ]);

    return [...channelIds]
        .map((channelId) => {
            const rule = input.rules.find((row) => row.channelId === channelId);

            return {
                channelId,
                rule: rule
                    ? {
                          windowSeconds: rule.windowSeconds,
                          allowedLeaveCount: rule.allowedLeaveCount,
                          cooldownSeconds: rule.cooldownSeconds,
                          enabled: rule.enabled,
                      }
                    : null,
                warnings: warnings.get(channelId) ?? 0,
                suspensions: locks.get(channelId) ?? 0,
                appeals: appeals.get(channelId) ?? 0,
                appealsApproved: approved.get(channelId) ?? 0,
            };
        })
        .sort((a, b) => b.suspensions - a.suspensions || b.warnings - a.warnings);
}

/**
 * ค่ากลางของระยะเวลาที่ปลดช้ากว่ากำหนด
 *
 * ใช้ค่ากลางไม่ใช่ค่าเฉลี่ย เพราะการปลดที่ต้อง retry หลายรอบทำให้ค่าเฉลี่ยพุ่ง
 * จนไม่สะท้อนกรณีทั่วไป — ตัวเลขนี้มีไว้ตอบว่า "ปกติแล้วปลดตรงเวลาไหม"
 * ส่วนกรณีที่ล้มจริงมี `failedReleases` กับ `retryAttempts` รายงานแยกอยู่แล้ว
 *
 * นับเฉพาะที่หมดเวลาเอง (`EXPIRED`) — การปลดด้วยมือเกิดก่อนกำหนดจึงติดลบ
 * และไม่ได้บอกอะไรเกี่ยวกับความตรงเวลาของระบบ
 */
async function medianReleaseDelaySeconds(
    guildId: string,
    from: Date,
    to: Date,
): Promise<number | null> {
    const rows = await prisma.$queryRaw<{ median: number | null }[]>(
        Prisma.sql`
            SELECT percentile_cont(0.5) WITHIN GROUP (
                       ORDER BY EXTRACT(EPOCH FROM ("releasedAt" - "expiresAt"))
                   )::float AS median
            FROM "VoiceCooldown"
            WHERE "guildId" = ${guildId}
              AND "lockedAt" >= ${from}
              AND "lockedAt" < ${to}
              AND "status" = 'EXPIRED'
              AND "releasedAt" IS NOT NULL
        `,
    );

    const median = rows[0]?.median;

    return median === null || median === undefined ? null : Math.round(median * 10) / 10;
}
