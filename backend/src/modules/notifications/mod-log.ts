import { logger } from '../../shared/logger.js';
import { sendChannelMessage } from '../discord/discord-rest.js';
import { getGuildSettings } from '../settings/guild-settings-service.js';

const log = logger.child({ component: 'mod-log' });

/**
 * บันทึกการบังคับใช้กฎลงห้องที่ทีมผู้ดูแลอ่านร่วมกัน
 *
 * ## ทำไมต้องมี ทั้งที่มี Audit Log บนหน้าเว็บอยู่แล้ว
 *
 * Audit Log ตอบคำถาม "ย้อนดูว่าเกิดอะไรขึ้น" ซึ่งต้องมีคนเปิดเว็บไปดู ส่วนที่นี่
 * ตอบคำถาม "ตอนนี้มีอะไรเกิดขึ้น" ให้ทีมที่นั่งอยู่ใน Discord อยู่แล้วเห็นทันที
 * โดยไม่ต้องออกจากที่ที่พวกเขาทำงานจริง — และเป็นทางเดียวที่ผู้ดูแลคนอื่นจะรู้ว่า
 * มีคนถูกระงับ ตอนที่ DM ไปหาเจ้าตัวคนเดียว
 *
 * ## ทำไมแยกจาก `notificationChannelId`
 *
 * ช่องนั้นมีไว้แจ้งว่า **ระบบมีปัญหา** (bot ขาดสิทธิ์, unlock ล้มเหลว) ซึ่งต้องรีบแก้
 * ถ้าเอาบันทึกประจำวันไปปนกัน ข้อความที่ต้องรีบแก้จะจมหายไปในบันทึกที่ไม่ต้องทำอะไร
 * ภายในไม่กี่วัน แล้วช่องเตือนก็จะกลายเป็นช่องที่ไม่มีใครอ่าน
 *
 * ## ทำไมส่งผ่าน REST ไม่ใช่ gateway client
 *
 * เหตุการณ์ที่ต้องบันทึกเกิดได้จากทั้งสอง process — bot ระงับสมาชิกเอง ส่วนผู้ดูแล
 * กดปลดหรือพิจารณาคำร้องจากหน้าเว็บซึ่งอยู่ใน process ของ API ที่ไม่มี client
 * ถ้าผูกกับ client บันทึกจะขาดหายเฉพาะการกระทำที่มาจากเว็บ ซึ่งเป็นครึ่งหนึ่ง
 * ของสิ่งที่ผู้ดูแลอยากเห็นพอดี
 *
 * ## ไม่ throw ออกไปข้างนอกเลย
 *
 * หลักเดียวกับ audit service และ member notifier — ความล้มเหลวของการบันทึก
 * ต้องไม่ทำให้การบังคับใช้กฎล้ม ผู้เรียกใช้ `void` ได้โดยไม่ต้อง await
 */

export type ModLogEvent =
    | {
          kind: 'LOCKED';
          guildId: string;
          channelId: string;
          userId: string;
          expiresAt: Date;
          leaveCount: number;
          escalationLevel: number;
      }
    | {
          kind: 'RELEASED';
          guildId: string;
          channelId: string;
          userId: string;
          mode: 'AUTO' | 'MANUAL';
          actorUserId?: string | null;
          reason?: string | null;
      }
    | {
          kind: 'APPEAL_SUBMITTED';
          guildId: string;
          channelId: string;
          userId: string;
          appealId: string;
          reason: string;
      }
    | {
          kind: 'APPEAL_REVIEWED';
          guildId: string;
          channelId: string;
          userId: string;
          appealId: string;
          approved: boolean;
          reviewerUserId: string;
          note?: string | null;
      };

export function postModLog(event: ModLogEvent): void {
    void send(event).catch((error: unknown) => {
        log.warn({ err: error, kind: event.kind, guildId: event.guildId }, 'mod log failed');
    });
}

async function send(event: ModLogEvent): Promise<void> {
    const settings = await getGuildSettings(event.guildId);

    // ไม่ตั้งช่องไว้ = ผู้ดูแลไม่ได้ขอบันทึกนี้ ไม่ใช่ความผิดพลาด
    if (!settings.modLogChannelId) return;

    /**
     * ปิด mention ทั้งหมด
     *
     * ข้อความอ้างถึงสมาชิกด้วย `<@id>` เพื่อให้อ่านออกว่าเป็นใคร แต่คนที่ถูกระงับ
     * ไม่ควรถูกปิงซ้ำในห้องของผู้ดูแล — เขาได้ DM ไปแล้ว และการถูกเรียกชื่อในห้อง
     * ที่ตัวเองเข้าไม่ได้ ไม่ได้ให้ข้อมูลอะไรเพิ่มนอกจากความอับอาย
     */
    await sendChannelMessage(settings.modLogChannelId, render(event), { suppressMentions: true });
}

function render(event: ModLogEvent): string {
    // `<t:…:f>` ให้ Discord แสดงตามเวลาท้องถิ่นของผู้อ่านแต่ละคนเอง
    const timestamp = (date: Date) => `<t:${Math.floor(date.getTime() / 1_000)}:f>`;

    switch (event.kind) {
        case 'LOCKED': {
            const escalation =
                event.escalationLevel > 1 ? ` · ระงับซ้ำครั้งที่ ${event.escalationLevel}` : '';

            return (
                `🔒 **ระงับสิทธิ์** <@${event.userId}> ที่ <#${event.channelId}>\n` +
                `-# ออก ${event.leaveCount} ครั้ง · ปลด ${timestamp(event.expiresAt)}${escalation}`
            );
        }

        case 'RELEASED': {
            const by =
                event.mode === 'MANUAL' && event.actorUserId
                    ? ` โดย <@${event.actorUserId}>`
                    : ' อัตโนมัติเมื่อครบกำหนด';

            return (
                `🔓 **ปลดการระงับ** <@${event.userId}> ที่ <#${event.channelId}>${by}\n` +
                (event.reason ? `-# เหตุผล: ${event.reason}` : '-# ไม่มีเหตุผลระบุ')
            );
        }

        case 'APPEAL_SUBMITTED':
            return (
                `📩 **คำร้องใหม่** จาก <@${event.userId}> เรื่องห้อง <#${event.channelId}>\n` +
                `-# ${event.reason.slice(0, 300)}\n` +
                `-# พิจารณาด้วย \`/appeal-review id:${event.appealId}\``
            );

        case 'APPEAL_REVIEWED':
            return (
                `${event.approved ? '✅' : '❌'} **คำร้อง${event.approved ? 'ได้รับอนุมัติ' : 'ถูกปฏิเสธ'}**` +
                ` ของ <@${event.userId}> ที่ <#${event.channelId}>\n` +
                `-# โดย <@${event.reviewerUserId}>${event.note ? ` · ${event.note.slice(0, 200)}` : ''}`
            );
    }
}
