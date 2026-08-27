-- เก็บชื่อผู้ให้บริการที่เดาได้จากรูปแบบ API key ไว้แสดงใน Dashboard
--
-- ต้อง idempotent เสมอ เพราะ 0_init เป็น baseline ที่แทน schema ทั้งก้อน
-- บน DB เปล่า baseline จะรันก่อนแล้ว patch นี้จะรันทับ

ALTER TABLE "GuildSettings" ADD COLUMN IF NOT EXISTS "aiApiKeyProvider" TEXT;
