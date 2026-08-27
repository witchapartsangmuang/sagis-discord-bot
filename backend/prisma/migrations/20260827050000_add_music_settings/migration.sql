-- ฟีเจอร์เพลง — flag ระดับ server, role ที่สั่งได้ และเพดานความยาวต่อเพลง
--
-- ต้อง idempotent เสมอ เพราะ 0_init เป็น baseline ที่แทน schema ทั้งก้อน
-- บน DB เปล่า baseline จะรันก่อนแล้ว patch นี้จะรันทับ

ALTER TABLE "GuildSettings" ADD COLUMN IF NOT EXISTS "musicEnabled" BOOLEAN;
ALTER TABLE "GuildSettings" ALTER COLUMN "musicEnabled" SET DEFAULT false;
UPDATE "GuildSettings" SET "musicEnabled" = false WHERE "musicEnabled" IS NULL;
ALTER TABLE "GuildSettings" ALTER COLUMN "musicEnabled" SET NOT NULL;

ALTER TABLE "GuildSettings" ADD COLUMN IF NOT EXISTS "musicAllowedRoleIds" TEXT[];
ALTER TABLE "GuildSettings" ALTER COLUMN "musicAllowedRoleIds" SET DEFAULT ARRAY[]::TEXT[];
UPDATE "GuildSettings" SET "musicAllowedRoleIds" = ARRAY[]::TEXT[] WHERE "musicAllowedRoleIds" IS NULL;
ALTER TABLE "GuildSettings" ALTER COLUMN "musicAllowedRoleIds" SET NOT NULL;

-- null = ใช้เพดานของระบบ จึงไม่ตั้ง default และไม่ตั้ง NOT NULL
ALTER TABLE "GuildSettings" ADD COLUMN IF NOT EXISTS "musicMaxDurationSeconds" INTEGER;
