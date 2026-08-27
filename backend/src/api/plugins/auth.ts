import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { canManageGuild } from '../../modules/auth/authorization-service.js';
import { loadSession, SESSION_COOKIE, type SessionUser } from '../../modules/auth/session-service.js';
import { isOAuthConfigured } from '../../shared/env.js';

declare module 'fastify' {
    interface FastifyRequest {
        sessionUser: SessionUser | null;
    }
}

/**
 * NFR-05 / FR-AUTH-02 — ประตูเดียวที่ทุก endpoint ต้องผ่าน
 *
 * แยกเป็น 2 ชั้น:
 *     `requireUser`                ยืนยันว่ามี session จริง
 *     `requireGuildAccess` ยืนยันว่า session นั้นมีสิทธิ์บริหาร guild ที่ระบุใน path
 *
 * ชั้นที่สองสำคัญที่สุด เพราะ `guildId` มาจาก URL ที่ client ควบคุมได้ทั้งหมด
 * จึงต้องถาม Discord ใหม่ทุกครั้ง ไม่ใช้ค่าที่ frontend ส่งมาเป็นหลักฐาน
 */
export async function registerAuth(app: FastifyInstance): Promise<void> {
    app.decorateRequest('sessionUser', null);

    app.addHook('onRequest', async (request) => {
        if (!isOAuthConfigured) {
            request.sessionUser = null;
            return;
        }

        const cookie = request.cookies[SESSION_COOKIE];
        request.sessionUser = await loadSession(cookie);
    });

    await Promise.resolve();
}

export function requireUser(request: FastifyRequest, reply: FastifyReply): SessionUser | null {
    if (!isOAuthConfigured) {
        void reply.code(503).send({
            error: 'oauth_not_configured',
            message: 'ยังไม่ได้ตั้งค่า DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET และ SESSION_SECRET',
        });
        return null;
    }

    if (!request.sessionUser) {
        void reply.code(401).send({ error: 'unauthenticated', message: 'ต้อง login ก่อน' });
        return null;
    }

    return request.sessionUser;
}

/**
 * คืน user เมื่อผ่านทั้งการ login และการตรวจสิทธิ์ใน guild นั้น
 * ถ้าไม่ผ่านจะตอบ reply ให้แล้วคืน null — handler แค่ `if (!user) return;`
 */
export async function requireGuildAccess(
    request: FastifyRequest,
    reply: FastifyReply,
    guildId: string,
): Promise<SessionUser | null> {
    const user = requireUser(request, reply);
    if (!user) return null;

    const allowed = await canManageGuild(guildId, user.discordUserId);
    if (!allowed) {
        // ตอบ 404 ไม่ใช่ 403 เพื่อไม่บอกใบ้ว่า guild นี้มีอยู่จริงหรือไม่
        void reply.code(404).send({ error: 'guild_not_found', message: 'ไม่พบ server นี้' });
        return null;
    }

    return user;
}
