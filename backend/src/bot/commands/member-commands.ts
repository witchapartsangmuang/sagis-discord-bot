import { ChannelType, MessageFlags, SlashCommandBuilder } from 'discord.js';
import { prisma } from '../../database/prisma.js';
import { submitAppeal, listOwnAppeals } from '../../modules/appeals/appeal-service.js';
import { findActiveCooldown } from '../../modules/voice-guard/cooldown-service.js';
import { countLeavesSince, listLeavesSince, resolveWindowStart } from '../../modules/voice-guard/leave-tracker.js';
import { resolveRule } from '../../modules/voice-guard/rule-service.js';
import { describeRule, formatSeconds, resolveTargetChannel } from './helpers.js';
import type { CommandDefinition } from './types.js';

/**
 * Phase 4A — Member Self-service
 *
 * ## กฎเหล็กของทุกคำสั่งในไฟล์นี้
 *
 * ใช้ `interaction.user.id` เป็นตัวระบุเป้าหมายเสมอ **ไม่มีคำสั่งใดรับ option
 * ที่เป็นผู้ใช้คนอื่น** จึงไม่มีทางที่สมาชิกจะดูข้อมูลของคนอื่นได้ ตรงตาม Gate
 * ของ Phase 4 ที่ระบุว่าสมาชิกเห็นเฉพาะข้อมูลของตนเอง
 *
 * ตอบแบบ ephemeral ทุกคำสั่ง เพื่อไม่ประกาศประวัติของสมาชิกใน channel สาธารณะ
 */

const voiceChannelOption = {
  name: 'channel',
  description: 'ห้องที่ต้องการดู (ไม่ระบุ = ห้องที่คุณอยู่ตอนนี้)',
  type: ChannelType.GuildVoice,
};

export const statusCommand: CommandDefinition = {
  name: 'status',
  data: new SlashCommandBuilder()
    .setName('status')
    .setDescription('ดูจำนวนครั้งที่คุณออกจากห้องและสถานะการระงับของคุณ')
    .setDMPermission(false)
    .addChannelOption((option) =>
      option
        .setName(voiceChannelOption.name)
        .setDescription(voiceChannelOption.description)
        .addChannelTypes(ChannelType.GuildVoice),
    )
    .toJSON(),

  handler: async ({ interaction, guildId }) => {
    const channel = resolveTargetChannel(interaction);
    if (!channel) {
      await interaction.reply({
        content: 'เข้าห้องเสียงก่อน หรือระบุห้องด้วย option `channel`',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const userId = interaction.user.id;
    const now = new Date();
    const rule = await resolveRule(guildId, channel.id, now);

    const [cooldown, since] = await Promise.all([
      findActiveCooldown(guildId, channel.id, userId),
      resolveWindowStart({
        guildId,
        channelId: channel.id,
        userId,
        windowSeconds: rule.windowSeconds,
        now,
      }),
    ]);

    const leaveCount = await countLeavesSince({ guildId, channelId: channel.id, userId, since });
    const remaining = Math.max(0, rule.allowedLeaveCount - leaveCount);

    const lines = [`**สถานะของคุณในห้อง ${channel.name}**`, ''];

    if (cooldown) {
      const secondsLeft = Math.max(
        0,
        Math.round((cooldown.expiresAt.getTime() - now.getTime()) / 1000),
      );
      lines.push(
        `🔒 คุณกำลังถูกระงับ เข้าได้อีกครั้ง <t:${Math.floor(cooldown.expiresAt.getTime() / 1000)}:t> (อีก ${formatSeconds(secondsLeft)})`,
        `ยื่นคำร้องได้ด้วย \`/appeal\` ถ้าคิดว่าไม่ถูกต้อง`,
      );
    } else {
      lines.push(
        `✅ ไม่ถูกระงับ`,
        `ออกจากห้องนี้ไป **${leaveCount} ครั้ง** ในช่วง ${formatSeconds(rule.windowSeconds)} ที่ผ่านมา`,
        remaining > 0
          ? `ออกได้อีก **${remaining} ครั้ง** ก่อนถูกระงับ`
          : `⚠️ ออกอีกครั้งเดียวจะถูกระงับ`,
      );
    }

    lines.push('', '**กฎที่ใช้กับห้องนี้**', describeRule(rule));

    await interaction.reply({ content: lines.join('\n'), flags: MessageFlags.Ephemeral });
  },
};

export const voiceRulesCommand: CommandDefinition = {
  name: 'voice-rules',
  data: new SlashCommandBuilder()
    .setName('voice-rules')
    .setDescription('ดูกฎที่ใช้กับห้องเสียง')
    .setDMPermission(false)
    .addChannelOption((option) =>
      option
        .setName(voiceChannelOption.name)
        .setDescription(voiceChannelOption.description)
        .addChannelTypes(ChannelType.GuildVoice),
    )
    .toJSON(),

  handler: async ({ interaction, guildId }) => {
    const channel = resolveTargetChannel(interaction);
    if (!channel) {
      await interaction.reply({
        content: 'เข้าห้องเสียงก่อน หรือระบุห้องด้วย option `channel`',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const rule = await resolveRule(guildId, channel.id);

    await interaction.reply({
      content: `**กฎของห้อง ${channel.name}**\n${describeRule(rule)}`,
      flags: MessageFlags.Ephemeral,
    });
  },
};

export const myVoiceHistoryCommand: CommandDefinition = {
  name: 'my-voice-history',
  data: new SlashCommandBuilder()
    .setName('my-voice-history')
    .setDescription('ดูประวัติการออกจากห้องเสียงของคุณเอง')
    .setDMPermission(false)
    .addChannelOption((option) =>
      option
        .setName(voiceChannelOption.name)
        .setDescription(voiceChannelOption.description)
        .addChannelTypes(ChannelType.GuildVoice),
    )
    .toJSON(),

  handler: async ({ interaction, guildId }) => {
    const channel = resolveTargetChannel(interaction);
    if (!channel) {
      await interaction.reply({
        content: 'เข้าห้องเสียงก่อน หรือระบุห้องด้วย option `channel`',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    const userId = interaction.user.id;
    const rule = await resolveRule(guildId, channel.id);
    const since = new Date(Date.now() - rule.windowSeconds * 1000);

    const events = await listLeavesSince({
      guildId,
      channelId: channel.id,
      userId,
      since,
      includeIgnored: true,
    });

    if (events.length === 0) {
      await interaction.reply({
        content: `ไม่มีประวัติการออกจากห้อง ${channel.name} ในช่วง ${formatSeconds(rule.windowSeconds)} ที่ผ่านมา`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    // แสดงเหตุผลที่ไม่นับด้วย เพื่อให้สมาชิกเห็นว่าระบบไม่ได้นับทุกครั้งที่ออก
    const IGNORE_LABEL: Record<string, string> = {
      DUPLICATE_EVENT: 'ไม่นับ (เหตุการณ์ซ้ำ)',
      GRACE_PERIOD_REJOIN: 'ไม่นับ (กลับเข้ามาทันที)',
      MODERATOR_MOVE: 'ไม่นับ (ผู้ดูแลย้าย)',
      MODERATOR_DISCONNECT: 'ไม่นับ (ผู้ดูแลตัดออก)',
    };

    const lines = events.slice(-20).map((event) => {
      const stamp = `<t:${Math.floor(event.leftAt.getTime() / 1000)}:T>`;
      const note = event.ignoredReason
        ? ` — ${IGNORE_LABEL[event.ignoredReason] ?? 'ไม่นับ'}`
        : event.wasMove
          ? ' — ย้ายไปห้องอื่น'
          : '';
      return `• ${stamp}${note}`;
    });

    await interaction.reply({
      content: [
        `**ประวัติของคุณในห้อง ${channel.name}** (ช่วง ${formatSeconds(rule.windowSeconds)} ที่ผ่านมา)`,
        ...lines,
      ].join('\n'),
      flags: MessageFlags.Ephemeral,
    });
  },
};

export const appealCommand: CommandDefinition = {
  name: 'appeal',
  data: new SlashCommandBuilder()
    .setName('appeal')
    .setDescription('ยื่นคำร้องขอให้ผู้ดูแลพิจารณาปลดการระงับของคุณ')
    .setDMPermission(false)
    .addStringOption((option) =>
      option
        .setName('reason')
        .setDescription('เหตุผลที่ขอให้พิจารณา')
        .setRequired(true)
        .setMinLength(10)
        .setMaxLength(500),
    )
    .toJSON(),

  handler: async ({ interaction, guildId }) => {
    const reason = interaction.options.getString('reason', true);
    const userId = interaction.user.id;

    const result = await submitAppeal({ guildId, userId, reason });

    if (result.status === 'NO_ACTIVE_COOLDOWN') {
      await interaction.reply({
        content: 'คุณไม่มีการระงับที่ยังมีผลอยู่ จึงยังไม่มีอะไรให้ยื่นคำร้อง',
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    if (result.status === 'ALREADY_PENDING') {
      const own = await listOwnAppeals(guildId, userId, 1);
      await interaction.reply({
        content: `คุณยื่นคำร้องสำหรับการระงับครั้งนี้ไปแล้ว กำลังรอผู้ดูแลพิจารณา (รหัส \`${own[0]?.id ?? '-'}\`)`,
        flags: MessageFlags.Ephemeral,
      });
      return;
    }

    // แจ้งผู้ดูแลที่ notification channel ถ้าตั้งไว้ ไม่ให้คำร้องค้างโดยไม่มีใครเห็น
    const settings = await prisma.guildSettings.findUnique({
      where: { guildId },
      select: { notificationChannelId: true },
    });

    if (settings?.notificationChannelId) {
      const channel = await interaction.client.channels
        .fetch(settings.notificationChannelId)
        .catch(() => null);

      if (channel?.isTextBased() && channel.isSendable()) {
        await channel
          .send(
            `📩 คำร้องใหม่จาก <@${userId}> — รหัส \`${result.appealId}\`\n` +
              `เหตุผล: ${reason}\nพิจารณาด้วย \`/appeal-review\``,
          )
          .catch(() => undefined);
      }
    }

    await interaction.reply({
      content:
        `ยื่นคำร้องแล้ว รหัส \`${result.appealId}\`\n` +
        `**การยื่นคำร้องไม่ได้ปลดการระงับทันที** ต้องรอผู้ดูแลพิจารณา`,
      flags: MessageFlags.Ephemeral,
    });
  },
};

export const memberCommands: CommandDefinition[] = [
  statusCommand,
  voiceRulesCommand,
  myVoiceHistoryCommand,
  appealCommand,
];
