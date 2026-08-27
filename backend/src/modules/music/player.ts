import {
    AudioPlayerStatus,
    NoSubscriberBehavior,
    StreamType,
    VoiceConnectionStatus,
    createAudioPlayer,
    createAudioResource,
    entersState,
    joinVoiceChannel,
} from '@discordjs/voice';
import type { AudioPlayer, VoiceConnection } from '@discordjs/voice';
import { ChannelType, Events } from 'discord.js';
import type { Client, VoiceBasedChannel } from 'discord.js';
import { logger } from '../../shared/logger.js';
import { musicLimits } from './config.js';
import { createAudioPipeline, type AudioPipeline } from './resolver.js';
import { clearQueue, dequeue, enqueue, queueSize, type QueuedTrack } from './queue.js';

const log = logger.child({ component: 'music-player' });

/** timeout ของ voice handshake — เกินนี้ถือว่าเข้าห้องไม่ได้ */
const HANDSHAKE_TIMEOUT_MS = 20_000;

type GuildPlayer = {
    guildId: string;
    channelId: string;
    connection: VoiceConnection;
    player: AudioPlayer;
    current: QueuedTrack | null;
    pipeline: AudioPipeline | null;
    idleTimer: NodeJS.Timeout | null;
};

/**
 * ที่เดียวที่ถือ `VoiceConnection` ของทั้งระบบ
 *
 * command, timeout และ watcher ต้องเรียกผ่านโมดูลนี้เท่านั้น ห้ามใครไปหยิบ
 * connection มาถือเอง — เหตุผลเดียวกับที่ตรรกะ bit ของ Connect ต้องอยู่ที่
 * `shared/permission-bits.ts` ที่เดียว คือถ้ามีสองที่ที่แก้สถานะเดียวกันได้
 * สถานะจะไม่ตรงกันโดยไม่มีใครรู้ว่าใครแก้
 */
const players = new Map<string, GuildPlayer>();

/**
 * เข้าห้อง voice ถ้ายังไม่ได้อยู่ หรือย้ายห้องถ้าถูกเรียกจากห้องอื่น
 *
 * ## ทำไมย้ายห้องได้เลยไม่ต้องถาม
 *
 * `/play` ตรวจแล้วว่าผู้สั่งอยู่ในห้อง voice จริง ถ้า bot อยู่ห้องอื่นและยังเล่นอยู่
 * command จะปฏิเสธก่อนถึงตรงนี้ — ที่มาถึงได้จึงมีแค่กรณี bot ว่างอยู่ ซึ่งการย้าย
 * ไปหาคนที่สั่งเป็นสิ่งที่คาดหวังได้
 */
async function ensurePlayer(channel: VoiceBasedChannel): Promise<GuildPlayer> {
    const existing = players.get(channel.guild.id);

    if (existing && existing.channelId === channel.id) {
        return existing;
    }

    if (existing) {
        destroyPlayer(existing.guildId, 'ย้ายห้อง');
    }

    const connection = joinVoiceChannel({
        channelId: channel.id,
        guildId: channel.guild.id,
        adapterCreator: channel.guild.voiceAdapterCreator,
        // bot เป็นฝ่ายส่งเสียงเท่านั้น ไม่ต้องรับ stream ขาเข้าที่ไม่มีใครใช้
        selfDeaf: true,
        selfMute: false,
    });

    const player = createAudioPlayer({
        behaviors: { noSubscriber: NoSubscriberBehavior.Play },
    });

    const guildPlayer: GuildPlayer = {
        guildId: channel.guild.id,
        channelId: channel.id,
        connection,
        player,
        current: null,
        pipeline: null,
        idleTimer: null,
    };

    connection.subscribe(player);
    players.set(channel.guild.id, guildPlayer);

    /**
     * error ของ player ต้องไม่ลอยออกไปเป็น unhandled
     *
     * `AudioPlayer` เป็น EventEmitter — event `error` ที่ไม่มีใครฟังจะทำให้
     * process ตายทั้งตัว ซึ่งหมายถึง rule engine ตายไปด้วย
     */
    player.on('error', (error) => {
        log.warn(
            { err: error, guildId: guildPlayer.guildId, title: guildPlayer.current?.title },
            'audio player error — ข้ามไปเพลงถัดไป',
        );
        advance(guildPlayer);
    });

    player.on(AudioPlayerStatus.Idle, () => {
        advance(guildPlayer);
    });

    /**
     * ถูกย้าย/ตัดออกจากห้องโดยคนอื่น
     *
     * ลองกลับเข้าไปครั้งเดียว ถ้าไม่ได้ก็เลิก — การพยายามซ้ำไม่จำกัดจะกลายเป็น
     * bot ที่แย่งกลับเข้าห้องกับผู้ดูแลที่เพิ่งเตะมันออกมา
     */
    connection.on(VoiceConnectionStatus.Disconnected, () => {
        void (async () => {
            try {
                await entersState(connection, VoiceConnectionStatus.Connecting, 5_000);
                log.info({ guildId: guildPlayer.guildId }, 'voice reconnecting');
            } catch {
                log.info({ guildId: guildPlayer.guildId }, 'voice disconnected — ปิด player');
                destroyPlayer(guildPlayer.guildId, 'ถูกตัดออกจากห้อง');
            }
        })();
    });

    await entersState(connection, VoiceConnectionStatus.Ready, HANDSHAKE_TIMEOUT_MS);

    return guildPlayer;
}

/**
 * เล่นเพลงถัดไปในคิว หรือเริ่มนับเวลาออกจากห้องถ้าคิวหมด
 *
 * เป็น sync ทั้งเส้น — `player.play()` คืนทันทีเพราะการอ่าน stream เกิดทีหลัง
 * เบื้องหลัง จึงไม่มีอะไรต้อง await และไม่ต้องให้ผู้เรียกไปจัดการ promise
 */
function advance(guildPlayer: GuildPlayer): void {
    // ปิดท่อของเพลงที่จบไปแล้วก่อนเสมอ ไม่งั้น ffmpeg/yt-dlp ค้างเป็นซาก
    guildPlayer.pipeline?.kill();
    guildPlayer.pipeline = null;
    guildPlayer.current = null;

    const next = dequeue(guildPlayer.guildId);

    if (!next) {
        scheduleIdleDisconnect(guildPlayer);
        return;
    }

    clearIdleTimer(guildPlayer);

    try {
        const pipeline = createAudioPipeline(next);
        const resource = createAudioResource(pipeline.stream, { inputType: StreamType.OggOpus });

        guildPlayer.pipeline = pipeline;
        guildPlayer.current = next;
        guildPlayer.player.play(resource);

        log.info(
            { guildId: guildPlayer.guildId, title: next.title, remaining: queueSize(guildPlayer.guildId) },
            'now playing',
        );
    } catch (error) {
        log.warn({ err: error, title: next.title }, 'เริ่มเล่นไม่สำเร็จ — ข้ามเพลงนี้');
        advance(guildPlayer);
    }
}

function clearIdleTimer(guildPlayer: GuildPlayer): void {
    if (!guildPlayer.idleTimer) return;

    clearTimeout(guildPlayer.idleTimer);
    guildPlayer.idleTimer = null;
}

function scheduleIdleDisconnect(guildPlayer: GuildPlayer): void {
    clearIdleTimer(guildPlayer);

    const { idleDisconnectSeconds } = musicLimits();

    guildPlayer.idleTimer = setTimeout(() => {
        destroyPlayer(guildPlayer.guildId, 'ไม่มีเพลงต่อ');
    }, idleDisconnectSeconds * 1_000);

    /**
     * `unref()` เพื่อไม่ให้ timer ค้างกัน process ปิดตอน shutdown
     *
     * ไม่ได้แทน `destroyAllPlayers()` — timer ที่ unref แล้วยังทำงานปกติถ้า
     * process ยังอยู่ นี่แค่กันไม่ให้มันเป็นเหตุผลเดียวที่ process ไม่ยอมจบ
     */
    guildPlayer.idleTimer.unref();
}

/** ปิดทุกอย่างของ guild นั้นและออกจากห้อง */
export function destroyPlayer(guildId: string, reason: string): void {
    const guildPlayer = players.get(guildId);
    if (!guildPlayer) return;

    players.delete(guildId);
    clearIdleTimer(guildPlayer);
    guildPlayer.pipeline?.kill();
    clearQueue(guildId);

    try {
        guildPlayer.player.stop(true);
        guildPlayer.connection.destroy();
    } catch (error) {
        // connection ที่ถูก destroy ไปแล้วจะ throw ซึ่งไม่ใช่ปัญหาที่ต้องแก้อะไร
        log.debug({ err: error, guildId }, 'destroy connection ซ้ำ');
    }

    log.info({ guildId, reason }, 'music player destroyed');
}

export type PlayResult =
    | { ok: true; startedNow: true }
    | { ok: true; startedNow: false; position: number }
    | { ok: false; reason: string };

/**
 * จุดเข้าเดียวของ `/play` — เข้าห้อง เติมคิว แล้วเริ่มเล่นถ้ายังว่าง
 *
 * ## ทำไมลำดับต้องเป็น เข้าห้อง → เติมคิว
 *
 * ถ้าเติมคิวก่อนแล้วเข้าห้องไม่สำเร็จ เพลงนั้นจะค้างในคิวของ guild ที่ไม่มี player
 * อยู่จริง แล้วไปโผล่เป็นเพลงแรกของครั้งถัดไปที่ใครสั่ง ซึ่งไม่มีใครเข้าใจว่ามาจากไหน
 * การเข้าห้องให้ได้ก่อนทำให้ความล้มเหลวไม่ทิ้งสถานะอะไรไว้เลย
 */
export async function play(
    channel: VoiceBasedChannel,
    track: QueuedTrack,
    maxQueueSize: number,
): Promise<PlayResult> {
    const existing = players.get(channel.guild.id);

    /**
     * bot กำลังเล่นอยู่ห้องอื่น = ปฏิเสธ ไม่ใช่ย้ายห้องตาม
     *
     * การย้ายจะตัดเพลงของคนที่กำลังฟังอยู่ในห้องเดิมทิ้งกลางคัน โดยที่พวกเขา
     * ไม่ได้สั่งอะไรและไม่เห็นแม้แต่ข้อความว่าใครสั่งย้าย
     */
    if (existing && existing.channelId !== channel.id && existing.current) {
        return {
            ok: false,
            reason: `bot กำลังเล่นอยู่ที่ <#${existing.channelId}> — เข้าห้องนั้นหรือรอให้คิวหมดก่อน`,
        };
    }

    let guildPlayer: GuildPlayer;

    try {
        guildPlayer = await ensurePlayer(channel);
    } catch (error) {
        log.warn({ err: error, channelId: channel.id }, 'เข้าห้อง voice ไม่สำเร็จ');
        return { ok: false, reason: 'เข้าห้อง voice ไม่สำเร็จ — ตรวจสิทธิ์ Connect และ Speak ของ bot' };
    }

    const queued = enqueue(guildPlayer.guildId, track, maxQueueSize);
    if (!queued.ok) return { ok: false, reason: queued.reason };

    if (guildPlayer.current) {
        return { ok: true, startedNow: false, position: queued.position };
    }

    advance(guildPlayer);

    return { ok: true, startedNow: true };
}

export type NowPlaying = {
    track: QueuedTrack;
    channelId: string;
    /** ms ที่ส่งเสียงออกไปแล้ว — ใช้บอกว่าเล่นมาถึงไหน */
    playbackDurationMs: number;
};

export function nowPlaying(guildId: string): NowPlaying | null {
    const guildPlayer = players.get(guildId);
    if (!guildPlayer?.current) return null;

    const state = guildPlayer.player.state;
    const playbackDurationMs =
        state.status === AudioPlayerStatus.Playing || state.status === AudioPlayerStatus.Paused
            ? state.resource.playbackDuration
            : 0;

    return {
        track: guildPlayer.current,
        channelId: guildPlayer.channelId,
        playbackDurationMs,
    };
}

/** ห้องที่ bot อยู่ตอนนี้ — null = ไม่ได้อยู่ห้องไหน */
export function currentChannelId(guildId: string): string | null {
    return players.get(guildId)?.channelId ?? null;
}

export type SkipResult = { ok: true; skipped: QueuedTrack } | { ok: false; reason: string };

/**
 * ข้ามเพลงปัจจุบัน
 *
 * ใช้ `player.stop()` แล้วปล่อยให้ event `Idle` พา `advance()` ทำงาน ไม่เรียก
 * `advance()` ตรง ๆ เพื่อให้เส้นทางการเดินคิวมีเส้นเดียว — ถ้าเรียกทั้งสองทาง
 * จะได้ข้ามสองเพลงจากการกดครั้งเดียว
 */
export function skip(guildId: string): SkipResult {
    const guildPlayer = players.get(guildId);
    if (!guildPlayer?.current) return { ok: false, reason: 'ตอนนี้ไม่มีเพลงที่เล่นอยู่' };

    const skipped = guildPlayer.current;
    guildPlayer.player.stop(true);

    return { ok: true, skipped };
}

export type StopResult = { ok: true; clearedCount: number } | { ok: false; reason: string };

export function stop(guildId: string): StopResult {
    const guildPlayer = players.get(guildId);
    if (!guildPlayer) return { ok: false, reason: 'bot ไม่ได้อยู่ในห้อง voice ของ server นี้' };

    const clearedCount = queueSize(guildId);
    destroyPlayer(guildId, 'ผู้ใช้สั่งหยุด');

    return { ok: true, clearedCount };
}

/** เรียกตอน shutdown — ปิด connection ให้หมดก่อน client.destroy() */
export function destroyAllPlayers(): void {
    for (const guildId of [...players.keys()]) {
        destroyPlayer(guildId, 'bot กำลังปิด');
    }
}

/**
 * ออกจากห้องเองเมื่อไม่มีคนฟังเหลืออยู่
 *
 * ## ทำไมลงทะเบียน listener ของตัวเองแทนการไปแทรกใน handler ของ rule engine
 *
 * `voice-state-update.ts` เป็นทางเข้าของ rule engine ซึ่งเป็นหน้าที่หลักตาม NFR-01
 * การเอาโค้ดของฟีเจอร์เสริมไปแทรกในเส้นนั้น ทำให้บั๊กของเพลงมีทางไปล้มการบังคับใช้
 * กฎได้ discord.js รองรับ listener หลายตัวต่อ event อยู่แล้ว การแยก listener จึงได้
 * ทั้งพฤติกรรมที่ต้องการและความแยกขาดที่ต้องการ
 */
export function registerMusicVoiceWatcher(client: Client): void {
    client.on(Events.VoiceStateUpdate, (oldState) => {
        try {
            const guildId = oldState.guild.id;
            const guildPlayer = players.get(guildId);
            if (!guildPlayer) return;

            // สนใจเฉพาะการเปลี่ยนแปลงในห้องที่ bot อยู่
            if (oldState.channelId !== guildPlayer.channelId) return;

            const channel = oldState.guild.channels.cache.get(guildPlayer.channelId);
            if (channel?.type !== ChannelType.GuildVoice) return;

            const humans = channel.members.filter((member) => !member.user.bot).size;
            if (humans > 0) return;

            destroyPlayer(guildId, 'ไม่มีคนเหลือในห้อง');
        } catch (error) {
            // ห้าม throw ออกไป — listener นี้อยู่บน event เดียวกับ rule engine
            log.warn({ err: error }, 'music voice watcher failed');
        }
    });
}
