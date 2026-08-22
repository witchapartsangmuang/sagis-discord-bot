import type { Client, GuildMember } from 'discord.js';
import { env } from '../../shared/env.js';
import { logger } from '../../shared/logger.js';
import { findActiveCooldown, lockMember } from './cooldown-service.js';
import { resolveEscalation } from './escalation.js';
import { isDuplicateEvent } from './event-dedupe.js';
import { checkExemption } from './exemption-service.js';
import {
  countLeavesSince,
  markLeaveIgnored,
  recordLeaveEvent,
  resolveWindowStart,
} from './leave-tracker.js';
import { detectModeratorAction } from './moderator-action.js';
import { cancelPendingEvaluation, schedulePendingEvaluation } from './pending-evaluation.js';
import { resolveRule, type ResolvedRule } from './rule-service.js';
import { voiceEventKey, type VoiceEvent } from './voice-event.js';
import { sendProgressiveWarning } from './warning-service.js';

const log = logger.child({ component: 'voice-guard' });

/**
 * Deterministic rule engine
 *
 * ไม่มี AI และไม่มีการสุ่มใด ๆ เข้ามาเกี่ยวข้อง — ผลลัพธ์ขึ้นกับข้อมูลใน DB
 * และค่ากฎเท่านั้น เพื่อให้อธิบายย้อนหลังและเขียน regression test ได้
 */
export async function handleVoiceEvent(client: Client, event: VoiceEvent): Promise<void> {
  // Phase 2 item 5 — Discord ส่ง event ซ้ำได้ตอน resume session
  if (isDuplicateEvent(voiceEventKey(event))) {
    log.debug({ type: event.type, userId: event.userId }, 'duplicate event dropped');
    return;
  }

  switch (event.type) {
    // BR-01 — mute/unmute/กล้อง ไม่ใช่การออกจากห้อง
    case 'STATE_CHANGE':
      log.trace({ type: event.type, userId: event.userId }, 'event ignored');
      return;

    // Phase 2 item 6 — กลับเข้าห้องเดิมทันเวลา = ถือว่าเน็ตหลุด ไม่ใช่การออก
    case 'JOIN':
      await handleRejoin(event.guildId, event.channelId, event.userId);
      return;

    case 'LEAVE':
      await onLeave({
        client,
        member: event.member,
        guildId: event.guildId,
        channelId: event.channelId,
        userId: event.userId,
        wasMove: false,
        destinationChannelId: null,
      });
      return;

    // DEC-01 — การย้ายจาก A ไป B นับเป็นการออกจาก A
    case 'MOVE':
      await handleRejoin(event.guildId, event.toChannelId, event.userId);
      await onLeave({
        client,
        member: event.member,
        guildId: event.guildId,
        channelId: event.fromChannelId,
        userId: event.userId,
        wasMove: true,
        destinationChannelId: event.toChannelId,
      });
      return;
  }
}

/** ยกเลิกการตัดสินที่ค้างอยู่ และตัด leave event นั้นออกจากการนับ */
async function handleRejoin(guildId: string, channelId: string, userId: string): Promise<void> {
  const leaveEventId = cancelPendingEvaluation(guildId, channelId, userId);
  if (!leaveEventId) return;

  await markLeaveIgnored(leaveEventId, 'GRACE_PERIOD_REJOIN');

  log.info(
    { guildId, channelId, userId, leaveEventId },
    'rejoined within grace period, leave event not counted',
  );
}

type LeaveInput = {
  client: Client;
  member: GuildMember;
  guildId: string;
  channelId: string;
  userId: string;
  wasMove: boolean;
  destinationChannelId: string | null;
};

async function onLeave(input: LeaveInput): Promise<void> {
  const { guildId, channelId, userId } = input;
  const scope = { guildId, channelId, userId, wasMove: input.wasMove };
  const leftAt = new Date();

  // ทุก round-trip หน่วงเวลาถึงจุดที่ตั้ง Connect = Deny (AC-01)
  // query ที่ไม่ขึ้นต่อกันจึงต้องยิงขนานกัน
  const [rule, exemption, moderatorAction] = await Promise.all([
    resolveRule(guildId, channelId),
    checkExemption(input.member),
    detectModeratorAction(input.member.guild, userId, input.destinationChannelId),
  ]);

  if (!rule.enabled) {
    log.debug({ ...scope, ruleSource: rule.source }, 'rule disabled, skipping');
    return;
  }

  if (input.wasMove && !rule.countChannelMoves) {
    log.debug(scope, 'channel move not counted by rule');
    return;
  }

  if (exemption.exempt) {
    log.debug({ ...scope, reason: exemption.reason }, 'member exempt, skipping');
    return;
  }

  // Phase 2 item 7 — moderator ย้าย/ตัดสมาชิกออก ไม่ใช่ความผิดของสมาชิก
  if (moderatorAction) {
    await recordLeaveEvent({
      guildId,
      channelId,
      userId,
      wasMove: input.wasMove,
      leftAt,
      ignoredReason:
        moderatorAction.kind === 'MOVE' ? 'MODERATOR_MOVE' : 'MODERATOR_DISCONNECT',
    });

    log.info(
      { ...scope, executorId: moderatorAction.executorId, kind: moderatorAction.kind },
      'leave caused by moderator action, not counted',
    );
    return;
  }

  const [leaveEventId, active] = await Promise.all([
    recordLeaveEvent({ guildId, channelId, userId, wasMove: input.wasMove, leftAt }),
    findActiveCooldown(guildId, channelId, userId),
  ]);

  // ยังถูกระงับอยู่ — เก็บประวัติไว้แต่ไม่ประเมินซ้ำ
  if (active) {
    log.debug({ ...scope, cooldownId: active.id }, 'cooldown already active, skipping evaluation');
    return;
  }

  const graceMs = env.LEAVE_GRACE_PERIOD_SECONDS * 1000;

  if (graceMs === 0) {
    await evaluate(input, rule, leftAt);
    return;
  }

  schedulePendingEvaluation({
    guildId,
    channelId,
    userId,
    leaveEventId,
    delayMs: graceMs,
    run: () => evaluate(input, rule, leftAt),
  });

  log.debug({ ...scope, graceMs }, 'evaluation deferred for grace period');
}

/** BR-02 — ตัดสินจากจำนวนครั้งใน sliding window */
async function evaluate(input: LeaveInput, rule: ResolvedRule, leftAt: Date): Promise<void> {
  const { guildId, channelId, userId } = input;
  const scope = { guildId, channelId, userId };

  const since = await resolveWindowStart({
    guildId,
    channelId,
    userId,
    windowSeconds: rule.windowSeconds,
    now: leftAt,
  });

  const leaveCount = await countLeavesSince({ guildId, channelId, userId, since });

  // Phase 2 item 8 — ครบเกณฑ์พอดี คือเหลืออีกครั้งเดียวจะถูกระงับ
  if (leaveCount === rule.allowedLeaveCount) {
    const channelName =
      input.member.guild.channels.cache.get(channelId)?.name ?? `channel ${channelId}`;

    await sendProgressiveWarning({
      member: input.member,
      guildId,
      channelId,
      channelName,
      leaveCount,
      threshold: rule.allowedLeaveCount,
      windowSeconds: rule.windowSeconds,
      cooldownSeconds: rule.cooldownSeconds,
    });
  }

  // BR-02 — recentLeaveCount > allowedLeaveCount
  if (leaveCount <= rule.allowedLeaveCount) {
    log.debug(
      { ...scope, leaveCount, allowedLeaveCount: rule.allowedLeaveCount, windowStart: since },
      'under threshold, no action',
    );
    return;
  }

  // Phase 4B item 5 — ถูกระงับซ้ำในช่วงเวลาสั้น ๆ ได้ cooldown ที่ยาวขึ้นตามขั้น
  const escalation = await resolveEscalation({
    guildId,
    channelId,
    userId,
    rule,
    now: leftAt,
  });

  log.info(
    {
      ...scope,
      leaveCount,
      allowedLeaveCount: rule.allowedLeaveCount,
      ruleSource: rule.source,
      appliedSchedule: rule.appliedSchedule?.id ?? null,
      escalationLevel: escalation.escalationLevel,
      cooldownSeconds: escalation.cooldownSeconds,
    },
    'threshold exceeded, locking member',
  );

  await lockMember({
    client: input.client,
    guildId,
    channelId,
    userId,
    cooldownSeconds: escalation.cooldownSeconds,
    leaveCount,
    ruleVersion: rule.version,
    escalationLevel: escalation.escalationLevel,
    atCeiling: escalation.atCeiling,
    triggeredAt: leftAt,
  });
}
