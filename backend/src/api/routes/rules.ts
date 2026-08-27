import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { AuditAction, recordAudit } from '../../modules/audit/audit-service.js';
import { listRuleHistory, listRules, upsertRule } from '../../modules/voice-guard/rule-service.js';
import { parse, snowflakeRegex } from '../lib/validate.js';
import { requireGuildAccess } from '../plugins/auth.js';

const guildParams = z.object({ guildId: z.string().regex(snowflakeRegex) });

const channelParams = guildParams.extend({
    channelId: z.string().regex(snowflakeRegex),
});

/**
 * FR-WEB-04 — ตั้งค่า Time Window, Allowed Leave Count และ Cooldown
 *
 * ขอบเขตค่าถูกจำกัดที่ API ไม่ใช่แค่ที่ UI เพราะ client ปลอม request ได้
 * เพดาน 24 ชั่วโมงกัน cooldown ที่ยาวจนกลายเป็นการแบนถาวรโดยไม่มี audit
 */
const ruleBody = z.object({
    windowSeconds: z.number().int().min(10).max(86_400).optional(),
    allowedLeaveCount: z.number().int().min(0).max(1_000).optional(),
    cooldownSeconds: z.number().int().min(10).max(86_400).optional(),
    countChannelMoves: z.boolean().optional(),
    enabled: z.boolean().optional(),
    // Phase 4B — Progressive Cooldown
    progressiveEnabled: z.boolean().optional(),
    /** step สุดท้ายเป็นเพดาน จึงจำกัดจำนวน step ไม่ให้ยาวเกินจำเป็น */
    progressiveSteps: z.array(z.number().int().min(10).max(86_400)).min(1).max(10).optional(),
    escalationResetSeconds: z.number().int().min(60).max(2_592_000).optional(),
});

export const ruleRoutes: FastifyPluginAsync = async (app) => {
    app.get('/api/guilds/:guildId/rules', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        return reply.send({ rules: await listRules(params.guildId) });
    });

    app.put('/api/guilds/:guildId/rules/:channelId', async (request, reply) => {
        const params = parse(channelParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const body = parse(ruleBody, request.body, reply);
        if (!body) return reply;

        if (Object.keys(body).length === 0) {
            return reply.code(400).send({ error: 'empty_patch', message: 'ต้องระบุค่าที่จะแก้อย่างน้อย 1 ค่า' });
        }

        const saved = await upsertRule({
            guildId: params.guildId,
            channelId: params.channelId,
            actorUserId: user.discordUserId,
            values: body,
        });

        // FR-AUD-01 — Rule Change ต้องมี Audit Log แยกจาก Rule Change History
        await recordAudit({
            guildId: params.guildId,
            channelId: params.channelId,
            actorUserId: user.discordUserId,
            action: AuditAction.RuleChanged,
            result: 'SUCCESS',
            detail:
                `version=${saved.version} window=${saved.windowSeconds}s ` +
                `allowed=${saved.allowedLeaveCount} cooldown=${saved.cooldownSeconds}s ` +
                `moves=${saved.countChannelMoves} enabled=${saved.enabled}`,
        });

        return reply.send(saved);
    });

    /** Phase 3 item 9 — Rule Change History */
    app.get('/api/guilds/:guildId/rules/history', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const query = parse(
            z.object({ channelId: z.string().regex(snowflakeRegex).optional() }),
            request.query,
            reply,
        );
        if (!query) return reply;

        return reply.send({ history: await listRuleHistory(params.guildId, query.channelId) });
    });
};
