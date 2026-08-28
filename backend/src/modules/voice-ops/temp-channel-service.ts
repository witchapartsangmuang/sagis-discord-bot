import { ChannelType, PermissionFlagsBits } from 'discord.js';
import type { Client, Guild, GuildMember, VoiceBasedChannel } from 'discord.js';
import { prisma } from '../../database/prisma.js';
import { logger } from '../../shared/logger.js';
import { AlertKind, raiseAlert } from '../monitoring/alert-service.js';
import { getGuildSettings } from '../settings/guild-settings-service.js';
import { markSystemMove } from './system-move.js';

const log = logger.child({ component: 'temp-voice' });

/** ชื่อ channel ของ Discord ยาวได้ 100 ตัวอักษร */
const MAX_CHANNEL_NAME = 100;

/**
 * Phase 4C ข้อ 1 — ห้อง voice ชั่วคราวแบบ join-to-create
 *
 * ## กติกา
 *
 * เข้าห้อง hub → bot สร้างห้องใหม่แล้วย้ายผู้เข้าไปทันที ห้องนั้นถูกลบเมื่อไม่มีใคร
 * เหลืออยู่ ตัว hub เองไม่มีใครค้างอยู่ในนั้นเกินเสี้ยววินาที
 *
 * ## ทำไมห้องที่สร้างไม่ได้ overwrite สิทธิ์อะไรให้เจ้าของเลย
 *
 * bot อื่น ๆ มักให้เจ้าของห้องมี `Manage Channel` เพื่อเปลี่ยนชื่อและเตะคนออก
 * ที่นี่ทำไม่ได้ เพราะระบบนี้บังคับกฎด้วย `Connect = Deny` รายคนบน channel
 * (BR-03) — คนที่มี `Manage Channel` บนห้องนั้นลบ overwrite ที่บังคับกฎอยู่ได้เอง
 * นั่นแปลว่าใครก็ตามที่สร้างห้องชั่วคราวจะปลดการระงับของตัวเองได้ ซึ่งทำลาย
 * ทั้ง BR-03 และ AC-01 พร้อมกัน จึงเลือกให้ห้องชั่วคราวเป็นห้องธรรมดาที่ bot
 * เป็นเจ้าของฝ่ายเดียว
 */

type TempVoiceOutcome =
    | { created: true; channelId: string }
    | { created: false; reason: string }
    | null;

/**
 * เรียกทุกครั้งที่มีคนเข้าห้อง voice — คืน `null` เมื่อห้องนั้นไม่ใช่ hub
 *
 * คืน `null` แยกจาก `{ created: false }` เพราะสองอย่างนี้ต่างกัน: อย่างแรกคือ
 * "ไม่เกี่ยวกับฟีเจอร์นี้" ซึ่งเกิดกับ event ส่วนใหญ่และไม่ควรมีใครไป log
 * ส่วนอย่างหลังคือ "เกี่ยวแต่ทำไม่สำเร็จ" ซึ่งผู้ดูแลต้องรู้
 */
export async function handleHubJoin(member: GuildMember, channelId: string): Promise<TempVoiceOutcome> {
    const settings = await getGuildSettings(member.guild.id);

    if (!settings.tempVoiceHubChannelId || settings.tempVoiceHubChannelId !== channelId) {
        return null;
    }

    const guild = member.guild;
    const me = guild.members.me;

    if (!me?.permissions.has(PermissionFlagsBits.ManageChannels)) {
        const reason = 'bot ไม่มีสิทธิ์ Manage Channels จึงสร้างห้องชั่วคราวไม่ได้';

        /**
         * แจ้งเป็น alert ไม่ใช่แค่ log
         *
         * ผู้ใช้ที่เข้าห้อง hub แล้วไม่มีอะไรเกิดขึ้นจะคิดว่า bot พัง และไม่มีทาง
         * รู้ว่าต้องไปแก้ที่สิทธิ์ — รูปแบบเดียวกับที่ระบบแจ้งตอนตั้ง Connect ไม่ได้
         */
        void raiseAlert({
            kind: AlertKind.MissingPermission,
            severity: 'WARNING',
            guildId: guild.id,
            message: reason,
            detail: `hub=${channelId}`,
        });

        return { created: false, reason };
    }

    const hub = guild.channels.cache.get(channelId);
    const parentId = settings.tempVoiceCategoryId ?? hub?.parentId ?? null;

    const name = settings.tempVoiceNameTemplate
        .replace('{user}', member.displayName)
        .slice(0, MAX_CHANNEL_NAME);

    try {
        const created = await guild.channels.create({
            name,
            type: ChannelType.GuildVoice,
            parent: parentId,
            // 0 = ไม่จำกัด ซึ่งเป็นค่าเดียวกับที่ Discord ใช้ จึงส่งต่อได้ตรง ๆ
            userLimit: settings.tempVoiceUserLimit,
            reason: `ห้องชั่วคราวของ ${member.user.tag}`,
        });

        /**
         * เขียนแถวก่อนย้ายคนเข้าไป
         *
         * หลักเดียวกับ AC-05 ที่ให้เขียน cooldown ลง DB ก่อนแตะ Discord — ถ้า
         * process ตายระหว่างนี้ เราต้องเหลือหลักฐานว่าห้องนี้เป็นของเรา ไม่งั้นมัน
         * จะค้างเป็นห้องกำพร้าที่ไม่มีใครกล้าลบเพราะแยกไม่ออกจากห้องของผู้ดูแล
         */
        await prisma.tempVoiceChannel.create({
            data: { guildId: guild.id, channelId: created.id, ownerUserId: member.id },
        });

        // ต้องมาก่อน `voice.setChannel()` เสมอ — event ตามมาทันทีที่คำสั่งสำเร็จ
        markSystemMove(guild.id, member.id);

        await member.voice.setChannel(created, 'ย้ายเข้าห้องชั่วคราวที่เพิ่งสร้าง');

        log.info({ guildId: guild.id, channelId: created.id, ownerUserId: member.id }, 'temp voice created');

        return { created: true, channelId: created.id };
    } catch (error) {
        log.error({ err: error, guildId: guild.id, userId: member.id }, 'สร้างห้องชั่วคราวไม่สำเร็จ');

        return { created: false, reason: 'สร้างห้องชั่วคราวไม่สำเร็จ' };
    }
}

/**
 * เรียกทุกครั้งที่มีคนออกจากห้อง voice — ลบห้องชั่วคราวที่ว่างแล้ว
 *
 * ## ทำไมเช็คจาก DB ก่อน ไม่เช็คจากจำนวนคนก่อน
 *
 * การนับคนในห้องเป็นการอ่าน cache ซึ่งถูกอยู่แล้ว แต่ห้องที่ว่างส่วนใหญ่ในระบบ
 * ไม่ใช่ห้องของเรา การถาม DB ก่อนตัดกรณีนั้นทิ้งด้วยคำถามเดียวที่มี index รองรับ
 * และที่สำคัญกว่าคือ **ไม่มีทางไหนเลยที่จะไปลบห้องของผู้ดูแลได้** เพราะเงื่อนไข
 * แรกสุดคือ "ห้องนี้มีแถวใน TempVoiceChannel ไหม"
 */
export async function handleTempChannelLeft(guild: Guild, channelId: string): Promise<boolean> {
    const row = await prisma.tempVoiceChannel.findUnique({ where: { channelId } });
    if (!row) return false;

    const channel = guild.channels.cache.get(channelId);

    // ห้องหายไปแล้ว (ถูกลบด้วยมือ) — เก็บแถวกำพร้าทิ้งแล้วจบ
    if (!channel || channel.type !== ChannelType.GuildVoice) {
        await forgetTempChannel(channelId);
        return false;
    }

    if (countHumans(channel) > 0) return false;

    return deleteTempChannel(guild, channelId, 'ห้องชั่วคราวว่างแล้ว');
}

function countHumans(channel: VoiceBasedChannel): number {
    return channel.members.filter((member) => !member.user.bot).size;
}

async function deleteTempChannel(guild: Guild, channelId: string, reason: string): Promise<boolean> {
    try {
        await guild.channels.delete(channelId, reason);
        log.info({ guildId: guild.id, channelId }, 'temp voice deleted');
    } catch (error) {
        log.warn({ err: error, guildId: guild.id, channelId }, 'ลบห้องชั่วคราวไม่สำเร็จ');
        return false;
    } finally {
        /**
         * ลบแถวทิ้งแม้การลบห้องจะล้มเหลว
         *
         * ถ้าลบห้องไม่ได้เพราะสิทธิ์หาย การเก็บแถวไว้ก็ไม่ได้ช่วยอะไร — ทุกครั้งที่
         * มีคนออกจากห้องนั้นเราจะพยายามลบใหม่แล้วล้มเหมือนเดิม ห้องที่ค้างอยู่
         * กลายเป็นห้องธรรมดาที่ผู้ดูแลจัดการเองได้ ซึ่งดีกว่าการที่ bot วนพยายาม
         * ลบห้องของ server ไปเรื่อย ๆ
         */
        await forgetTempChannel(channelId);
    }

    return true;
}

async function forgetTempChannel(channelId: string): Promise<void> {
    await prisma.tempVoiceChannel.deleteMany({ where: { channelId } });
}

/**
 * เก็บกวาดตอน boot — AC-05 ในเวอร์ชันของฟีเจอร์นี้
 *
 * ระหว่างที่ bot ปิดอยู่ คนออกจากห้องชั่วคราวได้โดยไม่มีใครเห็น event ห้องเหล่านั้น
 * จะค้างเป็นห้องว่างตลอดไปถ้าไม่มีใครมากวาด — ต่างจากคิวเพลงตรงที่มันทิ้งร่องรอย
 * ค้างไว้บน server ของผู้ใช้จริง ๆ ไม่ได้หายไปพร้อม process
 */
export async function reconcileTempChannels(client: Client): Promise<void> {
    const rows = await prisma.tempVoiceChannel.findMany();
    if (rows.length === 0) return;

    let removed = 0;

    for (const row of rows) {
        const guild = client.guilds.cache.get(row.guildId);

        // bot ถูกเชิญออกจาก server นั้นแล้ว — แถวไม่มีความหมายอีก
        if (!guild) {
            await forgetTempChannel(row.channelId);
            continue;
        }

        const channel = guild.channels.cache.get(row.channelId);

        if (!channel || channel.type !== ChannelType.GuildVoice) {
            await forgetTempChannel(row.channelId);
            continue;
        }

        if (countHumans(channel) > 0) continue;

        if (await deleteTempChannel(guild, row.channelId, 'เก็บกวาดห้องชั่วคราวที่ค้างจากรอบก่อน')) {
            removed += 1;
        }
    }

    log.info({ checked: rows.length, removed }, 'temp voice reconciled');
}
