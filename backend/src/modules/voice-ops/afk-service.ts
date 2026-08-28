import { ChannelType, PermissionFlagsBits } from 'discord.js';
import type { Client, Guild, VoiceState } from 'discord.js';
import { logger } from '../../shared/logger.js';
import { getGuildSettings } from '../settings/guild-settings-service.js';
import { markSystemMove, sweepExpiredSystemMoves } from './system-move.js';

const log = logger.child({ component: 'afk-auto-move' });

/**
 * Phase 4C ข้อ 3 — ย้ายคนที่ไม่ได้ฟังอยู่แล้วไปห้อง AFK
 *
 * ## เกณฑ์ที่ใช้และเหตุผลที่ไม่ใช้อย่างอื่น
 *
 * bot ตัวนี้ไม่ได้ต่อ voice receive และไม่มี intent สำหรับอ่านกิจกรรมของสมาชิก
 * สิ่งที่ Discord บอกเราได้จริงมีแค่สถานะ mute/deaf ของ voice state
 *
 * เกณฑ์คือ **ปิดหูตัวเอง (self deaf) หรือถูกปิดหูโดย server ติดต่อกันนานเกินกำหนด**
 * ไม่ใช้ mute เพราะการปิดไมค์ขณะฟังอยู่เป็นพฤติกรรมปกติของคนที่ยังอยู่ในวงสนทนา
 * — ย้ายคนกลุ่มนั้นออกไปคือการไล่คนที่กำลังฟังอยู่
 *
 * ## ทำไมเป็นการกวาดเป็นรอบ ไม่ใช่ตั้ง timer ตอนได้รับ event
 *
 * timer ต่อคนหมายถึง timer จำนวนเท่ากับสมาชิกที่อยู่ใน voice ทุก server รวมกัน
 * และต้องยกเลิกให้ถูกตัวทุกครั้งที่สถานะเปลี่ยน การกวาดรอบละครั้งใช้ตัวจับเวลา
 * ตัวเดียวและอ่านสถานะจาก cache ที่ Gateway อัปเดตให้อยู่แล้ว
 */

/** ถี่พอให้ความคลาดเคลื่อนไม่เกินหนึ่งรอบ แต่ไม่ถี่จนกวาดทั้ง server ทุกไม่กี่วินาที */
const SWEEP_INTERVAL_MS = 30_000;

export type AfkWatcherHandle = { stop: () => void };

/** เวลาที่เห็นว่า "ปิดหูอยู่" ครั้งแรกของแต่ละคน — รีเซ็ตเมื่อกลับมาเปิดหู */
const idleSince = new Map<string, number>();

const keyOf = (guildId: string, userId: string): string => `${guildId}:${userId}`;

export function startAfkWatcher(client: Client): AfkWatcherHandle {
    let sweeping = false;

    const sweep = async (): Promise<void> => {
        // กันรอบซ้อนกันเอง ถ้ารอบก่อนยังคุยกับ Discord ไม่จบ — แบบเดียวกับ cooldown sweep
        if (sweeping) return;
        sweeping = true;

        try {
            for (const guild of client.guilds.cache.values()) {
                await sweepGuild(guild);
            }

            sweepExpiredSystemMoves();
        } catch (error) {
            log.error({ err: error }, 'afk sweep failed');
        } finally {
            sweeping = false;
        }
    };

    const timer = setInterval(() => void sweep(), SWEEP_INTERVAL_MS);

    // `unref()` เพื่อไม่ให้ timer เป็นเหตุผลเดียวที่ process ไม่ยอมปิดตอน shutdown
    timer.unref();

    log.info({ intervalMs: SWEEP_INTERVAL_MS }, 'afk watcher started');

    return {
        stop: () => {
            clearInterval(timer);
            idleSince.clear();
        },
    };
}

async function sweepGuild(guild: Guild): Promise<void> {
    const settings = await getGuildSettings(guild.id);
    if (!settings.afkAutoMoveEnabled) return;

    const targetId = settings.afkChannelId ?? guild.afkChannelId;

    /**
     * ไม่มีห้องปลายทาง = ไม่ทำอะไร ไม่ใช่ตัดสายทิ้ง
     *
     * ทางเลือกอื่นคือ disconnect ซึ่ง **ห้ามทำ** — BR-03 กำหนดว่าระบบนี้ไม่ใช้
     * การตัดสายเป็นเครื่องมือ และการตัดสายคนที่แค่ถอดหูฟังก็เกินกว่าเหตุอยู่ดี
     */
    if (!targetId) return;

    const target = guild.channels.cache.get(targetId);
    if (target?.type !== ChannelType.GuildVoice) return;

    if (!guild.members.me?.permissions.has(PermissionFlagsBits.MoveMembers)) {
        log.debug({ guildId: guild.id }, 'ไม่มีสิทธิ์ Move Members ข้ามการย้าย AFK');
        return;
    }

    const now = Date.now();
    const thresholdMs = settings.afkTimeoutSeconds * 1_000;

    for (const state of guild.voiceStates.cache.values()) {
        const key = keyOf(guild.id, state.id);

        if (!isIdle(state) || state.channelId === targetId) {
            idleSince.delete(key);
            continue;
        }

        const since = idleSince.get(key);

        if (since === undefined) {
            idleSince.set(key, now);
            continue;
        }

        if (now - since < thresholdMs) continue;

        idleSince.delete(key);
        await moveToAfk(state, targetId, Math.round((now - since) / 1_000));
    }
}

function isIdle(state: VoiceState): boolean {
    if (!state.channelId) return false;
    if (state.member?.user.bot !== false) return false;

    return state.selfDeaf === true || state.serverDeaf === true;
}

async function moveToAfk(state: VoiceState, targetId: string, idleSeconds: number): Promise<void> {
    const member = state.member;
    if (!member) return;

    /**
     * ต้องมาก่อนคำสั่งย้ายเสมอ
     *
     * `VoiceStateUpdate` มาถึงทันทีที่ Discord รับคำสั่ง ถ้าเรามาทำเครื่องหมาย
     * ทีหลัง rule engine อาจอ่านไปแล้วว่าสมาชิกคนนี้ "ออกจากห้องเอง" แล้วนับ
     * ครั้งนั้นเข้าเกณฑ์ BR-02 ทั้งที่ bot เป็นคนย้าย
     */
    markSystemMove(state.guild.id, member.id);

    try {
        await member.voice.setChannel(targetId, `ปิดหูอยู่นานเกิน ${idleSeconds} วินาที`);

        log.info(
            { guildId: state.guild.id, userId: member.id, idleSeconds, targetId },
            'ย้ายไปห้อง AFK',
        );
    } catch (error) {
        log.warn({ err: error, guildId: state.guild.id, userId: member.id }, 'ย้ายไปห้อง AFK ไม่สำเร็จ');
    }
}
