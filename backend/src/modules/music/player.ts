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
import {
    MAX_VOLUME_PERCENT,
    createAudioPipeline,
    formatDuration,
    type AudioPipeline,
} from './resolver.js';
import {
    clearQueue,
    dequeue,
    enqueue,
    listQueue,
    moveById,
    pushBack,
    queueSize,
    removeById,
    shuffleQueue,
    type MoveResult,
    type QueuedTrack,
    type TrackRequest,
} from './queue.js';

const log = logger.child({ component: 'music-player' });

/** timeout ของ voice handshake — เกินนี้ถือว่าเข้าห้องไม่ได้ */
const HANDSHAKE_TIMEOUT_MS = 20_000;

/**
 * โหมดวนซ้ำของ guild หนึ่ง
 *
 * `TRACK` วนเพลงเดิม `QUEUE` เอาเพลงที่จบแล้วต่อท้ายคิว — สองแบบนี้ต่างกันที่
 * `TRACK` ไม่แตะคิวเลย คิวจึงยังรออยู่ครบตอนปิดโหมด ส่วน `QUEUE` เปลี่ยนลำดับจริง
 */
export type LoopMode = 'OFF' | 'TRACK' | 'QUEUE';

type GuildPlayer = {
    guildId: string;
    channelId: string;
    connection: VoiceConnection;
    player: AudioPlayer;
    current: QueuedTrack | null;
    pipeline: AudioPipeline | null;
    idleTimer: NodeJS.Timeout | null;
    loopMode: LoopMode;
    /** ความดังที่ใช้กับทุกเพลงของ guild นี้ — 100 = เท่าต้นฉบับ */
    volumePercent: number;
    /**
     * ms ที่ถูกข้ามไปตอนเริ่มท่อปัจจุบัน
     *
     * `resource.playbackDuration` นับจากจุดที่ **ท่อนี้** เริ่มส่งเสียง ไม่ใช่จากต้นเพลง
     * หลัง `/seek` หรือ `/volume` ท่อถูกสร้างใหม่ ค่าที่มันนับจึงกลับไปเริ่มที่ศูนย์
     * ทั้งที่เพลงเล่นมาแล้วครึ่งเรื่อง ตัวเลขนี้คือส่วนที่ต้องบวกกลับเข้าไป
     */
    offsetMs: number;
    /**
     * ห้ามวนซ้ำเพลงที่เพิ่งจบ — ใช้ครั้งเดียวแล้วรีเซ็ต
     *
     * ตั้งเมื่อเพลงจบเพราะถูกสั่งข้ามหรือเพราะ error ทั้งสองกรณีการเอามันกลับมา
     * เล่นซ้ำคือสิ่งที่ตรงข้ามกับที่ผู้ใช้สั่ง และในกรณี error คือลูปไม่รู้จบ
     */
    suppressLoopOnce: boolean;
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
        loopMode: 'OFF',
        volumePercent: 100,
        offsetMs: 0,
        suppressLoopOnce: false,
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

        // เพลงที่เล่นไม่ได้ต้องไม่ถูกวนกลับมาเล่นซ้ำ ไม่งั้นได้ลูปที่ไม่มีวันจบ
        guildPlayer.suppressLoopOnce = true;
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
    const finished = guildPlayer.current;
    const suppressed = guildPlayer.suppressLoopOnce;

    // ใช้ครั้งเดียวเสมอ — ปล่อยให้ค้างจะไปกินเพลงถัดไปที่ไม่เกี่ยวข้อง
    guildPlayer.suppressLoopOnce = false;

    // ปิดท่อของเพลงที่จบไปแล้วก่อนเสมอ ไม่งั้น ffmpeg/yt-dlp ค้างเป็นซาก
    guildPlayer.pipeline?.kill();
    guildPlayer.pipeline = null;
    guildPlayer.current = null;

    if (finished && !suppressed) {
        if (guildPlayer.loopMode === 'TRACK') {
            startTrack(guildPlayer, finished, 0);
            return;
        }

        if (guildPlayer.loopMode === 'QUEUE') {
            pushBack(guildPlayer.guildId, finished);
        }
    }

    const next = dequeue(guildPlayer.guildId);

    if (!next) {
        scheduleIdleDisconnect(guildPlayer);
        return;
    }

    startTrack(guildPlayer, next, 0);
}

/**
 * เริ่มท่อเสียงของเพลงหนึ่ง ที่ตำแหน่งที่กำหนด
 *
 * แยกออกมาเพราะมีสามทางที่ต้องเริ่มเพลง: เดินคิวปกติ วนซ้ำ และเริ่มเพลงเดิมใหม่
 * ตอน `/seek` หรือ `/volume` ทั้งสามต้องตั้ง `offsetMs` และผูก pipeline เข้ากับ
 * player ด้วยลำดับเดียวกัน ถ้าเขียนซ้ำสามที่ วันหนึ่งจะมีที่หนึ่งลืมตั้ง แล้วเวลา
 * ที่แสดงใน `/nowplaying` จะเพี้ยนเฉพาะบางเส้นทางโดยไม่มีใครหาเจอว่าเส้นไหน
 */
function startTrack(guildPlayer: GuildPlayer, track: QueuedTrack, startSeconds: number): void {
    clearIdleTimer(guildPlayer);

    try {
        const pipeline = createAudioPipeline(track, {
            startSeconds,
            volumePercent: guildPlayer.volumePercent,
        });
        const resource = createAudioResource(pipeline.stream, { inputType: StreamType.OggOpus });

        guildPlayer.pipeline = pipeline;
        guildPlayer.current = track;
        guildPlayer.offsetMs = Math.round(startSeconds * 1_000);
        guildPlayer.player.play(resource);

        log.info(
            { guildId: guildPlayer.guildId, title: track.title, remaining: queueSize(guildPlayer.guildId) },
            'now playing',
        );
    } catch (error) {
        log.warn({ err: error, title: track.title }, 'เริ่มเล่นไม่สำเร็จ — ข้ามเพลงนี้');

        // ล้าง current ก่อนเดินต่อ ไม่งั้น advance() จะเห็นมันเป็น "เพลงที่เพิ่งจบ"
        // แล้ววนกลับมาเริ่มเพลงที่เริ่มไม่ได้ตัวเดิมซ้ำอีก
        guildPlayer.current = null;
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
    track: TrackRequest,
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

    return {
        track: guildPlayer.current,
        channelId: guildPlayer.channelId,
        playbackDurationMs: elapsedMs(guildPlayer),
    };
}

/**
 * เวลาที่เล่นมาแล้วจริงของเพลงปัจจุบัน
 *
 * `playbackDuration` ของ resource นับเฉพาะช่วงที่ท่อ**ตัวปัจจุบัน**ส่งเสียง จึงต้อง
 * บวก `offsetMs` ที่ถูกข้ามไปตอนสร้างท่อ ไม่งั้นทุกครั้งที่มีคนปรับความดัง เวลาจะ
 * กระโดดกลับไปศูนย์ทั้งที่เพลงไม่ได้เริ่มใหม่
 */
function elapsedMs(guildPlayer: GuildPlayer): number {
    const state = guildPlayer.player.state;

    const inPipeline =
        state.status === AudioPlayerStatus.Playing || state.status === AudioPlayerStatus.Paused
            ? state.resource.playbackDuration
            : 0;

    return guildPlayer.offsetMs + inPipeline;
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

    /**
     * ข้าม = ไม่เอาเพลงนี้ ไม่ว่าโหมดวนซ้ำจะเปิดอยู่แบบไหน
     *
     * ถ้าปล่อยให้ `TRACK` ทำงานต่อ การกด `/skip` จะไม่มีผลอะไรเลยนอกจากเริ่มเพลง
     * เดิมใหม่ ซึ่งอ่านเหมือนคำสั่งเสีย ส่วน `QUEUE` ก็จะเอาเพลงที่เพิ่งถูกปฏิเสธ
     * ไปต่อท้ายให้กลับมาอีกรอบ
     */
    guildPlayer.suppressLoopOnce = true;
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


/* ────────────────────────────────────────────────────────────────────────────
   ทางเข้าของ Dashboard

   ทุกฟังก์ชันในกลุ่มนี้ถูกเรียกจาก `control-server.ts` เท่านั้น ไม่ใช่จาก
   slash command — Dashboard อยู่คนละ process จึงเข้าถึง `players` ตรง ๆ ไม่ได้

   ## ทำไมไม่ให้ Dashboard สั่งให้ bot เข้าห้องเองได้

   คำสั่งเพลงทุกตัวใน Discord ผูกกับ "ห้องที่ผู้สั่งอยู่" ซึ่งเป็นบริบทที่หน้าเว็บ
   ไม่มี ถ้าให้เว็บเลือกห้องเองได้ ผู้ดูแลที่ไม่ได้อยู่ในห้องไหนเลยจะสั่งให้ bot
   ไปโผล่ในห้องที่มีคนคุยกันอยู่ได้ ซึ่งเป็นการรบกวนที่ไม่มีใครในห้องนั้นร้องขอ
   กลุ่มนี้จึงทำงานได้เฉพาะกับ player ที่ **มีอยู่แล้ว** จากการที่มีคนสั่ง `/play`
   ──────────────────────────────────────────────────────────────────────────── */

export type PlayerStatus = 'PLAYING' | 'PAUSED' | 'BUFFERING' | 'IDLE' | 'DISCONNECTED';

export type PlayerSnapshot = {
    /** false = bot ไม่ได้อยู่ในห้อง voice ของ guild นี้ */
    connected: boolean;
    channelId: string | null;
    status: PlayerStatus;
    current: QueuedTrack | null;
    /** ms ที่ส่งเสียงออกไปแล้วของเพลงปัจจุบัน */
    playbackDurationMs: number;
    loopMode: LoopMode;
    volumePercent: number;
    queue: QueuedTrack[];
};

const STATUS_BY_AUDIO_STATE: Record<string, PlayerStatus> = {
    [AudioPlayerStatus.Playing]: 'PLAYING',
    [AudioPlayerStatus.Paused]: 'PAUSED',
    [AudioPlayerStatus.AutoPaused]: 'PAUSED',
    [AudioPlayerStatus.Buffering]: 'BUFFERING',
    [AudioPlayerStatus.Idle]: 'IDLE',
};

/** สถานะทั้งก้อนของ guild หนึ่ง — คำตอบเดียวที่หน้าเว็บต้องใช้เรนเดอร์ทั้งหน้า */
export function snapshot(guildId: string): PlayerSnapshot {
    const guildPlayer = players.get(guildId);

    if (!guildPlayer) {
        return {
            connected: false,
            channelId: null,
            status: 'DISCONNECTED',
            current: null,
            playbackDurationMs: 0,
            loopMode: 'OFF',
            volumePercent: 100,
            queue: [...listQueue(guildId)],
        };
    }

    const state = guildPlayer.player.state;

    return {
        connected: true,
        channelId: guildPlayer.channelId,
        status: STATUS_BY_AUDIO_STATE[state.status] ?? 'IDLE',
        current: guildPlayer.current,
        playbackDurationMs: elapsedMs(guildPlayer),
        loopMode: guildPlayer.loopMode,
        volumePercent: guildPlayer.volumePercent,
        queue: [...listQueue(guildId)],
    };
}

export type DashboardEnqueueResult =
    | { ok: true; track: QueuedTrack; startedNow: boolean; position: number }
    | { ok: false; reason: string };

/**
 * เติมเพลงเข้าคิวของ player ที่เปิดอยู่แล้ว
 *
 * ต่างจาก `play()` ตรงที่ **ไม่เข้าห้องให้** — ถ้ายังไม่มี player ก็ปฏิเสธไปตรง ๆ
 * ด้วยเหตุผลที่อธิบายไว้ด้านบนของกลุ่มนี้
 */
export function enqueueFromDashboard(
    guildId: string,
    request: TrackRequest,
    maxQueueSize: number,
): DashboardEnqueueResult {
    const guildPlayer = players.get(guildId);

    if (!guildPlayer) {
        return {
            ok: false,
            reason: 'bot ไม่ได้อยู่ในห้อง voice — ให้คนในห้องเริ่มด้วย /play ก่อน แล้วค่อยเติมจากหน้านี้',
        };
    }

    const queued = enqueue(guildId, request, maxQueueSize);
    if (!queued.ok) return { ok: false, reason: queued.reason };

    // มี player แต่ไม่มีเพลงที่เล่นอยู่ = กำลังนับถอยหลังจะออกจากห้อง ให้เริ่มเล่นเลย
    if (!guildPlayer.current) {
        advance(guildPlayer);

        return { ok: true, track: queued.track, startedNow: true, position: 1 };
    }

    return { ok: true, track: queued.track, startedNow: false, position: queued.position };
}

export type RemoveResult = { ok: true; removed: QueuedTrack } | { ok: false; reason: string };

export function removeTrack(guildId: string, trackId: string): RemoveResult {
    const removed = removeById(guildId, trackId);

    if (!removed) {
        return { ok: false, reason: 'ไม่พบเพลงนี้ในคิวแล้ว — อาจถูกเล่นหรือลบไปก่อน' };
    }

    return { ok: true, removed };
}

export function moveTrack(guildId: string, trackId: string, toIndex: number): MoveResult {
    return moveById(guildId, trackId, toIndex);
}

/**
 * ล้างเฉพาะคิวที่รออยู่ โดยให้เพลงปัจจุบันเล่นต่อจนจบ
 *
 * แยกจาก `stop()` โดยเจตนา — `stop()` ตัดเสียงกลางคันแล้วออกจากห้อง ส่วนอันนี้
 * คือ "เลิกคิวที่ต่อไว้" ซึ่งเป็นสิ่งที่ผู้ดูแลต้องการบ่อยกว่าตอนคิวถูกถมจนยาว
 * แต่เพลงที่กำลังเล่นอยู่ไม่ได้มีอะไรผิด
 */
export function clearPending(guildId: string): { ok: true; clearedCount: number } {
    return { ok: true, clearedCount: clearQueue(guildId) };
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

/* ────────────────────────────────────────────────────────────────────────────
   การควบคุมการเล่น — เรียกได้ทั้งจาก slash command และจาก Dashboard

   ต่างจากกลุ่ม "ทางเข้าของ Dashboard" ข้างบนตรงที่กลุ่มนี้ไม่ต้องการบริบทของห้อง
   ที่ผู้สั่งอยู่เลย มันแค่เปลี่ยนสถานะของ player ที่มีอยู่แล้ว จึงใช้ร่วมกันได้
   ทั้งสองทางโดยไม่ต้องมีสองชุด
   ──────────────────────────────────────────────────────────────────────────── */

export type ToggleResult = { ok: true; track: QueuedTrack } | { ok: false; reason: string };

export function pause(guildId: string): ToggleResult {
    const guildPlayer = players.get(guildId);
    if (!guildPlayer?.current) return { ok: false, reason: 'ตอนนี้ไม่มีเพลงที่เล่นอยู่' };

    if (guildPlayer.player.state.status === AudioPlayerStatus.Paused) {
        return { ok: false, reason: 'หยุดชั่วคราวอยู่แล้ว' };
    }

    /**
     * `pause()` หยุดส่ง packet แต่ไม่ปิดท่อ
     *
     * ffmpeg กับ yt-dlp ยังอยู่และ buffer ของมันจะเต็มแล้วหยุดเขียนไปเอง (backpressure)
     * การปิดท่อแล้วเปิดใหม่ตอน resume จะทำให้เสียงกระโดดและกินเวลาโหลดใหม่ทุกครั้ง
     * ส่วนกรณีที่คนลืมกด resume ทิ้งไว้ มี `MUSIC_IDLE_DISCONNECT_SECONDS` รับอยู่แล้ว
     */
    if (!guildPlayer.player.pause(true)) {
        return { ok: false, reason: 'หยุดชั่วคราวไม่สำเร็จ' };
    }

    return { ok: true, track: guildPlayer.current };
}

export function resume(guildId: string): ToggleResult {
    const guildPlayer = players.get(guildId);
    if (!guildPlayer?.current) return { ok: false, reason: 'ตอนนี้ไม่มีเพลงที่เล่นอยู่' };

    if (guildPlayer.player.state.status !== AudioPlayerStatus.Paused) {
        return { ok: false, reason: 'เพลงกำลังเล่นอยู่แล้ว' };
    }

    if (!guildPlayer.player.unpause()) {
        return { ok: false, reason: 'เล่นต่อไม่สำเร็จ' };
    }

    return { ok: true, track: guildPlayer.current };
}

export type LoopResult = { ok: true; mode: LoopMode } | { ok: false; reason: string };

export function setLoop(guildId: string, mode: LoopMode): LoopResult {
    const guildPlayer = players.get(guildId);
    if (!guildPlayer) return { ok: false, reason: 'bot ไม่ได้อยู่ในห้อง voice ของ server นี้' };

    guildPlayer.loopMode = mode;

    return { ok: true, mode };
}

export function currentLoop(guildId: string): LoopMode {
    return players.get(guildId)?.loopMode ?? 'OFF';
}

export type ShuffleResult = { ok: true; count: number } | { ok: false; reason: string };

export function shuffleUpcoming(guildId: string): ShuffleResult {
    const count = queueSize(guildId);

    if (count < 2) {
        return { ok: false, reason: 'ต้องมีเพลงรออยู่ในคิวอย่างน้อย 2 เพลงจึงจะสลับได้' };
    }

    return { ok: true, count: shuffleQueue(guildId) };
}

export type VolumeResult = { ok: true; volumePercent: number } | { ok: false; reason: string };

/**
 * ปรับความดัง
 *
 * ## ทำไมต้องเริ่มเพลงเดิมใหม่
 *
 * ความดังถูกใส่ตอน encode ที่ ffmpeg (เหตุผลเต็มอยู่ที่ `volumeArgs()` ใน resolver)
 * ท่อที่เดินอยู่จึงเปลี่ยนค่าไม่ได้ ทางเดียวคือสร้างท่อใหม่ที่ตำแหน่งเดิม ผู้ฟังจะ
 * ได้ยินสะดุดสั้น ๆ หนึ่งครั้ง ซึ่งเป็นราคาที่ยอมจ่ายเพื่อไม่ต้องพา native addon
 * เข้ามาทั้งก้อนเพียงเพื่อฟีเจอร์นี้
 *
 * ค่าที่ตั้งอยู่กับ guild ไม่ใช่กับเพลง เพลงถัดไปในคิวจึงดังเท่ากันโดยไม่ต้องสั่งซ้ำ
 */
export function setVolume(guildId: string, volumePercent: number): VolumeResult {
    const guildPlayer = players.get(guildId);
    if (!guildPlayer) return { ok: false, reason: 'bot ไม่ได้อยู่ในห้อง voice ของ server นี้' };

    const clamped = Math.max(0, Math.min(Math.round(volumePercent), MAX_VOLUME_PERCENT));

    guildPlayer.volumePercent = clamped;

    // ไม่มีเพลงเล่นอยู่ก็จบแค่จำค่าไว้ให้เพลงถัดไป ไม่ต้องเริ่มอะไรใหม่
    if (!guildPlayer.current) return { ok: true, volumePercent: clamped };

    if (!restartCurrent(guildPlayer, Math.floor(elapsedMs(guildPlayer) / 1_000))) {
        return { ok: false, reason: 'ปรับความดังไม่สำเร็จ — เพลงยังเล่นต่อด้วยความดังเดิม' };
    }

    return { ok: true, volumePercent: clamped };
}

export type SeekResult = { ok: true; positionSeconds: number } | { ok: false; reason: string };

export function seek(guildId: string, positionSeconds: number): SeekResult {
    const guildPlayer = players.get(guildId);
    if (!guildPlayer?.current) return { ok: false, reason: 'ตอนนี้ไม่มีเพลงที่เล่นอยู่' };

    const duration = guildPlayer.current.durationSeconds;

    if (positionSeconds >= duration) {
        return { ok: false, reason: `เพลงนี้ยาว ${formatDuration(duration)} เท่านั้น` };
    }

    const target = Math.max(0, Math.floor(positionSeconds));

    if (!restartCurrent(guildPlayer, target)) {
        return { ok: false, reason: 'ย้ายตำแหน่งไม่สำเร็จ — เพลงยังเล่นต่อจากจุดเดิม' };
    }

    return { ok: true, positionSeconds: target };
}

/**
 * เริ่มเพลงที่กำลังเล่นอยู่ใหม่ที่ตำแหน่งอื่น
 *
 * ## ลำดับสำคัญ: สร้างท่อใหม่ให้ได้ก่อน แล้วค่อยฆ่าท่อเก่า
 *
 * ถ้าฆ่าก่อน stream ของ resource ปัจจุบันจะจบลง `AudioPlayer` เห็นเป็น `Idle` แล้ว
 * `advance()` จะเดินคิวไปเพลงถัดไป — ผู้ใช้ที่แค่ปรับความดังจะโดนข้ามเพลงแทน
 * การ `play()` ทับด้วย resource ใหม่แบบ synchronous ทำให้ไม่มีช่วงไหนที่ player
 * ว่างพอจะเข้าสถานะ `Idle` ได้เลย
 */
function restartCurrent(guildPlayer: GuildPlayer, startSeconds: number): boolean {
    const track = guildPlayer.current;
    if (!track) return false;

    const previous = guildPlayer.pipeline;

    try {
        const pipeline = createAudioPipeline(track, {
            startSeconds,
            volumePercent: guildPlayer.volumePercent,
        });
        const resource = createAudioResource(pipeline.stream, { inputType: StreamType.OggOpus });

        guildPlayer.pipeline = pipeline;
        guildPlayer.offsetMs = startSeconds * 1_000;
        guildPlayer.player.play(resource);
    } catch (error) {
        log.warn({ err: error, title: track.title }, 'เริ่มท่อใหม่ไม่สำเร็จ');
        return false;
    }

    previous?.kill();

    return true;
}
