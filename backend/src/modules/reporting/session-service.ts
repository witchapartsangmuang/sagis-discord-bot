import type { Client } from 'discord.js';
import { prisma } from '../../database/prisma.js';
import { logger } from '../../shared/logger.js';
import { getGuildSettings } from '../settings/guild-settings-service.js';

const log = logger.child({ component: 'voice-session' });

/**
 * Phase 4C ข้อ 4 — Voice Session Tracking
 *
 * ## เก็บอะไรและไม่เก็บอะไร
 *
 * เก็บ: ใคร ห้องไหน เข้าเมื่อไร ออกเมื่อไร นานเท่าไร
 * **ไม่เก็บ: เสียงสนทนา ข้อความ หรือกิจกรรมอื่นใดในห้อง** — requirements ระบุ
 * ข้อจำกัดนี้ไว้ตรง ๆ และ bot ก็ไม่ได้ต่อ voice receive จึงไม่มีเสียงให้เก็บอยู่แล้ว
 *
 * ## ทำไมแยกจาก rule engine ทั้งที่ฟัง event เดียวกัน
 *
 * หลักเดียวกับ watcher ของฟีเจอร์เพลง — รายงานเป็นของเสริม ความล้มเหลวของมัน
 * ต้องไม่ไปหยุดการบังคับใช้กฎ (NFR-01) ทุกฟังก์ชันในไฟล์นี้จึงกลืน error เอง
 * และไม่มีตัวไหน throw ออกไปข้างนอก ด้วยหลักเดียวกับ audit service
 */

/** เปิดแถวใหม่เมื่อสมาชิกเข้าห้อง — เงียบเมื่อ guild ปิดการเก็บ */
export async function openSession(input: {
    guildId: string;
    channelId: string;
    userId: string;
    joinedAt: Date;
}): Promise<void> {
    try {
        const settings = await getGuildSettings(input.guildId);
        if (!settings.sessionTrackingEnabled) return;

        /**
         * ปิดแถวค้างของคนเดิมก่อนเปิดแถวใหม่
         *
         * แถวค้างเกิดได้เมื่อ gateway หลุดตอนที่เขาออกจากห้อง — เราไม่เคยเห็นขาออก
         * ถ้าเปิดแถวใหม่ทับไปเรื่อย ๆ คน ๆ เดียวจะมีหลาย session ที่ยังไม่ปิด
         * แล้วรายงานจะนับเวลาซ้อนกันเอง
         */
        await closeOpenSessions(input.guildId, input.userId, input.joinedAt);

        await prisma.voiceSession.create({
            data: {
                guildId: input.guildId,
                channelId: input.channelId,
                userId: input.userId,
                joinedAt: input.joinedAt,
            },
        });
    } catch (error) {
        log.warn({ err: error, guildId: input.guildId, userId: input.userId }, 'เปิด session ไม่สำเร็จ');
    }
}

/** ปิดแถวเมื่อสมาชิกออกจากห้อง */
export async function closeSession(input: {
    guildId: string;
    userId: string;
    leftAt: Date;
}): Promise<void> {
    try {
        await closeOpenSessions(input.guildId, input.userId, input.leftAt);
    } catch (error) {
        log.warn({ err: error, guildId: input.guildId, userId: input.userId }, 'ปิด session ไม่สำเร็จ');
    }
}

/**
 * ปิดทุกแถวที่ยังเปิดอยู่ของคนหนึ่ง
 *
 * `updateMany` ไม่คำนวณ `durationSeconds` ให้แต่ละแถวได้ในคำสั่งเดียว จึงต้อง
 * อ่านมาก่อน — แถวที่เปิดอยู่ของคนหนึ่งมีอย่างมากหนึ่งหรือสองแถวเสมอ ต้นทุน
 * จึงคงที่ ไม่โตตามขนาดข้อมูล
 */
async function closeOpenSessions(guildId: string, userId: string, leftAt: Date): Promise<void> {
    const open = await prisma.voiceSession.findMany({
        where: { guildId, userId, leftAt: null },
        select: { id: true, joinedAt: true },
    });

    for (const row of open) {
        const seconds = Math.max(0, Math.round((leftAt.getTime() - row.joinedAt.getTime()) / 1_000));

        await prisma.voiceSession.update({
            where: { id: row.id },
            data: { leftAt, durationSeconds: seconds },
        });
    }
}

/**
 * ปรับสถานะให้ตรงกับความจริงตอน boot
 *
 * ## สองทิศทางที่ต้องแก้
 *
 * 1. แถวที่เปิดค้างของคนที่ **ไม่ได้อยู่ในห้องแล้ว** — ปิดด้วยเวลาปัจจุบัน
 * 2. คนที่อยู่ในห้อง **แต่ไม่มีแถวเปิดอยู่** — เปิดให้ใหม่ นับตั้งแต่ตอนนี้
 *
 * ทิศทางที่สองสำคัญกว่าที่คิด เพราะทุกคนที่อยู่ในห้องตอน bot restart จะไม่มี
 * event `JOIN` ให้เราเห็นอีกเลยจนกว่าเขาจะออกแล้วเข้าใหม่ ถ้าไม่เปิดให้ที่นี่
 * เวลาทั้งช่วงนั้นจะหายไปจากรายงานโดยไม่มีใครสังเกต
 *
 * เวลาที่หายไประหว่างที่ bot ปิดอยู่ **ไม่ถูกเดา** — แถวเก่าปิดที่เวลาปัจจุบันซึ่ง
 * อาจยาวเกินจริง แต่การเดาเวลาที่ไม่มีหลักฐานเลยแย่กว่า และเป็นข้อจำกัดที่
 * รายงานต้องยอมรับตราบใดที่ bot ยัง restart ได้
 */
export async function reconcileSessions(client: Client): Promise<void> {
    const now = new Date();

    try {
        const open = await prisma.voiceSession.findMany({
            where: { leftAt: null },
            select: { id: true, guildId: true, userId: true, joinedAt: true },
        });

        const stillInVoice = new Set<string>();

        for (const guild of client.guilds.cache.values()) {
            for (const state of guild.voiceStates.cache.values()) {
                if (state.channelId && state.member?.user.bot === false) {
                    stillInVoice.add(`${guild.id}:${state.id}`);
                }
            }
        }

        let closed = 0;

        for (const row of open) {
            if (stillInVoice.has(`${row.guildId}:${row.userId}`)) continue;

            const seconds = Math.max(0, Math.round((now.getTime() - row.joinedAt.getTime()) / 1_000));

            await prisma.voiceSession.update({
                where: { id: row.id },
                data: { leftAt: now, durationSeconds: seconds },
            });

            closed += 1;
        }

        const openKeys = new Set(open.map((row) => `${row.guildId}:${row.userId}`));
        let opened = 0;

        for (const guild of client.guilds.cache.values()) {
            const settings = await getGuildSettings(guild.id);
            if (!settings.sessionTrackingEnabled) continue;

            for (const state of guild.voiceStates.cache.values()) {
                if (!state.channelId || state.member?.user.bot !== false) continue;
                if (openKeys.has(`${guild.id}:${state.id}`)) continue;

                await prisma.voiceSession.create({
                    data: {
                        guildId: guild.id,
                        channelId: state.channelId,
                        userId: state.id,
                        joinedAt: now,
                    },
                });

                opened += 1;
            }
        }

        log.info({ closed, opened }, 'voice sessions reconciled');
    } catch (error) {
        // ล้มที่นี่ต้องไม่ทำให้ bot boot ไม่ขึ้น — รายงานขาดช่วงดีกว่ากฎไม่ทำงาน
        log.error({ err: error }, 'reconcile sessions failed');
    }
}
