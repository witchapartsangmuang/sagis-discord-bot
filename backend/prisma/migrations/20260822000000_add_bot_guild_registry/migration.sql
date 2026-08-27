-- Incremental migration for the existing database, which was previously managed
-- with `prisma db push` rather than Prisma Migrate.

DO $$
BEGIN
    CREATE TYPE "BotGuildStatus" AS ENUM ('ACTIVE', 'UNAVAILABLE', 'LEFT');
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS "BotGuild" (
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

CREATE INDEX IF NOT EXISTS "BotGuild_status_idx"
    ON "BotGuild"("status");

CREATE INDEX IF NOT EXISTS "BotGuild_status_lastSeenAt_idx"
    ON "BotGuild"("status", "lastSeenAt");
