import { prisma } from '../../database/prisma.js';
import { env } from '../../shared/env.js';

export type RuleValues = {
  windowSeconds: number;
  allowedLeaveCount: number;
  cooldownSeconds: number;
  countChannelMoves: boolean;
  enabled: boolean;
};

export type ResolvedRule = RuleValues & {
  /** `database` = มีแถว VoiceRule, `default` = ใช้ค่า default จาก env */
  source: 'database' | 'default';
  guildId: string;
  channelId: string;
  /** version ของกฎที่ใช้ตัดสิน — เก็บลง cooldown เพื่ออธิบายย้อนหลัง (AC-AI-02) */
  version: number;
};

export function defaultRuleValues(): RuleValues {
  return {
    windowSeconds: env.VOICE_GUARD_DEFAULT_WINDOW_SECONDS,
    allowedLeaveCount: env.VOICE_GUARD_DEFAULT_ALLOWED_LEAVE_COUNT,
    cooldownSeconds: env.VOICE_GUARD_DEFAULT_COOLDOWN_SECONDS,
    countChannelMoves: env.VOICE_GUARD_DEFAULT_COUNT_CHANNEL_MOVES,
    enabled: env.VOICE_GUARD_DEFAULT_ENABLED,
  };
}

/**
 * BR-02 — ค่ากฎของ channel
 *
 * fallback ไปที่ค่า default จาก env เมื่อ channel ยังไม่มีแถวใน DB
 * ทำให้ bot บังคับใช้กฎได้ทันทีก่อนที่ผู้ดูแลจะเข้ามาตั้งค่าใน Dashboard
 * `version` ของ default คือ 0 เพื่อแยกจากกฎที่ถูกตั้งไว้จริง
 */
export async function resolveRule(guildId: string, channelId: string): Promise<ResolvedRule> {
  const rule = await prisma.voiceRule.findUnique({
    where: { guildId_channelId: { guildId, channelId } },
  });

  if (rule) {
    return {
      source: 'database',
      guildId,
      channelId,
      version: rule.version,
      windowSeconds: rule.windowSeconds,
      allowedLeaveCount: rule.allowedLeaveCount,
      cooldownSeconds: rule.cooldownSeconds,
      countChannelMoves: rule.countChannelMoves,
      enabled: rule.enabled,
    };
  }

  return { source: 'default', guildId, channelId, version: 0, ...defaultRuleValues() };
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
  values: Partial<RuleValues>;
}) {
  const existing = await prisma.voiceRule.findUnique({
    where: { guildId_channelId: { guildId: input.guildId, channelId: input.channelId } },
  });

  const before = existing
    ? {
        windowSeconds: existing.windowSeconds,
        allowedLeaveCount: existing.allowedLeaveCount,
        cooldownSeconds: existing.cooldownSeconds,
        countChannelMoves: existing.countChannelMoves,
        enabled: existing.enabled,
        version: existing.version,
      }
    : null;

  const merged: RuleValues = {
    ...(existing
      ? {
          windowSeconds: existing.windowSeconds,
          allowedLeaveCount: existing.allowedLeaveCount,
          cooldownSeconds: existing.cooldownSeconds,
          countChannelMoves: existing.countChannelMoves,
          enabled: existing.enabled,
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
      after: {
        windowSeconds: saved.windowSeconds,
        allowedLeaveCount: saved.allowedLeaveCount,
        cooldownSeconds: saved.cooldownSeconds,
        countChannelMoves: saved.countChannelMoves,
        enabled: saved.enabled,
        version: saved.version,
      },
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
