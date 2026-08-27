import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../database/prisma.js';
import { AuditAction, recordAudit } from '../../modules/audit/audit-service.js';
import { parse, snowflakeRegex } from '../lib/validate.js';
import { requireGuildAccess } from '../plugins/auth.js';

const guildParams = z.object({ guildId: z.string().regex(snowflakeRegex) });

const createBody = z.object({
    kind: z.enum(['USER', 'ROLE']),
    targetId: z.string().regex(snowflakeRegex),
    note: z.string().max(200).optional(),
});

/** Phase 3 item 5 / DEC-03 — Exempt Role และ Exempt User Management */
export const exemptionRoutes: FastifyPluginAsync = async (app) => {
    app.get('/api/guilds/:guildId/exemptions', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const exemptions = await prisma.guildExemption.findMany({
            where: { guildId: params.guildId },
            orderBy: [{ kind: 'asc' }, { createdAt: 'asc' }],
        });

        return reply.send({ exemptions });
    });

    app.post('/api/guilds/:guildId/exemptions', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const body = parse(createBody, request.body, reply);
        if (!body) return reply;

        // ซ้ำแล้วถือว่าสำเร็จ ไม่ต้องให้ผู้ใช้เห็น error ที่ไม่มีความหมาย
        const created = await prisma.guildExemption.upsert({
            where: {
                guildId_kind_targetId: {
                    guildId: params.guildId,
                    kind: body.kind,
                    targetId: body.targetId,
                },
            },
            create: {
                guildId: params.guildId,
                kind: body.kind,
                targetId: body.targetId,
                note: body.note ?? null,
                createdBy: user.discordUserId,
            },
            update: { note: body.note ?? null },
        });

        await recordAudit({
            guildId: params.guildId,
            actorUserId: user.discordUserId,
            targetUserId: body.kind === 'USER' ? body.targetId : null,
            action: AuditAction.ExemptionAdded,
            result: 'SUCCESS',
            detail: `kind=${body.kind} targetId=${body.targetId}`,
        });

        return reply.code(201).send(created);
    });

    app.delete('/api/guilds/:guildId/exemptions/:exemptionId', async (request, reply) => {
        const params = parse(
            guildParams.extend({ exemptionId: z.string().min(1).max(64) }),
            request.params,
            reply,
        );
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        // ใส่ guildId ใน where ด้วย กันการลบข้อมูลของ server อื่นด้วย id ที่เดามา
        const deleted = await prisma.guildExemption.deleteMany({
            where: { id: params.exemptionId, guildId: params.guildId },
        });

        if (deleted.count === 0) {
            return reply.code(404).send({ error: 'not_found', message: 'ไม่พบรายการยกเว้นนี้' });
        }

        await recordAudit({
            guildId: params.guildId,
            actorUserId: user.discordUserId,
            action: AuditAction.ExemptionRemoved,
            result: 'SUCCESS',
            detail: `exemptionId=${params.exemptionId}`,
        });

        return reply.send({ ok: true });
    });
};
