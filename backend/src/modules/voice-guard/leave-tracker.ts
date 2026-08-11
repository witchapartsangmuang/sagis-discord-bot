import { prisma } from '../../database/prisma.js';

export type LeaveKey = {
  guildId: string;
  channelId: string;
  userId: string;
};

export type LeaveIgnoreReason =
  | 'DUPLICATE_EVENT'
  | 'GRACE_PERIOD_REJOIN'
  | 'MODERATOR_MOVE'
  | 'MODERATOR_DISCONNECT';

/** FR-BOT-03 — บันทึกเวลาออกแยกตาม guild/channel/user แล้วคืน id ไว้อ้างอิงต่อ */
export async function recordLeaveEvent(
  input: LeaveKey & { wasMove: boolean; leftAt: Date; ignoredReason?: LeaveIgnoreReason },
): Promise<string> {
  const created = await prisma.voiceLeaveEvent.create({
    data: {
      guildId: input.guildId,
      channelId: input.channelId,
      userId: input.userId,
      wasMove: input.wasMove,
      leftAt: input.leftAt,
      // Phase 2 — event ที่ถูกตัดออกยังต้องเก็บไว้เป็นหลักฐาน แค่ไม่นับ
      ignoredAt: input.ignoredReason ? new Date() : null,
      ignoredReason: input.ignoredReason ?? null,
    },
    select: { id: true },
  });

  return created.id;
}

export async function markLeaveIgnored(
  eventId: string,
  reason: LeaveIgnoreReason,
): Promise<void> {
  await prisma.voiceLeaveEvent.updateMany({
    where: { id: eventId, ignoredAt: null },
    data: { ignoredAt: new Date(), ignoredReason: reason },
  });
}

/**
 * BR-06 — จุดเริ่มของ sliding window
 *
 * ปกติคือ `now - windowSeconds` แต่ถ้าเคยถูกระงับหลังจากเวลานั้น ให้ยกจุดเริ่ม
 * มาที่ `lockedAt` ของครั้งล่าสุด เพื่อไม่ให้ประวัติที่เคยทำให้ถูกระงับแล้ว
 * ถูกนับซ้ำและระงับทันทีในรอบใหม่
 */
export async function resolveWindowStart(
  input: LeaveKey & { windowSeconds: number; now: Date },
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
 * FR-BOT-04 — นับเหตุการณ์ในหน้าต่างเวลา
 *
 * `ignoredAt: null` ตัด event ที่เป็น duplicate, network reconnect หรือ
 * การถูก moderator ย้าย ออกจากการนับตามเป้าหมายความยุติธรรมของ Phase 2
 */
export async function countLeavesSince(input: LeaveKey & { since: Date }): Promise<number> {
  return prisma.voiceLeaveEvent.count({
    where: {
      guildId: input.guildId,
      channelId: input.channelId,
      userId: input.userId,
      leftAt: { gte: input.since },
      ignoredAt: null,
    },
  });
}

/** ใช้แสดงหลักฐานใน Dashboard และ Explain Lock */
export async function listLeavesSince(
  input: LeaveKey & { since: Date; includeIgnored?: boolean },
) {
  return prisma.voiceLeaveEvent.findMany({
    where: {
      guildId: input.guildId,
      channelId: input.channelId,
      userId: input.userId,
      leftAt: { gte: input.since },
      ...(input.includeIgnored ? {} : { ignoredAt: null }),
    },
    orderBy: { leftAt: 'asc' },
  });
}
