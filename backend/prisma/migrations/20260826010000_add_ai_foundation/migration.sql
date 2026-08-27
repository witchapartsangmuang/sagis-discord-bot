-- Phase 5 — AI Foundation
-- เขียนมือแบบ idempotent ตามกฎบังคับ 3 ใน AGENTS.md

DO $$
BEGIN
    CREATE TYPE "AiRequestStatus" AS ENUM (
        'SUCCESS', 'SCHEMA_REJECTED', 'RATE_LIMITED', 'BUDGET_EXCEEDED',
        'UPSTREAM_ERROR', 'TIMEOUT', 'BLOCKED_BY_MODERATION'
    );
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

-- FR-AI-14 / DEC-AI-02 / NFR-AI-03 / §11 Privacy
ALTER TABLE "GuildSettings"
    ADD COLUMN IF NOT EXISTS "aiEnabled" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN IF NOT EXISTS "aiAllowedRoleIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    ADD COLUMN IF NOT EXISTS "aiMonthlyRequestLimit" INTEGER,
    ADD COLUMN IF NOT EXISTS "aiLogRetentionDays" INTEGER NOT NULL DEFAULT 30;

-- FR-AI-12
CREATE TABLE IF NOT EXISTS "AIRequestLog" (
    "id"                            TEXT NOT NULL,
    "guildId"                 TEXT NOT NULL,
    "actorUserId"         TEXT NOT NULL,
    "feature"                 TEXT NOT NULL,
    "promptVersion"     TEXT NOT NULL,
    "schemaVersion"     TEXT NOT NULL,
    "model"                     TEXT NOT NULL,
    "latencyMs"             INTEGER NOT NULL,
    "inputTokens"         INTEGER NOT NULL DEFAULT 0,
    "outputTokens"        INTEGER NOT NULL DEFAULT 0,
    "costMicroUsd"        INTEGER NOT NULL DEFAULT 0,
    "status"                    "AiRequestStatus" NOT NULL,
    "sourceRecordIds" TEXT[] NOT NULL DEFAULT ARRAY[]::TEXT[],
    "errorCode"             TEXT,
    "createdAt"             TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AIRequestLog_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "AIRequestLog_guildId_createdAt_idx"
    ON "AIRequestLog"("guildId", "createdAt");
CREATE INDEX IF NOT EXISTS "AIRequestLog_guildId_actorUserId_createdAt_idx"
    ON "AIRequestLog"("guildId", "actorUserId", "createdAt");
CREATE INDEX IF NOT EXISTS "AIRequestLog_createdAt_idx"
    ON "AIRequestLog"("createdAt");

-- FR-AI-13
CREATE TABLE IF NOT EXISTS "AIFeedback" (
    "id"                    TEXT NOT NULL,
    "requestId"     TEXT NOT NULL,
    "guildId"         TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "helpful"         BOOLEAN NOT NULL,
    "note"                TEXT,
    "createdAt"     TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AIFeedback_pkey" PRIMARY KEY ("id")
);

CREATE INDEX IF NOT EXISTS "AIFeedback_guildId_createdAt_idx"
    ON "AIFeedback"("guildId", "createdAt");
CREATE INDEX IF NOT EXISTS "AIFeedback_requestId_idx"
    ON "AIFeedback"("requestId");
