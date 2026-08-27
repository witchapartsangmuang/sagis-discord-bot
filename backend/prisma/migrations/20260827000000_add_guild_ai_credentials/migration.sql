-- Phase 5 — API key และ model ที่อนุญาต ย้ายมาอยู่ระดับ guild
--
-- ต้อง idempotent เสมอ เพราะ 0_init เป็น baseline ที่แทน schema ทั้งก้อน
-- บน DB เปล่า baseline จะรันก่อนแล้ว patch นี้จะรันทับ

ALTER TABLE "GuildSettings" ADD COLUMN IF NOT EXISTS "aiApiKeyCipher" TEXT;
ALTER TABLE "GuildSettings" ADD COLUMN IF NOT EXISTS "aiApiKeyLast4" TEXT;
ALTER TABLE "GuildSettings" ADD COLUMN IF NOT EXISTS "aiApiKeySetAt" TIMESTAMP(3);
ALTER TABLE "GuildSettings" ADD COLUMN IF NOT EXISTS "aiApiKeySetBy" TEXT;
ALTER TABLE "GuildSettings" ADD COLUMN IF NOT EXISTS "aiDefaultModel" TEXT;

-- Postgres ไม่รับ DEFAULT ARRAY[]::TEXT[] ตรง ๆ ใน ADD COLUMN IF NOT EXISTS บางเวอร์ชัน
-- จึงเพิ่มคอลัมน์ก่อนแล้วค่อยตั้ง default และเติมค่าให้แถวเดิม
ALTER TABLE "GuildSettings" ADD COLUMN IF NOT EXISTS "aiAllowedModels" TEXT[];
ALTER TABLE "GuildSettings" ALTER COLUMN "aiAllowedModels" SET DEFAULT ARRAY[]::TEXT[];
UPDATE "GuildSettings" SET "aiAllowedModels" = ARRAY[]::TEXT[] WHERE "aiAllowedModels" IS NULL;
ALTER TABLE "GuildSettings" ALTER COLUMN "aiAllowedModels" SET NOT NULL;
