import { prisma } from '../../database/prisma.js';
import type { ResolvedRule } from './rule-service.js';

export type Escalation = {
    cooldownSeconds: number;
    escalationLevel: number;
    /** true เมื่อชนเพดานแล้ว — ใช้บอกสมาชิกว่าจะไม่โดนหนักกว่านี้ */
    atCeiling: boolean;
};

/**
 * Phase 4B item 5 — Progressive Cooldown พร้อมเพดานและ Reset Policy
 *
 * ## นับ "ครั้งที่เท่าไหร่" จากอะไร
 *
 * นับจำนวน cooldown ของ `guildId + channelId + userId` ที่เกิดขึ้นภายใน
 * `escalationResetSeconds` ล่าสุด แล้ว +1 เป็นระดับของครั้งนี้
 *
 * **ไม่นับแถวที่ status = FAILED** เพราะแถวนั้นแก้ permission ไม่สำเร็จ
 * สมาชิกไม่เคยถูกระงับจริง จะเอามาเพิ่มโทษไม่ได้
 *
 * ## Reset Policy
 *
 * ถ้าเว้นช่วงไม่ถูกระงับเลยนานกว่า `escalationResetSeconds` (ค่าเริ่มต้น 1 วัน)
 * ระดับจะกลับไปเริ่มที่ 1 เอง เพราะหน้าต่างการนับเลื่อนไปข้างหน้าเรื่อย ๆ
 *
 * ## เพดาน
 *
 * step สุดท้ายเป็นเพดาน — ถูกระงับซ้ำเกินจำนวน step จะได้เวลาเท่า step สุดท้าย
 * ไม่โตขึ้นเรื่อย ๆ จนกลายเป็นการแบนถาวรที่ไม่มีใครกดปลด
 */
export async function resolveEscalation(input: {
    guildId: string;
    channelId: string;
    userId: string;
    rule: ResolvedRule;
    now: Date;
}): Promise<Escalation> {
    const { rule } = input;

    const steps = rule.progressiveSteps.filter((step) => step > 0);

    if (!rule.progressiveEnabled || steps.length === 0) {
        return { cooldownSeconds: rule.cooldownSeconds, escalationLevel: 1, atCeiling: false };
    }

    const since = new Date(input.now.getTime() - rule.escalationResetSeconds * 1000);

    const priorLocks = await prisma.voiceCooldown.count({
        where: {
            guildId: input.guildId,
            channelId: input.channelId,
            userId: input.userId,
            lockedAt: { gte: since },
            status: { not: 'FAILED' },
        },
    });

    const level = Math.min(priorLocks + 1, steps.length);
    const cooldownSeconds = steps[level - 1] ?? rule.cooldownSeconds;

    return {
        cooldownSeconds,
        escalationLevel: level,
        atCeiling: level === steps.length,
    };
}
