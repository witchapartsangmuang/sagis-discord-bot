import { AuditLogEvent, PermissionFlagsBits } from 'discord.js';
import type { Guild } from 'discord.js';
import { env } from '../../shared/env.js';
import { logger } from '../../shared/logger.js';

const log = logger.child({ component: 'moderator-action' });

/** ถือว่าเป็นการกระทำของ moderator ได้เฉพาะเมื่อเกิดขึ้นก่อนหน้านี้ไม่นาน */
const LOOKBACK_MS = 5_000;

export type ModeratorAction =
    | { kind: 'MOVE'; executorId: string }
    | { kind: 'DISCONNECT'; executorId: string }
    | null;

/**
 * Phase 2 item 7 — แยกเหตุการณ์ที่ moderator หรือ bot เป็นผู้ย้าย/ตัดสมาชิกออก
 *
 * ## ข้อจำกัดของ Discord ที่แก้ไม่ได้
 *
 * Audit log entry ของ `MEMBER_MOVE` และ `MEMBER_DISCONNECT` **ไม่ระบุว่าใครถูกกระทำ**
 * Discord ให้มาแค่ผู้สั่ง จำนวนคน และ channel ปลายทาง (เฉพาะกรณี move)
 * จึงไม่มีทางยืนยันแบบ 100% ว่า entry นั้นตรงกับสมาชิกคนที่เรากำลังพิจารณา
 *
 * ที่ทำได้คือ heuristic: ถ้ามี entry ที่ผู้สั่งไม่ใช่ตัวสมาชิกเอง เกิดขึ้นภายใน 5 วินาที
 * และ (กรณี move) channel ปลายทางตรงกัน ให้ถือว่าเป็นการกระทำของ moderator
 *
 * ผลข้างเคียงที่ยอมรับ: ถ้า moderator ย้ายคนอื่นในวินาทีเดียวกับที่สมาชิกออกเอง
 * ระบบจะไม่นับครั้งนั้น — เลือกพลาดไปทางไม่ลงโทษเกินจริง ตามเป้าหมายของ Phase 2
 */
export async function detectModeratorAction(
    guild: Guild,
    userId: string,
    destinationChannelId: string | null,
    now = Date.now(),
): Promise<ModeratorAction> {
    if (!env.IGNORE_MODERATOR_MOVES) return null;

    const me = guild.members.me;
    if (!me?.permissions.has(PermissionFlagsBits.ViewAuditLog)) {
        log.trace({ guildId: guild.id }, 'no ViewAuditLog permission, skipping moderator detection');
        return null;
    }

    const type = destinationChannelId ? AuditLogEvent.MemberMove : AuditLogEvent.MemberDisconnect;

    try {
        const logs = await guild.fetchAuditLogs({ type, limit: 5 });

        for (const entry of logs.entries.values()) {
            if (now - entry.createdTimestamp > LOOKBACK_MS) continue;

            const executorId = entry.executor?.id;
            // สมาชิกย้ายตัวเองไม่นับเป็นการกระทำของ moderator
            if (!executorId || executorId === userId) continue;

            if (destinationChannelId) {
                // extra ของ MemberDisconnect ไม่มี channel จึงต้อง narrow ก่อนอ่าน
                const extra: unknown = entry.extra;
                const movedTo =
                    extra !== null && typeof extra === 'object' && 'channel' in extra
                        ? (extra as { channel?: { id?: string } }).channel?.id
                        : undefined;
                if (movedTo && movedTo !== destinationChannelId) continue;
                return { kind: 'MOVE', executorId };
            }

            return { kind: 'DISCONNECT', executorId };
        }
    } catch (error) {
        // ไม่ให้ล้มการบังคับใช้กฎเพราะอ่าน audit log ไม่ได้
        log.warn({ err: error, guildId: guild.id }, 'failed to read discord audit log');
    }

    return null;
}
