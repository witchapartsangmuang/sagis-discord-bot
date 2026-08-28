import { getGuildSettings } from '../../modules/settings/guild-settings-service.js';
import { logger } from '../../shared/logger.js';
import {
    aiLimits,
    guildProvider,
    requireGuildAiConfig,
    resolveAiAvailability,
} from '../config.js';
import {
    EXPLAIN_INSTRUCTION,
    EXPLAIN_PROMPT_VERSION,
    buildExplainInput,
    buildLockEvidence,
} from '../prompts/explain-prompt.js';
import { ASK_SCHEMA_VERSION, askAnswerSchema, askJsonSchema } from '../schemas/ask-schema.js';
import { recordAiRequest, recordTranscript } from './request-log.js';
import { callStructured } from './responses-client.js';
import { countUserRequestsLastHour, getAiUsage } from './usage-service.js';

const log = logger.child({ component: 'ai-explain' });

/** ชื่อ feature ที่คอมเมนต์ของ `AIRequestLog` ระบุไว้ตั้งแต่ต้น */
const FEATURE = 'EXPLAIN_LOCK';

export type ExplainResult =
    | {
          ok: true;
          answer: string;
          confident: boolean;
          limitations: string;
          citedRecordIds: string[];
          cooldownId: string;
          model: string;
          requestLogId: string | null;
      }
    | { ok: false; reason: string; blockers?: string[] };

/**
 * อธิบายว่าทำไมสมาชิกคนหนึ่งถูกระงับ
 *
 * ## ทำไมใช้ schema เดียวกับ `/ai`
 *
 * รูปร่างของคำตอบเหมือนกันทุกช่อง: ข้อความ, id ที่ใช้เป็นหลักฐาน, มั่นใจไหม,
 * ข้อจำกัดคืออะไร การประกาศ schema ใหม่ที่หน้าตาเหมือนเดิมแปลว่าต้องแก้สองที่
 * ทุกครั้งที่ AC-AI-02 หรือ AC-AI-05 เปลี่ยน ส่วน **prompt** ต่างกันจริงจึงแยกไฟล์
 *
 * ## ไม่ throw ออกไปข้างนอกเลย
 *
 * AC-AI-01 — ผู้เรียกคือ slash command handler ที่ต้องตอบผู้ใช้ให้ได้ทุกกรณี
 * และความล้มเหลวของ AI ต้องไม่กระทบ rule engine
 */
export async function explainLock(input: {
    guildId: string;
    /** ผู้กดคำสั่ง — ใช้คุม rate limit และลง log ว่าใครถาม */
    actorUserId: string;
    /** เจ้าของการระงับที่จะอธิบาย — เท่ากับ actor เมื่อสมาชิกถามเรื่องของตัวเอง */
    targetUserId: string;
    channelId: string | null;
    channelNames: Map<string, string>;
}): Promise<ExplainResult> {
    const settings = await getGuildSettings(input.guildId);
    const availability = resolveAiAvailability(settings);
    const providerId = guildProvider(settings).id;

    if (!availability.available) {
        return {
            ok: false,
            reason: availability.systemLevel
                ? 'AI ยังไม่พร้อมใช้งานที่ระดับระบบ'
                : 'AI ยังตั้งค่าไม่ครบสำหรับ server นี้',
            blockers: availability.blockers,
        };
    }

    /**
     * หาหลักฐาน **ก่อน** ตรวจโควตา
     *
     * ต่างจาก `/ai` โดยเจตนา — ที่นั่นทุกคำถามต้องเรียกโมเดลเสมอ แต่ที่นี่กรณี
     * "ไม่เคยถูกระงับ" ตอบได้จาก DB ล้วน ๆ โดยไม่ต้องเรียกใครเลย การหักโควตา
     * สำหรับคำตอบที่ AI ไม่ได้มีส่วนร่วม เป็นการเก็บเงินค่าบริการที่ไม่ได้ใช้
     */
    const evidence = await buildLockEvidence({
        guildId: input.guildId,
        userId: input.targetUserId,
        channelId: input.channelId,
        channelNames: input.channelNames,
        timezone: settings.timezone,
        now: new Date(),
    });

    if (!evidence.found) return { ok: false, reason: evidence.reason };

    const limits = aiLimits();
    const [usage, userHourly] = await Promise.all([
        getAiUsage(input.guildId, settings.aiMonthlyRequestLimit),
        countUserRequestsLastHour(input.guildId, input.actorUserId),
    ]);

    const logBase = {
        guildId: input.guildId,
        actorUserId: input.actorUserId,
        feature: FEATURE,
        promptVersion: EXPLAIN_PROMPT_VERSION,
        schemaVersion: ASK_SCHEMA_VERSION,
        provider: providerId,
    };

    if (usage.exhausted) {
        await recordAiRequest({
            ...logBase,
            model: settings.aiDefaultModel ?? 'unknown',
            status: 'BUDGET_EXCEEDED',
            latencyMs: 0,
            errorCode: 'guild_quota',
        });

        return { ok: false, reason: 'โควตาของ server นี้หมดแล้ว', blockers: usage.reasons };
    }

    if (userHourly >= limits.perUserHourly) {
        await recordAiRequest({
            ...logBase,
            model: settings.aiDefaultModel ?? 'unknown',
            status: 'RATE_LIMITED',
            latencyMs: 0,
            errorCode: 'user_hourly',
        });

        return {
            ok: false,
            reason: `คุณใช้ AI ครบ ${limits.perUserHourly} ครั้งในชั่วโมงนี้แล้ว ลองอีกครั้งภายหลัง`,
        };
    }

    let config;
    try {
        config = await requireGuildAiConfig(settings, null);
    } catch (error) {
        return { ok: false, reason: error instanceof Error ? error.message : 'ตั้งค่า AI ไม่ถูกต้อง' };
    }

    const startedAt = Date.now();
    const result = await callStructured({
        apiKey: config.apiKey,
        baseUrl: config.baseUrl,
        apiStyle: config.apiStyle,
        model: config.model,
        timeoutMs: config.timeoutMs,
        maxRetries: config.maxRetries,
        maxOutputTokens: config.maxOutputTokens,
        instruction: EXPLAIN_INSTRUCTION,
        input: buildExplainInput(evidence.bundle.facts),
        schemaName: 'lock_explanation',
        schema: askJsonSchema,
    });
    const latencyMs = Date.now() - startedAt;

    if (!result.ok) {
        await recordAiRequest({
            ...logBase,
            model: config.model,
            status: result.kind,
            latencyMs,
            errorCode: result.message.slice(0, 200),
        });

        log.warn({ kind: result.kind, message: result.message }, 'explain call failed');

        return { ok: false, reason: 'เรียก AI ไม่สำเร็จ ลองอีกครั้งภายหลัง' };
    }

    let parsed;
    try {
        parsed = askAnswerSchema.safeParse(JSON.parse(result.raw));
    } catch {
        parsed = { success: false as const, error: undefined };
    }

    if (!parsed.success) {
        await recordAiRequest({
            ...logBase,
            model: config.model,
            status: 'SCHEMA_REJECTED',
            latencyMs,
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
            errorCode: result.incomplete ? `incomplete:${result.incomplete}` : 'schema',
        });

        // AC-AI-05 — ผิด schema ต้อง reject ห้ามเอาไปแสดงเป็นข้อมูลยืนยัน
        return { ok: false, reason: 'คำตอบของ AI ไม่ตรงรูปแบบที่ตรวจสอบได้ จึงไม่แสดงผล' };
    }

    // AC-AI-02 — id ที่อ้างต้องมีอยู่จริงในชุดที่ป้อนไป
    const cited = parsed.data.citedRecordIds.filter((id) => evidence.bundle.knownIds.has(id));

    const requestLogId = await recordAiRequest({
        ...logBase,
        model: config.model,
        status: 'SUCCESS',
        latencyMs,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        sourceRecordIds: cited,
    });

    await recordTranscript({
        enabled: settings.aiStorePrompts,
        requestLogId,
        guildId: input.guildId,
        actorUserId: input.actorUserId,
        // ไม่มีคำถามจากผู้ใช้ให้เก็บ — บันทึกสิ่งที่ถูกถามจริงแทน
        prompt: `อธิบายการระงับ ${evidence.cooldownId}`,
        answer: parsed.data.answer,
    });

    // แปลง hash กลับเป็น mention ก่อนแสดง — mapping อยู่ฝั่งเราเท่านั้น (§11)
    let answer = parsed.data.answer;
    for (const [hashed, userId] of evidence.bundle.memberMap) {
        answer = answer.replaceAll(hashed, `<@${userId}>`);
    }

    return {
        ok: true,
        answer,
        confident: parsed.data.confident,
        limitations: parsed.data.limitations,
        citedRecordIds: cited,
        cooldownId: evidence.cooldownId,
        model: config.model,
        requestLogId,
    };
}
