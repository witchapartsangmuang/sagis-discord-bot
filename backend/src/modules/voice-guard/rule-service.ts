import { prisma } from '../../database/prisma.js';
import { env } from '../../shared/env.js';
import { localDayAndMinute } from '../../shared/time.js';
import { pickActiveSchedule, type ScheduleOverride } from './schedule-service.js';

export type RuleValues = {
    windowSeconds: number;
    allowedLeaveCount: number;
    cooldownSeconds: number;
    countChannelMoves: boolean;
    enabled: boolean;
};

export type ProgressiveValues = {
    progressiveEnabled: boolean;
    progressiveSteps: number[];
    escalationResetSeconds: number;
};

export type ResolvedRule = RuleValues &
    ProgressiveValues & {
        /** `database` = มีแถว VoiceRule, `default` = ใช้ค่า default จาก env */
        source: 'database' | 'default';
        guildId: string;
        channelId: string;
        /** version ของกฎที่ใช้ตัดสิน — เก็บลง cooldown เพื่ออธิบายย้อนหลัง (AC-AI-02) */
        version: number;
        /** ช่วงเวลาที่ทับค่าอยู่ตอนนี้ — null เมื่อใช้ค่าปกติ (Phase 4B item 4) */
        appliedSchedule: { id: string; note: string | null } | null;
    };

export function defaultRuleValues(): RuleValues & ProgressiveValues {
    return {
        windowSeconds: env.VOICE_GUARD_DEFAULT_WINDOW_SECONDS,
        allowedLeaveCount: env.VOICE_GUARD_DEFAULT_ALLOWED_LEAVE_COUNT,
        cooldownSeconds: env.VOICE_GUARD_DEFAULT_COOLDOWN_SECONDS,
        countChannelMoves: env.VOICE_GUARD_DEFAULT_COUNT_CHANNEL_MOVES,
        enabled: env.VOICE_GUARD_DEFAULT_ENABLED,
        progressiveEnabled: env.VOICE_GUARD_PROGRESSIVE_ENABLED,
        progressiveSteps: env.VOICE_GUARD_PROGRESSIVE_STEPS,
        escalationResetSeconds: env.VOICE_GUARD_ESCALATION_RESET_SECONDS,
    };
}

/**
 * BR-02 + Phase 4B item 4 — ค่ากฎที่มีผลจริงตอนนี้
 *
 * ลำดับการทับค่า: env default → VoiceRule ของ channel → ScheduledRule ที่ตรงเวลา
 *
 * ดึงทั้ง 3 แหล่งขนานกันเพราะการหา schedule ที่ตรงต้องใช้ timezone จาก settings
 * ซึ่งอ่านทีหลังไม่ได้ถ้าไม่อยากเสีย round-trip เพิ่ม — จึงโหลด schedule ทั้งหมด
 * ของ channel มาก่อนแล้วกรองใน memory (ปกติมีไม่กี่แถวต่อห้อง)
 */
export async function resolveRule(
    guildId: string,
    channelId: string,
    now = new Date(),
): Promise<ResolvedRule> {
    const [rule, settings, schedules] = await Promise.all([
        prisma.voiceRule.findUnique({ where: { guildId_channelId: { guildId, channelId } } }),
        prisma.guildSettings.findUnique({ where: { guildId }, select: { timezone: true } }),
        prisma.scheduledRule.findMany({ where: { guildId, channelId, enabled: true } }),
    ]);

    const base: ResolvedRule = rule
        ? {
                source: 'database',
                guildId,
                channelId,
                version: rule.version,
                windowSeconds: rule.windowSeconds,
                allowedLeaveCount: rule.allowedLeaveCount,
                cooldownSeconds: rule.cooldownSeconds,
                countChannelMoves: rule.countChannelMoves,
                enabled: rule.enabled,
                progressiveEnabled: rule.progressiveEnabled,
                progressiveSteps: rule.progressiveSteps,
                escalationResetSeconds: rule.escalationResetSeconds,
                appliedSchedule: null,
            }
        : {
                source: 'default',
                guildId,
                channelId,
                version: 0,
                appliedSchedule: null,
                ...defaultRuleValues(),
            };

    if (schedules.length === 0) return base;

    const timezone = settings?.timezone ?? 'Asia/Bangkok';
    const active = pickActiveSchedule(schedules as ScheduleOverride[], localDayAndMinute(now, timezone));
    if (!active) return base;

    return {
        ...base,
        windowSeconds: active.windowSeconds ?? base.windowSeconds,
        allowedLeaveCount: active.allowedLeaveCount ?? base.allowedLeaveCount,
        cooldownSeconds: active.cooldownSeconds ?? base.cooldownSeconds,
        appliedSchedule: { id: active.id, note: active.note },
    };
}

export async function listRules(guildId: string) {
    return prisma.voiceRule.findMany({ where: { guildId }, orderBy: { channelId: 'asc' } });
}

/**
 * Phase 3 item 4 + item 9 — แก้กฎพร้อมเก็บ Rule Change History
 *
 * บันทึก before/after ทุกครั้งและเพิ่ม `version` เพื่อให้ cooldown ที่เกิดหลังจากนี้
 * อ้างอิงได้ว่าใช้กฎรุ่นไหนตัดสิน
 */
export async function upsertRule(input: {
    guildId: string;
    channelId: string;
    actorUserId: string;
    values: Partial<RuleValues & ProgressiveValues>;
}) {
    const existing = await prisma.voiceRule.findUnique({
        where: { guildId_channelId: { guildId: input.guildId, channelId: input.channelId } },
    });

    const snapshot = (row: NonNullable<typeof existing>) => ({
        windowSeconds: row.windowSeconds,
        allowedLeaveCount: row.allowedLeaveCount,
        cooldownSeconds: row.cooldownSeconds,
        countChannelMoves: row.countChannelMoves,
        enabled: row.enabled,
        progressiveEnabled: row.progressiveEnabled,
        progressiveSteps: row.progressiveSteps,
        escalationResetSeconds: row.escalationResetSeconds,
        version: row.version,
    });

    const before = existing ? snapshot(existing) : null;

    const merged = {
        ...(existing
            ? {
                    windowSeconds: existing.windowSeconds,
                    allowedLeaveCount: existing.allowedLeaveCount,
                    cooldownSeconds: existing.cooldownSeconds,
                    countChannelMoves: existing.countChannelMoves,
                    enabled: existing.enabled,
                    progressiveEnabled: existing.progressiveEnabled,
                    progressiveSteps: existing.progressiveSteps,
                    escalationResetSeconds: existing.escalationResetSeconds,
                }
            : defaultRuleValues()),
        ...input.values,
    };

    const saved = await prisma.voiceRule.upsert({
        where: { guildId_channelId: { guildId: input.guildId, channelId: input.channelId } },
        create: { guildId: input.guildId, channelId: input.channelId, ...merged, version: 1 },
        update: { ...merged, version: { increment: 1 } },
    });

    await prisma.ruleChangeHistory.create({
        data: {
            guildId: input.guildId,
            channelId: input.channelId,
            actorUserId: input.actorUserId,
            before: before ?? undefined,
            after: snapshot(saved),
        },
    });

    return saved;
}

export async function listRuleHistory(guildId: string, channelId?: string, limit = 100) {
    return prisma.ruleChangeHistory.findMany({
        where: { guildId, ...(channelId ? { channelId } : {}) },
        orderBy: { createdAt: 'desc' },
        take: limit,
    });
}
