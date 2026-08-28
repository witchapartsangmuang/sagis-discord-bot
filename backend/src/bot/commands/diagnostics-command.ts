import { ChannelType, MessageFlags, PermissionFlagsBits, SlashCommandBuilder } from 'discord.js';
import type { Guild, GuildBasedChannel } from 'discord.js';
import { prisma } from '../../database/prisma.js';
import { resolveAiAvailability } from '../../ai/config.js';
import { resolveMusicAvailability } from '../../modules/music/config.js';
import { getGuildSettings } from '../../modules/settings/guild-settings-service.js';
import type { GuildSettingsView } from '../../modules/settings/guild-settings-service.js';
import { isModerator } from './helpers.js';
import type { CommandDefinition } from './types.js';

/**
 * ตรวจว่า bot ทำงานได้จริงไหมใน server นี้
 *
 * ## ปัญหาที่คำสั่งนี้แก้
 *
 * สิทธิ์ที่ระบบนี้ต้องใช้ **หายได้เงียบ ๆ** — ผู้ดูแลย้าย role ของ bot ลงมาต่ำกว่า
 * role อื่น หรือแก้ overwrite ของห้องใดห้องหนึ่ง แล้วทุกอย่างยังดูปกติจนกว่าจะมี
 * คนทำผิดกฎในห้องนั้น แล้ว `Connect = Deny` ตั้งไม่สำเร็จ ตอนนั้นระบบถึงจะร้อง
 * ผ่าน alert ซึ่งสายไปแล้วหนึ่งครั้ง
 *
 * ที่นี่ตอบคำถามนั้นล่วงหน้าในคำสั่งเดียว: ห้องไหนที่มีกฎอยู่แต่ bot ทำงานไม่ได้
 * และค่าที่ตั้งไว้ชี้ไปที่ห้องที่ยังมีอยู่จริงหรือเปล่า
 *
 * ## ทำไมอ่านจาก cache ของ gateway ไม่ใช่ REST
 *
 * ฝั่ง Dashboard มี `GET /channels` ที่คำนวณเรื่องเดียวกันจาก REST อยู่แล้ว
 * (`computeBotChannelCapability`) คำสั่งนี้เป็นทางลัดสำหรับคนที่อยู่ใน Discord
 * และ `permissionsFor()` ของ discord.js ก็คิดจากข้อมูลชุดเดียวกันที่ Gateway
 * ส่งมาให้ — ไม่ต้องยิง REST ซ้ำเพื่อได้คำตอบเดิม
 */

const MAX_DISCORD_MESSAGE = 1900;

/** แสดงรายละเอียดของห้องได้เท่านี้ ที่เหลือสรุปเป็นตัวเลข */
const CHANNEL_DETAIL_LIMIT = 10;

/** สิทธิ์ระดับ server ที่ระบบต้องใช้ พร้อมเหตุผลว่าขาดแล้วอะไรพัง */
const GUILD_PERMISSIONS = [
    {
        bit: PermissionFlagsBits.ManageRoles,
        label: 'Manage Roles',
        why: 'ตั้ง Connect = Deny ไม่ได้ = บังคับกฎไม่ได้เลย',
        required: true,
    },
    {
        bit: PermissionFlagsBits.ViewAuditLog,
        label: 'View Audit Log',
        why: 'แยกไม่ออกว่าผู้ดูแลเป็นคนย้ายสมาชิก อาจนับเป็นการออกเอง',
        required: false,
    },
    {
        bit: PermissionFlagsBits.MoveMembers,
        label: 'Move Members',
        why: 'ย้ายคน AFK ไม่ได้',
        required: false,
    },
    {
        bit: PermissionFlagsBits.ManageChannels,
        label: 'Manage Channels',
        why: 'สร้างและลบห้องชั่วคราวไม่ได้',
        required: false,
    },
] as const;

export const diagnosticsCommand: CommandDefinition = {
    name: 'diagnostics',
    category: 'SYSTEM',
    access: 'MODERATOR',
    usage: [
        '/diagnostics',
    ],
    notes:
        'ตรวจสิทธิ์ของ bot และความครบของการตั้งค่า ใช้เป็นด่านแรกเมื่อกฎไม่ทำงานอย่างที่คาด',
    data: new SlashCommandBuilder()
        .setName('diagnostics')
        .setDescription('ตรวจว่า bot มีสิทธิ์และตั้งค่าครบพอจะทำงานใน server นี้')
        .setDMPermission(false)
        .toJSON(),

    handler: async ({ interaction, guildId }) => {
        if (!isModerator(interaction)) {
            await interaction.reply({
                content: 'คำสั่งนี้ใช้ได้เฉพาะผู้ที่มีสิทธิ์ Manage Server',
                flags: MessageFlags.Ephemeral,
            });
            return;
        }

        // ephemeral เพราะผลลัพธ์เป็นเรื่องการตั้งค่า ไม่ใช่ประกาศให้ห้องรู้
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const guild = interaction.guild;

        if (!guild) {
            await interaction.editReply({ content: '⚠️ อ่านข้อมูล server ไม่ได้' });
            return;
        }

        const settings = await getGuildSettings(guildId);

        const lines = [
            `**สถานะของ bot ใน ${guild.name}**`,
            '',
            ...guildPermissionLines(guild),
            '',
            ...(await channelLines(guild, guildId)),
            '',
            ...featureLines(guild, settings),
            '',
            ...(await backlogLines(guildId)),
        ];

        await interaction.editReply({ content: lines.join('\n').slice(0, MAX_DISCORD_MESSAGE) });
    },
};

function guildPermissionLines(guild: Guild): string[] {
    const me = guild.members.me;

    if (!me) return ['**สิทธิ์ระดับ server** — อ่านข้อมูลสมาชิกของ bot ไม่ได้'];

    const lines = ['**สิทธิ์ระดับ server**'];

    for (const entry of GUILD_PERMISSIONS) {
        const has = me.permissions.has(entry.bit);
        const mark = has ? '✅' : entry.required ? '❌' : '⚠️';

        lines.push(`${mark} ${entry.label}${has ? '' : ` — ${entry.why}`}`);
    }

    return lines;
}

/**
 * ตรวจเฉพาะห้องที่ **มีกฎอยู่จริง**
 *
 * ไล่ตรวจทุกห้อง voice จะได้รายการยาวที่เต็มไปด้วยห้องที่ระบบไม่เคยแตะ ซึ่งกลบ
 * ห้องที่มีปัญหาจริง — ห้องที่ไม่มีกฎ ต่อให้ bot ไม่มีสิทธิ์ก็ไม่มีอะไรเสียหาย
 */
async function channelLines(guild: Guild, guildId: string): Promise<string[]> {
    const rules = await prisma.voiceRule.findMany({
        where: { guildId, enabled: true },
        select: { channelId: true },
    });

    if (rules.length === 0) {
        return ['**ห้องที่มีกฎ** — ยังไม่ได้ตั้งกฎเฉพาะห้องไหน (ใช้ค่าเริ่มต้นของระบบ)'];
    }

    const me = guild.members.me;
    const problems: string[] = [];
    let missingChannels = 0;
    let healthy = 0;

    for (const rule of rules) {
        const channel = guild.channels.cache.get(rule.channelId);

        if (!channel || !channel.isVoiceBased()) {
            missingChannels += 1;
            continue;
        }

        const permissions = me ? channel.permissionsFor(me) : null;

        const missing = [
            permissions?.has(PermissionFlagsBits.ViewChannel) ? null : 'ViewChannel',
            permissions?.has(PermissionFlagsBits.ManageRoles) ? null : 'ManageRoles',
        ].filter((value): value is string => value !== null);

        if (missing.length === 0) {
            healthy += 1;
            continue;
        }

        problems.push(`❌ <#${channel.id}> ขาด ${missing.join(', ')}`);
    }

    const lines = [`**ห้องที่มีกฎ (${rules.length})**`, `✅ ทำงานได้ปกติ ${healthy} ห้อง`];

    lines.push(...problems.slice(0, CHANNEL_DETAIL_LIMIT));

    if (problems.length > CHANNEL_DETAIL_LIMIT) {
        lines.push(`-# และอีก ${problems.length - CHANNEL_DETAIL_LIMIT} ห้องที่มีปัญหาเดียวกัน`);
    }

    if (missingChannels > 0) {
        lines.push(`⚠️ มีกฎของห้องที่ถูกลบไปแล้ว ${missingChannels} รายการ — ลบกฎทิ้งได้จาก Dashboard`);
    }

    return lines;
}

/**
 * ค่าที่ตั้งไว้ยังชี้ไปที่ห้องที่มีอยู่จริงไหม
 *
 * ห้องที่ถูกลบทิ้งเป็นสาเหตุที่พบบ่อยที่สุดของ "ตั้งค่าไว้แล้วแต่ไม่มีอะไรเกิดขึ้น"
 * เพราะ id ยังอยู่ใน DB และหน้าเว็บก็ยังแสดงว่ามีค่าอยู่
 */
function featureLines(guild: Guild, settings: GuildSettingsView): string[] {
    const lines = ['**ฟีเจอร์เสริม**'];

    const channelState = (channelId: string | null, type: 'text' | 'voice' | 'category'): string => {
        if (!channelId) return 'ยังไม่ได้ตั้ง';

        const channel: GuildBasedChannel | undefined = guild.channels.cache.get(channelId);
        if (!channel) return `⚠️ ห้องที่ตั้งไว้ถูกลบไปแล้ว (${channelId})`;

        const expected =
            type === 'text'
                ? channel.type === ChannelType.GuildText
                : type === 'category'
                    ? channel.type === ChannelType.GuildCategory
                    : channel.isVoiceBased();

        return expected ? `<#${channelId}>` : `⚠️ <#${channelId}> ผิดชนิดห้อง`;
    };

    const ai = resolveAiAvailability(settings);
    lines.push(`${ai.available ? '✅' : '⚪'} AI — ${ai.available ? 'พร้อมใช้' : ai.blockers.join(' · ')}`);

    const music = resolveMusicAvailability(settings);
    lines.push(
        `${music.available ? '✅' : '⚪'} เพลง — ${music.available ? 'พร้อมใช้' : music.blockers.join(' · ')}`,
    );

    lines.push(`• ช่องแจ้งปัญหาระบบ: ${channelState(settings.notificationChannelId, 'text')}`);
    lines.push(`• ช่องบันทึกของผู้ดูแล: ${channelState(settings.modLogChannelId, 'text')}`);
    lines.push(`• ห้อง hub ของห้องชั่วคราว: ${channelState(settings.tempVoiceHubChannelId, 'voice')}`);

    if (settings.tempVoiceCategoryId) {
        lines.push(`• category ของห้องชั่วคราว: ${channelState(settings.tempVoiceCategoryId, 'category')}`);
    }

    if (settings.afkAutoMoveEnabled) {
        const target = settings.afkChannelId ?? guild.afkChannelId;

        lines.push(
            `• ย้าย AFK หลัง ${Math.round(settings.afkTimeoutSeconds / 60)} นาที → ` +
                (target ? channelState(target, 'voice') : '⚠️ ยังไม่มีห้อง AFK ทั้งใน bot และใน server'),
        );
    }

    lines.push(
        `• บันทึกเวลาที่อยู่ในห้อง: ${settings.sessionTrackingEnabled ? `เปิด (เก็บ ${settings.sessionRetentionDays} วัน)` : 'ปิด'}`,
    );

    return lines;
}

/** งานที่ค้างอยู่ — ตัวเลขที่ผู้ดูแลควรเห็นพร้อมกับสถานะของระบบ */
async function backlogLines(guildId: string): Promise<string[]> {
    const [activeCooldowns, pendingAppeals, openAlerts] = await Promise.all([
        prisma.voiceCooldown.count({ where: { guildId, status: 'ACTIVE' } }),
        prisma.voiceAppeal.count({ where: { guildId, status: 'PENDING' } }),
        prisma.systemAlert.count({ where: { guildId, resolvedAt: null } }),
    ]);

    return [
        '**ตอนนี้**',
        `• ถูกระงับอยู่ ${activeCooldowns} คน`,
        `• คำร้องรอพิจารณา ${pendingAppeals} รายการ`,
        `• การแจ้งเตือนที่ยังไม่ปิด ${openAlerts} รายการ`,
    ];
}
