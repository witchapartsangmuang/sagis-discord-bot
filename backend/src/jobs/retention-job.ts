import { prisma } from '../database/prisma.js';
import {
    DEFAULT_RETENTION_DAYS,
    DEFAULT_SESSION_RETENTION_DAYS,
    listRetentionPolicies,
} from '../modules/settings/guild-settings-service.js';
import { env } from '../shared/env.js';
import { logger } from '../shared/logger.js';

const log = logger.child({ component: 'retention' });

const DAY_MS = 24 * 60 * 60 * 1000;
/** alert ที่ปิดแล้วเก็บไว้เท่านี้ก็พอสำหรับย้อนดูปัญหา */
const RESOLVED_ALERT_RETENTION_DAYS = 30;

export type RetentionReport = {
    leaveEventsDeleted: number;
    alertsDeleted: number;
    sessionsDeleted: number;
    /** §11 Privacy — AI log ต้องมี retention แยกจาก voice event */
    aiLogsDeleted: number;
    aiFeedbackDeleted: number;
    /** DEC-AI-04 — ข้อความ prompt/คำตอบใช้ retention เดียวกับ AI log */
    aiTranscriptsDeleted: number;
    /** Phase 4C — ช่วงเวลาที่อยู่ในห้อง มี retention แยกเพราะรายงานต้องย้อนได้ไกลกว่า */
    voiceSessionsDeleted: number;
};

/**
 * DEC-05 — ลบ VoiceActivityEvent ที่เกินอายุเก็บรักษา
 *
 * ค่าเริ่มต้น 60 วัน อยู่ในช่วง 30–90 วันที่ doc แนะนำ และผู้ดูแลตั้งค่าต่อ guild ได้
 * งานนี้ปลอดภัยต่อการรันซ้ำ เพราะเป็นการลบตามเงื่อนไขเวลาเท่านั้น
 */
export async function runRetention(now = new Date()): Promise<RetentionReport> {
    const policies = await listRetentionPolicies();
    const customGuildIds = policies.map((policy) => policy.guildId);

    let leaveEventsDeleted = 0;

    for (const policy of policies) {
        const cutoff = new Date(now.getTime() - policy.leaveEventRetentionDays * DAY_MS);
        const result = await prisma.voiceActivityEvent.deleteMany({
            where: { guildId: policy.guildId, occurredAt: { lt: cutoff } },
        });
        leaveEventsDeleted += result.count;
    }

    // guild ที่ยังไม่เคยตั้งค่าเอง ใช้ค่าเริ่มต้นของระบบ
    const defaultCutoff = new Date(now.getTime() - DEFAULT_RETENTION_DAYS * DAY_MS);
    const defaultResult = await prisma.voiceActivityEvent.deleteMany({
        where: {
            occurredAt: { lt: defaultCutoff },
            ...(customGuildIds.length > 0 ? { guildId: { notIn: customGuildIds } } : {}),
        },
    });
    leaveEventsDeleted += defaultResult.count;

    // §11 Privacy — AI log มี retention ของตัวเองต่อ guild
    let aiLogsDeleted = 0;
    let aiFeedbackDeleted = 0;
    let aiTranscriptsDeleted = 0;

    for (const policy of policies) {
        const cutoff = new Date(now.getTime() - policy.aiLogRetentionDays * DAY_MS);

        const [logs, feedback, transcripts] = await Promise.all([
            prisma.aIRequestLog.deleteMany({
                where: { guildId: policy.guildId, createdAt: { lt: cutoff } },
            }),
            prisma.aIFeedback.deleteMany({
                where: { guildId: policy.guildId, createdAt: { lt: cutoff } },
            }),
            /**
             * DEC-AI-04 — ข้อความ prompt/คำตอบใช้ retention เดียวกับ AI log
             *
             * ไม่ได้ผูก foreign key ที่ระดับ DB จึงไม่มี cascade delete
             * ต้องลบเองที่นี่ ไม่งั้นข้อความจะค้างอยู่หลัง log ที่มันอ้างถึงหายไปแล้ว
             */
            prisma.aIPromptTranscript.deleteMany({
                where: { guildId: policy.guildId, createdAt: { lt: cutoff } },
            }),
        ]);

        aiLogsDeleted += logs.count;
        aiFeedbackDeleted += feedback.count;
        aiTranscriptsDeleted += transcripts.count;
    }

    // guild ที่ยังไม่เคยตั้งค่าเอง ใช้ค่าจาก env
    const defaultAiCutoff = new Date(now.getTime() - env.AI_LOG_RETENTION_DAYS * DAY_MS);
    const defaultAiScope =
        customGuildIds.length > 0 ? { guildId: { notIn: customGuildIds } } : {};

    const [defaultLogs, defaultFeedback, defaultTranscripts] = await Promise.all([
        prisma.aIRequestLog.deleteMany({
            where: { createdAt: { lt: defaultAiCutoff }, ...defaultAiScope },
        }),
        prisma.aIFeedback.deleteMany({
            where: { createdAt: { lt: defaultAiCutoff }, ...defaultAiScope },
        }),
        prisma.aIPromptTranscript.deleteMany({
            where: { createdAt: { lt: defaultAiCutoff }, ...defaultAiScope },
        }),
    ]);

    aiLogsDeleted += defaultLogs.count;
    aiFeedbackDeleted += defaultFeedback.count;
    aiTranscriptsDeleted += defaultTranscripts.count;

    const alertCutoff = new Date(now.getTime() - RESOLVED_ALERT_RETENTION_DAYS * DAY_MS);
    const alerts = await prisma.systemAlert.deleteMany({
        where: { resolvedAt: { not: null, lt: alertCutoff } },
    });

    const sessions = await prisma.adminSession.deleteMany({
        where: { expiresAt: { lt: now } },
    });

    /**
     * Phase 4C — ลบ VoiceSession ที่เกินอายุ
     *
     * โครงเดียวกับ VoiceActivityEvent เป๊ะ ๆ: guild ที่ตั้งค่าเองใช้ค่าของตัวเอง
     * ที่เหลือใช้ค่าเริ่มต้น การแยกสองรอบแบบนี้ทำให้ guild ที่ยังไม่เคยตั้งค่า
     * ไม่ถูกลืมไปเงียบ ๆ เหมือนที่จะเกิดถ้าวนแค่ตาราง GuildSettings
     */
    let voiceSessionsDeleted = 0;

    for (const policy of policies) {
        const cutoff = new Date(now.getTime() - policy.sessionRetentionDays * DAY_MS);
        const result = await prisma.voiceSession.deleteMany({
            where: { guildId: policy.guildId, joinedAt: { lt: cutoff } },
        });
        voiceSessionsDeleted += result.count;
    }

    const defaultSessionCutoff = new Date(now.getTime() - DEFAULT_SESSION_RETENTION_DAYS * DAY_MS);
    const defaultSessions = await prisma.voiceSession.deleteMany({
        where: {
            joinedAt: { lt: defaultSessionCutoff },
            ...(customGuildIds.length > 0 ? { guildId: { notIn: customGuildIds } } : {}),
        },
    });
    voiceSessionsDeleted += defaultSessions.count;

    const report: RetentionReport = {
        leaveEventsDeleted,
        alertsDeleted: alerts.count,
        sessionsDeleted: sessions.count,
        aiLogsDeleted,
        aiFeedbackDeleted,
        aiTranscriptsDeleted,
        voiceSessionsDeleted,
    };

    log.info(report, 'retention run complete');
    return report;
}
