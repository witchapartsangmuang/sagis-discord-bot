import { Events } from 'discord.js';
import type { Client, Guild, GuildMember } from 'discord.js';
import { closeSession, openSession } from '../../modules/reporting/session-service.js';
import { classifyVoiceState } from '../../modules/voice-guard/voice-event.js';
import {
    handleHubJoin,
    handleTempChannelLeft,
} from '../../modules/voice-ops/temp-channel-service.js';
import { logger } from '../../shared/logger.js';

const log = logger.child({ component: 'voice-ops' });

/**
 * Phase 4C — listener ของ Voice Operations
 *
 * ## ทำไมเป็น listener ตัวที่สาม ไม่ใช่โค้ดใน `voice-state-update.ts`
 *
 * เหตุผลเดียวกับ watcher ของฟีเจอร์เพลงเป๊ะ ๆ — `voice-state-update.ts` เป็น
 * ทางเข้าของ rule engine ซึ่งเป็นหน้าที่หลักตาม NFR-01 ห้องชั่วคราวและรายงาน
 * เป็นของเสริม ถ้าเอามาแทรกในเส้นนั้น การสร้างห้องที่ล้มเหลวจะพาการบังคับใช้กฎ
 * ล้มไปด้วย discord.js รองรับ listener หลายตัวต่อ event อยู่แล้ว
 *
 * ## bot ถูกตัดออกก่อนเสมอ
 *
 * ทั้งสองฟีเจอร์ในนี้ไม่มีอะไรเกี่ยวกับ bot: bot ไม่ต้องมีห้องชั่วคราวของตัวเอง
 * และเวลาที่ bot เพลงอยู่ในห้องไม่ใช่ "เวลาที่สมาชิกใช้ voice" ที่รายงานต้องการ
 */
export function registerVoiceOps(client: Client): void {
    client.on(Events.VoiceStateUpdate, (oldState, newState) => {
        const event = classifyVoiceState(oldState, newState);
        if (!event || event.type === 'STATE_CHANGE') return;
        if (event.member.user.bot) return;

        const occurredAt = new Date();
        const guild = newState.guild;

        void (async () => {
            switch (event.type) {
                case 'JOIN':
                    await entered(event.member, event.channelId, occurredAt);
                    return;

                case 'LEAVE':
                    await left(guild, event.guildId, event.channelId, event.userId, occurredAt);
                    return;

                case 'MOVE':
                    /**
                     * ปิด session เก่าก่อนเปิดใหม่เสมอ
                     *
                     * `openSession()` ปิดแถวค้างให้อยู่แล้ว แต่มันจะปิดด้วยเวลาของ
                     * การเข้าห้องใหม่ ซึ่งเท่ากันพอดีในกรณีนี้ การเรียงแบบนี้ทำให้
                     * ลำดับของสองแถวชัดเจนโดยไม่ต้องพึ่งพฤติกรรมภายในของอีกฟังก์ชัน
                     */
                    await left(guild, event.guildId, event.fromChannelId, event.userId, occurredAt);
                    await entered(event.member, event.toChannelId, occurredAt);
                    return;
            }
        })().catch((error: unknown) => {
            // ห้าม throw ออกไป — listener นี้อยู่บน event เดียวกับ rule engine
            log.warn({ err: error, type: event.type, guildId: event.guildId }, 'voice ops failed');
        });
    });
}

async function entered(member: GuildMember, channelId: string, occurredAt: Date): Promise<void> {
    await openSession({
        guildId: member.guild.id,
        channelId,
        userId: member.id,
        joinedAt: occurredAt,
    });

    /**
     * สร้างห้องชั่วคราวหลังเปิด session
     *
     * ลำดับนี้ทำให้ประวัติมีแถวของ "เข้าห้อง hub" จริง ๆ ก่อนถูกย้ายออกไป ซึ่งตรง
     * กับสิ่งที่เกิดขึ้น ส่วนการย้ายที่ตามมาจะเปิด session ของห้องใหม่ให้เองผ่าน
     * event `MOVE` ที่ Discord ส่งกลับมา
     */
    const outcome = await handleHubJoin(member, channelId);

    if (outcome && !outcome.created) {
        log.warn({ guildId: member.guild.id, userId: member.id, reason: outcome.reason }, 'hub join failed');
    }
}

async function left(
    guild: Guild,
    guildId: string,
    channelId: string,
    userId: string,
    occurredAt: Date,
): Promise<void> {
    await closeSession({ guildId, userId, leftAt: occurredAt });
    await handleTempChannelLeft(guild, channelId);
}
