-- CreateSchema
CREATE SCHEMA IF NOT EXISTS "public";

-- CreateEnum
CREATE TYPE "ConnectState" AS ENUM ('ALLOW', 'DENY', 'INHERIT');

-- CreateEnum
CREATE TYPE "CooldownStatus" AS ENUM ('ACTIVE', 'EXPIRED', 'MANUALLY_RELEASED', 'FAILED');

-- CreateEnum
CREATE TYPE "AuditResult" AS ENUM ('SUCCESS', 'FAILED');

-- CreateEnum
CREATE TYPE "ExemptionKind" AS ENUM ('USER', 'ROLE');

-- CreateEnum
CREATE TYPE "LeaveIgnoreReason" AS ENUM ('DUPLICATE_EVENT', 'GRACE_PERIOD_REJOIN', 'MODERATOR_MOVE', 'MODERATOR_DISCONNECT');

-- CreateEnum
CREATE TYPE "WarningDelivery" AS ENUM ('DIRECT_MESSAGE', 'NOTIFICATION_CHANNEL', 'NOT_DELIVERED');

-- CreateEnum
CREATE TYPE "AlertSeverity" AS ENUM ('INFO', 'WARNING', 'CRITICAL');

-- CreateEnum
CREATE TYPE "AppealStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "BotGuildStatus" AS ENUM ('ACTIVE', 'UNAVAILABLE', 'LEFT');

-- CreateTable
CREATE TABLE "BotGuild" (
        "guildId" TEXT NOT NULL,
        "name" TEXT NOT NULL,
        "iconHash" TEXT,
        "ownerId" TEXT,
        "status" "BotGuildStatus" NOT NULL DEFAULT 'ACTIVE',
        "installedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "lastSeenAt" TIMESTAMP(3),
        "leftAt" TIMESTAMP(3),
        "updatedAt" TIMESTAMP(3) NOT NULL,

        CONSTRAINT "BotGuild_pkey" PRIMARY KEY ("guildId")
);

-- CreateTable
CREATE TABLE "VoiceRule" (
        "id" TEXT NOT NULL,
        "guildId" TEXT NOT NULL,
        "channelId" TEXT NOT NULL,
        "windowSeconds" INTEGER NOT NULL DEFAULT 600,
        "allowedLeaveCount" INTEGER NOT NULL DEFAULT 3,
        "cooldownSeconds" INTEGER NOT NULL DEFAULT 600,
        "countChannelMoves" BOOLEAN NOT NULL DEFAULT true,
        "enabled" BOOLEAN NOT NULL DEFAULT true,
        "version" INTEGER NOT NULL DEFAULT 1,
        "progressiveEnabled" BOOLEAN NOT NULL DEFAULT false,
        "progressiveSteps" INTEGER[] DEFAULT ARRAY[300, 600, 1800]::INTEGER[],
        "escalationResetSeconds" INTEGER NOT NULL DEFAULT 86400,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL,

        CONSTRAINT "VoiceRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ScheduledRule" (
        "id" TEXT NOT NULL,
        "guildId" TEXT NOT NULL,
        "channelId" TEXT NOT NULL,
        "dayOfWeek" INTEGER NOT NULL,
        "startMinute" INTEGER NOT NULL,
        "endMinute" INTEGER NOT NULL,
        "windowSeconds" INTEGER,
        "allowedLeaveCount" INTEGER,
        "cooldownSeconds" INTEGER,
        "enabled" BOOLEAN NOT NULL DEFAULT true,
        "priority" INTEGER NOT NULL DEFAULT 0,
        "note" TEXT,
        "createdBy" TEXT,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL,

        CONSTRAINT "ScheduledRule_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VoiceLeaveEvent" (
        "id" TEXT NOT NULL,
        "guildId" TEXT NOT NULL,
        "channelId" TEXT NOT NULL,
        "userId" TEXT NOT NULL,
        "wasMove" BOOLEAN NOT NULL DEFAULT false,
        "leftAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "ignoredAt" TIMESTAMP(3),
        "ignoredReason" "LeaveIgnoreReason",

        CONSTRAINT "VoiceLeaveEvent_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VoiceCooldown" (
        "id" TEXT NOT NULL,
        "guildId" TEXT NOT NULL,
        "channelId" TEXT NOT NULL,
        "userId" TEXT NOT NULL,
        "lockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "expiresAt" TIMESTAMP(3) NOT NULL,
        "status" "CooldownStatus" NOT NULL DEFAULT 'ACTIVE',
        "originalConnectState" "ConnectState" NOT NULL,
        "releasedAt" TIMESTAMP(3),
        "releasedBy" TEXT,
        "releaseReason" TEXT,
        "failureReason" TEXT,
        "triggerLeaveCount" INTEGER NOT NULL,
        "ruleVersion" INTEGER NOT NULL DEFAULT 1,
        "escalationLevel" INTEGER NOT NULL DEFAULT 1,
        "unlockAttempts" INTEGER NOT NULL DEFAULT 0,
        "nextRetryAt" TIMESTAMP(3),
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL,
        "activeKey" TEXT,

        CONSTRAINT "VoiceCooldown_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AuditLog" (
        "id" TEXT NOT NULL,
        "guildId" TEXT NOT NULL,
        "channelId" TEXT,
        "targetUserId" TEXT,
        "actorUserId" TEXT,
        "action" TEXT NOT NULL,
        "result" "AuditResult" NOT NULL,
        "detail" TEXT,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

        CONSTRAINT "AuditLog_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GuildExemption" (
        "id" TEXT NOT NULL,
        "guildId" TEXT NOT NULL,
        "kind" "ExemptionKind" NOT NULL,
        "targetId" TEXT NOT NULL,
        "note" TEXT,
        "createdBy" TEXT,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

        CONSTRAINT "GuildExemption_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "GuildSettings" (
        "guildId" TEXT NOT NULL,
        "notificationChannelId" TEXT,
        "timezone" TEXT NOT NULL DEFAULT 'Asia/Bangkok',
        "warningEnabled" BOOLEAN NOT NULL DEFAULT true,
        "dmNotificationsEnabled" BOOLEAN NOT NULL DEFAULT true,
        "leaveEventRetentionDays" INTEGER NOT NULL DEFAULT 60,
        "aiPromptChannelId" TEXT,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL,

        CONSTRAINT "GuildSettings_pkey" PRIMARY KEY ("guildId")
);

-- CreateTable
CREATE TABLE "VoiceWarning" (
        "id" TEXT NOT NULL,
        "guildId" TEXT NOT NULL,
        "channelId" TEXT NOT NULL,
        "userId" TEXT NOT NULL,
        "leaveCount" INTEGER NOT NULL,
        "threshold" INTEGER NOT NULL,
        "delivery" "WarningDelivery" NOT NULL,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

        CONSTRAINT "VoiceWarning_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "SystemAlert" (
        "id" TEXT NOT NULL,
        "guildId" TEXT,
        "channelId" TEXT,
        "kind" TEXT NOT NULL,
        "severity" "AlertSeverity" NOT NULL,
        "message" TEXT NOT NULL,
        "detail" TEXT,
        "resolvedAt" TIMESTAMP(3),
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

        CONSTRAINT "SystemAlert_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "AdminSession" (
        "id" TEXT NOT NULL,
        "discordUserId" TEXT NOT NULL,
        "username" TEXT NOT NULL,
        "globalName" TEXT,
        "avatarHash" TEXT,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "expiresAt" TIMESTAMP(3) NOT NULL,
        "revokedAt" TIMESTAMP(3),

        CONSTRAINT "AdminSession_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "VoiceAppeal" (
        "id" TEXT NOT NULL,
        "guildId" TEXT NOT NULL,
        "channelId" TEXT NOT NULL,
        "userId" TEXT NOT NULL,
        "cooldownId" TEXT,
        "reason" TEXT NOT NULL,
        "status" "AppealStatus" NOT NULL DEFAULT 'PENDING',
        "reviewedBy" TEXT,
        "reviewNote" TEXT,
        "reviewedAt" TIMESTAMP(3),
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
        "updatedAt" TIMESTAMP(3) NOT NULL,
        "pendingKey" TEXT,

        CONSTRAINT "VoiceAppeal_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "RuleChangeHistory" (
        "id" TEXT NOT NULL,
        "guildId" TEXT NOT NULL,
        "channelId" TEXT NOT NULL,
        "actorUserId" TEXT NOT NULL,
        "before" JSONB,
        "after" JSONB NOT NULL,
        "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

        CONSTRAINT "RuleChangeHistory_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "BotGuild_status_idx" ON "BotGuild"("status");

-- CreateIndex
CREATE INDEX "BotGuild_status_lastSeenAt_idx" ON "BotGuild"("status", "lastSeenAt");

-- CreateIndex
CREATE INDEX "VoiceRule_guildId_idx" ON "VoiceRule"("guildId");

-- CreateIndex
CREATE UNIQUE INDEX "VoiceRule_guildId_channelId_key" ON "VoiceRule"("guildId", "channelId");

-- CreateIndex
CREATE INDEX "ScheduledRule_guildId_channelId_dayOfWeek_idx" ON "ScheduledRule"("guildId", "channelId", "dayOfWeek");

-- CreateIndex
CREATE INDEX "VoiceLeaveEvent_guildId_channelId_userId_leftAt_idx" ON "VoiceLeaveEvent"("guildId", "channelId", "userId", "leftAt");

-- CreateIndex
CREATE INDEX "VoiceLeaveEvent_leftAt_idx" ON "VoiceLeaveEvent"("leftAt");

-- CreateIndex
CREATE UNIQUE INDEX "VoiceCooldown_activeKey_key" ON "VoiceCooldown"("activeKey");

-- CreateIndex
CREATE INDEX "VoiceCooldown_status_expiresAt_idx" ON "VoiceCooldown"("status", "expiresAt");

-- CreateIndex
CREATE INDEX "VoiceCooldown_status_nextRetryAt_idx" ON "VoiceCooldown"("status", "nextRetryAt");

-- CreateIndex
CREATE INDEX "VoiceCooldown_guildId_channelId_userId_lockedAt_idx" ON "VoiceCooldown"("guildId", "channelId", "userId", "lockedAt");

-- CreateIndex
CREATE INDEX "VoiceCooldown_guildId_status_idx" ON "VoiceCooldown"("guildId", "status");

-- CreateIndex
CREATE INDEX "AuditLog_guildId_createdAt_idx" ON "AuditLog"("guildId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_guildId_targetUserId_createdAt_idx" ON "AuditLog"("guildId", "targetUserId", "createdAt");

-- CreateIndex
CREATE INDEX "AuditLog_guildId_action_createdAt_idx" ON "AuditLog"("guildId", "action", "createdAt");

-- CreateIndex
CREATE INDEX "GuildExemption_guildId_idx" ON "GuildExemption"("guildId");

-- CreateIndex
CREATE UNIQUE INDEX "GuildExemption_guildId_kind_targetId_key" ON "GuildExemption"("guildId", "kind", "targetId");

-- CreateIndex
CREATE INDEX "VoiceWarning_guildId_channelId_userId_createdAt_idx" ON "VoiceWarning"("guildId", "channelId", "userId", "createdAt");

-- CreateIndex
CREATE INDEX "SystemAlert_resolvedAt_createdAt_idx" ON "SystemAlert"("resolvedAt", "createdAt");

-- CreateIndex
CREATE INDEX "SystemAlert_guildId_kind_createdAt_idx" ON "SystemAlert"("guildId", "kind", "createdAt");

-- CreateIndex
CREATE INDEX "AdminSession_discordUserId_idx" ON "AdminSession"("discordUserId");

-- CreateIndex
CREATE INDEX "AdminSession_expiresAt_idx" ON "AdminSession"("expiresAt");

-- CreateIndex
CREATE UNIQUE INDEX "VoiceAppeal_pendingKey_key" ON "VoiceAppeal"("pendingKey");

-- CreateIndex
CREATE INDEX "VoiceAppeal_guildId_status_createdAt_idx" ON "VoiceAppeal"("guildId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "VoiceAppeal_guildId_userId_createdAt_idx" ON "VoiceAppeal"("guildId", "userId", "createdAt");

-- CreateIndex
CREATE INDEX "RuleChangeHistory_guildId_createdAt_idx" ON "RuleChangeHistory"("guildId", "createdAt");

-- CreateIndex
CREATE INDEX "RuleChangeHistory_guildId_channelId_createdAt_idx" ON "RuleChangeHistory"("guildId", "channelId", "createdAt");

