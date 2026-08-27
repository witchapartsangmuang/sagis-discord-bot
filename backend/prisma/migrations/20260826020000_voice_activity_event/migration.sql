-- แยก "บันทึกทุกเหตุการณ์" ออกจาก "นับเพื่อลงโทษ"
-- เขียนมือแบบ idempotent ตามกฎบังคับ 3 ใน AGENTS.md

-- 1) ประเภทเหตุการณ์
DO $$
BEGIN
    CREATE TYPE "VoiceEventType" AS ENUM ('JOIN', 'LEAVE', 'MOVE');
EXCEPTION
    WHEN duplicate_object THEN NULL;
END $$;

-- 2) เหตุผลใหม่ที่ทำให้ไม่ถูกนับ (แต่ยังบันทึก)
ALTER TYPE "LeaveIgnoreReason" ADD VALUE IF NOT EXISTS 'EXEMPT_MEMBER';
ALTER TYPE "LeaveIgnoreReason" ADD VALUE IF NOT EXISTS 'RULE_DISABLED';
ALTER TYPE "LeaveIgnoreReason" ADD VALUE IF NOT EXISTS 'MOVE_NOT_COUNTED';

-- 3) เปลี่ยนชื่อตาราง — ชื่อเดิมสื่อว่าเก็บแค่การออก ซึ่งไม่จริงอีกแล้ว
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.tables
                         WHERE table_schema = 'public' AND table_name = 'VoiceLeaveEvent')
         AND NOT EXISTS (SELECT 1 FROM information_schema.tables
                                         WHERE table_schema = 'public' AND table_name = 'VoiceActivityEvent') THEN
        ALTER TABLE "VoiceLeaveEvent" RENAME TO "VoiceActivityEvent";
    END IF;
END $$;

-- 4) leftAt สื่อผิดสำหรับแถวที่เป็นการเข้าห้อง
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM information_schema.columns
                         WHERE table_schema = 'public' AND table_name = 'VoiceActivityEvent'
                             AND column_name = 'leftAt')
         AND NOT EXISTS (SELECT 1 FROM information_schema.columns
                                         WHERE table_schema = 'public' AND table_name = 'VoiceActivityEvent'
                                             AND column_name = 'occurredAt') THEN
        ALTER TABLE "VoiceActivityEvent" RENAME COLUMN "leftAt" TO "occurredAt";
    END IF;
END $$;

-- 5) แถวเดิมทั้งหมดคือการออก จึงใช้ default LEAVE ได้ถูกต้อง
ALTER TABLE "VoiceActivityEvent"
    ADD COLUMN IF NOT EXISTS "eventType" "VoiceEventType" NOT NULL DEFAULT 'LEAVE';

-- 6) เปลี่ยนชื่อ index ตามตาราง แทนการสร้างใหม่ซ้อน
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM pg_class WHERE relname = 'VoiceLeaveEvent_guildId_channelId_userId_leftAt_idx')
         AND NOT EXISTS (SELECT 1 FROM pg_class WHERE relname = 'VoiceActivityEvent_guildId_channelId_userId_occurredAt_idx') THEN
        ALTER INDEX "VoiceLeaveEvent_guildId_channelId_userId_leftAt_idx"
            RENAME TO "VoiceActivityEvent_guildId_channelId_userId_occurredAt_idx";
    END IF;

    IF EXISTS (SELECT 1 FROM pg_class WHERE relname = 'VoiceLeaveEvent_leftAt_idx')
         AND NOT EXISTS (SELECT 1 FROM pg_class WHERE relname = 'VoiceActivityEvent_occurredAt_idx') THEN
        ALTER INDEX "VoiceLeaveEvent_leftAt_idx" RENAME TO "VoiceActivityEvent_occurredAt_idx";
    END IF;
END $$;

CREATE INDEX IF NOT EXISTS "VoiceActivityEvent_guildId_channelId_userId_occurredAt_idx"
    ON "VoiceActivityEvent"("guildId", "channelId", "userId", "occurredAt");
CREATE INDEX IF NOT EXISTS "VoiceActivityEvent_occurredAt_idx"
    ON "VoiceActivityEvent"("occurredAt");
