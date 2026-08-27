import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { listAppeals, reviewAppeal } from '../../modules/appeals/appeal-service.js';
import { manualUnlock } from '../../modules/voice-guard/manual-unlock.js';
import { resolveUserDisplays } from '../../modules/discord/display-names.js';
import { parse, snowflakeRegex } from '../lib/validate.js';
import { requireGuildAccess } from '../plugins/auth.js';

const guildParams = z.object({ guildId: z.string().regex(snowflakeRegex) });
const appealParams = guildParams.extend({ appealId: z.string().min(1).max(64) });

const reviewBody = z.object({
    decision: z.enum(['APPROVE', 'REJECT']),
    note: z.string().max(300).optional(),
});

/** Phase 4B item 3 — Appeal Review จาก Dashboard */
export const appealRoutes: FastifyPluginAsync = async (app) => {
    app.get('/api/guilds/:guildId/appeals', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const query = parse(
            z.object({
                status: z.enum(['PENDING', 'APPROVED', 'REJECTED']).optional(),
                limit: z.coerce.number().int().min(1).max(100).default(50),
            }),
            request.query,
            reply,
        );
        if (!query) return reply;

        const appeals = await listAppeals({
            guildId: params.guildId,
            status: query.status,
            limit: query.limit,
        });

        /**
         * ผู้ดูแลต้องอ่านออกว่าใครยื่นคำร้อง ไม่ใช่เลข snowflake
         *
         * resolve ทั้งผู้ยื่นและผู้พิจารณาในครั้งเดียว เพราะชั้น display-names
         * รวม id ที่ซ้ำกันให้อยู่แล้วและมี cache 5 นาที
         */
        const displays = await resolveUserDisplays(params.guildId, [
            ...appeals.map((appeal) => appeal.userId),
            ...appeals.flatMap((appeal) => (appeal.reviewedBy ? [appeal.reviewedBy] : [])),
        ]);

        return reply.send({
            appeals: appeals.map((appeal) => ({
                ...appeal,
                user: displays.get(appeal.userId) ?? null,
                reviewer: appeal.reviewedBy ? (displays.get(appeal.reviewedBy) ?? null) : null,
            })),
        });
    });

    app.post('/api/guilds/:guildId/appeals/:appealId/review', async (request, reply) => {
        const params = parse(appealParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const body = parse(reviewBody, request.body, reply);
        if (!body) return reply;

        const result = await reviewAppeal({
            appealId: params.appealId,
            guildId: params.guildId,
            reviewerId: user.discordUserId,
            decision: body.decision,
            note: body.note,
            // API ไม่มี gateway จึงปลดผ่าน REST — ตรรกะการพิจารณายังเป็นตัวเดียวกับฝั่ง bot
            performUnlock: async (cooldownId, reason) => {
                const outcome = await manualUnlock({
                    cooldownId,
                    guildId: params.guildId,
                    actorUserId: user.discordUserId,
                    reason,
                });
                return outcome.status === 'RELEASED' || outcome.status === 'CHANNEL_GONE';
            },
        });

        if (result.status === 'NOT_FOUND') {
            return reply.code(404).send({ error: 'not_found', message: 'ไม่พบคำร้องนี้' });
        }

        if (result.status === 'NOT_PENDING') {
            return reply
                .code(409)
                .send({ error: 'not_pending', message: 'คำร้องนี้ถูกพิจารณาไปแล้ว' });
        }

        return reply.send({ status: result.status, unlocked: result.unlocked });
    });
};
