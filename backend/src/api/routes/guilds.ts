import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../database/prisma.js';
import { AuditAction, recordAudit } from '../../modules/audit/audit-service.js';
import { listManageableGuilds } from '../../modules/auth/authorization-service.js';
import {
  computeBotChannelCapability,
  getBotUser,
  getGuild,
  getGuildChannels,
  getGuildMember,
  getGuildRoles,
  TEXT_CHANNEL_TYPES,
  VOICE_CHANNEL_TYPES,
  type DiscordUser,
} from '../../modules/discord/discord-rest.js';
import {
  getGuildSettings,
  upsertGuildSettings,
} from '../../modules/settings/guild-settings-service.js';
import { defaultRuleValues } from '../../modules/voice-guard/rule-service.js';
import { parse, snowflakeRegex } from '../lib/validate.js';
import { requireGuildAccess, requireUser } from '../plugins/auth.js';

const guildParams = z.object({ guildId: z.string().regex(snowflakeRegex) });

const settingsPatch = z.object({
  notificationChannelId: z.string().regex(snowflakeRegex).nullable().optional(),
  timezone: z.string().min(1).max(64).optional(),
  warningEnabled: z.boolean().optional(),
  dmNotificationsEnabled: z.boolean().optional(),
  leaveEventRetentionDays: z.number().int().min(1).max(365).optional(),
  /** 1 guild ตั้งได้ 1 channel เท่านั้น */
  aiPromptChannelId: z.string().regex(snowflakeRegex).nullable().optional(),
  /** FR-AI-14 — flag ระดับ server */
  aiEnabled: z.boolean().optional(),
  /** DEC-AI-02 — ว่าง = เฉพาะผู้ที่มี Manage Server ขึ้นไป */
  aiAllowedRoleIds: z.array(z.string().regex(snowflakeRegex)).max(20).optional(),
  aiMonthlyRequestLimit: z.number().int().min(0).max(1_000_000).nullable().optional(),
  aiLogRetentionDays: z.number().int().min(1).max(365).optional(),
});

/** bot user id ไม่เปลี่ยนตลอดอายุ process จึงถามครั้งเดียวพอ */
let botUserPromise: Promise<DiscordUser> | null = null;
const botUser = (): Promise<DiscordUser> => (botUserPromise ??= getBotUser());

export const guildRoutes: FastifyPluginAsync = async (app) => {
  /** FR-WEB-02 */
  app.get('/api/guilds', async (request, reply) => {
    const user = requireUser(request, reply);
    if (!user) return reply;

    return reply.send({ guilds: await listManageableGuilds(user.discordUserId) });
  });

  /**
   * FR-WEB-03 + FR-WEB-08 — Voice Channel List และ Bot Permission Health
   *
   * รวมข้อมูล 3 แหล่งในหนึ่ง response: channel จาก Discord, กฎจาก DB
   * และผลตรวจ permission ของ bot ต่อ channel เพื่อให้หน้าเดียวเห็นครบว่า
   * ห้องไหนเปิดกฎอยู่และห้องไหน bot ทำงานไม่ได้
   */
  app.get('/api/guilds/:guildId/channels', async (request, reply) => {
    const params = parse(guildParams, request.params, reply);
    if (!params) return reply;

    const user = await requireGuildAccess(request, reply, params.guildId);
    if (!user) return reply;

    const [guild, channels, roles, me] = await Promise.all([
      getGuild(params.guildId),
      getGuildChannels(params.guildId),
      getGuildRoles(params.guildId),
      botUser(),
    ]);

    const botMember = await getGuildMember(params.guildId, me.id);
    const rules = await prisma.voiceRule.findMany({ where: { guildId: params.guildId } });
    const ruleByChannel = new Map(rules.map((rule) => [rule.channelId, rule]));
    const defaults = defaultRuleValues();

    const voiceChannels = channels
      .filter((channel) => VOICE_CHANNEL_TYPES.has(channel.type))
      .sort((a, b) => a.position - b.position)
      .map((channel) => {
        const rule = ruleByChannel.get(channel.id);
        const capability = botMember
          ? computeBotChannelCapability(guild, botMember, roles, channel, me.id)
          : { ok: false, missing: ['BOT_NOT_IN_GUILD'] };

        return {
          channelId: channel.id,
          name: channel.name,
          type: channel.type,
          parentId: channel.parent_id,
          botHealth: capability,
          rule: rule
            ? {
                source: 'database' as const,
                version: rule.version,
                windowSeconds: rule.windowSeconds,
                allowedLeaveCount: rule.allowedLeaveCount,
                cooldownSeconds: rule.cooldownSeconds,
                countChannelMoves: rule.countChannelMoves,
                enabled: rule.enabled,
              }
            : { source: 'default' as const, version: 0, ...defaults },
        };
      });

    return reply.send({ channels: voiceChannels });
  });

  /**
   * Text channel ของ guild — ใช้เติม dropdown ของ notification channel
   * และ AI prompt channel เพื่อไม่ให้ผู้ดูแลต้องคัดลอก snowflake มาวางเอง
   */
  app.get('/api/guilds/:guildId/text-channels', async (request, reply) => {
    const params = parse(guildParams, request.params, reply);
    if (!params) return reply;

    const user = await requireGuildAccess(request, reply, params.guildId);
    if (!user) return reply;

    const channels = await getGuildChannels(params.guildId);

    return reply.send({
      channels: channels
        .filter((channel) => TEXT_CHANNEL_TYPES.has(channel.type))
        .sort((a, b) => a.position - b.position)
        .map((channel) => ({
          channelId: channel.id,
          name: channel.name,
          type: channel.type,
          parentId: channel.parent_id,
        })),
    });
  });

  app.get('/api/guilds/:guildId/roles', async (request, reply) => {
    const params = parse(guildParams, request.params, reply);
    if (!params) return reply;

    const user = await requireGuildAccess(request, reply, params.guildId);
    if (!user) return reply;

    const roles = await getGuildRoles(params.guildId);

    return reply.send({
      roles: roles
        .filter((role) => role.id !== params.guildId)
        .sort((a, b) => b.position - a.position)
        .map((role) => ({ id: role.id, name: role.name, color: role.color, managed: role.managed })),
    });
  });

  app.get('/api/guilds/:guildId/settings', async (request, reply) => {
    const params = parse(guildParams, request.params, reply);
    if (!params) return reply;

    const user = await requireGuildAccess(request, reply, params.guildId);
    if (!user) return reply;

    return reply.send(await getGuildSettings(params.guildId));
  });

  app.patch('/api/guilds/:guildId/settings', async (request, reply) => {
    const params = parse(guildParams, request.params, reply);
    if (!params) return reply;

    const user = await requireGuildAccess(request, reply, params.guildId);
    if (!user) return reply;

    const body = parse(settingsPatch, request.body, reply);
    if (!body) return reply;

    /**
     * FR-AUTH-02 — ห้ามเชื่อ channel id ที่ client ส่งมา
     *
     * ถ้าไม่ตรวจ ผู้ดูแล server A จะตั้งให้ bot ไปโพสต์หรือรับ prompt ที่ channel
     * ของ server B ได้ ซึ่งเป็นทั้งช่องรบกวนและช่องรั่วข้อมูลข้าม guild (AC-AI-04)
     */
    const channelFields = (['notificationChannelId', 'aiPromptChannelId'] as const).filter(
      (field) => typeof body[field] === 'string',
    );

    if (channelFields.length > 0) {
      const channels = await getGuildChannels(params.guildId);
      const textChannels = new Map(
        channels
          .filter((channel) => TEXT_CHANNEL_TYPES.has(channel.type))
          .map((channel) => [channel.id, channel.name]),
      );

      for (const field of channelFields) {
        if (!textChannels.has(body[field] as string)) {
          return reply.code(400).send({
            error: 'invalid_channel',
            message: `${field} ต้องเป็น text channel ที่อยู่ใน server นี้`,
          });
        }
      }
    }

    // role ที่ส่งมาต้องมีอยู่ใน guild นี้จริง ด้วยเหตุผลเดียวกับ channel
    if (body.aiAllowedRoleIds && body.aiAllowedRoleIds.length > 0) {
      const roles = await getGuildRoles(params.guildId);
      const known = new Set(roles.map((role) => role.id));
      const unknown = body.aiAllowedRoleIds.filter((roleId) => !known.has(roleId));

      if (unknown.length > 0) {
        return reply.code(400).send({
          error: 'invalid_role',
          message: `role ไม่อยู่ใน server นี้: ${unknown.join(', ')}`,
        });
      }
    }

    const saved = await upsertGuildSettings(params.guildId, body);

    await recordAudit({
      guildId: params.guildId,
      actorUserId: user.discordUserId,
      action: AuditAction.SettingsChanged,
      result: 'SUCCESS',
      detail: Object.entries(body)
        .map(([key, value]) => `${key}=${String(value)}`)
        .join(' '),
    });

    return reply.send(saved);
  });

  /** Phase 3 item 10 — Dashboard Statistics ขั้นพื้นฐาน */
  app.get('/api/guilds/:guildId/stats', async (request, reply) => {
    const params = parse(guildParams, request.params, reply);
    if (!params) return reply;

    const user = await requireGuildAccess(request, reply, params.guildId);
    if (!user) return reply;

    const guildId = params.guildId;
    const now = Date.now();
    const since24h = new Date(now - 24 * 60 * 60 * 1000);
    const since7d = new Date(now - 7 * 24 * 60 * 60 * 1000);

    const [activeCooldowns, locks24h, locks7d, leaves24h, ignored24h, unresolvedAlerts, topChannels] =
      await Promise.all([
        prisma.voiceCooldown.count({ where: { guildId, status: 'ACTIVE' } }),
        prisma.voiceCooldown.count({ where: { guildId, lockedAt: { gte: since24h } } }),
        prisma.voiceCooldown.count({ where: { guildId, lockedAt: { gte: since7d } } }),
        prisma.voiceActivityEvent.count({
          where: {
            guildId,
            occurredAt: { gte: since24h },
            eventType: { in: ['LEAVE', 'MOVE'] },
            ignoredAt: null,
          },
        }),
        prisma.voiceActivityEvent.count({
          where: { guildId, occurredAt: { gte: since24h }, ignoredAt: { not: null } },
        }),
        prisma.systemAlert.count({ where: { guildId, resolvedAt: null } }),
        prisma.voiceCooldown.groupBy({
          by: ['channelId'],
          where: { guildId, lockedAt: { gte: since7d } },
          _count: { channelId: true },
          orderBy: { _count: { channelId: 'desc' } },
          take: 5,
        }),
      ]);

    return reply.send({
      activeCooldowns,
      locks24h,
      locks7d,
      leaves24h,
      ignoredLeaves24h: ignored24h,
      unresolvedAlerts,
      topChannels: topChannels.map((row) => ({
        channelId: row.channelId,
        locks: row._count.channelId,
      })),
    });
  });

  app.get('/api/guilds/:guildId/alerts', async (request, reply) => {
    const params = parse(guildParams, request.params, reply);
    if (!params) return reply;

    const user = await requireGuildAccess(request, reply, params.guildId);
    if (!user) return reply;

    const alerts = await prisma.systemAlert.findMany({
      where: { guildId: params.guildId },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });

    return reply.send({ alerts });
  });

  /** Phase 3 item 9 — Configuration Export */
  app.get('/api/guilds/:guildId/export', async (request, reply) => {
    const params = parse(guildParams, request.params, reply);
    if (!params) return reply;

    const user = await requireGuildAccess(request, reply, params.guildId);
    if (!user) return reply;

    const [rules, exemptions, settings] = await Promise.all([
      prisma.voiceRule.findMany({ where: { guildId: params.guildId } }),
      prisma.guildExemption.findMany({ where: { guildId: params.guildId } }),
      getGuildSettings(params.guildId),
    ]);

    return reply
      .header('content-disposition', `attachment; filename="voice-guard-${params.guildId}.json"`)
      .send({
        exportedAt: new Date().toISOString(),
        exportedBy: user.discordUserId,
        guildId: params.guildId,
        settings,
        rules,
        exemptions,
      });
  });
};
