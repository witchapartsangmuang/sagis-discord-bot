import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import { prisma } from '../../database/prisma.js';
import { env, requireOAuthConfig } from '../../shared/env.js';

export const SESSION_COOKIE = 'vg_session';

export type SessionUser = {
    sessionId: string;
    discordUserId: string;
    username: string;
    globalName: string | null;
    avatarHash: string | null;
};

/**
 * Session แบบ opaque id + HMAC
 *
 * cookie เก็บ `<sessionId>.<signature>` โดย sessionId เป็นค่าสุ่มที่ไม่มีความหมาย
 * ในตัวเอง สิทธิ์ทั้งหมดถูกคำนวณใหม่จาก Discord ทุก request จึงไม่มีข้อมูลสิทธิ์
 * ฝังใน cookie ให้ปลอมได้ (FR-AUTH-02)
 *
 * ลายเซ็นช่วยตัด request ที่เดา session id สุ่ม ๆ ออกก่อนถึง DB
 */
function sign(sessionId: string, secret: string): string {
    return createHmac('sha256', secret).update(sessionId).digest('base64url');
}

export function serializeSessionCookie(sessionId: string): string {
    const { sessionSecret } = requireOAuthConfig();
    return `${sessionId}.${sign(sessionId, sessionSecret)}`;
}

function parseSessionCookie(value: string): string | null {
    const separator = value.lastIndexOf('.');
    if (separator <= 0) return null;

    const sessionId = value.slice(0, separator);
    const signature = value.slice(separator + 1);

    const { sessionSecret } = requireOAuthConfig();
    const expected = sign(sessionId, sessionSecret);

    const given = Buffer.from(signature);
    const want = Buffer.from(expected);
    if (given.length !== want.length || !timingSafeEqual(given, want)) return null;

    return sessionId;
}

export async function createSession(user: {
    id: string;
    username: string;
    global_name: string | null;
    avatar: string | null;
}): Promise<string> {
    const sessionId = randomBytes(32).toString('base64url');

    await prisma.adminSession.create({
        data: {
            id: sessionId,
            discordUserId: user.id,
            username: user.username,
            globalName: user.global_name,
            avatarHash: user.avatar,
            expiresAt: new Date(Date.now() + env.SESSION_TTL_SECONDS * 1000),
        },
    });

    return sessionId;
}

export async function loadSession(cookieValue: string | undefined): Promise<SessionUser | null> {
    if (!cookieValue) return null;

    const sessionId = parseSessionCookie(cookieValue);
    if (!sessionId) return null;

    const session = await prisma.adminSession.findUnique({ where: { id: sessionId } });
    if (!session || session.revokedAt || session.expiresAt <= new Date()) return null;

    // อัปเดตแบบไม่รอ เพื่อไม่ให้ทุก request แบก latency ของการเขียน
    void prisma.adminSession
        .update({ where: { id: sessionId }, data: { lastSeenAt: new Date() } })
        .catch(() => undefined);

    return {
        sessionId: session.id,
        discordUserId: session.discordUserId,
        username: session.username,
        globalName: session.globalName,
        avatarHash: session.avatarHash,
    };
}

export async function revokeSession(sessionId: string): Promise<void> {
    await prisma.adminSession.updateMany({
        where: { id: sessionId, revokedAt: null },
        data: { revokedAt: new Date() },
    });
}
