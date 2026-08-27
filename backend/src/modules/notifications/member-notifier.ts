import type { Client } from 'discord.js';
import { logger } from '../../shared/logger.js';
import { getGuildSettings } from '../settings/guild-settings-service.js';

const log = logger.child({ component: 'member-notifier' });

/**
 * Phase 4A item 5 — แจ้งสมาชิกเมื่อถูกระงับและเมื่อถูกปลด (DEC-04)
 *
 * ## หลักการ
 *
 * ความล้มเหลวของการแจ้งเตือนต้องไม่ย้อนกลับไปกระทบการบังคับใช้กฎ ผู้ใช้ปิด DM
 * จาก server เป็นเรื่องปกติ ไม่ใช่ error ของระบบ ทุกฟังก์ชันในไฟล์นี้จึงกลืน error
 * ทั้งหมดและแค่ log ไว้ ผู้เรียกใช้ `void` ได้โดยไม่ต้อง await
 *
 * ลำดับการส่ง: DM ก่อน ถ้าไม่ได้จึงลง notification channel ถ้าผู้ดูแลตั้งไว้
 */
async function deliver(
    client: Client,
    input: { guildId: string; userId: string; message: string; mentionOnFallback: boolean },
): Promise<'DIRECT_MESSAGE' | 'NOTIFICATION_CHANNEL' | 'NOT_DELIVERED'> {
    const settings = await getGuildSettings(input.guildId);

    if (settings.dmNotificationsEnabled) {
        try {
            const user = await client.users.fetch(input.userId);
            await user.send(input.message);
            return 'DIRECT_MESSAGE';
        } catch {
            log.debug({ userId: input.userId }, 'cannot DM member, trying channel fallback');
        }
    }

    if (!settings.notificationChannelId) return 'NOT_DELIVERED';

    try {
        const channel = await client.channels.fetch(settings.notificationChannelId).catch(() => null);
        if (!channel?.isTextBased() || !channel.isSendable()) return 'NOT_DELIVERED';

        const prefix = input.mentionOnFallback ? `<@${input.userId}> ` : '';
        await channel.send(`${prefix}${input.message}`);
        return 'NOTIFICATION_CHANNEL';
    } catch (error) {
        log.warn({ err: error, guildId: input.guildId }, 'failed to post notification to channel');
        return 'NOT_DELIVERED';
    }
}

export function notifyLocked(
    client: Client,
    input: {
        guildId: string;
        channelId: string;
        userId: string;
        expiresAt: Date;
        leaveCount: number;
        cooldownSeconds: number;
        escalationLevel: number;
        atCeiling: boolean;
    },
): void {
    const minutes = Math.max(1, Math.round(input.cooldownSeconds / 60));
    const unlockAt = `<t:${Math.floor(input.expiresAt.getTime() / 1000)}:t>`;

    const escalationNote =
        input.escalationLevel > 1
            ? input.atCeiling
                ? `\nนี่เป็นระดับสูงสุดของบทลงโทษ จะไม่นานกว่านี้อีก`
                : `\nถูกระงับซ้ำเป็นครั้งที่ ${input.escalationLevel} ครั้งต่อไปจะนานขึ้น`
            : '';

    const message =
        `🔒 คุณถูกระงับสิทธิ์เข้าห้อง <#${input.channelId}> เป็นเวลา ${minutes} นาที\n` +
        `เพราะออกจากห้องนี้ ${input.leaveCount} ครั้งเกินเกณฑ์ที่ผู้ดูแลกำหนด\n` +
        `เข้าได้อีกครั้งเวลา ${unlockAt}${escalationNote}\n` +
        `หากคิดว่าไม่ถูกต้อง ใช้คำสั่ง \`/appeal\` เพื่อยื่นคำร้องให้ผู้ดูแลพิจารณา`;

    void deliver(client, {
        guildId: input.guildId,
        userId: input.userId,
        message,
        mentionOnFallback: true,
    }).then((delivery) => {
        log.info({ userId: input.userId, delivery }, 'lock notification');
    });
}

export function notifyUnlocked(
    client: Client,
    input: {
        guildId: string;
        channelId: string;
        userId: string;
        mode: 'AUTO' | 'MANUAL';
        reason?: string | null;
    },
): void {
    const message =
        input.mode === 'MANUAL'
            ? `🔓 ผู้ดูแลปลดการระงับสิทธิ์ห้อง <#${input.channelId}> ให้คุณแล้ว` +
                (input.reason ? `\nเหตุผล: ${input.reason}` : '')
            : `🔓 ครบกำหนดแล้ว คุณเข้าห้อง <#${input.channelId}> ได้อีกครั้ง`;

    void deliver(client, {
        guildId: input.guildId,
        userId: input.userId,
        message,
        // ไม่ mention ตอนปลด เพื่อไม่ปิงคนใน channel ด้วยเรื่องที่จบไปแล้ว
        mentionOnFallback: false,
    }).then((delivery) => {
        log.info({ userId: input.userId, delivery, mode: input.mode }, 'unlock notification');
    });
}
