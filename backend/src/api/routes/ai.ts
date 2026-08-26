import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { resolveAiAvailability } from '../../ai/config.js';
import { getAiUsage } from '../../ai/services/usage-service.js';
import { getGuildSettings } from '../../modules/settings/guild-settings-service.js';
import { parse, snowflakeRegex } from '../lib/validate.js';
import { requireGuildAccess } from '../plugins/auth.js';

const guildParams = z.object({ guildId: z.string().regex(snowflakeRegex) });

/**
 * §11 — `GET /ai/usage` ตัวเดียวที่ทำได้ตอนนี้
 *
 * endpoint ที่เรียก OpenAI จริง (`explain-lock`, `summarize`, `ask`,
 * `recommend-rule`, `feedback`) ยังไม่ได้ทำ — รอ DEC-AI-01 ถึง 07 ที่ยัง Pending
 *
 * ตัวนี้อ่านจาก `AIRequestLog` เท่านั้น ไม่แตะ OpenAI จึงใช้ได้แม้ยังไม่ตั้ง key
 * และเป็นตัวที่บอกผู้ดูแลว่าเหลือต้องตั้งค่าอะไรก่อนเปิด AI
 */
export const aiRoutes: FastifyPluginAsync = async (app) => {
  app.get('/api/guilds/:guildId/ai/usage', async (request, reply) => {
    const params = parse(guildParams, request.params, reply);
    if (!params) return reply;

    const user = await requireGuildAccess(request, reply, params.guildId);
    if (!user) return reply;

    const settings = await getGuildSettings(params.guildId);
    const availability = resolveAiAvailability(settings);
    const usage = await getAiUsage(params.guildId, settings.aiMonthlyRequestLimit);

    return reply.send({
      availability,
      usage,
      /** ยังไม่มี endpoint ที่เรียก OpenAI — บอก UI ไว้ตรง ๆ ไม่ให้เข้าใจผิด */
      featuresImplemented: [] as string[],
    });
  });
};
