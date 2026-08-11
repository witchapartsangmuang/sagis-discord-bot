import { prisma } from '../../database/prisma.js';

export type GuildSettingsView = {
  guildId: string;
  notificationChannelId: string | null;
  timezone: string;
  warningEnabled: boolean;
  dmNotificationsEnabled: boolean;
  leaveEventRetentionDays: number;
};

const DEFAULTS = {
  notificationChannelId: null,
  timezone: 'Asia/Bangkok',
  warningEnabled: true,
  dmNotificationsEnabled: true,
  leaveEventRetentionDays: 60,
} as const;

/** คืนค่า default เมื่อ guild ยังไม่เคยตั้งค่า โดยไม่เขียนแถวเปล่าลง DB */
export async function getGuildSettings(guildId: string): Promise<GuildSettingsView> {
  const row = await prisma.guildSettings.findUnique({ where: { guildId } });

  return {
    guildId,
    notificationChannelId: row?.notificationChannelId ?? DEFAULTS.notificationChannelId,
    timezone: row?.timezone ?? DEFAULTS.timezone,
    warningEnabled: row?.warningEnabled ?? DEFAULTS.warningEnabled,
    dmNotificationsEnabled: row?.dmNotificationsEnabled ?? DEFAULTS.dmNotificationsEnabled,
    leaveEventRetentionDays: row?.leaveEventRetentionDays ?? DEFAULTS.leaveEventRetentionDays,
  };
}

export async function upsertGuildSettings(
  guildId: string,
  patch: Partial<Omit<GuildSettingsView, 'guildId'>>,
): Promise<GuildSettingsView> {
  const row = await prisma.guildSettings.upsert({
    where: { guildId },
    create: { guildId, ...patch },
    update: patch,
  });

  return {
    guildId: row.guildId,
    notificationChannelId: row.notificationChannelId,
    timezone: row.timezone,
    warningEnabled: row.warningEnabled,
    dmNotificationsEnabled: row.dmNotificationsEnabled,
    leaveEventRetentionDays: row.leaveEventRetentionDays,
  };
}

/** DEC-05 — รายการ guild ที่มีการตั้ง retention เอง ใช้ในงานลบข้อมูลเก่า */
export async function listRetentionPolicies(): Promise<
  { guildId: string; leaveEventRetentionDays: number }[]
> {
  return prisma.guildSettings.findMany({
    select: { guildId: true, leaveEventRetentionDays: true },
  });
}

export const DEFAULT_RETENTION_DAYS = DEFAULTS.leaveEventRetentionDays;
