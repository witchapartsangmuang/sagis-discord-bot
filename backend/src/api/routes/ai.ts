import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
    effectiveModels,
    guildProvider,
    modelCatalog,
    resolveAiAvailability,
    textModelsFor,
} from '../../ai/config.js';
import {
    nonModelService,
    PROVIDERS,
    providerOfKey,
    resolveProvider,
} from '../../ai/provider-registry.js';
import { listProviderModels } from '../../ai/services/responses-client.js';
import { getAiUsage } from '../../ai/services/usage-service.js';
import { prisma } from '../../database/prisma.js';
import { resolveUserDisplays } from '../../modules/discord/display-names.js';
import { AuditAction, recordAudit } from '../../modules/audit/audit-service.js';
import {
    clearGuildAiApiKey,
    getGuildAiApiKey,
    getGuildSettings,
    setGuildAiApiKey,
} from '../../modules/settings/guild-settings-service.js';
import { env } from '../../shared/env.js';
import { containsAny, enumMatch, normalizeTerm } from '../lib/search.js';
import { parse, snowflakeRegex } from '../lib/validate.js';
import { requireGuildAccess } from '../plugins/auth.js';

const guildParams = z.object({ guildId: z.string().regex(snowflakeRegex) });

const credentialBody = z.object({
    apiKey: z
        .string()
        .min(20, { message: 'API key สั้นเกินกว่าจะถูกต้อง' })
        .max(400)
        .refine((value) => value.trim() === value, {
            message: 'API key ต้องไม่มีช่องว่างนำหรือตามหลัง',
        })
        .refine((value) => !/\s/.test(value), { message: 'API key ต้องไม่มีช่องว่าง' }),
    /** ส่งมาพร้อม key เพื่อบันทึกทั้งคู่ในจังหวะเดียว เลี่ยงสภาพครึ่ง ๆ กลาง ๆ */
    provider: z.string().min(1).max(40).optional(),
});

/**
 * ด่านแรก — เทียบรูปแบบ key กับผู้ให้บริการที่เลือก
 *
 * เกิดขึ้นจริงมาแล้ว: key ของ Tavily ถูกบันทึกเป็น key ของโมเดลได้เพราะรูปแบบ
 * ผ่านทุกข้อ ผลคือหน้าเว็บขึ้นว่า "Configured" แต่ทุก request ตาย 401 —
 * สถานะที่ดูเหมือนถูกแต่ใช้ไม่ได้ แย่กว่าการปฏิเสธตั้งแต่ตอนบันทึก
 */
function judgeKeyFormat(apiKey: string, providerId: string | null): string | null {
    const foreign = nonModelService(apiKey);
    if (foreign) {
        return `นี่คือ key ของ ${foreign} ซึ่งใช้เรียกโมเดลไม่ได้`;
    }

    const detected = providerOfKey(apiKey);
    const chosen = resolveProvider(providerId);

    if (detected && detected.id !== chosen.id) {
        return `key นี้มีรูปแบบของ ${detected.label} แต่คุณเลือกผู้ให้บริการเป็น ${chosen.label} — เลือกให้ตรงกันก่อน`;
    }

    return null;
}

/**
 * ด่านสอง — ยิงถามปลายทางจริง ซึ่งเป็นตัวยืนยัน
 *
 * จำเป็นเพราะ prefix ปลอมได้ และผู้ให้บริการหลายเจ้า (Mistral, Cohere) ไม่มี
 * prefix เฉพาะตัวเลย ด่านแรกจึงเดาไม่ออก
 *
 * ถามแค่ปลายทางเดียวที่ตั้งไว้ **ห้ามไล่ยิงถามทุกเจ้าเพื่อหาว่าใครรับ key นี้**
 * เพราะนั่นคือการส่ง credential ของผู้ใช้ไปให้บริการที่ไม่เกี่ยวข้องเลย
 */
async function judgeKeyLive(apiKey: string, baseUrl: string): Promise<string | null> {
    const result = await listProviderModels({ apiKey, baseUrl, timeoutMs: 10_000 });

    if (!result.ok && /^(401|403)/.test(result.message)) {
        return `ผู้ให้บริการปฏิเสธ key นี้ (${result.message}) — ตรวจว่าคัดลอกมาครบและเป็น key ของปลายทางนี้`;
    }

    // ตรวจไม่ได้ (เน็ตล่ม/timeout) ไม่ควรกันผู้ดูแลจากการบันทึก key ที่ถูกต้อง
    return null;
}

export const aiRoutes: FastifyPluginAsync = async (app) => {
    /** ผู้ให้บริการที่ระบบรองรับ — Dashboard ใช้ทำ dropdown */
    app.get('/api/ai/providers', async (_request, reply) =>
        reply.send({
            providers: PROVIDERS.map((provider) => ({
                id: provider.id,
                label: provider.label,
                baseUrl: provider.baseUrl,
                apiStyle: provider.apiStyle,
                keyHint: provider.keyHint,
                docsUrl: provider.docsUrl,
            })),
            /** ว่าง = เจ้าของระบบไม่ได้จำกัดรายชื่อ model */
            catalog: modelCatalog(),
            /** ไม่ว่าง = env บังคับปลายทางทับผู้ให้บริการที่เลือก */
            baseUrlOverride: env.OPENAI_BASE_URL ?? null,
        }),
    );

    app.get('/api/guilds/:guildId/ai/usage', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const settings = await getGuildSettings(params.guildId);
        const availability = resolveAiAvailability(settings);
        const usage = await getAiUsage(params.guildId, settings.aiMonthlyRequestLimit);
        const provider = guildProvider(settings);

        return reply.send({
            availability,
            usage,
            /**
             * ส่งได้เฉพาะข้อมูลที่ไม่ใช่ความลับ — 4 ตัวท้ายกับเวลาที่ตั้ง
             * ตัว key และ ciphertext ไม่มีทางออกมาทางนี้เพราะไม่ได้อยู่ใน
             * `GuildSettingsView` ตั้งแต่ต้น (AC-AI-06)
             */
            credentials: {
                configured: settings.aiApiKeyConfigured,
                last4: settings.aiApiKeyLast4,
                setAt: settings.aiApiKeySetAt,
                setBy: settings.aiApiKeySetBy,
                provider: settings.aiApiKeyProvider,
            },
            provider: {
                id: provider.id,
                label: provider.label,
                baseUrl: env.OPENAI_BASE_URL ?? provider.baseUrl,
                apiStyle: provider.apiStyle,
                keyHint: provider.keyHint,
                docsUrl: provider.docsUrl,
            },
            models: {
                allowed: effectiveModels(settings),
                selected: settings.aiAllowedModels,
                default: settings.aiDefaultModel,
            },
            featuresImplemented: [] as string[],
        });
    });

    /**
     * รายชื่อ model สดจากผู้ให้บริการ
     *
     * ## ทำไมไม่ให้ Dashboard อ่านจากรายชื่อที่เขียนไว้
     *
     * รายชื่อในไฟล์ค้างเก่าและค้างจริง — `AI_MODEL_CATALOG` เคยเป็น model ของ Groq
     * พอเปลี่ยนไป Gemini ก็ผิดทั้งชุด และ Gemini ยัง list model ที่ปฏิเสธเมื่อเรียก
     * ด้วย key ใหม่ ("no longer available to new users") ซึ่งดักไว้ล่วงหน้าไม่ได้
     * ถามผู้ให้บริการทุกครั้งจึงได้ความจริงของวันนั้น
     */
    app.get('/api/guilds/:guildId/ai/models', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const settings = await getGuildSettings(params.guildId);

        if (!settings.aiApiKeyConfigured) {
            return reply.send({
                models: [],
                totalOffered: 0,
                reason: 'ยังไม่ได้ตั้ง API key จึงถามรายชื่อ model ไม่ได้',
            });
        }

        const apiKey = await getGuildAiApiKey(params.guildId);
        if (!apiKey) {
            return reply.send({
                models: [],
                totalOffered: 0,
                reason: 'อ่าน API key ของ server นี้ไม่ได้',
            });
        }

        const provider = guildProvider(settings);
        const result = await listProviderModels({
            apiKey,
            baseUrl: env.OPENAI_BASE_URL ?? provider.baseUrl,
            timeoutMs: env.OPENAI_TIMEOUT_MS,
        });

        if (!result.ok) {
            return reply.send({
                models: [],
                totalOffered: 0,
                reason: `ถามรายชื่อ model ไม่สำเร็จ: ${result.message}`,
            });
        }

        return reply.send({
            models: textModelsFor(settings, result.models),
            /** จำนวนดิบก่อนกรอง ใช้บอกผู้ดูแลว่ามีของถูกกรองออกไปเท่าไร */
            totalOffered: result.models.length,
            reason: null,
        });
    });


    /**
     * ประวัติการใช้ `/ai`
     *
     * ## ทำไมอ่านจาก AIRequestLog เป็นหลัก ไม่ใช่จากตารางข้อความ
     *
     * `AIRequestLog` มีทุกครั้งที่มีการเรียก รวมครั้งที่ถูกปฏิเสธเพราะโควตาหมด
     * หรือคำตอบผิด schema ส่วน `AIPromptTranscript` มีเฉพาะครั้งที่สำเร็จและ
     * ผู้ดูแลเปิดเก็บข้อความไว้ ถ้าไล่จากตารางข้อความจะเห็นแค่ครั้งที่ราบรื่น
     * แล้วเข้าใจผิดว่าไม่เคยมีปัญหา
     *
     * ข้อความจึงเป็นส่วนเสริมที่แนบเข้าไปเมื่อมี — แถวที่ไม่มีข้อความยังปรากฏ
     * พร้อมบอกว่าใครใช้ เมื่อไหร่ ไปที่ผู้ให้บริการไหน ใช้ token เท่าไร
     */
    app.get('/api/guilds/:guildId/ai/prompts', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const query = parse(
            z.object({
                limit: z.coerce.number().int().min(1).max(100).default(50),
                /** กรองตามผู้ใช้ ใช้ตอนตามรอยว่าใครถามอะไรไปบ้าง */
                actorUserId: z.string().regex(snowflakeRegex).optional(),
                /** ค้นข้อความเดียวข้ามทุก field รวมข้อความ prompt และคำตอบ */
                q: z.string().max(200).optional(),
                from: z.coerce.date().optional(),
                to: z.coerce.date().optional(),
            }),
            request.query,
            reply,
        );
        if (!query) return reply;

        const settings = await getGuildSettings(params.guildId);

        const term = normalizeTerm(query.q);

        /**
         * ข้อความ prompt/คำตอบอยู่คนละตาราง จึงต้องหา id ที่ตรงก่อนแล้วค่อยรวม
         *
         * ทำเป็นสองขั้นเพราะไม่มี relation ที่ระดับ DB (ดูเหตุผลใน schema) —
         * ถ้ามี relation จะเขียนเป็น `OR: [{ transcript: { prompt: ... } }]` ได้เลย
         */
        const matchedByText = term
            ? await prisma.aIPromptTranscript.findMany({
                    where: {
                        guildId: params.guildId,
                        OR: containsAny(['prompt', 'answer'], term),
                    },
                    select: { requestLogId: true },
                    take: 500,
                })
            : [];

        const statusMatch = term
            ? enumMatch(
                    'status',
                    [
                        'SUCCESS',
                        'SCHEMA_REJECTED',
                        'RATE_LIMITED',
                        'BUDGET_EXCEEDED',
                        'UPSTREAM_ERROR',
                        'TIMEOUT',
                        'BLOCKED_BY_MODERATION',
                    ] as const,
                    term,
                )
            : null;

        const termOr = term
            ? [
                    ...containsAny(
                        ['actorUserId', 'feature', 'provider', 'model', 'errorCode'],
                        term,
                    ),
                    ...(statusMatch ? [statusMatch] : []),
                    ...(matchedByText.length > 0
                        ? [{ id: { in: matchedByText.map((row) => row.requestLogId) } }]
                        : []),
                ]
            : [];

        const logs = await prisma.aIRequestLog.findMany({
            where: {
                guildId: params.guildId,
                ...(query.actorUserId ? { actorUserId: query.actorUserId } : {}),
                ...(termOr.length > 0 ? { OR: termOr } : {}),
                ...(query.from || query.to
                    ? {
                            createdAt: {
                                ...(query.from ? { gte: query.from } : {}),
                                ...(query.to ? { lte: query.to } : {}),
                            },
                        }
                    : {}),
            },
            orderBy: { createdAt: 'desc' },
            take: query.limit,
        });

        /**
         * ดึงข้อความเป็น batch เดียว ไม่ใช่ query ต่อแถว
         *
         * 50 แถว = 50 query ถ้าไล่ทีละอัน ซึ่งเป็น N+1 ที่หลีกเลี่ยงได้ง่าย
         * ด้วยการ `in` ครั้งเดียวแล้วทำ map
         */
        const transcripts = await prisma.aIPromptTranscript.findMany({
            where: { requestLogId: { in: logs.map((log) => log.id) } },
            select: { requestLogId: true, prompt: true, answer: true },
        });

        const textById = new Map(transcripts.map((row) => [row.requestLogId, row]));

        /**
         * แปลง snowflake เป็นชื่อที่อ่านออก — ชั้น display-names มี cache 5 นาที
         * อยู่แล้ว จึงไม่ยิง Discord ซ้ำทุกครั้งที่ refresh หน้า
         */
        const displays = await resolveUserDisplays(
            params.guildId,
            logs.map((log) => log.actorUserId),
        );

        return reply.send({
            /** false = ครั้งต่อไปจะไม่มีข้อความเก็บ ให้ UI บอกผู้ดูแลได้ */
            storingPrompts: settings.aiStorePrompts,
            retentionDays: settings.aiLogRetentionDays,
            entries: logs.map((log) => ({
                id: log.id,
                actorUserId: log.actorUserId,
                /**
                 * null = แปลงชื่อไม่ได้ เช่น actor ที่มาจาก script ไม่ใช่ผู้ใช้จริง
                 * ปล่อยให้ frontend ตัดสินใจว่าจะแสดงอะไรแทน
                 */
                actor: displays.get(log.actorUserId) ?? null,
                feature: log.feature,
                provider: log.provider,
                model: log.model,
                status: log.status,
                inputTokens: log.inputTokens,
                outputTokens: log.outputTokens,
                latencyMs: log.latencyMs,
                citedCount: log.sourceRecordIds.length,
                errorCode: log.errorCode,
                createdAt: log.createdAt,
                /** null = ครั้งนั้นไม่ได้เก็บข้อความไว้ */
                prompt: textById.get(log.id)?.prompt ?? null,
                answer: textById.get(log.id)?.answer ?? null,
            })),
        });
    });

    /**
     * บันทึก API key ของ guild
     *
     * เป็น endpoint แยก ไม่ใช่ field ใน `PATCH /settings` เพราะ handler ของ
     * settings เขียน audit ด้วยการไล่ `Object.entries(body)` ต่อเป็น `key=value`
     * ถ้า API key เดินผ่านทางนั้น มันจะไปโผล่ใน Audit Log ทันที (ผิด AC-AI-06)
     */
    app.put('/api/guilds/:guildId/ai/credentials', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const body = parse(credentialBody, request.body, reply);
        if (!body) return reply;

        if (body.provider && !PROVIDERS.some((provider) => provider.id === body.provider)) {
            return reply
                .code(400)
                .send({ error: 'unknown_provider', message: `ไม่รู้จักผู้ให้บริการ ${body.provider}` });
        }

        const current = await getGuildSettings(params.guildId);
        const providerId = body.provider ?? current.aiProvider;

        const formatIssue = judgeKeyFormat(body.apiKey, providerId);
        if (formatIssue) {
            return reply.code(400).send({ error: 'wrong_provider_key', message: formatIssue });
        }

        const provider = resolveProvider(providerId);
        const liveIssue = await judgeKeyLive(body.apiKey, env.OPENAI_BASE_URL ?? provider.baseUrl);
        if (liveIssue) {
            return reply.code(400).send({ error: 'invalid_api_key', message: liveIssue });
        }

        const saved = await setGuildAiApiKey({
            guildId: params.guildId,
            apiKey: body.apiKey,
            actorUserId: user.discordUserId,
            providerId: body.provider ?? null,
        });

        /**
         * audit บันทึกแค่ว่า "มีการตั้ง key" กับ 4 ตัวท้าย
         * ห้ามใส่ค่า key ลง detail ไม่ว่าจะตัดทอนแค่ไหนก็ตาม (AC-AI-06)
         */
        await recordAudit({
            guildId: params.guildId,
            actorUserId: user.discordUserId,
            action: AuditAction.AiCredentialSet,
            result: 'SUCCESS',
            detail: `provider=${provider.id} last4=${saved.aiApiKeyLast4 ?? '????'}`,
        });

        return reply.send({
            configured: saved.aiApiKeyConfigured,
            last4: saved.aiApiKeyLast4,
            setAt: saved.aiApiKeySetAt,
            setBy: saved.aiApiKeySetBy,
            provider: saved.aiApiKeyProvider,
        });
    });

    app.delete('/api/guilds/:guildId/ai/credentials', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        await clearGuildAiApiKey(params.guildId);

        await recordAudit({
            guildId: params.guildId,
            actorUserId: user.discordUserId,
            action: AuditAction.AiCredentialCleared,
            result: 'SUCCESS',
            detail: null,
        });

        return reply.code(204).send();
    });
};
