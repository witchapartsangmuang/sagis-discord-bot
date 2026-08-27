import type { GuildMember } from 'discord.js';
import { prisma } from '../../database/prisma.js';
import { env } from '../../shared/env.js';
import { logger } from '../../shared/logger.js';
import { getGuildSettings } from '../settings/guild-settings-service.js';

const log = logger.child({ component: 'warning' });

/** อย่าเตือนซ้ำถี่กว่านี้สำหรับชุดข้อมูลเดียวกัน */
const WARNING_COOLDOWN_MS = 60_000;

export type WarningInput = {
    member: GuildMember;
    guildId: string;
    channelId: string;
    channelName: string;
    leaveCount: number;
    threshold: number;
    windowSeconds: number;
    cooldownSeconds: number;
};

/**
 * Phase 2 item 8 — Progressive Warning ก่อนถึงเกณฑ์
 *
 * เตือนเมื่อออกครบ `allowedLeaveCount` พอดี คือเหลืออีก 1 ครั้งจะถูกระงับ
 * ให้สมาชิกมีโอกาสหยุดเองก่อน ไม่ใช่ถูกระงับแบบไม่รู้ตัว
 *
 * ความล้มเหลวของการเตือน (ปิด DM, ไม่มี channel) ไม่ถือเป็นข้อผิดพลาดของระบบ
 * และต้องไม่ขัดขวางการบังคับใช้กฎ
 */
export async function sendProgressiveWarning(input: WarningInput): Promise<void> {
    if (!env.PROGRESSIVE_WARNING_ENABLED) return;

    const settings = await getGuildSettings(input.guildId);
    if (!settings.warningEnabled) return;

    const recent = await prisma.voiceWarning.findFirst({
        where: {
            guildId: input.guildId,
            channelId: input.channelId,
            userId: input.member.id,
            createdAt: { gte: new Date(Date.now() - WARNING_COOLDOWN_MS) },
        },
        select: { id: true },
    });

    if (recent) return;

    const minutes = Math.round(input.cooldownSeconds / 60);
    const windowMinutes = Math.round(input.windowSeconds / 60);
    const message =
        `⚠️ คุณออกจากห้อง **${input.channelName}** ครบ ${input.leaveCount} ครั้ง ` +
        `ในช่วง ${windowMinutes} นาทีที่ผ่านมา\n` +
        `ถ้าออกอีกครั้ง จะถูกระงับสิทธิ์เข้าห้องนี้เป็นเวลา ${minutes} นาที`;

    let delivery: 'DIRECT_MESSAGE' | 'NOTIFICATION_CHANNEL' | 'NOT_DELIVERED' = 'NOT_DELIVERED';

    if (settings.dmNotificationsEnabled) {
        try {
            await input.member.send(message);
            delivery = 'DIRECT_MESSAGE';
        } catch {
            // ผู้ใช้ปิด DM จาก server — เป็นเรื่องปกติ ไม่ใช่ error ของระบบ
            log.debug({ userId: input.member.id }, 'cannot DM member, falling back');
        }
    }

    if (delivery === 'NOT_DELIVERED' && settings.notificationChannelId) {
        try {
            const channel = await input.member.guild.channels
                .fetch(settings.notificationChannelId)
                .catch(() => null);

            if (channel?.isTextBased() && channel.isSendable()) {
                await channel.send(`<@${input.member.id}> ${message}`);
                delivery = 'NOTIFICATION_CHANNEL';
            }
        } catch (error) {
            log.warn({ err: error, guildId: input.guildId }, 'failed to post warning to channel');
        }
    }

    try {
        await prisma.voiceWarning.create({
            data: {
                guildId: input.guildId,
                channelId: input.channelId,
                userId: input.member.id,
                leaveCount: input.leaveCount,
                threshold: input.threshold,
                delivery,
            },
        });
    } catch (error) {
        log.error({ err: error }, 'failed to record warning');
    }

    log.info(
        { guildId: input.guildId, channelId: input.channelId, userId: input.member.id, delivery },
        'progressive warning sent',
    );
}
