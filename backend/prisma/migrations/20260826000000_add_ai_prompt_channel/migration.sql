-- Incremental migration for the existing database, which was previously managed
-- with `prisma db push` rather than Prisma Migrate.
--
-- เขียนมือแบบ idempotent เพราะ migration history ยังไม่ถูก baseline
-- `prisma migrate dev` จึงมองว่า schema drift และขอ reset ซึ่งจะลบข้อมูลทั้งหมด

-- Phase 5 — channel เดียวต่อ guild ที่อนุญาตให้พิมพ์ prompt ถาม AI
ALTER TABLE "GuildSettings"
    ADD COLUMN IF NOT EXISTS "aiPromptChannelId" TEXT;
