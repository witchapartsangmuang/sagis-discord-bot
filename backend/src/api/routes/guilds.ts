import type { Prisma } from '@prisma/client';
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
import { resolveChannelNames } from '../../modules/discord/display-names.js';
import {
  getGuildSettings,
  upsertGuildSettings,
} from '../../modules/settings/guild-settings-service.js';
import { modelCatalog } from '../../ai/config.js';
import { findProvider } from '../../ai/provider-registry.js';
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
  /** id ของผู้ให้บริการโมเดล เช่น `gemini` — กำหนดทั้ง endpoint และรูปแบบ API */
  aiProvider: z.string().min(1).max(40).optional(),
  /** ค้นเว็บต่อเองเมื่อข้อมูลใน DB ตอบไม่ได้ — ส่งคำถามออกไปยัง search provider */
  aiWebFallback: z.boolean().optional(),
  /** DEC-AI-04 — เก็บข้อความ prompt/คำตอบหรือไม่ */
  aiStorePrompts: z.boolean().optional(),
  /** DEC-AI-06 — ต้องอยู่ในเพดานของระบบเมื่อเจ้าของระบบตั้งเพดานไว้ */
  aiAllowedModels: z.array(z.string().min(1).max(100)).max(50).optional(),
  aiDefaultModel: z.string().min(1).max(100).nullable().optional(),
  /** flag ระดับ server ของฟีเจอร์เพลง — ยังต้องเปิด `MUSIC_ENABLED` ที่ระบบด้วย */
  musicEnabled: z.boolean().optional(),
  /** ว่าง = ทุกคนที่อยู่ในห้อง voice นั้นสั่งเพลงได้ */
  musicAllowedRoleIds: z.array(z.string().regex(snowflakeRegex)).max(20).optional(),
  /**
   * null = ใช้เพดานของระบบ
   *
   * ไม่ตรวจว่าเกินเพดานระบบตรงนี้ เพราะ `effectiveMaxDurationSeconds()` บีบด้วย
   * `Math.min()` ตอนใช้จริงอยู่แล้ว — ถ้าตรวจที่นี่ด้วย ค่าที่ผู้ดูแลเคยตั้งไว้จะ
   * กลายเป็นค่าที่บันทึกไม่ได้อีกทันทีที่เจ้าของระบบลดเพดานลง
   */
  musicMaxDurationSeconds: z.number().int().min(30).max(21_600).nullable().optional(),

  /**
   * Phase 4C — join-to-create
   *
   * null = ปิดฟีเจอร์ ไม่มี flag แยกเพราะห้อง hub คือสิ่งที่ทำให้ฟีเจอร์นี้มีอยู่
   */
  tempVoiceHubChannelId: z.string().regex(snowflakeRegex).nullable().optional(),
  tempVoiceCategoryId: z.string().regex(snowflakeRegex).nullable().optional(),
  tempVoiceNameTemplate: z.string().min(1).max(90).optional(),
  /** 0 = ไม่จำกัด — เพดาน 99 คือค่าสูงสุดที่ Discord ยอมรับ */
  tempVoiceUserLimit: z.number().int().min(0).max(99).optional(),

  /** Phase 4C — ย้ายคนที่ปิดหูตัวเองทิ้งไว้ไปห้อง AFK */
  afkAutoMoveEnabled: z.boolean().optional(),
  afkChannelId: z.string().regex(snowflakeRegex).nullable().optional(),
  /**
   * ต่ำสุด 60 วินาที เพราะสั้นกว่านั้นจะย้ายคนที่แค่ถอดหูฟังไปเข้าห้องน้ำ
   * สูงสุด 6 ชั่วโมง เกินนั้นไม่ต่างจากปิดฟีเจอร์
   */
  afkTimeoutSeconds: z.number().int().min(60).max(21_600).optional(),

  /** Phase 4C — บันทึกช่วงเวลาที่อยู่ในห้อง ไม่บันทึกเสียงสนทนา */
  sessionTrackingEnabled: z.boolean().optional(),
  sessionRetentionDays: z.number().int().min(1).max(365).optional(),

  /** ช่องประกาศการบังคับใช้กฎ — แยกจาก notificationChannelId ที่แจ้งปัญหาของระบบ */
  modLogChannelId: z.string().regex(snowflakeRegex).nullable().optional(),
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

  /**
   * Phase 4C — รายชื่อห้อง voice และ category แบบเบา ๆ สำหรับช่อง dropdown
   *
   * ## ทำไมไม่ใช้ `GET /channels` ที่มีอยู่แล้ว
   *
   * ตัวนั้นรวมกฎของทุกห้องกับผลตรวจ permission ของ bot ต่อทุกห้อง ซึ่งเป็นงาน
   * หนักที่หน้าตั้งค่าไม่ได้ใช้เลย — มันแค่อยากได้ชื่อกับ id ไปใส่ dropdown
   * ที่นี่จึงเป็นคำขอเดียวที่ตอบทั้งห้อง voice และ category โดยไม่แตะ DB
   */
  app.get('/api/guilds/:guildId/voice-channels', async (request, reply) => {
    const params = parse(guildParams, request.params, reply);
    if (!params) return reply;

    const user = await requireGuildAccess(request, reply, params.guildId);
    if (!user) return reply;

    const channels = await getGuildChannels(params.guildId);
    const sorted = [...channels].sort((a, b) => a.position - b.position);

    const shape = (channel: (typeof sorted)[number]) => ({
      channelId: channel.id,
      name: channel.name,
      type: channel.type,
      parentId: channel.parent_id,
    });

    return reply.send({
      channels: sorted.filter((channel) => VOICE_CHANNEL_TYPES.has(channel.type)).map(shape),
      // ChannelType.GuildCategory = 4
      categories: sorted.filter((channel) => channel.type === 4).map(shape),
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
    const channelFields = (['notificationChannelId', 'aiPromptChannelId', 'modLogChannelId'] as const).filter(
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

    /**
     * ห้อง voice และ category ก็ต้องอยู่ใน guild นี้ ด้วยเหตุผลเดียวกับ text channel
     *
     * แยกจากลูปข้างบนเพราะชนิดของ channel ที่ยอมรับต่างกัน — ตั้งห้อง hub เป็น
     * text channel แล้ว bot จะเฝ้าห้องที่ไม่มีใครเข้าได้ตลอดกาลโดยไม่มี error ให้เห็น
     */
    const voiceFields = (['tempVoiceHubChannelId', 'afkChannelId'] as const).filter(
      (field) => typeof body[field] === 'string',
    );

    const categoryGiven = typeof body.tempVoiceCategoryId === 'string';

    if (voiceFields.length > 0 || categoryGiven) {
      const channels = await getGuildChannels(params.guildId);

      const voiceChannels = new Set(
        channels.filter((channel) => VOICE_CHANNEL_TYPES.has(channel.type)).map((c) => c.id),
      );

      for (const field of voiceFields) {
        if (!voiceChannels.has(body[field] as string)) {
          return reply.code(400).send({
            error: 'invalid_channel',
            message: `${field} ต้องเป็น voice channel ที่อยู่ใน server นี้`,
          });
        }
      }

      // ChannelType.GuildCategory = 4 — ไม่มีใน discord-rest เพราะที่นี่ใช้ที่เดียว
      const categories = new Set(
        channels.filter((channel) => channel.type === 4).map((channel) => channel.id),
      );

      if (categoryGiven && !categories.has(body.tempVoiceCategoryId as string)) {
        return reply.code(400).send({
          error: 'invalid_channel',
          message: 'tempVoiceCategoryId ต้องเป็น category ที่อยู่ใน server นี้',
        });
      }
    }

    /**
     * role ที่ส่งมาต้องมีอยู่ใน guild นี้จริง ด้วยเหตุผลเดียวกับ channel
     *
     * ตรวจทั้งสอง field ในรอบเดียว เพราะทั้งคู่เป็นรายชื่อ role ที่ให้สิทธิ์
     * ใช้ฟีเจอร์ ถ้าตรวจแค่ตัวเดียวจะเหลือช่องที่ id ของ server อื่นถูกบันทึกไว้ได้
     * แล้วไปโผล่เป็นรายการที่หน้าเว็บแสดงชื่อไม่ออกและไม่มีใครรู้ว่ามาจากไหน
     */
    const roleFields = (['aiAllowedRoleIds', 'musicAllowedRoleIds'] as const).filter(
      (field) => (body[field]?.length ?? 0) > 0,
    );

    if (roleFields.length > 0) {
      const roles = await getGuildRoles(params.guildId);
      const known = new Set(roles.map((role) => role.id));

      for (const field of roleFields) {
        const unknown = (body[field] as string[]).filter((roleId) => !known.has(roleId));

        if (unknown.length > 0) {
          return reply.code(400).send({
            error: 'invalid_role',
            message: `${field} มี role ที่ไม่อยู่ใน server นี้: ${unknown.join(', ')}`,
          });
        }
      }
    }

    if (body.aiProvider && !findProvider(body.aiProvider)) {
      return reply.code(400).send({
        error: 'unknown_provider',
        message: `ไม่รู้จักผู้ให้บริการ ${body.aiProvider}`,
      });
    }

    /**
     * ตรวจ model กับเพดานของระบบ **เฉพาะเมื่อเจ้าของระบบตั้งเพดานไว้**
     *
     * `AI_MODEL_CATALOG` ว่าง = ไม่จำกัด ถ้าเช็คโดยไม่ดูเงื่อนไขนี้ เซ็ตว่างจะทำให้
     * ทุก model ถูกตัดสินว่า "ไม่อยู่ใน catalog" แล้วบันทึกอะไรไม่ได้เลย
     *
     * รายชื่อที่ผู้ดูแลเลือกมาจาก `GET /ai/models` ซึ่งถามผู้ให้บริการสด ๆ อยู่แล้ว
     * จึงไม่ได้ปล่อยให้พิมพ์ชื่อมั่วเข้ามา
     */
    const catalog = modelCatalog();

    if (catalog.length > 0 && body.aiAllowedModels && body.aiAllowedModels.length > 0) {
      const allowed = new Set(catalog);
      const unknown = body.aiAllowedModels.filter((model) => !allowed.has(model));

      if (unknown.length > 0) {
        return reply.code(400).send({
          error: 'invalid_model',
          message: `model ไม่อยู่ใน catalog ของระบบ: ${unknown.join(', ')}`,
        });
      }
    }

    /**
     * default ต้องอยู่ในรายการที่อนุญาต โดยเทียบกับค่าที่ "จะเป็น" หลังบันทึก
     * ไม่ใช่ค่าปัจจุบัน — ไม่งั้นการส่งทั้งสอง field มาพร้อมกันจะตรวจผิดตัว
     */
    if (body.aiDefaultModel) {
      const current = await getGuildSettings(params.guildId);
      const allowed = body.aiAllowedModels ?? current.aiAllowedModels;

      if (!allowed.includes(body.aiDefaultModel)) {
        return reply.code(400).send({
          error: 'invalid_model',
          message: 'model เริ่มต้นต้องเป็นหนึ่งในรายการที่อนุญาต',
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

  /**
   * ตัวเลขของหน้า Overview
   *
   * ## หน้านี้ตอบคำถามเดียว: ตอนนี้มีอะไรต้องทำไหม
   *
   * ตัวเลขจึงถูกจัดเป็นสามกลุ่มตามการใช้งาน ไม่ใช่ตามตารางที่มันมา
   *
   * - `queue` คือของที่ค้างรอคนตัดสินใจ ทุกตัวมีหน้าปลายทางให้กดไปทำต่อ
   * - `live` คือสถานะ ณ วินาทีนี้ ไม่ใช่ยอดสะสมของช่วงเวลา
   * - `last24h` คือยอดของ 24 ชม. พร้อมยอดของ 24 ชม. ก่อนหน้าไว้เทียบ
   *
   * ## ทำไมต้องมีค่าเทียบ
   *
   * "ล็อกไป 12 ครั้ง" บอกไม่ได้ว่าปกติหรือผิดปกติ ต้องรู้ว่าเมื่อวานกี่ครั้งถึงจะ
   * เป็นสัญญาณ — ตัวเลขที่ไม่มีอะไรเทียบคือตัวเลขที่ไม่มีใครทำอะไรกับมันได้
   */
  app.get('/api/guilds/:guildId/stats', async (request, reply) => {
    const params = parse(guildParams, request.params, reply);
    if (!params) return reply;

    const user = await requireGuildAccess(request, reply, params.guildId);
    if (!user) return reply;

    const guildId = params.guildId;
    const now = Date.now();
    const since24h = new Date(now - 24 * 60 * 60 * 1000);
    const since48h = new Date(now - 48 * 60 * 60 * 1000);
    const since7d = new Date(now - 7 * 24 * 60 * 60 * 1000);

    /** 24 ชม. ก่อนหน้า — ปลายเปิดที่ `since24h` เพื่อไม่ให้ช่วงสองช่วงทับกัน */
    const previousDay = { gte: since48h, lt: since24h };
    const countedLeave = { eventType: { in: ['LEAVE', 'MOVE'] }, ignoredAt: null } satisfies Prisma.VoiceActivityEventWhereInput;

    const [
      activeCooldowns,
      pendingAppeals,
      failedCooldowns,
      unresolvedAlerts,
      membersInVoice,
      channelsInUse,
      tempRooms,
      locks24h,
      locksPrev,
      warnings24h,
      warningsPrev,
      leaves24h,
      leavesPrev,
      ignored24h,
      ignoredPrev,
      ignoredReasons,
      locks7d,
      topChannels,
      rules,
      channelNames,
    ] = await Promise.all([
      prisma.voiceCooldown.count({ where: { guildId, status: 'ACTIVE' } }),
      prisma.voiceAppeal.count({ where: { guildId, status: 'PENDING' } }),
      /**
       * FAILED ไม่หายเองตามเวลา
       *
       * มันคือคนที่ระบบปลดล็อกให้ไม่สำเร็จหลัง retry จนครบ ซึ่งแปลว่ายังโดนแบน
       * Connect ค้างอยู่จริงบน Discord จนกว่าจะมีคนเข้าไปแก้ — ไม่นับช่วงเวลา
       * เพราะของที่ค้างมาสามวันยิ่งต้องเห็น ไม่ใช่ยิ่งหายไปจากหน้าจอ
       */
      prisma.voiceCooldown.count({ where: { guildId, status: 'FAILED' } }),
      prisma.systemAlert.count({ where: { guildId, resolvedAt: null } }),

      prisma.voiceSession.count({ where: { guildId, leftAt: null } }),
      prisma.voiceSession.findMany({
        where: { guildId, leftAt: null },
        select: { channelId: true },
        distinct: ['channelId'],
      }),
      prisma.tempVoiceChannel.count({ where: { guildId } }),

      prisma.voiceCooldown.count({ where: { guildId, lockedAt: { gte: since24h } } }),
      prisma.voiceCooldown.count({ where: { guildId, lockedAt: previousDay } }),

      prisma.voiceWarning.count({ where: { guildId, createdAt: { gte: since24h } } }),
      prisma.voiceWarning.count({ where: { guildId, createdAt: previousDay } }),

      prisma.voiceActivityEvent.count({
        where: { guildId, occurredAt: { gte: since24h }, ...countedLeave },
      }),
      prisma.voiceActivityEvent.count({
        where: { guildId, occurredAt: previousDay, ...countedLeave },
      }),

      prisma.voiceActivityEvent.count({
        where: { guildId, occurredAt: { gte: since24h }, ignoredAt: { not: null } },
      }),
      prisma.voiceActivityEvent.count({
        where: { guildId, occurredAt: previousDay, ignoredAt: { not: null } },
      }),
      prisma.voiceActivityEvent.groupBy({
        by: ['ignoredReason'],
        where: { guildId, occurredAt: { gte: since24h }, ignoredAt: { not: null } },
        _count: { ignoredReason: true },
      }),

      prisma.voiceCooldown.count({ where: { guildId, lockedAt: { gte: since7d } } }),
      prisma.voiceCooldown.groupBy({
        by: ['channelId'],
        where: { guildId, lockedAt: { gte: since7d } },
        _count: { channelId: true },
        orderBy: { _count: { channelId: 'desc' } },
        take: 5,
      }),
      prisma.voiceRule.findMany({ where: { guildId } }),
      /**
       * ชื่อห้องมาจากที่นี่ ไม่ใช่ให้หน้าเว็บไปถามเอง
       *
       * เดิมส่งกลับแค่ `channelId` แล้วหน้า Overview เอา snowflake 18 หลักไปแสดง
       * ตรง ๆ ซึ่งผู้ดูแลอ่านไม่ออกว่าห้องไหน — ชั้นนี้ cache ไว้ทั้ง guild อยู่แล้ว
       */
      resolveChannelNames(guildId),
    ]);

    const defaults = defaultRuleValues();

    return reply.send({
      queue: { unresolvedAlerts, pendingAppeals, failedCooldowns },
      live: {
        activeCooldowns,
        membersInVoice,
        channelsInUse: channelsInUse.length,
        tempRooms,
      },
      last24h: {
        locks: { value: locks24h, previous: locksPrev },
        warnings: { value: warnings24h, previous: warningsPrev },
        countedLeaves: { value: leaves24h, previous: leavesPrev },
        ignoredLeaves: {
          value: ignored24h,
          previous: ignoredPrev,
          byReason: ignoredReasons
            .filter((row) => row.ignoredReason !== null)
            .map((row) => ({ reason: row.ignoredReason, count: row._count.ignoredReason }))
            .sort((a, b) => b.count - a.count),
        },
      },
      locks7d,
      topChannels: topChannels.map((row) => {
        const rule = rules.find((item) => item.channelId === row.channelId);

        return {
          channelId: row.channelId,
          channelName: channelNames.get(row.channelId) ?? null,
          locks: row._count.channelId,
          rule: rule
            ? {
                windowSeconds: rule.windowSeconds,
                allowedLeaveCount: rule.allowedLeaveCount,
                cooldownSeconds: rule.cooldownSeconds,
                enabled: rule.enabled,
              }
            : { ...defaults, enabled: true },
        };
      }),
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

  /**
   * ปิด alert ด้วยมือ
   *
   * การ์ด "ปัญหาที่ยังไม่ถูกแก้" บน Overview เดิมปิดเองไม่ได้เลย ผู้ดูแลที่แก้
   * ปัญหาแล้ว (เช่น ให้ permission bot ครบ) จึงเห็นรายการค้างอยู่ตลอดจนเลิกเชื่อ
   * ตัวเลขนั้นไปเอง ซึ่งอันตรายกว่าไม่มีการ์ดเลย
   */
  app.post('/api/guilds/:guildId/alerts/:alertId/resolve', async (request, reply) => {
    const params = parse(
      guildParams.extend({ alertId: z.string().min(1).max(64) }),
      request.params,
      reply,
    );
    if (!params) return reply;

    const user = await requireGuildAccess(request, reply, params.guildId);
    if (!user) return reply;

    /**
     * เงื่อนไข `guildId` อยู่ใน where ไม่ใช่เช็คหลังอ่าน — ผู้ดูแล server A
     * จึงปิด alert ของ server B ด้วย id ที่เดามาไม่ได้ (FR-AUTH-02)
     * และ `resolvedAt: null` ทำให้กดซ้ำไม่เขียนทับเวลาที่ปิดครั้งแรก
     */
    const updated = await prisma.systemAlert.updateMany({
      where: { id: params.alertId, guildId: params.guildId, resolvedAt: null },
      data: { resolvedAt: new Date() },
    });

    if (updated.count === 0) {
      return reply
        .code(404)
        .send({ error: 'not_found', message: 'ไม่พบ alert นี้ หรือถูกปิดไปแล้ว' });
    }

    await recordAudit({
      guildId: params.guildId,
      actorUserId: user.discordUserId,
      action: AuditAction.AlertResolved,
      result: 'SUCCESS',
      detail: `alertId=${params.alertId}`,
    });

    return reply.code(204).send();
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
