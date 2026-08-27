import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../database/prisma.js';
import { AuditAction, recordAudit } from '../../modules/audit/audit-service.js';
import { listSchedules } from '../../modules/voice-guard/schedule-service.js';
import { parse, snowflakeRegex } from '../lib/validate.js';
import { requireGuildAccess } from '../plugins/auth.js';

const guildParams = z.object({ guildId: z.string().regex(snowflakeRegex) });

const MINUTES_PER_DAY = 24 * 60;

const createBody = z
    .object({
        channelId: z.string().regex(snowflakeRegex),
        dayOfWeek: z.number().int().min(0).max(6),
        startMinute: z.number().int().min(0).max(MINUTES_PER_DAY - 1),
        endMinute: z.number().int().min(0).max(MINUTES_PER_DAY - 1),
        windowSeconds: z.number().int().min(10).max(86_400).nullable().optional(),
        allowedLeaveCount: z.number().int().min(0).max(1_000).nullable().optional(),
        cooldownSeconds: z.number().int().min(10).max(86_400).nullable().optional(),
        enabled: z.boolean().default(true),
        priority: z.number().int().min(0).max(100).default(0),
        note: z.string().max(200).optional(),
    })
    .refine((value) => value.startMinute !== value.endMinute, {
        message: 'startMinute และ endMinute ต้องไม่เท่ากัน มิฉะนั้นช่วงเวลาจะว่างเปล่า',
        path: ['endMinute'],
    })
    .refine(
        (value) =>
            value.windowSeconds !== undefined ||
            value.allowedLeaveCount !== undefined ||
            value.cooldownSeconds !== undefined,
        { message: 'ต้องระบุค่าที่จะทับอย่างน้อย 1 ค่า', path: ['windowSeconds'] },
    );

/**
 * Phase 4B item 4 — Scheduled Rules ตามวันและเวลา
 *
 * `startMinute > endMinute` แปลว่าคร่อมเที่ยงคืน และยึด `dayOfWeek` เป็นวันที่เริ่ม
 */
export const scheduleRoutes: FastifyPluginAsync = async (app) => {
    app.get('/api/guilds/:guildId/schedules', async (request, reply) => {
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

        return reply.send({ schedules: await listSchedules(params.guildId, query.channelId) });
    });

    app.post('/api/guilds/:guildId/schedules', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const body = parse(createBody, request.body, reply);
        if (!body) return reply;

        const created = await prisma.scheduledRule.create({
            data: {
                guildId: params.guildId,
                channelId: body.channelId,
                dayOfWeek: body.dayOfWeek,
                startMinute: body.startMinute,
                endMinute: body.endMinute,
                windowSeconds: body.windowSeconds ?? null,
                allowedLeaveCount: body.allowedLeaveCount ?? null,
                cooldownSeconds: body.cooldownSeconds ?? null,
                enabled: body.enabled,
                priority: body.priority,
                note: body.note ?? null,
                createdBy: user.discordUserId,
            },
        });

        await recordAudit({
            guildId: params.guildId,
            channelId: body.channelId,
            actorUserId: user.discordUserId,
            action: AuditAction.ScheduleChanged,
            result: 'SUCCESS',
            detail: `created scheduleId=${created.id} day=${body.dayOfWeek} ${body.startMinute}-${body.endMinute}`,
        });

        return reply.code(201).send(created);
    });

    app.delete('/api/guilds/:guildId/schedules/:scheduleId', async (request, reply) => {
        const params = parse(
            guildParams.extend({ scheduleId: z.string().min(1).max(64) }),
            request.params,
            reply,
        );
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        // ใส่ guildId ใน where กันการลบข้อมูลของ server อื่นด้วย id ที่เดามา
        const deleted = await prisma.scheduledRule.deleteMany({
            where: { id: params.scheduleId, guildId: params.guildId },
        });

        if (deleted.count === 0) {
            return reply.code(404).send({ error: 'not_found', message: 'ไม่พบช่วงเวลานี้' });
        }

        await recordAudit({
            guildId: params.guildId,
            actorUserId: user.discordUserId,
            action: AuditAction.ScheduleChanged,
            result: 'SUCCESS',
            detail: `deleted scheduleId=${params.scheduleId}`,
        });

        return reply.send({ ok: true });
    });
};
