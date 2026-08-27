import { PermissionFlagsBits } from 'discord.js';
import type { ChatInputCommandInteraction, VoiceBasedChannel } from 'discord.js';
import { formatMinuteOfDay, DAY_NAMES_TH } from '../../shared/time.js';
import type { ResolvedRule } from '../../modules/voice-guard/rule-service.js';

/**
 * FR-AUTH-01 ใช้กับ slash command ด้วย
 *
 * `setDefaultMemberPermissions` ที่ builder เป็นเพียงค่าเริ่มต้นที่ผู้ดูแล server
 * ปรับทับได้จากหน้า Integrations ของ Discord จึงเชื่อไม่ได้เพียงลำพัง
 * ต้องเช็คสิทธิ์จริงใน handler อีกชั้นทุกคำสั่งของ moderator
 */
export function isModerator(interaction: ChatInputCommandInteraction): boolean {
    const permissions = interaction.memberPermissions;
    if (!permissions) return false;

    return (
        permissions.has(PermissionFlagsBits.Administrator) ||
        permissions.has(PermissionFlagsBits.ManageGuild)
    );
}

/** หา voice channel จาก option ที่ระบุ หรือห้องที่ผู้ใช้อยู่ตอนนี้ */
export function resolveTargetChannel(
    interaction: ChatInputCommandInteraction,
    optionName = 'channel',
): VoiceBasedChannel | null {
    const option = interaction.options.getChannel(optionName);

    if (option && 'isVoiceBased' in option && option.isVoiceBased()) {
        return option;
    }

    const member = interaction.member;
    if (member && 'voice' in member && member.voice.channel) {
        return member.voice.channel;
    }

    return null;
}

export function formatSeconds(seconds: number): string {
    if (seconds < 60) return `${seconds} วินาที`;

    const minutes = Math.floor(seconds / 60);
    if (minutes < 60) return `${minutes} นาที`;

    const hours = Math.floor(minutes / 60);
    const rest = minutes % 60;
    return rest > 0 ? `${hours} ชม. ${rest} นาที` : `${hours} ชม.`;
}

export function describeRule(rule: ResolvedRule): string {
    const lines = [
        `• ช่วงเวลาตรวจสอบ: **${formatSeconds(rule.windowSeconds)}**`,
        `• ออกได้ไม่เกิน: **${rule.allowedLeaveCount} ครั้ง** (ระงับเมื่อครั้งที่ ${rule.allowedLeaveCount + 1})`,
        `• ระยะเวลาระงับ: **${formatSeconds(rule.cooldownSeconds)}**`,
        `• นับการย้ายห้องเป็นการออก: **${rule.countChannelMoves ? 'ใช่' : 'ไม่'}**`,
        `• สถานะกฎ: **${rule.enabled ? 'เปิดใช้' : 'ปิดอยู่'}**`,
    ];

    if (rule.progressiveEnabled && rule.progressiveSteps.length > 0) {
        const steps = rule.progressiveSteps.map((step) => formatSeconds(step)).join(' → ');
        lines.push(`• ระงับซ้ำจะนานขึ้นตามขั้น: **${steps}** (ขั้นสุดท้ายเป็นเพดาน)`);
    }

    if (rule.appliedSchedule) {
        lines.push(
            `• ตอนนี้อยู่ในช่วงเวลาพิเศษ${rule.appliedSchedule.note ? `: ${rule.appliedSchedule.note}` : ''}`,
        );
    }

    lines.push(
        rule.source === 'database'
            ? `• ที่มา: กฎของห้องนี้ (เวอร์ชัน ${rule.version})`
            : `• ที่มา: ค่าเริ่มต้นของระบบ (ผู้ดูแลยังไม่ได้ตั้งกฎเฉพาะห้องนี้)`,
    );

    return lines.join('\n');
}

export function describeSchedule(schedule: {
    dayOfWeek: number;
    startMinute: number;
    endMinute: number;
    note: string | null;
}): string {
    const day = DAY_NAMES_TH[schedule.dayOfWeek] ?? `วัน ${schedule.dayOfWeek}`;
    const range = `${formatMinuteOfDay(schedule.startMinute)}–${formatMinuteOfDay(schedule.endMinute)}`;
    const overnight = schedule.startMinute > schedule.endMinute ? ' (ข้ามคืน)' : '';

    return `${day} ${range}${overnight}${schedule.note ? ` — ${schedule.note}` : ''}`;
}
