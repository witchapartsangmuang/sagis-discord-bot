import { MessageFlags, SlashCommandBuilder } from 'discord.js';
import type { ChatInputCommandInteraction, GuildMember, VoiceBasedChannel } from 'discord.js';
import { systemMusicBlockers } from '../../shared/env.js';
import {
    canUseMusic,
    effectiveMaxDurationSeconds,
    musicLimits,
    resolveMusicAvailability,
} from '../../modules/music/config.js';
import {
    clearPending,
    currentChannelId,
    currentLoop,
    moveTrack,
    nowPlaying,
    pause,
    play,
    removeTrack,
    resume,
    seek,
    setLoop,
    setVolume,
    shuffleUpcoming,
    skip,
    stop,
    type LoopMode,
} from '../../modules/music/player.js';
import { listQueue } from '../../modules/music/queue.js';
import {
    MAX_VOLUME_PERCENT,
    formatDuration,
    resolveInput,
    searchTracks,
} from '../../modules/music/resolver.js';
import { getGuildSettings } from '../../modules/settings/guild-settings-service.js';
import type { GuildSettingsView } from '../../modules/settings/guild-settings-service.js';
import { isModerator } from './helpers.js';
import type { AutocompleteContext, CommandContext, CommandDefinition } from './types.js';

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

/**
 * อายุของผลค้นหาที่จำไว้ — สั้น ๆ พอให้การพิมพ์ต่อเนื่องไม่ยิงซ้ำ
 *
 * Discord ส่ง autocomplete มาทุกครั้งที่ผู้ใช้กดปุ่มหนึ่งตัว การ spawn yt-dlp ทุกครั้ง
 * แปลว่าคำค้นสิบตัวอักษรเท่ากับสิบ process ค่านี้ตัดกรณีที่คนพิมพ์ต่อแล้วลบกลับ
 * ซึ่งเป็นรูปแบบที่เกิดบ่อยที่สุด โดยไม่ต้องเก็บผลไว้นานจน YouTube เปลี่ยนอันดับไปแล้ว
 */
const SEARCH_CACHE_TTL_MS = 30_000;

/** จำนวนตัวเลือกที่ส่งกลับต่อครั้ง — Discord รับได้สูงสุด 25 แต่ห้าอันพอสำหรับการเลือกเพลง */
const AUTOCOMPLETE_LIMIT = 5;

/** สั้นกว่านี้ผลค้นหายังกว้างเกินกว่าจะมีประโยชน์ และเปลืองการเรียกโดยเปล่า */
const MIN_SEARCH_LENGTH = 3;

/** กันแคชโตไม่จำกัดใน process ที่ตั้งใจให้รันยาวเป็นเดือน */
const SEARCH_CACHE_MAX = 200;

const searchCache = new Map<string, { at: number; options: { name: string; value: string }[] }>();

/**
 * ตัวช่วยเลือกเพลงของ `/play`
 *
 * ## ทำไมไม่เรียก `gate()` ที่นี่
 *
 * `gate()` อ่าน `GuildSettings` จาก Neon ซึ่งกินเวลาส่วนใหญ่ของสามวินาทีที่ Discord
 * ให้มาไปแล้ว โดยที่ยังไม่ได้ค้นอะไรเลย ด่านที่นี่จึงเหลือเฉพาะ blocker ระดับระบบ
 * ที่อ่านจาก env ล้วน ๆ — การอนุญาตจริงยังตัดสินที่ `handler` เหมือนเดิมทุกครั้ง
 * ที่นี่แค่ช่วยเติมช่องพิมพ์ ไม่ได้ให้สิทธิ์อะไรกับใครและไม่ได้เปิดเผยข้อมูลของ server
 */
async function suggestTracks({ interaction }: AutocompleteContext): Promise<void> {
    if (systemMusicBlockers().length > 0) {
        await interaction.respond([]);
        return;
    }

    const typed = interaction.options.getFocused().trim();

    // ลิงก์ใช้ได้อยู่แล้วโดยไม่ต้องค้น การเสนอตัวเลือกทับจึงมีแต่ทำให้กดพลาด
    if (typed.length < MIN_SEARCH_LENGTH || /^https?:\/\//i.test(typed)) {
        await interaction.respond([]);
        return;
    }

    const cached = searchCache.get(typed);

    if (cached && Date.now() - cached.at < SEARCH_CACHE_TTL_MS) {
        await interaction.respond(cached.options);
        return;
    }

    const results = await searchTracks(typed, AUTOCOMPLETE_LIMIT);

    const options = results.map((result) => {
        const length = result.durationSeconds === null ? '' : ` (${formatDuration(result.durationSeconds)})`;
        const by = result.uploader ? ` — ${result.uploader}` : '';

        return {
            // Discord ปฏิเสธทั้งชุดถ้าชื่อยาวเกิน 100 ตัวอักษร จึงต้องตัดเองก่อนส่ง
            name: `${result.title}${length}${by}`.slice(0, 100),
            value: result.webpageUrl,
        };
    });

    if (options.length > 0) {
        searchCache.set(typed, { at: Date.now(), options });

        if (searchCache.size > SEARCH_CACHE_MAX) {
            const oldest = searchCache.keys().next().value;
            if (oldest !== undefined) searchCache.delete(oldest);
        }
    }

    await interaction.respond(options);
}

const playCommand: CommandDefinition = {
    name: 'play',
    category: 'MUSIC',
    access: 'MUSIC_ROLE',
    usage: [
        '/play song:https://www.youtube.com/watch?v=dQw4w9WgXcQ',
        '/play song:ชื่อเพลงที่อยากฟัง',
    ],
    notes:
        'ต้องอยู่ในห้อง voice ก่อนสั่ง — bot จะเข้าห้องที่คุณอยู่ · รับเฉพาะลิงก์ YouTube หรือพิมพ์ชื่อเพื่อค้น · เล่น live stream ไม่ได้ และมีเพดานความยาวต่อเพลง',
    data: new SlashCommandBuilder()
        .setName('play')
        .setDescription('เล่นเสียงจากลิงก์ YouTube ในห้อง voice ที่คุณอยู่')
        .setDMPermission(false)
        .addStringOption((option) =>
            option
                .setName('song')
                .setDescription('ลิงก์ YouTube หรือพิมพ์ชื่อเพลงเพื่อค้น')
                .setRequired(true)
                .setMaxLength(500)
                .setAutocomplete(true),
        )
        .toJSON(),

    autocomplete: suggestTracks,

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

        const query = interaction.options.getString('song', true);

        const resolved = await resolveInput({
            input: query,
            maxDurationSeconds: effectiveMaxDurationSeconds(gated.settings),
        });

        if (!resolved.ok) {
            await interaction.editReply({ content: `⚠️ ${resolved.reason}` });
            return;
        }

        const result = await play(
            channel,
            { ...resolved.track, requestedByUserId: interaction.user.id, fromDashboard: false },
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
    category: 'MUSIC',
    access: 'MUSIC_ROLE',
    requiresSameVoiceChannel: true,
    usage: [
        '/skip',
    ],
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
    category: 'MUSIC',
    access: 'MUSIC_ROLE',
    requiresSameVoiceChannel: true,
    usage: [
        '/stop',
    ],
    notes:
        'ล้างคิวทั้งหมดและให้ bot ออกจากห้อง — ถ้าอยากล้างแต่คิวโดยให้เพลงปัจจุบันเล่นต่อ ใช้ /clear',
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
    category: 'MUSIC',
    access: 'MUSIC_ROLE',
    usage: [
        '/queue',
    ],
    notes:
        'ตอบเฉพาะผู้สั่งเห็น เพราะเป็นการดูที่ไม่ได้เปลี่ยนอะไร',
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

/**
 * ตัวช่วยเลือกเพลงในคิวของ `/remove` และ `/move`
 *
 * ส่ง **id** เป็นค่า ไม่ใช่ลำดับ ด้วยเหตุผลเดียวกับที่ Dashboard ทำ (ดู `QueuedTrack.id`
 * ใน `queue.ts`) — ระหว่างที่ผู้ใช้เลื่อนดูตัวเลือกอยู่ เพลงหนึ่งอาจเล่นจบแล้วคิว
 * เลื่อนขึ้นหนึ่งช่อง ลำดับที่เห็นตอนเลือกจึงไม่ใช่ลำดับตอนกดส่ง
 *
 * ที่นี่อ่านจาก memory ล้วน ๆ ไม่แตะ DB จึงตอบได้ทันเวลาของ autocomplete เสมอ
 */
async function suggestQueued({ interaction, guildId }: AutocompleteContext): Promise<void> {
    const typed = interaction.options.getFocused().toLowerCase();

    const options = listQueue(guildId)
        .map((track, index) => ({ track, index }))
        .filter(({ track }) => typed.length === 0 || track.title.toLowerCase().includes(typed))
        .slice(0, AUTOCOMPLETE_QUEUE_LIMIT)
        .map(({ track, index }) => ({
            name: `${index + 1}. ${track.title} (${formatDuration(track.durationSeconds)})`.slice(0, 100),
            value: track.id,
        }));

    await interaction.respond(options);
}

/** เพดานตัวเลือกต่อครั้งของ Discord */
const AUTOCOMPLETE_QUEUE_LIMIT = 25;

/**
 * ด่านรวมของคำสั่งที่เปลี่ยนสถานะการเล่น
 *
 * ทุกคำสั่งในกลุ่มนี้ต้องผ่านสองด่านเหมือนกันหมด (`gate` แล้ว `canControlPlayback`)
 * แล้วจึงเรียกฟังก์ชันของ player หนึ่งตัว การเขียนซ้ำสิบรอบทำให้วันหนึ่งมีคำสั่ง
 * ที่ลืมด่านใดด่านหนึ่งไปเงียบ ๆ — ที่นี่จึงรับ callback มาทำงานให้แทน
 */
async function runControl(
    context: CommandContext,
    action: (guildId: string) => string,
): Promise<void> {
    const { interaction, guildId } = context;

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

    await interaction.editReply({ content: action(guildId) });
}

const pauseCommand: CommandDefinition = {
    name: 'pause',
    category: 'MUSIC',
    access: 'MUSIC_ROLE',
    requiresSameVoiceChannel: true,
    usage: [
        '/pause',
    ],
    data: new SlashCommandBuilder()
        .setName('pause')
        .setDescription('หยุดเพลงไว้ชั่วคราวโดยไม่ออกจากห้อง')
        .setDMPermission(false)
        .toJSON(),

    handler: (context) =>
        runControl(context, (guildId) => {
            const result = pause(guildId);

            return result.ok ? `⏸️ หยุดไว้ที่ **${result.track.title}**` : `⚠️ ${result.reason}`;
        }),
};

const resumeCommand: CommandDefinition = {
    name: 'resume',
    category: 'MUSIC',
    access: 'MUSIC_ROLE',
    requiresSameVoiceChannel: true,
    usage: [
        '/resume',
    ],
    data: new SlashCommandBuilder()
        .setName('resume')
        .setDescription('เล่นต่อจากที่หยุดไว้')
        .setDMPermission(false)
        .toJSON(),

    handler: (context) =>
        runControl(context, (guildId) => {
            const result = resume(guildId);

            return result.ok ? `▶️ เล่นต่อ **${result.track.title}**` : `⚠️ ${result.reason}`;
        }),
};

const LOOP_LABELS: Record<LoopMode, string> = {
    OFF: 'ปิดการวนซ้ำ',
    TRACK: 'วนเพลงที่กำลังเล่นอยู่',
    QUEUE: 'วนทั้งคิว',
};

const loopCommand: CommandDefinition = {
    name: 'loop',
    category: 'MUSIC',
    access: 'MUSIC_ROLE',
    requiresSameVoiceChannel: true,
    usage: [
        '/loop',
        '/loop mode:วนเพลงเดียว',
        '/loop mode:ปิด',
    ],
    notes:
        'ไม่ระบุ mode = ดูค่าปัจจุบัน',
    data: new SlashCommandBuilder()
        .setName('loop')
        .setDescription('ตั้งให้เพลงหรือคิววนซ้ำ')
        .setDMPermission(false)
        .addStringOption((option) =>
            option
                .setName('mode')
                .setDescription('ไม่ระบุ = ดูค่าปัจจุบัน')
                .addChoices(
                    { name: 'ปิด', value: 'OFF' },
                    { name: 'เพลงเดียว', value: 'TRACK' },
                    { name: 'ทั้งคิว', value: 'QUEUE' },
                ),
        )
        .toJSON(),

    handler: (context) =>
        runControl(context, (guildId) => {
            const mode = context.interaction.options.getString('mode') as LoopMode | null;

            // ไม่ระบุโหมด = แค่ถามว่าตอนนี้เป็นอะไร ซึ่งไม่ควรไปเปลี่ยนอะไรทั้งสิ้น
            if (!mode) return `🔁 ตอนนี้: **${LOOP_LABELS[currentLoop(guildId)]}**`;

            const result = setLoop(guildId, mode);

            return result.ok ? `🔁 ตั้งเป็น **${LOOP_LABELS[result.mode]}** แล้ว` : `⚠️ ${result.reason}`;
        }),
};

const shuffleCommand: CommandDefinition = {
    name: 'shuffle',
    category: 'MUSIC',
    access: 'MUSIC_ROLE',
    requiresSameVoiceChannel: true,
    usage: [
        '/shuffle',
    ],
    notes:
        'สลับเฉพาะเพลงที่รออยู่ ไม่แตะเพลงที่กำลังเล่น',
    data: new SlashCommandBuilder()
        .setName('shuffle')
        .setDescription('สลับลำดับเพลงที่รออยู่ในคิว')
        .setDMPermission(false)
        .toJSON(),

    handler: (context) =>
        runControl(context, (guildId) => {
            const result = shuffleUpcoming(guildId);

            return result.ok ? `🔀 สลับคิวใหม่แล้ว ${result.count} เพลง` : `⚠️ ${result.reason}`;
        }),
};

const volumeCommand: CommandDefinition = {
    name: 'volume',
    category: 'MUSIC',
    access: 'MUSIC_ROLE',
    requiresSameVoiceChannel: true,
    usage: [
        '/volume',
        '/volume percent:70',
    ],
    notes:
        'ไม่ระบุ = ดูค่าปัจจุบัน · 100 คือความดังต้นฉบับ · ค่านี้เป็นของทั้ง server ไม่ใช่ของแต่ละคน',
    data: new SlashCommandBuilder()
        .setName('volume')
        .setDescription('ปรับความดังของ bot ใน server นี้')
        .setDMPermission(false)
        .addIntegerOption((option) =>
            option
                .setName('percent')
                .setDescription('0–200 — 100 คือความดังต้นฉบับ')
                .setRequired(true)
                .setMinValue(0)
                .setMaxValue(MAX_VOLUME_PERCENT),
        )
        .toJSON(),

    handler: (context) =>
        runControl(context, (guildId) => {
            const percent = context.interaction.options.getInteger('percent', true);
            const result = setVolume(guildId, percent);

            if (!result.ok) return `⚠️ ${result.reason}`;

            return (
                `🔊 ตั้งความดังเป็น **${result.volumePercent}%**\n` +
                '-# เพลงที่เล่นอยู่จะสะดุดหนึ่งครั้ง เพราะความดังถูกใส่ตอนเข้ารหัสเสียง'
            );
        }),
};

/**
 * อ่านตำแหน่งที่ผู้ใช้พิมพ์ — รับทั้ง `90`, `1:30` และ `1:02:03`
 *
 * คืน `null` เมื่ออ่านไม่ออก แทนการเดาเป็น 0 เพราะการกระโดดไปต้นเพลงเงียบ ๆ
 * ตอนพิมพ์ผิด เป็นผลลัพธ์ที่ผู้ใช้ไม่ได้ขอและย้อนกลับเองไม่ได้
 */
function parsePosition(input: string): number | null {
    const parts = input.trim().split(':');
    if (parts.length > 3) return null;

    let total = 0;

    for (const part of parts) {
        if (!/^\d{1,3}$/.test(part.trim())) return null;

        total = total * 60 + Number(part);
    }

    return total;
}

const seekCommand: CommandDefinition = {
    name: 'seek',
    category: 'MUSIC',
    access: 'MUSIC_ROLE',
    requiresSameVoiceChannel: true,
    usage: [
        '/seek position:90',
        '/seek position:1:30',
    ],
    notes:
        'รับทั้งจำนวนวินาทีและรูปแบบ นาที:วินาที',
    data: new SlashCommandBuilder()
        .setName('seek')
        .setDescription('ย้ายไปเล่นที่ตำแหน่งอื่นของเพลงปัจจุบัน')
        .setDMPermission(false)
        .addStringOption((option) =>
            option
                .setName('position')
                .setDescription('เช่น 90 หรือ 1:30')
                .setRequired(true)
                .setMaxLength(12),
        )
        .toJSON(),

    handler: (context) =>
        runControl(context, (guildId) => {
            const raw = context.interaction.options.getString('position', true);
            const seconds = parsePosition(raw);

            if (seconds === null) return '⚠️ อ่านตำแหน่งไม่ออก — ใช้รูปแบบ `90` หรือ `1:30`';

            const result = seek(guildId, seconds);

            return result.ok
                ? `⏩ ย้ายไปที่ **${formatDuration(result.positionSeconds)}** แล้ว`
                : `⚠️ ${result.reason}`;
        }),
};

const removeCommand: CommandDefinition = {
    name: 'remove',
    category: 'MUSIC',
    access: 'MUSIC_ROLE',
    requiresSameVoiceChannel: true,
    usage: [
        '/remove track:<เลือกจากรายการที่ขึ้นให้>',
    ],
    notes:
        'ช่อง track มีรายการคิวขึ้นให้เลือก ไม่ต้องพิมพ์เอง · ลบได้เฉพาะเพลงที่รออยู่',
    data: new SlashCommandBuilder()
        .setName('remove')
        .setDescription('ลบเพลงหนึ่งเพลงออกจากคิว')
        .setDMPermission(false)
        .addStringOption((option) =>
            option
                .setName('track')
                .setDescription('เลือกจากคิว')
                .setRequired(true)
                .setAutocomplete(true)
                .setMaxLength(64),
        )
        .toJSON(),

    autocomplete: suggestQueued,

    handler: (context) =>
        runControl(context, (guildId) => {
            const trackId = context.interaction.options.getString('track', true);
            const result = removeTrack(guildId, trackId);

            return result.ok ? `🗑️ ลบ **${result.removed.title}** ออกจากคิวแล้ว` : `⚠️ ${result.reason}`;
        }),
};

const moveCommand: CommandDefinition = {
    name: 'move',
    category: 'MUSIC',
    access: 'MUSIC_ROLE',
    requiresSameVoiceChannel: true,
    usage: [
        '/move track:<เลือกจากรายการ> position:1',
    ],
    notes:
        'position 1 คือเล่นเป็นเพลงถัดไป',
    data: new SlashCommandBuilder()
        .setName('move')
        .setDescription('เลื่อนลำดับเพลงในคิว')
        .setDMPermission(false)
        .addStringOption((option) =>
            option
                .setName('track')
                .setDescription('เลือกจากคิว')
                .setRequired(true)
                .setAutocomplete(true)
                .setMaxLength(64),
        )
        .addIntegerOption((option) =>
            option
                .setName('position')
                .setDescription('ลำดับใหม่ — 1 คือเล่นเป็นเพลงถัดไป')
                .setRequired(true)
                .setMinValue(1)
                .setMaxValue(500),
        )
        .toJSON(),

    autocomplete: suggestQueued,

    handler: (context) =>
        runControl(context, (guildId) => {
            const trackId = context.interaction.options.getString('track', true);
            const position = context.interaction.options.getInteger('position', true);

            // ผู้ใช้นับจาก 1 ส่วนคิวนับจาก 0 — แปลงที่นี่ที่เดียว
            const result = moveTrack(guildId, trackId, position - 1);

            return result.ok
                ? `↕️ เลื่อน **${result.track.title}** จากลำดับ ${result.from + 1} ไปที่ ${result.to + 1}`
                : `⚠️ ${result.reason}`;
        }),
};

const clearCommand: CommandDefinition = {
    name: 'clear',
    category: 'MUSIC',
    access: 'MUSIC_ROLE',
    requiresSameVoiceChannel: true,
    usage: [
        '/clear',
    ],
    notes:
        'ล้างคิวที่รออยู่ โดยเพลงปัจจุบันเล่นต่อจนจบ — ต่างจาก /stop ที่ตัดกลางคัน',
    data: new SlashCommandBuilder()
        .setName('clear')
        .setDescription('ล้างคิวที่รออยู่ โดยให้เพลงปัจจุบันเล่นต่อจนจบ')
        .setDMPermission(false)
        .toJSON(),

    handler: (context) =>
        runControl(context, (guildId) => {
            const result = clearPending(guildId);

            return result.clearedCount > 0
                ? `🧹 ล้างคิวออก ${result.clearedCount} เพลง — เพลงที่เล่นอยู่ยังเล่นต่อ`
                : 'คิวว่างอยู่แล้ว ไม่มีอะไรให้ล้าง';
        }),
};

/** ความยาวของแถบความคืบหน้าใน `/nowplaying` */
const PROGRESS_BAR_WIDTH = 20;

function progressBar(elapsedSeconds: number, totalSeconds: number): string {
    if (totalSeconds <= 0) return '';

    const ratio = Math.max(0, Math.min(elapsedSeconds / totalSeconds, 1));
    const filled = Math.round(ratio * PROGRESS_BAR_WIDTH);

    return `${'█'.repeat(filled)}${'░'.repeat(PROGRESS_BAR_WIDTH - filled)}`;
}

const nowPlayingCommand: CommandDefinition = {
    name: 'nowplaying',
    category: 'MUSIC',
    access: 'MUSIC_ROLE',
    usage: [
        '/nowplaying',
    ],
    data: new SlashCommandBuilder()
        .setName('nowplaying')
        .setDescription('ดูเพลงที่กำลังเล่นพร้อมความคืบหน้า')
        .setDMPermission(false)
        .toJSON(),

    handler: async ({ interaction, guildId }) => {
        // ephemeral เหมือน `/queue` เพราะเป็นการดู ไม่ได้เปลี่ยนอะไรให้คนอื่นต้องรู้
        await interaction.deferReply({ flags: MessageFlags.Ephemeral });

        const gated = await gate(interaction, guildId);
        if (!gated.ok) {
            await interaction.editReply({ content: gated.message });
            return;
        }

        const playing = nowPlaying(guildId);

        if (!playing) {
            await interaction.editReply({ content: 'ตอนนี้ไม่มีเพลงที่เล่นอยู่' });
            return;
        }

        const elapsed = Math.floor(playing.playbackDurationMs / 1_000);
        const remaining = listQueue(guildId).length;

        const lines = [
            `▶️ **${playing.track.title}**`,
            playing.track.uploader ? `-# โดย ${playing.track.uploader}` : null,
            '',
            `\`${progressBar(elapsed, playing.track.durationSeconds)}\``,
            `${formatDuration(elapsed)} / ${formatDuration(playing.track.durationSeconds)}`,
            '',
            `-# <#${playing.channelId}> · สั่งโดย <@${playing.track.requestedByUserId}>`,
            `-# ${LOOP_LABELS[currentLoop(guildId)]} · คิวรออยู่อีก ${remaining} เพลง`,
            `-# ${playing.track.webpageUrl}`,
        ].filter((line): line is string => line !== null);

        await interaction.editReply({ content: lines.join('\n').slice(0, MAX_DISCORD_MESSAGE) });
    },
};

export const musicCommands: CommandDefinition[] = [
    playCommand,
    skipCommand,
    stopCommand,
    queueCommand,
    nowPlayingCommand,
    pauseCommand,
    resumeCommand,
    loopCommand,
    shuffleCommand,
    volumeCommand,
    seekCommand,
    removeCommand,
    moveCommand,
    clearCommand,
];
