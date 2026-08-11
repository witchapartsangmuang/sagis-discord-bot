/**
 * Type ของ API response
 *
 * ประกาศแยกจาก backend โดยเจตนาตามข้อกำหนดหัวข้อ 7 — backend เป็นเจ้าของ
 * API contract และในอนาคตจะ generate ไฟล์นี้จาก OpenAPI แทนการเขียนมือ
 */

export type SessionUser = {
  discordUserId: string;
  username: string;
  globalName: string | null;
  avatarUrl: string | null;
};

export type ManageableGuild = {
  id: string;
  name: string;
  icon: string | null;
  isOwner: boolean;
  isAdministrator: boolean;
};

export type RuleValues = {
  windowSeconds: number;
  allowedLeaveCount: number;
  cooldownSeconds: number;
  countChannelMoves: boolean;
  enabled: boolean;
};

export type ChannelRule = RuleValues & {
  source: "database" | "default";
  version: number;
};

export type BotHealth = { ok: boolean; missing: string[] };

export type VoiceChannelRow = {
  channelId: string;
  name: string;
  type: number;
  parentId: string | null;
  botHealth: BotHealth;
  rule: ChannelRule;
};

export type CooldownStatus = "ACTIVE" | "EXPIRED" | "MANUALLY_RELEASED" | "FAILED";

export type Cooldown = {
  id: string;
  guildId: string;
  channelId: string;
  userId: string;
  lockedAt: string;
  expiresAt: string;
  status: CooldownStatus;
  originalConnectState: "ALLOW" | "DENY" | "INHERIT";
  releasedAt: string | null;
  releasedBy: string | null;
  releaseReason: string | null;
  failureReason: string | null;
  triggerLeaveCount: number;
  ruleVersion: number;
  unlockAttempts: number;
  remainingSeconds: number;
};

export type Exemption = {
  id: string;
  guildId: string;
  kind: "USER" | "ROLE";
  targetId: string;
  note: string | null;
  createdBy: string | null;
  createdAt: string;
};

export type GuildRole = {
  id: string;
  name: string;
  color: number;
  managed: boolean;
};

export type AuditEntry = {
  id: string;
  guildId: string;
  channelId: string | null;
  targetUserId: string | null;
  actorUserId: string | null;
  action: string;
  result: "SUCCESS" | "FAILED";
  detail: string | null;
  createdAt: string;
};

export type GuildStats = {
  activeCooldowns: number;
  locks24h: number;
  locks7d: number;
  leaves24h: number;
  ignoredLeaves24h: number;
  unresolvedAlerts: number;
  topChannels: { channelId: string; locks: number }[];
};

export type SystemAlert = {
  id: string;
  kind: string;
  severity: "INFO" | "WARNING" | "CRITICAL";
  message: string;
  detail: string | null;
  channelId: string | null;
  resolvedAt: string | null;
  createdAt: string;
};

export type GuildSettings = {
  guildId: string;
  notificationChannelId: string | null;
  timezone: string;
  warningEnabled: boolean;
  dmNotificationsEnabled: boolean;
  leaveEventRetentionDays: number;
};
