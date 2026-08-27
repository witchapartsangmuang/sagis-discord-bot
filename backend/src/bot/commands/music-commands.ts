import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import type { ChatInputCommandInteraction, GuildMember, VoiceBasedChannel } from 'discord.js';
import {
    canUseMusic,
    effectiveMaxDurationSeconds,
    musicLimits,
    resolveMusicAvailability,
} from '../../modules/music/config.js';
import {
    currentChannelId,
    nowPlaying,
    play,
    skip,
    stop,
} from '../../modules/music/player.js';
import { listQueue } from '../../modules/music/queue.js';
import { formatDuration, resolveTrack } from '../../modules/music/resolver.js';
import { getGuildSettings } from '../../modules/settings/guild-settings-service.js';
import type { GuildSettingsView } from '../../modules/settings/guild-settings-service.js';
import { isModerator } from './helpers.js';
import type { CommandDefinition } from './types.js';

/**
 * Phase 7 — เล่นเสียงจาก YouTube ในห้อง voice
 *
 * ## ตอบสาธารณะ ไม่ใช่ ephemeral
 *
 * ตรงข้ามกับ `/ai` โดยเจตนา — เพลงเป็นกิจกรรมร่วมของห้อง คนอื่นต้องเห็นว่าใคร
 * สั่งอะไรไว้ ถึงจะรู้ว่าควรกด `/skip` ไหมและคิวมีอะไรอยู่ ส่วน `/ai` ตอบเฉพาะ
 * ผู้ถามเพราะคำตอบมีข้อมูลการลงโทษของสมาชิกคนอื่น
 *
 * ## ทุก handler `deferReply()` เป็นบรรทัดแรก
 *
 * `/play` ต้องรอ yt-dlp อ่าน metadata ซึ่งเกิน 3 วินาทีของ Discord ได้ง่าย และแม้
 * คำสั่งที่เร็วก็ต้องอ่าน settings จาก Neon ก่อน ซึ่งช้าได้ตอน cold start
 * การ defer ก่อนแตะ DB หรือ subprocess ใด ๆ ทำให้ไม่มีทางขึ้น
 * "The application did not respond"
 */

const MAX_DISCORD_MESSAGE = 1900;

/** จำนวนเพลงในคิวที่แสดงใน `/queue` — ที่เหลือสรุปเป็นตัวเลข */
const QUEUE_PREVIEW_LIMIT = 10;

type Gate =
    | { ok: true; settings: GuildSettingsView; member: GuildMember }
    | { ok: false; message: string };

/**
 * ด่านที่ทุกคำสั่งเพลงต้องผ่าน — flag ระดับระบบ, flag ระดับ guild แล้วค่อย role
 *
 * เรียงลำดับตามว่าใครแก้ได้: ติดที่ระบบ ผู้ดูแล server แก้เองไม่ได้ จึงต้องบอกก่อน
 * ไม่ใช่ให้ไปงงกับข้อความเรื่อง role ที่แก้แล้วก็ยังใช้ไม่ได้
 */
async function gate(interaction: ChatInputCommandInteraction, guildId: string): Promise<Gate> {
    const settings = await getGuildSettings(guildId);
    const availability = resolveMusicAvailability(settings);

    if (!availability.available) {
        const lines = [
            availability.systemLevel
                ? '⚠️ ฟีเจอร์เพลงยังไม่ได้เปิดที่ระดับระบบ'
                : '⚠️ ฟีเจอร์เพลงยังใช้ไม่ได้กับ server นี้',
            '',
            ...availability.blockers.map((blocker) => `• ${blocker}`),
        ];

        return { ok: false, message: lines.join('\n') };
    }

    const member = interaction.member as GuildMember | null;

    if (!member) {
        return { ok: false, message: '⚠️ อ่านข้อมูลสมาชิกของคุณไม่ได้' };
    }

    if (!isModerator(interaction) && !canUseMusic(member, settings.musicAllowedRoleIds)) {
        return { ok: false, message: '⚠️ คุณไม่มี role ที่ผู้ดูแลอนุญาตให้สั่งเพลง' };
    }

    return { ok: true, settings, member };
}

/** ห้องที่ผู้สั่งอยู่ — คำสั่งเพลงทุกตัวต้องสั่งจากในห้อง voice */
function callerChannel(member: GuildMember): VoiceBasedChannel | null {
    return member.voice.channel;
}

/**
 * ผู้สั่งต้องอยู่ห้องเดียวกับ bot จึงจะ skip/stop ได้ ยกเว้นผู้ดูแล
 *
 * กันคนที่อยู่คนละห้อง (หรือไม่ได้อยู่ห้องไหนเลย) กดตัดเพลงของคนที่กำลังฟังอยู่
 * ส่วนผู้ดูแลข้ามด่านนี้ได้เพราะต้องหยุดการใช้ผิดวัตถุประสงค์จากนอกห้องได้
 */
function canControlPlayback(
    interaction: ChatInputCommandInteraction,
    member: GuildMember,
    guildId: string,
): { ok: true } | { ok: false; message: string } {
    if (isModerator(interaction)) return { ok: true };

    const botChannelId = currentChannelId(guildId);
    if (!botChannelId) return { ok: false, message: '⚠️ bot ไม่ได้อยู่ในห้อง voice ของ server นี้' };

    if (member.voice.channelId !== botChannelId) {
        return { ok: false, message: `⚠️ ต้องอยู่ใน <#${botChannelId}> ก่อนจึงจะสั่งได้` };
    }

    return { ok: true };
}

const playCommand: CommandDefinition = {
    name: 'play',
    data: new SlashCommandBuilder()
        .setName('play')
        .setDescription('เล่นเสียงจากลิงก์ YouTube ในห้อง voice ที่คุณอยู่')
        .setDMPermission(false)
        .addStringOption((option) =>
            option
                .setName('url')
                .setDescription('ลิงก์ YouTube (ยังค้นด้วยคำไม่ได้)')
                .setRequired(true)
                .setMaxLength(500),
        )
        .toJSON(),

    handler: async ({ interaction, guildId }) => {
        await interaction.deferReply();

        const gated = await gate(interaction, guildId);
        if (!gated.ok) {
            await interaction.editReply({ content: gated.message });
            return;
        }

        const channel = callerChannel(gated.member);
        if (!channel) {
            await interaction.editReply({ content: '⚠️ เข้าห้อง voice ก่อนแล้วสั่งอีกครั้ง' });
            return;
        }

        const url = interaction.options.getString('url', true);

        const resolved = await resolveTrack({
            url,
            maxDurationSeconds: effectiveMaxDurationSeconds(gated.settings),
        });

        if (!resolved.ok) {
            await interaction.editReply({ content: `⚠️ ${resolved.reason}` });
            return;
        }

        const result = await play(
            channel,
            { ...resolved.track, requestedByUserId: interaction.user.id },
            musicLimits().maxQueueSize,
        );

        if (!result.ok) {
            await interaction.editReply({ content: `⚠️ ${result.reason}` });
            return;
        }

        const label = `**${resolved.track.title}** (${formatDuration(resolved.track.durationSeconds)})`;

        await interaction.editReply({
            content: result.startedNow
                ? `▶️ กำลังเล่น ${label} ใน <#${channel.id}>`
                : `➕ เข้าคิวลำดับที่ **${result.position}** — ${label}`,
        });
    },
};

const skipCommand: CommandDefinition = {
    name: 'skip',
    data: new SlashCommandBuilder()
        .setName('skip')
        .setDescription('ข้ามเพลงที่กำลังเล่นอยู่')
        .setDMPermission(false)
        .toJSON(),

    handler: async ({ interaction, guildId }) => {
        await interaction.deferReply();

        const gated = await gate(interaction, guildId);
        if (!gated.ok) {
            await interaction.editReply({ content: gated.message });
            return;
        }

        const allowed = canControlPlayback(interaction, gated.member, guildId);
        if (!allowed.ok) {
            await interaction.editReply({ content: allowed.message });
            return;
        }

        const result = skip(guildId);

        await interaction.editReply({
            content: result.ok
                ? `⏭️ ข้าม **${result.skipped.title}** แล้ว`
                : `⚠️ ${result.reason}`,
        });
    },
};

const stopCommand: CommandDefinition = {
    name: 'stop',
    data: new SlashCommandBuilder()
        .setName('stop')
        .setDescription('หยุดเล่น ล้างคิว และให้ bot ออกจากห้อง')
        .setDMPermission(false)
        .toJSON(),

    handler: async ({ interaction, guildId }) => {
        await interaction.deferReply();

        const gated = await gate(interaction, guildId);
        if (!gated.ok) {
            await interaction.editReply({ content: gated.message });
            return;
        }

        const allowed = canControlPlayback(interaction, gated.member, guildId);
        if (!allowed.ok) {
            await interaction.editReply({ content: allowed.message });
            return;
        }

        const result = stop(guildId);

        await interaction.editReply({
            content: result.ok
                ? `⏹️ หยุดแล้ว และล้างคิวออก ${result.clearedCount} เพลง`
                : `⚠️ ${result.reason}`,
        });
    },
};

const queueCommand: CommandDefinition = {
    name: 'queue',
    data: new SlashCommandBuilder()
        .setName('queue')
        .setDescription('ดูเพลงที่กำลังเล่นและคิวที่รออยู่')
        .setDMPermission(false)
        .toJSON(),

    handler: async ({ interaction, guildId }) => {
        // ephemeral เพราะเป็นการ "ดู" ที่ไม่ได้เปลี่ยนอะไร ไม่ควรไปรบกวนห้องแชท
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const gated = await gate(interaction, guildId);
        if (!gated.ok) {
            await interaction.editReply({ content: gated.message });
            return;
        }

        const playing = nowPlaying(guildId);
        const queued = listQueue(guildId);

        if (!playing && queued.length === 0) {
            await interaction.editReply({ content: 'ตอนนี้ไม่มีเพลงที่เล่นอยู่และคิวว่าง' });
            return;
        }

        const lines: string[] = [];

        if (playing) {
            const elapsed = formatDuration(Math.floor(playing.playbackDurationMs / 1_000));
            const total = formatDuration(playing.track.durationSeconds);

            lines.push(
                `▶️ **กำลังเล่น** — ${playing.track.title}`,
                `-# ${elapsed} / ${total} · <#${playing.channelId}> · สั่งโดย <@${playing.track.requestedByUserId}>`,
            );
        }

        if (queued.length > 0) {
            lines.push('', `**คิว (${queued.length} เพลง)**`);

            for (const [index, track] of queued.slice(0, QUEUE_PREVIEW_LIMIT).entries()) {
                lines.push(
                    `${index + 1}. ${track.title} (${formatDuration(track.durationSeconds)})` +
                        ` — <@${track.requestedByUserId}>`,
                );
            }

            if (queued.length > QUEUE_PREVIEW_LIMIT) {
                lines.push(`-# และอีก ${queued.length - QUEUE_PREVIEW_LIMIT} เพลง`);
            }
        }

        await interaction.editReply({ content: lines.join('\n').slice(0, MAX_DISCORD_MESSAGE) });
    },
};

export const musicCommands: CommandDefinition[] = [
    playCommand,
    skipCommand,
    stopCommand,
    queueCommand,
];
