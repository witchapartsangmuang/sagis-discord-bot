import { prisma } from '../../database/prisma.js';
import { env } from '../../shared/env.js';

export type GuildSettingsView = {
  guildId: string;
  notificationChannelId: string | null;
  timezone: string;
  warningEnabled: boolean;
  dmNotificationsEnabled: boolean;
  leaveEventRetentionDays: number;
  /** null = ยังไม่ได้เลือกห้องสำหรับถาม AI */
  aiPromptChannelId: string | null;
  /** FR-AI-14 — flag ระดับ server แยกจาก `AI_ENABLED` ของระบบ */
  aiEnabled: boolean;
  /** DEC-AI-02 — ว่าง = เฉพาะผู้ที่มี Manage Server ขึ้นไป */
  aiAllowedRoleIds: string[];
  /** null = ใช้เพดานของระบบ */
  aiMonthlyRequestLimit: number | null;
  aiLogRetentionDays: number;
};

const DEFAULTS = {
  notificationChannelId: null,
  timezone: 'Asia/Bangkok',
  warningEnabled: true,
  dmNotificationsEnabled: true,
  leaveEventRetentionDays: 60,
  aiPromptChannelId: null,
  aiEnabled: false,
  aiAllowedRoleIds: [] as string[],
  aiMonthlyRequestLimit: null,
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
    aiPromptChannelId: row?.aiPromptChannelId ?? DEFAULTS.aiPromptChannelId,
    aiEnabled: row?.aiEnabled ?? DEFAULTS.aiEnabled,
    aiAllowedRoleIds: row?.aiAllowedRoleIds ?? DEFAULTS.aiAllowedRoleIds,
    aiMonthlyRequestLimit: row?.aiMonthlyRequestLimit ?? DEFAULTS.aiMonthlyRequestLimit,
    // ค่าเริ่มต้นมาจาก env เพื่อให้ผู้ดูแลระบบตั้งนโยบายกลางได้ แล้ว guild ค่อย override
    aiLogRetentionDays: row?.aiLogRetentionDays ?? env.AI_LOG_RETENTION_DAYS,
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
    aiPromptChannelId: row.aiPromptChannelId,
    aiEnabled: row.aiEnabled,
    aiAllowedRoleIds: row.aiAllowedRoleIds,
    aiMonthlyRequestLimit: row.aiMonthlyRequestLimit,
    aiLogRetentionDays: row.aiLogRetentionDays,
  };
}

/** DEC-05 — รายการ guild ที่มีการตั้ง retention เอง ใช้ในงานลบข้อมูลเก่า */
export async function listRetentionPolicies(): Promise<
  { guildId: string; leaveEventRetentionDays: number; aiLogRetentionDays: number }[]
> {
  return prisma.guildSettings.findMany({
    select: { guildId: true, leaveEventRetentionDays: true, aiLogRetentionDays: true },
  });
}

export const DEFAULT_RETENTION_DAYS = DEFAULTS.leaveEventRetentionDays;
