import { prisma } from '../../database/prisma.js';
import { localDayAndMinute, type LocalClock } from '../../shared/time.js';

export type ScheduleOverride = {
    id: string;
    windowSeconds: number | null;
    allowedLeaveCount: number | null;
    cooldownSeconds: number | null;
    priority: number;
    note: string | null;
    dayOfWeek: number;
    startMinute: number;
    endMinute: number;
};

/**
 * Phase 4B item 4 — หาช่วงเวลาที่ตรงกับ "ตอนนี้"
 *
 * ช่วงที่คร่อมเที่ยงคืน (เช่น 22:00–02:00) ยึด `dayOfWeek` เป็นวันที่ช่วงนั้น **เริ่ม**
 * ดังนั้นเวลา 01:00 วันอังคาร ต้องเทียบกับตารางของวันจันทร์ด้วย ไม่ใช่แค่วันอังคาร
 * ถ้าไม่เช็คย้อนวันจะทำให้ครึ่งหลังของทุกช่วงข้ามคืนไม่มีผลเลย
 */
export function matchesClock(schedule: ScheduleOverride, clock: LocalClock): boolean {
    const { dayOfWeek, minuteOfDay } = clock;
    const overnight = schedule.startMinute > schedule.endMinute;

    if (schedule.startMinute === schedule.endMinute) return false;

    if (!overnight) {
        return (
            schedule.dayOfWeek === dayOfWeek &&
            minuteOfDay >= schedule.startMinute &&
            minuteOfDay < schedule.endMinute
        );
    }

    if (schedule.dayOfWeek === dayOfWeek && minuteOfDay >= schedule.startMinute) return true;

    const previousDay = (dayOfWeek + 6) % 7;
    return schedule.dayOfWeek === previousDay && minuteOfDay < schedule.endMinute;
}

/**
 * คืนช่วงที่มีผลตอนนี้ — เลือก `priority` สูงสุดเมื่อมีหลายช่วงตรงกัน
 * และตัดสินด้วย `startMinute` ที่ช้ากว่าเมื่อ priority เท่ากัน เพื่อให้ผลคงที่
 */
export function pickActiveSchedule(
    schedules: ScheduleOverride[],
    clock: LocalClock,
): ScheduleOverride | null {
    const matching = schedules.filter((schedule) => matchesClock(schedule, clock));
    if (matching.length === 0) return null;

    return matching.reduce((best, current) =>
        current.priority > best.priority ||
        (current.priority === best.priority && current.startMinute > best.startMinute)
            ? current
            : best,
    );
}

export async function listSchedules(guildId: string, channelId?: string) {
    return prisma.scheduledRule.findMany({
        where: { guildId, ...(channelId ? { channelId } : {}) },
        orderBy: [{ dayOfWeek: 'asc' }, { startMinute: 'asc' }],
    });
}

export async function resolveActiveSchedule(input: {
    guildId: string;
    channelId: string;
    timezone: string;
    now: Date;
}): Promise<ScheduleOverride | null> {
    const schedules = await prisma.scheduledRule.findMany({
        where: { guildId: input.guildId, channelId: input.channelId, enabled: true },
    });

    if (schedules.length === 0) return null;

    return pickActiveSchedule(schedules, localDayAndMinute(input.now, input.timezone));
}
