import { ChannelType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import { prisma } from '../../database/prisma.js';
import { listAppeals, reviewAppeal } from '../../modules/appeals/appeal-service.js';
import { findActiveCooldown, releaseCooldown } from '../../modules/voice-guard/cooldown-service.js';
import {
    countCountableLeaves,
    resolveWindowStart,
} from '../../modules/voice-guard/activity-tracker.js';
import { resolveRule } from '../../modules/voice-guard/rule-service.js';
import { describeRule, isModerator } from './helpers.js';
import type { CommandContext, CommandDefinition } from './types.js';

/**
 * Phase 4B — Moderator Operations
 *
 * ทุกคำสั่งประกาศ `setDefaultMemberPermissions(ManageGuild)` เพื่อซ่อนจากสมาชิกทั่วไป
 * และเช็ค `isModerator()` ใน handler อีกชั้น เพราะค่า default นั้นผู้ดูแล server
 * ปรับทับได้จากหน้า Integrations การซ่อนปุ่มไม่ใช่การควบคุมสิทธิ์
 */
async function guardModerator(context: CommandContext): Promise<boolean> {
    if (isModerator(context.interaction)) return true;

    await context.interaction.reply({
        content: 'คำสั่งนี้ใช้ได้เฉพาะผู้ที่มีสิทธิ์ Manage Server',
        flags: MessageFlags.Ephemeral,
    });
    return false;
}

export const voiceStatusCommand: CommandDefinition = {
    name: 'voice-status',
    category: 'MODERATOR',
    access: 'MODERATOR',
    usage: [
        '/voice-status user:@สมาชิก channel:#ห้องประชุม',
    ],
    notes:
        'ต้องระบุทั้งสองช่อง',
    data: new SlashCommandBuilder()
        .setName('voice-status')
        .setDescription('ตรวจสถานะของสมาชิกในห้องเสียง')
        .setDMPermission(false)
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .addUserOption((option) =>
            option.setName('user').setDescription('สมาชิกที่ต้องการตรวจ').setRequired(true),
        )
        .addChannelOption((option) =>
            option
                .setName('channel')
                .setDescription('ห้องที่ต้องการตรวจ')
                .addChannelTypes(ChannelType.GuildVoice)
                .setRequired(true),
        )
        .toJSON(),

    handler: async (context) => {
        if (!(await guardModerator(context))) return;

        const { interaction, guildId } = context;
        const user = interaction.options.getUser('user', true);
        const channelOption = interaction.options.getChannel('channel', true);
        const channelId = channelOption.id;

        const now = new Date();
        const rule = await resolveRule(guildId, channelId, now);

        const [cooldown, since, appealCount] = await Promise.all([
            findActiveCooldown(guildId, channelId, user.id),
            resolveWindowStart({
                guildId,
                channelId,
                userId: user.id,
                windowSeconds: rule.windowSeconds,
                now,
            }),
            prisma.voiceAppeal.count({
                where: { guildId, userId: user.id, status: 'PENDING' },
            }),
        ]);

        const [leaveCount, lockHistory] = await Promise.all([
            countCountableLeaves({ guildId, channelId, userId: user.id, since }),
            prisma.voiceCooldown.count({
                where: {
                    guildId,
                    channelId,
                    userId: user.id,
                    lockedAt: { gte: new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000) },
                    status: { not: 'FAILED' },
                },
            }),
        ]);

        const lines = [
            `**สถานะของ <@${user.id}> ในห้อง <#${channelId}>**`,
            '',
            cooldown
                ? `🔒 ถูกระงับอยู่ ครบกำหนด <t:${Math.floor(cooldown.expiresAt.getTime() / 1000)}:f>\n` +
                    `     ระดับ ${cooldown.escalationLevel} · คืนเป็น \`${cooldown.originalConnectState}\` · rule v${cooldown.ruleVersion}\n` +
                    `     รหัส cooldown: \`${cooldown.id}\``
                : '✅ ไม่ถูกระงับ',
            `• ออกจากห้องนี้ **${leaveCount} ครั้ง** ในหน้าต่างเวลาที่ใช้ตัดสิน (เกณฑ์ ${rule.allowedLeaveCount})`,
            `• ถูกระงับที่ห้องนี้ **${lockHistory} ครั้ง** ในช่วง 7 วัน`,
            `• คำร้องที่รอพิจารณา: **${appealCount}**`,
            '',
            '**กฎที่ใช้ตอนนี้**',
            describeRule(rule),
        ];

        await interaction.reply({ content: lines.join('\n'), flags: MessageFlags.Ephemeral });
    },
};

export const voiceUnlockCommand: CommandDefinition = {
    name: 'voice-unlock',
    category: 'MODERATOR',
    access: 'MODERATOR',
    usage: [
        '/voice-unlock user:@สมาชิก channel:#ห้องประชุม reason:เน็ตหลุด ไม่ได้เจตนา',
    ],
    notes:
        'คืนสิทธิ์ Connect กลับเป็นค่าเดิมก่อนถูกระงับ ไม่ใช่ตั้งเป็น Allow (AC-07) · เหตุผลถูกบันทึกลง Audit Log',
    data: new SlashCommandBuilder()
        .setName('voice-unlock')
        .setDescription('ปลดการระงับของสมาชิกก่อนกำหนด')
        .setDMPermission(false)
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .addUserOption((option) =>
            option.setName('user').setDescription('สมาชิกที่ต้องการปลด').setRequired(true),
        )
        .addChannelOption((option) =>
            option
                .setName('channel')
                .setDescription('ห้องที่ถูกระงับ')
                .addChannelTypes(ChannelType.GuildVoice)
                .setRequired(true),
        )
        .addStringOption((option) =>
            option
                .setName('reason')
                .setDescription('เหตุผล (บันทึกลง Audit Log)')
                .setRequired(true)
                .setMinLength(3)
                .setMaxLength(300),
        )
        .toJSON(),

    handler: async (context) => {
        if (!(await guardModerator(context))) return;

        const { interaction, guildId, client } = context;
        const user = interaction.options.getUser('user', true);
        const channelOption = interaction.options.getChannel('channel', true);
        const reason = interaction.options.getString('reason', true);

        const cooldown = await findActiveCooldown(guildId, channelOption.id, user.id);
        if (!cooldown) {
            await interaction.reply({
                content: `<@${user.id}> ไม่ได้ถูกระงับที่ห้อง <#${channelOption.id}> อยู่`,
                flags: MessageFlags.Ephemeral,
            });
            return;
        }

        // การคุยกับ Discord อาจเกิน 3 วินาทีที่ Discord รอ interaction แรก
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const result = await releaseCooldown({
            client,
            cooldownId: cooldown.id,
            mode: 'MANUAL',
            actorUserId: interaction.user.id,
            reason,
        });

        const message =
            result === 'RELEASED'
                ? `✅ ปลดการระงับของ <@${user.id}> ที่ห้อง <#${channelOption.id}> แล้ว คืนสิทธิ์เป็น \`${cooldown.originalConnectState}\``
                : result === 'CHANNEL_GONE'
                    ? 'ปิด cooldown แล้ว แต่ห้องถูกลบไปก่อนจึงไม่มี permission ให้คืน'
                    : result === 'NOT_ACTIVE'
                        ? 'cooldown นี้ถูกปิดไปก่อนแล้ว'
                        : `❌ คืน permission ไม่สำเร็จ (${result}) ตรวจสิทธิ์ Manage Roles ของ bot แล้วลองอีกครั้ง`;

        await interaction.editReply({ content: message });
    },
};

export const appealsCommand: CommandDefinition = {
    name: 'appeals',
    category: 'MODERATOR',
    access: 'MODERATOR',
    usage: [
        '/appeals',
        '/appeals status:อนุมัติแล้ว',
    ],
    notes:
        'ไม่ระบุสถานะ = รอพิจารณา',
    data: new SlashCommandBuilder()
        .setName('appeals')
        .setDescription('ดูรายการคำร้องขอปลดการระงับ')
        .setDMPermission(false)
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .addStringOption((option) =>
            option
                .setName('status')
                .setDescription('กรองตามสถานะ (ค่าเริ่มต้น: รอพิจารณา)')
                .addChoices(
                    { name: 'รอพิจารณา', value: 'PENDING' },
                    { name: 'อนุมัติแล้ว', value: 'APPROVED' },
                    { name: 'ปฏิเสธแล้ว', value: 'REJECTED' },
                ),
        )
        .toJSON(),

    handler: async (context) => {
        if (!(await guardModerator(context))) return;

        const { interaction, guildId } = context;
        const status =
            (interaction.options.getString('status') as 'PENDING' | 'APPROVED' | 'REJECTED' | null) ??
            'PENDING';

        const appeals = await listAppeals({ guildId, status, limit: 10 });

        if (appeals.length === 0) {
            await interaction.reply({
                content: 'ไม่มีคำร้องในสถานะนี้',
                flags: MessageFlags.Ephemeral,
            });
            return;
        }

        const lines = appeals.map((appeal) =>
            [
                `**\`${appeal.id}\`** — <@${appeal.userId}> ที่ <#${appeal.channelId}>`,
                `     ยื่น <t:${Math.floor(appeal.createdAt.getTime() / 1000)}:R> · สถานะ ${appeal.status}`,
                `     เหตุผล: ${appeal.reason.slice(0, 200)}`,
                appeal.reviewNote ? `     หมายเหตุผู้พิจารณา: ${appeal.reviewNote}` : null,
            ]
                .filter(Boolean)
                .join('\n'),
        );

        await interaction.reply({
            content: [`**คำร้อง (${status})**`, ...lines].join('\n\n'),
            flags: MessageFlags.Ephemeral,
        });
    },
};

export const appealReviewCommand: CommandDefinition = {
    name: 'appeal-review',
    category: 'MODERATOR',
    access: 'MODERATOR',
    usage: [
        '/appeal-review id:clx8k2p00 decision:อนุมัติ (ปลดการระงับ)',
        '/appeal-review id:clx8k2p00 decision:ปฏิเสธ note:ครั้งนี้เตือนก่อน',
    ],
    notes:
        'รหัสคำร้องเอามาจาก /appeals หรือหน้า Appeals · อนุมัติแล้วปลดการระงับให้ทันที',
    data: new SlashCommandBuilder()
        .setName('appeal-review')
        .setDescription('อนุมัติหรือปฏิเสธคำร้อง — อนุมัติแล้วจะปลดการระงับให้ทันที')
        .setDMPermission(false)
        .setDefaultMemberPermissions(PermissionFlagsBits.ManageGuild)
        .addStringOption((option) =>
            option.setName('id').setDescription('รหัสคำร้อง').setRequired(true).setMaxLength(64),
        )
        .addStringOption((option) =>
            option
                .setName('decision')
                .setDescription('ผลการพิจารณา')
                .setRequired(true)
                .addChoices(
                    { name: 'อนุมัติ (ปลดการระงับ)', value: 'APPROVE' },
                    { name: 'ปฏิเสธ', value: 'REJECT' },
                ),
        )
        .addStringOption((option) =>
            option.setName('note').setDescription('หมายเหตุถึงสมาชิก').setMaxLength(300),
        )
        .toJSON(),

    handler: async (context) => {
        if (!(await guardModerator(context))) return;

        const { interaction, guildId, client } = context;
        const appealId = interaction.options.getString('id', true);
        const decision = interaction.options.getString('decision', true) as 'APPROVE' | 'REJECT';
        const note = interaction.options.getString('note') ?? undefined;

        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const result = await reviewAppeal({
            appealId,
            guildId,
            reviewerId: interaction.user.id,
            decision,
            note,
            // อนุมัติแล้วปลดผ่าน gateway ของ bot ตัวนี้ ตรรกะการปลดยังเป็นตัวเดียวกับ auto unlock
            performUnlock: async (cooldownId, reason) => {
                const released = await releaseCooldown({
                    client,
                    cooldownId,
                    mode: 'MANUAL',
                    actorUserId: interaction.user.id,
                    reason,
                });
                return released === 'RELEASED' || released === 'CHANNEL_GONE';
            },
        });

        if (result.status === 'NOT_FOUND') {
            await interaction.editReply({ content: 'ไม่พบคำร้องรหัสนี้ใน server นี้' });
            return;
        }

        if (result.status === 'NOT_PENDING') {
            await interaction.editReply({ content: 'คำร้องนี้ถูกพิจารณาไปแล้ว' });
            return;
        }

        const message =
            decision === 'APPROVE'
                ? result.unlocked
                    ? '✅ อนุมัติคำร้องและปลดการระงับแล้ว'
                    : '⚠️ บันทึกว่าอนุมัติแล้ว แต่ปลด permission ไม่สำเร็จ — ระบบจะลองใหม่อัตโนมัติ ตรวจสิทธิ์ของ bot ด้วย'
                : '✅ บันทึกว่าปฏิเสธคำร้องแล้ว';

        await interaction.editReply({ content: message });
    },
};

export const moderatorCommands: CommandDefinition[] = [
    voiceStatusCommand,
    voiceUnlockCommand,
    appealsCommand,
    appealReviewCommand,
];
