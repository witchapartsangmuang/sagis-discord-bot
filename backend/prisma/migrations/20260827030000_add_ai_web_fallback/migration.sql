-- ค้นเว็บต่อเองเมื่อข้อมูลใน DB ตอบไม่ได้ — ปิดไว้เป็นค่าเริ่มต้น
--
-- ต้อง idempotent เสมอ เพราะ 0_init เป็น baseline ที่แทน schema ทั้งก้อน

ALTER TABLE "GuildSettings" ADD COLUMN IF NOT EXISTS "aiWebFallback" BOOLEAN;
ALTER TABLE "GuildSettings" ALTER COLUMN "aiWebFallback" SET DEFAULT false;
UPDATE "GuildSettings" SET "aiWebFallback" = false WHERE "aiWebFallback" IS NULL;
ALTER TABLE "GuildSettings" ALTER COLUMN "aiWebFallback" SET NOT NULL;
