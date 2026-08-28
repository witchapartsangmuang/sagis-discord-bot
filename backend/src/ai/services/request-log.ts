import type { AiRequestStatus } from '@prisma/client';
import { prisma } from '../../database/prisma.js';
import { logger } from '../../shared/logger.js';

const log = logger.child({ component: 'ai-request-log' });

/**
 * การบันทึกที่ทุกฟีเจอร์ AI ใช้ร่วมกัน
 *
 * ## ทำไมแยกออกมาเป็นโมดูล
 *
 * NFR-AI-07 บังคับให้ทุกคำขอมี prompt version, schema version, ยอด token และ
 * สถานะ ครบทุกครั้ง — รวมถึงครั้งที่ล้มเหลว ตอนมีแต่ `/ai` ฟีเจอร์เดียว
 * โค้ดนี้อยู่ใน `ask-service.ts` ได้ แต่พอมี Explain Lock กับ Daily Summary
 * เพิ่มเข้ามา การคัดลอกไปอีกสองที่แปลว่าวันที่มีคนเพิ่ม field ใหม่ จะมีสองที่
 * ที่ลืมเติม แล้ว log จะไม่ครบเฉพาะบางฟีเจอร์โดยไม่มีใครสังเกต
 *
 * ## ไม่ throw ออกไปข้างนอกเลย
 *
 * หลักเดียวกับ audit service (NFR-03) — ความล้มเหลวของการบันทึกต้องไม่ทำให้
 * คำตอบที่ผู้ใช้รออยู่หายไป ทุกทางออกจึงเป็นค่า และ `null` แปลว่าเขียนไม่สำเร็จ
 */
export type AiLogEntry = {
    guildId: string;
    actorUserId: string;
    feature: string;
    promptVersion: string;
    schemaVersion: string;
    model: string;
    status: AiRequestStatus;
    latencyMs: number;
    provider?: string | null;
    inputTokens?: number;
    outputTokens?: number;
    sourceRecordIds?: string[];
    errorCode?: string | null;
};

export async function recordAiRequest(entry: AiLogEntry): Promise<string | null> {
    try {
        const row = await prisma.aIRequestLog.create({
            data: {
                guildId: entry.guildId,
                actorUserId: entry.actorUserId,
                feature: entry.feature,
                provider: entry.provider ?? null,
                promptVersion: entry.promptVersion,
                schemaVersion: entry.schemaVersion,
                model: entry.model,
                latencyMs: entry.latencyMs,
                inputTokens: entry.inputTokens ?? 0,
                outputTokens: entry.outputTokens ?? 0,
                /**
                 * ผู้ให้บริการที่ตั้งไว้ตอนนี้ (Groq free tier) ไม่มีค่าใช้จ่าย จึงเป็น 0
                 *
                 * **เมื่อย้ายไปผู้ให้บริการที่คิดเงิน ต้องเติมตารางราคาที่นี่** ไม่งั้น
                 * เพดานงบใน usage-service จะไม่มีทางทำงานเพราะยอดเป็น 0 ตลอด
                 * ตัวที่กันอยู่จริงตอนนี้คือเพดานจำนวน request
                 */
                costMicroUsd: 0,
                status: entry.status,
                sourceRecordIds: entry.sourceRecordIds ?? [],
                errorCode: entry.errorCode ?? null,
            },
            select: { id: true },
        });

        return row.id;
    } catch (error) {
        log.error({ err: error, status: entry.status }, 'failed to write AIRequestLog');
        return null;
    }
}

/** ตัดความยาวก่อนเก็บ กันข้อความยาวผิดปกติทำให้ตารางโตเกินคาด */
const TRANSCRIPT_MAX_CHARS = 4000;

/**
 * DEC-AI-04 — เก็บข้อความ prompt/คำตอบเมื่อผู้ดูแลเปิดไว้เท่านั้น
 *
 * ข้าม `requestLogId` ที่เป็น null ด้วย เพราะแถวใน AIRequestLog เขียนไม่สำเร็จ
 * แล้วเก็บข้อความลอย ๆ ไว้ก็ไม่มีอะไรให้ join กลับ
 */
export async function recordTranscript(input: {
    enabled: boolean;
    requestLogId: string | null;
    guildId: string;
    actorUserId: string;
    prompt: string;
    answer: string;
}): Promise<void> {
    if (!input.enabled || !input.requestLogId) return;

    try {
        await prisma.aIPromptTranscript.create({
            data: {
                requestLogId: input.requestLogId,
                guildId: input.guildId,
                actorUserId: input.actorUserId,
                prompt: input.prompt.slice(0, TRANSCRIPT_MAX_CHARS),
                answer: input.answer.slice(0, TRANSCRIPT_MAX_CHARS),
            },
        });
    } catch (error) {
        log.error({ err: error, guildId: input.guildId }, 'failed to write AIPromptTranscript');
    }
}
