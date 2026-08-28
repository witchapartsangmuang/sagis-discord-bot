-- Phase 4C — Temporary voice channel, AFK auto move, Voice session tracking
-- และช่อง mod-log ของกลุ่ม Operations
--
-- เขียนแบบ idempotent ทุกคำสั่งตามกฎบังคับ 3 ของ AGENTS.md เพราะบน DB เปล่า
-- baseline `0_init` จะรันก่อนแล้ว patch นี้จะรันทับ

-- bot เป็นผู้ย้ายเอง (auto move ไปห้อง AFK) ต้องไม่ถูกนับเป็นการออกของสมาชิก
ALTER TYPE "LeaveIgnoreReason" ADD VALUE IF NOT EXISTS 'SYSTEM_MOVE';

ALTER TABLE "GuildSettings" ADD COLUMN IF NOT EXISTS "tempVoiceHubChannelId" TEXT;
ALTER TABLE "GuildSettings" ADD COLUMN IF NOT EXISTS "tempVoiceCategoryId" TEXT;
ALTER TABLE "GuildSettings" ADD COLUMN IF NOT EXISTS "tempVoiceNameTemplate" TEXT NOT NULL DEFAULT '🔊 {user}';
ALTER TABLE "GuildSettings" ADD COLUMN IF NOT EXISTS "tempVoiceUserLimit" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "GuildSettings" ADD COLUMN IF NOT EXISTS "afkAutoMoveEnabled" BOOLEAN NOT NULL DEFAULT false;
ALTER TABLE "GuildSettings" ADD COLUMN IF NOT EXISTS "afkChannelId" TEXT;
ALTER TABLE "GuildSettings" ADD COLUMN IF NOT EXISTS "afkTimeoutSeconds" INTEGER NOT NULL DEFAULT 900;
ALTER TABLE "GuildSettings" ADD COLUMN IF NOT EXISTS "sessionTrackingEnabled" BOOLEAN NOT NULL DEFAULT true;
ALTER TABLE "GuildSettings" ADD COLUMN IF NOT EXISTS "sessionRetentionDays" INTEGER NOT NULL DEFAULT 90;
ALTER TABLE "GuildSettings" ADD COLUMN IF NOT EXISTS "modLogChannelId" TEXT;

CREATE TABLE IF NOT EXISTS "TempVoiceChannel" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "ownerUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "TempVoiceChannel_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "TempVoiceChannel_channelId_key" ON "TempVoiceChannel"("channelId");
CREATE INDEX IF NOT EXISTS "TempVoiceChannel_guildId_idx" ON "TempVoiceChannel"("guildId");

CREATE TABLE IF NOT EXISTS "VoiceSession" (
    "id" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "channelId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "joinedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "leftAt" TIMESTAMP(3),
    "durationSeconds" INTEGER,

    CONSTRAINT "VoiceSession_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "VoiceSession_guildId_joinedAt_idx" ON "VoiceSession"("guildId", "joinedAt");
CREATE INDEX IF NOT EXISTS "VoiceSession_guildId_userId_joinedAt_idx" ON "VoiceSession"("guildId", "userId", "joinedAt");
CREATE INDEX IF NOT EXISTS "VoiceSession_guildId_userId_leftAt_idx" ON "VoiceSession"("guildId", "userId", "leftAt");
CREATE INDEX IF NOT EXISTS "VoiceSession_joinedAt_idx" ON "VoiceSession"("joinedAt");
