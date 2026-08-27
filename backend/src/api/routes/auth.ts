import type { FastifyPluginAsync } from 'fastify';
import {
    buildAuthorizeUrl,
    createOAuthState,
    dashboardUrl,
    exchangeCodeForIdentity,
} from '../../modules/auth/oauth-service.js';
import {
    createSession,
    revokeSession,
    serializeSessionCookie,
    SESSION_COOKIE,
} from '../../modules/auth/session-service.js';
import { env, isOAuthConfigured, isProduction } from '../../shared/env.js';
import { logger } from '../../shared/logger.js';
import { requireUser } from '../plugins/auth.js';

const log = logger.child({ component: 'auth-route' });

const STATE_COOKIE = 'vg_oauth_state';
const STATE_TTL_SECONDS = 600;

const cookieBase = {
    httpOnly: true,
    sameSite: 'lax' as const,
    secure: isProduction,
    path: '/',
};

/**
 * FR-WEB-01 — Discord OAuth2 Login และ Session Management
 *
 * Redirect URI ที่ต้องลงทะเบียนใน Discord Developer Portal คือค่าของ
 * `DISCORD_OAUTH_REDIRECT_URI` ซึ่งชี้มาที่ `GET /api/auth/discord/callback`
 * ของ backend ตัวนี้ ไม่ใช่ของ frontend เพราะ backend เป็นเจ้าของ API contract
 * และเป็นที่เดียวที่ถือ client secret
 */
export const authRoutes: FastifyPluginAsync = async (app) => {
    app.get('/api/auth/discord/login', async (request, reply) => {
        if (!isOAuthConfigured) {
            return reply.code(503).send({
                error: 'oauth_not_configured',
                message: 'ยังไม่ได้ตั้งค่า DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET และ SESSION_SECRET',
            });
        }

        const state = createOAuthState();

        // state เก็บใน cookie แล้วเทียบตอน callback เพื่อกัน CSRF ของ OAuth flow
        reply.setCookie(STATE_COOKIE, state, { ...cookieBase, maxAge: STATE_TTL_SECONDS });

        return reply.redirect(buildAuthorizeUrl(state));
    });

    app.get('/api/auth/discord/callback', async (request, reply) => {
        const query = request.query as { code?: string; state?: string; error?: string };

        if (query.error) {
            return reply.redirect(dashboardUrl(`/login?error=${encodeURIComponent(query.error)}`));
        }

        const expectedState = request.cookies[STATE_COOKIE];
        reply.clearCookie(STATE_COOKIE, cookieBase);

        if (!query.code || !query.state || !expectedState || query.state !== expectedState) {
            log.warn({ hasCode: Boolean(query.code), stateMatched: query.state === expectedState }, 'oauth callback rejected');
            return reply.redirect(dashboardUrl('/login?error=invalid_state'));
        }

        try {
            const user = await exchangeCodeForIdentity(query.code);
            const sessionId = await createSession(user);

            reply.setCookie(SESSION_COOKIE, serializeSessionCookie(sessionId), {
                ...cookieBase,
                maxAge: env.SESSION_TTL_SECONDS,
            });

            log.info({ discordUserId: user.id, username: user.username }, 'admin logged in');
            return reply.redirect(dashboardUrl('/'));
        } catch (error) {
            log.error({ err: error }, 'oauth callback failed');
            return reply.redirect(dashboardUrl('/login?error=oauth_failed'));
        }
    });

    app.post('/api/auth/logout', async (request, reply) => {
        if (request.sessionUser) {
            await revokeSession(request.sessionUser.sessionId);
        }

        reply.clearCookie(SESSION_COOKIE, cookieBase);
        return reply.send({ ok: true });
    });

    app.get('/api/auth/me', async (request, reply) => {
        const user = requireUser(request, reply);
        if (!user) return reply;

        return reply.send({
            discordUserId: user.discordUserId,
            username: user.username,
            globalName: user.globalName,
            avatarUrl: user.avatarHash
                ? `https://cdn.discordapp.com/avatars/${user.discordUserId}/${user.avatarHash}.png?size=64`
                : null,
        });
    });
};
