import cookie from '@fastify/cookie';
import cors from '@fastify/cors';
import Fastify from 'fastify';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import { env, isOAuthConfigured } from '../shared/env.js';
import { logger } from '../shared/logger.js';
import { registerAuth } from './plugins/auth.js';
import { aiRoutes } from './routes/ai.js';
import { appealRoutes } from './routes/appeals.js';
import { auditRoutes } from './routes/audit.js';
import { authRoutes } from './routes/auth.js';
import { cooldownRoutes } from './routes/cooldowns.js';
import { exemptionRoutes } from './routes/exemptions.js';
import { guildRoutes } from './routes/guilds.js';
import { healthRoutes } from './routes/health.js';
import { ruleRoutes } from './routes/rules.js';
import { scheduleRoutes } from './routes/schedules.js';

export async function buildApp(): Promise<FastifyInstance> {
    const app = Fastify({
        loggerInstance: logger.child({ component: 'api' }) as FastifyBaseLogger,
        // OAuth callback อยู่หลัง reverse proxy ตอน deploy จริง
        trustProxy: true,
    });

    /**
     * Dashboard รันคนละ origin กับ API จึงต้องเปิด CORS แบบระบุ origin ตรง ๆ
     * `credentials: true` จำเป็นเพราะ session อยู่ใน cookie ไม่ใช่ header
     * และห้ามใช้ origin `*` ร่วมกับ credentials
     */
    await app.register(cors, {
        origin: [env.DASHBOARD_ORIGIN],
        credentials: true,
        methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'],
    });

    await app.register(cookie, {
        // ลายเซ็น session ทำเองใน session-service จึงไม่ต้องให้ปลั๊กอินเซ็นซ้ำ
        parseOptions: { path: '/' },
    });

    await registerAuth(app);

    await app.register(healthRoutes);
    await app.register(authRoutes);
    await app.register(guildRoutes);
    await app.register(ruleRoutes);
    await app.register(exemptionRoutes);
    await app.register(cooldownRoutes);
    await app.register(auditRoutes);
    await app.register(appealRoutes);
    await app.register(scheduleRoutes);
    await app.register(aiRoutes);

    if (!isOAuthConfigured) {
        app.log.warn(
            'Discord OAuth2 ยังตั้งค่าไม่ครบ — endpoint ของ Dashboard จะตอบ 503 จนกว่าจะตั้ง ' +
                'DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET และ SESSION_SECRET',
        );
    }

    return app;
}
