-- Prompt History — เก็บข้อความ prompt/คำตอบในตารางแยก (DEC-AI-04 opt-in)
--
-- ต้อง idempotent เสมอ เพราะ 0_init เป็น baseline ที่แทน schema ทั้งก้อน
-- ไม่ผูก foreign key ที่ระดับ DB เพราะ ADD CONSTRAINT IF NOT EXISTS ไม่มีใน Postgres

ALTER TABLE "AIRequestLog" ADD COLUMN IF NOT EXISTS "provider" TEXT;

ALTER TABLE "GuildSettings" ADD COLUMN IF NOT EXISTS "aiStorePrompts" BOOLEAN;
ALTER TABLE "GuildSettings" ALTER COLUMN "aiStorePrompts" SET DEFAULT false;
UPDATE "GuildSettings" SET "aiStorePrompts" = false WHERE "aiStorePrompts" IS NULL;
ALTER TABLE "GuildSettings" ALTER COLUMN "aiStorePrompts" SET NOT NULL;

CREATE TABLE IF NOT EXISTS "AIPromptTranscript" (
    "id" TEXT NOT NULL,
    "requestLogId" TEXT NOT NULL,
    "guildId" TEXT NOT NULL,
    "actorUserId" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "answer" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "AIPromptTranscript_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX IF NOT EXISTS "AIPromptTranscript_requestLogId_key" ON "AIPromptTranscript"("requestLogId");
CREATE INDEX IF NOT EXISTS "AIPromptTranscript_guildId_createdAt_idx" ON "AIPromptTranscript"("guildId", "createdAt");
CREATE INDEX IF NOT EXISTS "AIPromptTranscript_guildId_actorUserId_createdAt_idx" ON "AIPromptTranscript"("guildId", "actorUserId", "createdAt");
CREATE INDEX IF NOT EXISTS "AIPromptTranscript_createdAt_idx" ON "AIPromptTranscript"("createdAt");
