import type { FastifyPluginAsync } from 'fastify';
import { prisma } from '../../database/prisma.js';
import { isOAuthConfigured } from '../../shared/env.js';

export const healthRoutes: FastifyPluginAsync = async (app) => {
    // ไม่ต้อง async — Fastify รับค่าที่ return ตรง ๆ ได้ และที่นี่ไม่มีอะไรต้องรอ
    app.get('/health', () => ({ status: 'ok', uptime: process.uptime() }));

    /**
     * Readiness — ตรวจว่าต่อ DB ได้จริง ไม่ใช่แค่ process ยังอยู่
     * ใช้กับ orchestrator ที่ต้องรู้ว่าควรส่ง traffic เข้ามาหรือยัง
     */
    app.get('/ready', async (_request, reply) => {
        try {
            await prisma.$queryRaw`SELECT 1`;
        } catch (error) {
            app.log.error({ err: error }, 'readiness check failed');
            return reply.code(503).send({ status: 'unavailable', database: false });
        }

        return reply.send({
            status: 'ok',
            database: true,
            oauthConfigured: isOAuthConfigured,
        });
    });
};
