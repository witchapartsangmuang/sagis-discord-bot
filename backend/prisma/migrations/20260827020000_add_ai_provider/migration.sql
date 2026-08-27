-- ผู้ให้บริการโมเดลเป็นค่าระดับ guild ไม่ใช่ env ตัวเดียวของทั้งระบบ
--
-- ต้อง idempotent เสมอ เพราะ 0_init เป็น baseline ที่แทน schema ทั้งก้อน
-- บน DB เปล่า baseline จะรันก่อนแล้ว patch นี้จะรันทับ

ALTER TABLE "GuildSettings" ADD COLUMN IF NOT EXISTS "aiProvider" TEXT;
