import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../database/prisma.js';
import { containsAny, enumMatch, normalizeTerm } from '../lib/search.js';
import { parse, snowflakeRegex } from '../lib/validate.js';
import { requireGuildAccess } from '../plugins/auth.js';

const guildParams = z.object({ guildId: z.string().regex(snowflakeRegex) });

const auditQuery = z.object({
    action: z.string().min(1).max(64).optional(),
    channelId: z.string().regex(snowflakeRegex).optional(),
    targetUserId: z.string().regex(snowflakeRegex).optional(),
    result: z.enum(['SUCCESS', 'FAILED']).optional(),
    /** ค้นข้อความเดียวข้ามทุก field ที่อ่านได้ */
    q: z.string().max(200).optional(),
    from: z.coerce.date().optional(),
    to: z.coerce.date().optional(),
    limit: z.coerce.number().int().min(1).max(200).default(50),
    /** cursor pagination — id ของแถวสุดท้ายที่ได้รับไปแล้ว */
    cursor: z.string().min(1).max(64).optional(),
});

/** FR-WEB-07 — แสดง Audit Log พร้อมตัวกรองพื้นฐาน */
export const auditRoutes: FastifyPluginAsync = async (app) => {
    app.get('/api/guilds/:guildId/audit', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const query = parse(auditQuery, request.query, reply);
        if (!query) return reply;

        /**
         * ค้นข้ามทุก field ที่ผู้ดูแลเห็นในตาราง
         *
         * `result` เป็น enum จึงเทียบด้วย `in` ไม่ใช่ `contains` — Prisma ใช้
         * `contains` กับคอลัมน์ enum ไม่ได้และจะพังตอน runtime ไม่ใช่ตอน compile
         */
        const term = normalizeTerm(query.q);
        const termOr = term
            ? [
                    ...containsAny(
                        ['action', 'detail', 'targetUserId', 'actorUserId', 'channelId'],
                        term,
                    ),
                    ...(enumMatch('result', ['SUCCESS', 'FAILED'] as const, term)
                        ? [enumMatch('result', ['SUCCESS', 'FAILED'] as const, term)!]
                        : []),
                ]
            : [];

        const entries = await prisma.auditLog.findMany({
            where: {
                guildId: params.guildId,
                ...(termOr.length > 0 ? { OR: termOr } : {}),
                ...(query.action ? { action: query.action } : {}),
                ...(query.channelId ? { channelId: query.channelId } : {}),
                ...(query.targetUserId ? { targetUserId: query.targetUserId } : {}),
                ...(query.result ? { result: query.result } : {}),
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
            take: query.limit + 1,
            ...(query.cursor ? { cursor: { id: query.cursor }, skip: 1 } : {}),
        });

        // ขอเกินมา 1 แถวเพื่อรู้ว่ายังมีหน้าถัดไปไหม โดยไม่ต้อง count ทั้งตาราง
        const hasMore = entries.length > query.limit;
        const page = hasMore ? entries.slice(0, query.limit) : entries;

        return reply.send({
            entries: page,
            nextCursor: hasMore ? (page.at(-1)?.id ?? null) : null,
        });
    });

    /** รายการ action ที่มีจริงใน guild นี้ ใช้เติม dropdown ตัวกรอง */
    app.get('/api/guilds/:guildId/audit/actions', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const rows = await prisma.auditLog.groupBy({
            by: ['action'],
            where: { guildId: params.guildId },
            _count: { action: true },
            orderBy: { _count: { action: 'desc' } },
        });

        return reply.send({
            actions: rows.map((row) => ({ action: row.action, count: row._count.action })),
        });
    });
};
