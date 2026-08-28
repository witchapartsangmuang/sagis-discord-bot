import { prisma } from '../../database/prisma.js';
import { logger } from '../../shared/logger.js';

const log = logger.child({ component: 'audit' });

/** FR-AUD-01 — เหตุการณ์ที่ต้องบันทึก */
export const AuditAction = {
    CooldownLocked: 'COOLDOWN_LOCKED',
    CooldownLockFailed: 'COOLDOWN_LOCK_FAILED',
    CooldownAutoUnlocked: 'COOLDOWN_AUTO_UNLOCKED',
    CooldownManuallyReleased: 'COOLDOWN_MANUALLY_RELEASED',
    CooldownUnlockFailed: 'COOLDOWN_UNLOCK_FAILED',
    PermissionCheckFailed: 'PERMISSION_CHECK_FAILED',
    // Phase 3 — การกระทำจาก Dashboard
    RuleChanged: 'RULE_CHANGED',
    ExemptionAdded: 'EXEMPTION_ADDED',
    ExemptionRemoved: 'EXEMPTION_REMOVED',
    SettingsChanged: 'SETTINGS_CHANGED',
    AlertResolved: 'ALERT_RESOLVED',
    // Phase 5 — credential ของ guild (ห้ามบันทึกค่า key ลง detail ตาม AC-AI-06)
    AiCredentialSet: 'AI_CREDENTIAL_SET',
    AiCredentialCleared: 'AI_CREDENTIAL_CLEARED',
    ScheduleChanged: 'SCHEDULE_CHANGED',
    // Phase 4 — appeal
    AppealSubmitted: 'APPEAL_SUBMITTED',
    AppealApproved: 'APPEAL_APPROVED',
    AppealRejected: 'APPEAL_REJECTED',
    /**
     * Phase 7 — การสั่งงานคิวเพลงจาก Dashboard
     *
     * action เดียวสำหรับทุกคำสั่ง (skip/stop/remove/move/clear/enqueue) โดยเก็บ
     * รายละเอียดไว้ที่ `detail` ต่างจากกลุ่ม cooldown ที่แยก action ละเอียด —
     * เพราะกลุ่มนั้นถูกกรองและนับเป็นรายประเภทในหน้า Audit Log และหน้า Overview
     * ส่วนคำสั่งเพลงไม่มีใครต้องนับว่ามีการกด skip กี่ครั้ง มีแต่ต้องตอบให้ได้ว่า
     * ใครไปยุ่งกับคิวตอนไหน ซึ่ง action เดียวก็ตอบได้แล้ว
     */
    MusicControlled: 'MUSIC_CONTROLLED',
    /**
     * สำรองและกู้คืนการตั้งค่า
     *
     * แยกสอง action เพราะสองอย่างนี้มีน้ำหนักต่างกันมาก — export คือการอ่าน
     * ส่วน import เขียนทับกฎได้ทั้ง server การรวมเป็น action เดียวจะทำให้กรองหา
     * "ใครเคยเขียนทับค่าบ้าง" ไม่ได้เลย
     */
    ConfigExported: 'CONFIG_EXPORTED',
    ConfigImported: 'CONFIG_IMPORTED',
} as const;

export type AuditActionValue = (typeof AuditAction)[keyof typeof AuditAction];

export type AuditEntry = {
    guildId: string;
    channelId?: string | null;
    targetUserId?: string | null;
    actorUserId?: string | null;
    action: AuditActionValue;
    result: 'SUCCESS' | 'FAILED';
    detail?: string | null;
};

/**
 * บันทึก Audit Log โดยไม่ throw ออกไปข้างนอก
 *
 * ถ้าเขียน audit ไม่สำเร็จ ต้องไม่ทำให้การบังคับใช้กฎล้มเหลวตามไปด้วย
 * (NFR-03 — lock/unlock ต้องไม่พังจากงานรอบข้าง)
 */
export async function recordAudit(entry: AuditEntry): Promise<void> {
    try {
        await prisma.auditLog.create({
            data: {
                guildId: entry.guildId,
                channelId: entry.channelId ?? null,
                targetUserId: entry.targetUserId ?? null,
                actorUserId: entry.actorUserId ?? null,
                action: entry.action,
                result: entry.result,
                detail: entry.detail ?? null,
            },
        });
    } catch (error) {
        log.error({ err: error, entry }, 'failed to write audit log');
    }
}
