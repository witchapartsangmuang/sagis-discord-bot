import type { GuildMember } from 'discord.js';
import { prisma } from '../../database/prisma.js';

export type ExemptionReason = 'BOT_ACCOUNT' | 'EXEMPT_USER' | 'EXEMPT_ROLE';

export type ExemptionCheck =
    | { exempt: false }
    | { exempt: true; reason: ExemptionReason; targetId?: string };

/**
 * FR-BOT-07 / DEC-03 — Bot ถูกยกเว้นเสมอ ส่วน user และ role อ่านจาก GuildExemption
 *
 * หมายเหตุ: สมาชิกที่มีสิทธิ์ `Administrator` ข้าม Channel Permission Override ได้เอง
 * ตาม BR-04 ระบบจึงไม่ยกเว้นให้อัตโนมัติ แต่จะบันทึกไว้ให้ผู้ดูแลเห็นข้อจำกัดนี้
 */
export async function checkExemption(member: GuildMember): Promise<ExemptionCheck> {
    if (member.user.bot) {
        return { exempt: true, reason: 'BOT_ACCOUNT' };
    }

    const roleIds = [...member.roles.cache.keys()];

    const exemption = await prisma.guildExemption.findFirst({
        where: {
            guildId: member.guild.id,
            OR: [
                { kind: 'USER', targetId: member.id },
                { kind: 'ROLE', targetId: { in: roleIds } },
            ],
        },
    });

    if (!exemption) {
        return { exempt: false };
    }

    return {
        exempt: true,
        reason: exemption.kind === 'USER' ? 'EXEMPT_USER' : 'EXEMPT_ROLE',
        targetId: exemption.targetId,
    };
}
