import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../database/prisma.js';
import { listLeavesSince } from '../../modules/voice-guard/leave-tracker.js';
import { manualUnlock } from '../../modules/voice-guard/manual-unlock.js';
import { resolveRule } from '../../modules/voice-guard/rule-service.js';
import { parse, snowflakeRegex } from '../lib/validate.js';
import { requireGuildAccess } from '../plugins/auth.js';

const guildParams = z.object({ guildId: z.string().regex(snowflakeRegex) });

const cooldownParams = guildParams.extend({ cooldownId: z.string().min(1).max(64) });

/** เหตุผลบังคับกรอก เพื่อให้ Audit Log มีความหมายจริง ไม่ใช่แค่ชื่อผู้กด */
const releaseBody = z.object({ reason: z.string().min(3).max(300) });

export const cooldownRoutes: FastifyPluginAsync = async (app) => {
  /** FR-WEB-05 — แสดงสมาชิกที่ถูกระงับและเวลาคงเหลือ */
  app.get('/api/guilds/:guildId/cooldowns', async (request, reply) => {
    const params = parse(guildParams, request.params, reply);
    if (!params) return reply;

    const user = await requireGuildAccess(request, reply, params.guildId);
    if (!user) return reply;

    const query = parse(
      z.object({
        status: z.enum(['ACTIVE', 'EXPIRED', 'MANUALLY_RELEASED', 'FAILED']).optional(),
        limit: z.coerce.number().int().min(1).max(200).default(50),
      }),
      request.query,
      reply,
    );
    if (!query) return reply;

    const cooldowns = await prisma.voiceCooldown.findMany({
      where: { guildId: params.guildId, status: query.status ?? 'ACTIVE' },
      orderBy: query.status && query.status !== 'ACTIVE' ? { lockedAt: 'desc' } : { expiresAt: 'asc' },
      take: query.limit,
    });

    const now = Date.now();

    return reply.send({
      cooldowns: cooldowns.map((cooldown) => ({
        ...cooldown,
        remainingSeconds:
          cooldown.status === 'ACTIVE'
            ? Math.max(0, Math.round((cooldown.expiresAt.getTime() - now) / 1000))
            : 0,
      })),
    });
  });

  /**
   * หลักฐานเบื้องหลัง cooldown หนึ่งใบ
   *
   * ใช้ตอบคำถาม "ทำไมคนนี้ถูกระงับ" ด้วย leave event จริงในหน้าต่างเวลาที่ใช้ตัดสิน
   * เป็นฐานข้อมูลเดียวกับที่ Explain Lock ของ Phase 5 จะเรียกใช้ (AC-AI-02)
   */
  app.get('/api/guilds/:guildId/cooldowns/:cooldownId/evidence', async (request, reply) => {
    const params = parse(cooldownParams, request.params, reply);
    if (!params) return reply;

    const user = await requireGuildAccess(request, reply, params.guildId);
    if (!user) return reply;

    const cooldown = await prisma.voiceCooldown.findUnique({ where: { id: params.cooldownId } });
    if (!cooldown || cooldown.guildId !== params.guildId) {
      return reply.code(404).send({ error: 'not_found', message: 'ไม่พบ cooldown นี้' });
    }

    const rule = await resolveRule(cooldown.guildId, cooldown.channelId);
    const windowStart = new Date(cooldown.lockedAt.getTime() - rule.windowSeconds * 1000);

    const [events, warnings] = await Promise.all([
      listLeavesSince({
        guildId: cooldown.guildId,
        channelId: cooldown.channelId,
        userId: cooldown.userId,
        since: windowStart,
        includeIgnored: true,
      }),
      prisma.voiceWarning.findMany({
        where: {
          guildId: cooldown.guildId,
          channelId: cooldown.channelId,
          userId: cooldown.userId,
          createdAt: { gte: windowStart },
        },
        orderBy: { createdAt: 'asc' },
      }),
    ]);

    return reply.send({
      cooldown,
      ruleAtDecision: { version: cooldown.ruleVersion, ...rule },
      windowStart,
      leaveEvents: events,
      warnings,
    });
  });

  /** FR-WEB-06 / AC-06 — ผู้ดูแลปลดระงับก่อนกำหนด */
  app.post('/api/guilds/:guildId/cooldowns/:cooldownId/release', async (request, reply) => {
    const params = parse(cooldownParams, request.params, reply);
    if (!params) return reply;

    const user = await requireGuildAccess(request, reply, params.guildId);
    if (!user) return reply;

    const body = parse(releaseBody, request.body, reply);
    if (!body) return reply;

    const result = await manualUnlock({
      cooldownId: params.cooldownId,
      guildId: params.guildId,
      actorUserId: user.discordUserId,
      reason: body.reason,
    });

    if (result.status === 'NOT_ACTIVE') {
      return reply
        .code(409)
        .send({ error: 'not_active', message: 'cooldown นี้ถูกปิดไปแล้วหรือไม่มีอยู่' });
    }

    if (result.status === 'FAILED') {
      return reply.code(502).send({
        error: 'discord_error',
        message: 'คืน permission ไม่สำเร็จ ตรวจสิทธิ์ของ bot แล้วลองอีกครั้ง',
        detail: result.message,
      });
    }

    return reply.send({ status: result.status });
  });
};
