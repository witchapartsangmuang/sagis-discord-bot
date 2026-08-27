import type { AiRequestStatus } from '@prisma/client';
import { prisma } from '../../database/prisma.js';
import { getGuildSettings } from '../../modules/settings/guild-settings-service.js';
import { logger } from '../../shared/logger.js';
import {
    aiLimits,
    guildProvider,
    requireGuildAiConfig,
    resolveAiAvailability,
} from '../config.js';
import { env } from '../../shared/env.js';
import {
    ASK_INSTRUCTION,
    ASK_PROMPT_VERSION,
    buildAskInput,
    buildGuildFacts,
} from '../prompts/ask-prompt.js';
import { ASK_SCHEMA_VERSION, askAnswerSchema, askJsonSchema } from '../schemas/ask-schema.js';
import { callStructured } from './responses-client.js';
import {
    countUserRequestsLastHour,
    countWebSearchesToday,
    getAiUsage,
} from './usage-service.js';
import { searchTavily, type WebEvidence } from './tavily-client.js';
import { WEB_INSTRUCTION, WEB_PROMPT_VERSION, buildWebInput } from '../prompts/web-prompt.js';
import { WEB_SCHEMA_VERSION, webAnswerSchema, webJsonSchema } from '../schemas/web-schema.js';

const log = logger.child({ component: 'ai-ask' });

export type AskResult =
    | {
            ok: true;
            answer: string;
            confident: boolean;
            limitations: string;
            citedRecordIds: string[];
            /** id ที่โมเดลอ้างแต่ไม่มีอยู่ในชุดที่ป้อนไป — ถูกตัดออกแล้ว */
            droppedCitations: string[];
            model: string;
            latencyMs: number;
        }
    | { ok: false; reason: string; blockers?: string[] };

const FEATURE = 'ASK';
/** แยก feature ของโหมดค้นเว็บ เพื่อให้แยกยอดใช้งานและ audit ได้ */
const FEATURE_WEB = 'ASK_WEB';

/**
 * เขียน AIRequestLog โดยไม่ยอมให้ความล้มเหลวของการ log ทำให้คำตอบหาย
 *
 * หลักเดียวกับ audit service — งานรอบข้างต้องไม่ทำให้งานหลักล้ม (NFR-03)
 */
async function record(entry: {
    guildId: string;
    actorUserId: string;
    model: string;
    status: AiRequestStatus;
    latencyMs: number;
    feature?: string;
    provider?: string | null;
    promptVersion?: string;
    schemaVersion?: string;
    inputTokens?: number;
    outputTokens?: number;
    sourceRecordIds?: string[];
    errorCode?: string | null;
}): Promise<string | null> {
    try {
        const row = await prisma.aIRequestLog.create({
            data: {
                guildId: entry.guildId,
                actorUserId: entry.actorUserId,
                feature: entry.feature ?? FEATURE,
                provider: entry.provider ?? null,
                promptVersion: entry.promptVersion ?? ASK_PROMPT_VERSION,
                schemaVersion: entry.schemaVersion ?? ASK_SCHEMA_VERSION,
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
 * ไม่ throw ออกไปข้างนอกเลย หลักเดียวกับ audit service — งานบันทึกต้องไม่ทำให้
 * คำตอบที่ผู้ใช้รออยู่หายไป (NFR-03)
 *
 * ข้าม `requestLogId` ที่เป็น null ด้วย เพราะแถวใน AIRequestLog เขียนไม่สำเร็จ
 * แล้วเก็บข้อความลอย ๆ ไว้ก็ไม่มีอะไรให้ join กลับ
 */
async function recordTranscript(input: {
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

/**
 * FR-AI-08 — ถามข้อมูล server ด้วยภาษาธรรมชาติแบบ read-only
 *
 * ## ลำดับด่าน ตัดสินใจไว้ตามข้อกำหนด ไม่ใช่ตามความสะดวก
 *
 * 1. availability (system + guild) — FR-AI-14, fail closed
 * 2. เพดานงบและ rate limit — NFR-AI-03 ตรวจ **ก่อน** เรียก ไม่ใช่หลัง
 * 3. pre-fetch ข้อเท็จจริงของ guild นั้น — §11, AC-AI-04
 * 4. เรียก แล้ว validate ด้วย schema — AC-AI-05
 * 5. ตรวจว่า id ที่อ้างมีจริง — AC-AI-02
 *
 * ไม่ throw ออกไปข้างนอกเลย ทุกทางออกเป็นค่า เพราะ AC-AI-01 กำหนดว่าความล้มเหลว
 * ของ AI ต้องไม่กระทบระบบหลัก และตัวเรียกคือ slash command handler ที่ต้อง
 * ตอบผู้ใช้ให้ได้ทุกกรณี
 */
export async function askAi(input: {
    guildId: string;
    actorUserId: string;
    question: string;
    requestedModel?: string | null;
    channelNames: Map<string, string>;
    roleNames: Map<string, string>;
}): Promise<AskResult> {
    const settings = await getGuildSettings(input.guildId);
    const availability = resolveAiAvailability(settings);

    /** เก็บไว้ทุกแถวของ log เพื่อให้ย้อนได้ว่าครั้งนั้นเรียกไปที่ผู้ให้บริการไหน */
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

    const limits = aiLimits();
    const [usage, userHourly] = await Promise.all([
        getAiUsage(input.guildId, settings.aiMonthlyRequestLimit),
        countUserRequestsLastHour(input.guildId, input.actorUserId),
    ]);

    if (usage.exhausted) {
        await record({
            guildId: input.guildId,
            actorUserId: input.actorUserId,
            provider: providerId,
            model: settings.aiDefaultModel ?? 'unknown',
            status: 'BUDGET_EXCEEDED',
            latencyMs: 0,
            errorCode: 'guild_quota',
        });
        return { ok: false, reason: 'โควตาของ server นี้หมดแล้ว', blockers: usage.reasons };
    }

    if (userHourly >= limits.perUserHourly) {
        await record({
            guildId: input.guildId,
            actorUserId: input.actorUserId,
            provider: providerId,
            model: settings.aiDefaultModel ?? 'unknown',
            status: 'RATE_LIMITED',
            latencyMs: 0,
            errorCode: 'user_hourly',
        });
        return {
            ok: false,
            reason: `คุณถามครบ ${limits.perUserHourly} ครั้งในชั่วโมงนี้แล้ว ลองอีกครั้งภายหลัง`,
        };
    }

    let config;
    try {
        config = await requireGuildAiConfig(settings, input.requestedModel);
    } catch (error) {
        return { ok: false, reason: error instanceof Error ? error.message : 'ตั้งค่า AI ไม่ถูกต้อง' };
    }

    const bundle = await buildGuildFacts({
        guildId: input.guildId,
        timezone: settings.timezone,
        channelNames: input.channelNames,
        roleNames: input.roleNames,
        now: new Date(),
    });

    const startedAt = Date.now();
    const result = await callStructured({
        apiKey: config.apiKey,
        baseUrl: config.baseUrl,
        apiStyle: config.apiStyle,
        model: config.model,
        timeoutMs: config.timeoutMs,
        maxRetries: config.maxRetries,
        maxOutputTokens: config.maxOutputTokens,
        instruction: ASK_INSTRUCTION,
        input: buildAskInput(input.question, bundle.facts),
        schemaName: 'guild_ask',
        schema: askJsonSchema,
    });
    const latencyMs = Date.now() - startedAt;

    if (!result.ok) {
        await record({
            guildId: input.guildId,
            actorUserId: input.actorUserId,
            provider: providerId,
            model: config.model,
            status: result.kind,
            latencyMs,
            errorCode: result.message.slice(0, 200),
        });
        log.warn({ kind: result.kind, message: result.message }, 'ai call failed');
        return { ok: false, reason: 'เรียก AI ไม่สำเร็จ ลองอีกครั้งภายหลัง' };
    }

    let parsed;
    try {
        parsed = askAnswerSchema.safeParse(JSON.parse(result.raw));
    } catch {
        parsed = { success: false as const, error: undefined };
    }

    if (!parsed.success) {
        await record({
            guildId: input.guildId,
            actorUserId: input.actorUserId,
            provider: providerId,
            model: config.model,
            status: 'SCHEMA_REJECTED',
            latencyMs,
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
            errorCode: result.incomplete ? `incomplete:${result.incomplete}` : 'schema',
        });

        // AC-AI-05 — ผิด schema ต้อง reject ห้ามเอาไปแสดงเป็นข้อมูลยืนยัน
        return {
            ok: false,
            reason: result.incomplete
                ? 'AI ตอบไม่จบเพราะชนเพดาน token — ลองถามให้แคบลง'
                : 'คำตอบของ AI ไม่ตรงรูปแบบที่ตรวจสอบได้ จึงไม่แสดงผล',
        };
    }

    /**
     * AC-AI-02 — id ที่อ้างต้องมีอยู่จริง
     *
     * schema ที่ถูกต้องไม่ได้รับประกันว่า id ไม่ได้ถูกแต่งขึ้น รอบทดสอบแรกโมเดล
     * ยังเคยแต่งชื่อกฎที่ไม่มีอยู่ขึ้นมา ด่านนี้จึงจำเป็น ไม่ใช่ paranoia
     */
    const cited = parsed.data.citedRecordIds.filter((id) => bundle.knownIds.has(id));
    const dropped = parsed.data.citedRecordIds.filter((id) => !bundle.knownIds.has(id));

    if (dropped.length > 0) {
        log.warn({ dropped, model: config.model }, 'model cited ids that were not supplied');
    }

    const requestLogId = await record({
        guildId: input.guildId,
        actorUserId: input.actorUserId,
        provider: providerId,
        model: config.model,
        status: 'SUCCESS',
        latencyMs,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        sourceRecordIds: cited,
    });

    /**
     * เก็บข้อความหลังจากที่ผ่าน schema validation แล้ว
     *
     * ถ้าเก็บก่อน จะได้ประวัติที่มีคำตอบซึ่งระบบปฏิเสธไปแล้วปนอยู่ ทำให้ผู้ดูแล
     * เห็นคำตอบที่ไม่เคยถูกแสดงให้ใครและเข้าใจผิดว่ามันเคยออกไป
     */
    await recordTranscript({
        enabled: settings.aiStorePrompts,
        requestLogId,
        guildId: input.guildId,
        actorUserId: input.actorUserId,
        prompt: input.question,
        answer: parsed.data.answer,
    });

    /**
     * แปลง hash กลับเป็น mention ก่อนแสดง
     *
     * โมเดลเห็นแต่ hash (§11) แต่ผู้ดูแลต้องอ่านรู้เรื่อง — mapping อยู่ฝั่งเรา
     * จึงแปลงคืนตอนแสดงได้โดยที่ข้อมูลที่ออกไปนอกระบบยังเป็น hash
     */
    let answer = parsed.data.answer;
    for (const [hashed, userId] of bundle.memberMap) {
        answer = answer.replaceAll(hashed, `<@${userId}>`);
    }

    return {
        ok: true,
        answer,
        confident: parsed.data.confident,
        limitations: parsed.data.limitations,
        citedRecordIds: cited,
        droppedCitations: dropped,
        model: config.model,
        latencyMs,
    };
}

export type AskWebResult =
    | {
            ok: true;
            answer: string;
            confident: boolean;
            limitations: string;
            /** แหล่งเว็บที่คำตอบอ้างจริง — ผ่านการตรวจแล้วว่าอยู่ในชุดที่ดึงมา */
            sources: { title: string; url: string }[];
            citedRecordIds: string[];
            /** id ที่โมเดลอ้างแต่ไม่มีอยู่ในหลักฐานที่ป้อนไป — ถูกตัดออกแล้ว */
            droppedCitations: string[];
            retrieved: number;
            model: string;
            latencyMs: number;
        }
    | { ok: false; reason: string; blockers?: string[] };

/**
 * จำนวนและความยาวของหลักฐานจากเว็บ
 *
 * 4 × 500 ตัวอักษร ≈ 600 token เมื่อรวมกับ server facts (~1,500 token) แล้วยัง
 * อยู่ใต้เพดาน 8,000 TPM ของ free tier โดยเหลือที่ให้ output — ตัวเลขนี้มาจาก
 * การวัดจริง ไม่ใช่การเดา ถ้าเพิ่มต้องวัดใหม่
 */
const WEB_MAX_RESULTS = 4;
const WEB_EXCERPT_CHARS = 500;

/**
 * โหมดค้นเว็บ — `/ai web:true`
 *
 * ## ต่างจากรุ่นแรกอย่างไร
 *
 * รุ่นแรกให้ `groq/compound-mini` ค้นเองแล้วเจอสองปัญหาที่แก้ไม่ได้จากฝั่งเรา:
 * `search_settings` ของมันคุมขนาดผลไม่ได้ (มีแค่ include/exclude domains กับ
 * country) จึงชน `413` เมื่อผลค้นหายาว และ compound ไม่รองรับ `json_schema`
 * จึงไม่มี structured output ให้ตรวจตาม AC-AI-05
 *
 * รุ่นนี้ดึงผลเองจาก Tavily แล้วตัดให้พอดีงบ token ก่อนป้อนเข้า model ปกติ
 * ของ guild ผลคือได้ครบทั้งการค้นจริงทุกครั้ง, structured output และการตรวจ
 * ว่าที่อ้างมาอยู่ในหลักฐานจริง
 *
 * ## Tavily เห็นแค่คำถาม
 *
 * ข้อมูลของ guild ไม่ได้ถูกส่งไปที่ search provider เลย — มันเดินทางไปแค่ Groq
 * เหมือนโหมดปกติ สิ่งที่ออกไปถึง Tavily คือข้อความคำถามเท่านั้น (§11)
 */
export async function askWeb(input: {
    guildId: string;
    actorUserId: string;
    question: string;
    requestedModel?: string | null;
    /** ป้อนข้อมูลของ server ไปด้วย เพื่อให้ตอบคำถามที่ต้องใช้ทั้งสองแหล่ง */
    channelNames: Map<string, string>;
    roleNames: Map<string, string>;
    includeServerFacts: boolean;
}): Promise<AskWebResult> {
    if (!env.TAVILY_API_KEY) {
        return {
            ok: false,
            reason: 'โหมดค้นเว็บยังไม่ได้เปิดที่ระดับระบบ',
            blockers: ['ยังไม่ได้ตั้ง TAVILY_API_KEY'],
        };
    }

    const settings = await getGuildSettings(input.guildId);
    const availability = resolveAiAvailability(settings);

    /** เก็บไว้ทุกแถวของ log เพื่อให้ย้อนได้ว่าครั้งนั้นเรียกไปที่ผู้ให้บริการไหน */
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

    const limits = aiLimits();
    const [usage, userHourly, webToday] = await Promise.all([
        getAiUsage(input.guildId, settings.aiMonthlyRequestLimit),
        countUserRequestsLastHour(input.guildId, input.actorUserId),
        countWebSearchesToday(FEATURE_WEB),
    ]);

    const guard = async (
        status: AiRequestStatus,
        errorCode: string,
        reason: string,
        blockers?: string[],
    ): Promise<AskWebResult> => {
        await record({
            guildId: input.guildId,
            actorUserId: input.actorUserId,
            provider: providerId,
            feature: FEATURE_WEB,
            promptVersion: WEB_PROMPT_VERSION,
            schemaVersion: WEB_SCHEMA_VERSION,
            model: settings.aiDefaultModel ?? 'unknown',
            status,
            latencyMs: 0,
            errorCode,
        });
        return { ok: false, reason, blockers };
    };

    if (usage.exhausted) {
        return guard('BUDGET_EXCEEDED', 'guild_quota', 'โควตาของ server นี้หมดแล้ว', usage.reasons);
    }

    if (userHourly >= limits.perUserHourly) {
        return guard(
            'RATE_LIMITED',
            'user_hourly',
            `คุณถามครบ ${limits.perUserHourly} ครั้งในชั่วโมงนี้แล้ว ลองอีกครั้งภายหลัง`,
        );
    }

    // เพดานของทั้งระบบ ไม่ใช่ของ guild — โควตา Tavily เป็นก้อนเดียวของเจ้าของระบบ
    if (webToday >= env.AI_WEB_SEARCH_DAILY_LIMIT) {
        return guard(
            'RATE_LIMITED',
            'web_daily',
            `ระบบค้นเว็บครบ ${env.AI_WEB_SEARCH_DAILY_LIMIT} ครั้งของวันนี้แล้ว`,
        );
    }

    let config;
    try {
        config = await requireGuildAiConfig(settings, input.requestedModel);
    } catch (error) {
        return { ok: false, reason: error instanceof Error ? error.message : 'ตั้งค่า AI ไม่ถูกต้อง' };
    }

    const startedAt = Date.now();

    const search = await searchTavily({
        query: input.question,
        maxResults: WEB_MAX_RESULTS,
        excerptChars: WEB_EXCERPT_CHARS,
        timeoutMs: config.timeoutMs,
    });

    if (!search.ok) {
        await record({
            guildId: input.guildId,
            actorUserId: input.actorUserId,
            provider: providerId,
            feature: FEATURE_WEB,
            promptVersion: WEB_PROMPT_VERSION,
            schemaVersion: WEB_SCHEMA_VERSION,
            model: config.model,
            status: search.kind,
            latencyMs: Date.now() - startedAt,
            errorCode: search.message.slice(0, 200),
        });
        log.warn({ kind: search.kind, message: search.message }, 'tavily search failed');
        return { ok: false, reason: 'ค้นเว็บไม่สำเร็จ ลองอีกครั้งภายหลัง' };
    }

    if (search.evidence.length === 0) {
        return { ok: false, reason: 'ค้นเว็บแล้วไม่พบผลที่เกี่ยวข้อง ลองใช้คำค้นที่ต่างไป' };
    }

    /**
     * ป้อน server facts ไปด้วยตามที่ผู้ใช้เลือก
     *
     * ทำให้ตอบคำถามที่ต้องใช้ทั้งสองแหล่งได้ในครั้งเดียว และเพราะเราเป็นคนประกอบ
     * payload เอง จึงติดป้ายแยกแหล่งได้ ต่างจากรุ่นแรกที่ต้องแยกโหมดเพราะ
     * ไม่มีทางรู้ว่าประโยคไหนมาจากไหน
     */
    const bundle = input.includeServerFacts
        ? await buildGuildFacts({
                guildId: input.guildId,
                timezone: settings.timezone,
                channelNames: input.channelNames,
                roleNames: input.roleNames,
                now: new Date(),
            })
        : null;

    const result = await callStructured({
        apiKey: config.apiKey,
        baseUrl: config.baseUrl,
        apiStyle: config.apiStyle,
        model: config.model,
        timeoutMs: config.timeoutMs,
        maxRetries: config.maxRetries,
        maxOutputTokens: config.maxOutputTokens,
        instruction: WEB_INSTRUCTION,
        input: buildWebInput({
            question: input.question,
            evidence: search.evidence,
            serverFacts: bundle?.facts ?? null,
        }),
        schemaName: 'guild_web_ask',
        schema: webJsonSchema,
    });

    const latencyMs = Date.now() - startedAt;

    if (!result.ok) {
        await record({
            guildId: input.guildId,
            actorUserId: input.actorUserId,
            provider: providerId,
            feature: FEATURE_WEB,
            promptVersion: WEB_PROMPT_VERSION,
            schemaVersion: WEB_SCHEMA_VERSION,
            model: config.model,
            status: result.kind,
            latencyMs,
            errorCode: result.message.slice(0, 200),
        });
        log.warn({ kind: result.kind, message: result.message }, 'web ask failed');
        return { ok: false, reason: 'เรียก AI ไม่สำเร็จ ลองอีกครั้งภายหลัง' };
    }

    let parsed;
    try {
        parsed = webAnswerSchema.safeParse(JSON.parse(result.raw));
    } catch {
        parsed = { success: false as const };
    }

    if (!parsed.success) {
        await record({
            guildId: input.guildId,
            actorUserId: input.actorUserId,
            provider: providerId,
            feature: FEATURE_WEB,
            promptVersion: WEB_PROMPT_VERSION,
            schemaVersion: WEB_SCHEMA_VERSION,
            model: config.model,
            status: 'SCHEMA_REJECTED',
            latencyMs,
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
            errorCode: result.incomplete ? `incomplete:${result.incomplete}` : 'schema',
        });

        return {
            ok: false,
            reason: result.incomplete
                ? 'AI ตอบไม่จบเพราะชนเพดาน token — ลองถามให้แคบลง'
                : 'คำตอบของ AI ไม่ตรงรูปแบบที่ตรวจสอบได้ จึงไม่แสดงผล',
        };
    }

    /**
     * ตรวจว่าที่อ้างมาอยู่ในหลักฐานที่ป้อนไปจริง — ด่านเดียวกับโหมดปกติ
     *
     * ทำกับทั้ง web id และ record id เพราะ schema ที่ถูกต้องไม่ได้รับประกัน
     * ว่า id ไม่ได้ถูกแต่งขึ้น
     */
    const byId = new Map(search.evidence.map((item) => [item.id, item]));
    const citedWeb: WebEvidence[] = [];
    const dropped: string[] = [];

    for (const id of parsed.data.citedWebIds) {
        const found = byId.get(id);
        if (found) citedWeb.push(found);
        else dropped.push(id);
    }

    const citedRecords = parsed.data.citedRecordIds.filter((id) => bundle?.knownIds.has(id) ?? false);
    dropped.push(...parsed.data.citedRecordIds.filter((id) => !(bundle?.knownIds.has(id) ?? false)));

    if (dropped.length > 0) {
        log.warn({ dropped, model: config.model }, 'model cited evidence that was not supplied');
    }

    const requestLogId = await record({
        guildId: input.guildId,
        actorUserId: input.actorUserId,
        provider: providerId,
        feature: FEATURE_WEB,
        promptVersion: WEB_PROMPT_VERSION,
        schemaVersion: WEB_SCHEMA_VERSION,
        model: config.model,
        status: 'SUCCESS',
        latencyMs,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        sourceRecordIds: [...citedRecords, ...citedWeb.map((item) => item.url)].slice(0, 20),
    });

    await recordTranscript({
        enabled: settings.aiStorePrompts,
        requestLogId,
        guildId: input.guildId,
        actorUserId: input.actorUserId,
        prompt: input.question,
        answer: parsed.data.answer,
    });

    let answer = parsed.data.answer;
    for (const [hashed, userId] of bundle?.memberMap ?? []) {
        answer = answer.replaceAll(hashed, `<@${userId}>`);
    }

    return {
        ok: true,
        answer,
        confident: parsed.data.confident,
        limitations: parsed.data.limitations,
        sources: citedWeb.map((item) => ({ title: item.title, url: item.url })),
        citedRecordIds: citedRecords,
        droppedCitations: dropped,
        retrieved: search.evidence.length,
        model: config.model,
        latencyMs,
    };
}
