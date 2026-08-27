import { PermissionFlagsBits } from 'discord.js';
import type { VoiceBasedChannel } from 'discord.js';
import {
    computeRestorePlan,
    readConnectStateFromBits,
    type ConnectState,
} from '../../shared/permission-bits.js';

export type { ConnectState };

export type CapabilityCheck = { ok: true } | { ok: false; missing: string[] };

function currentBits(channel: VoiceBasedChannel, userId: string): { allow: bigint; deny: bigint } {
    const overwrite = channel.permissionOverwrites.cache.get(userId);
    return {
        allow: overwrite?.allow.bitfield ?? 0n,
        deny: overwrite?.deny.bitfield ?? 0n,
    };
}

/**
 * อ่านสถานะ Connect เดิมของสมาชิกใน channel นี้ (BR-05, AC-07)
 *
 * ต้องแยก `INHERIT` ออกจาก `ALLOW` ให้ชัด เพราะตอน unlock ห้ามตั้ง Allow
 * ให้คนที่เดิมเป็น Inherit — จะกลายเป็นการให้สิทธิ์เกินกว่าที่ Role/Category กำหนด
 */
export function readConnectState(channel: VoiceBasedChannel, userId: string): ConnectState {
    const { allow, deny } = currentBits(channel, userId);
    return readConnectStateFromBits(allow, deny);
}

/**
 * หัวข้อ 9 — Bot ต้องมี View Channel และ Manage Roles ถึงจะแก้ Permission Override ได้
 * ต้องเช็คก่อนพยายาม lock เพื่อให้ error message มีความหมาย (FR-WEB-08)
 */
export function checkBotCapability(channel: VoiceBasedChannel): CapabilityCheck {
    const me = channel.guild.members.me;
    if (!me) return { ok: false, missing: ['BOT_MEMBER_NOT_RESOLVED'] };

    const permissions = channel.permissionsFor(me);
    if (!permissions) return { ok: false, missing: ['PERMISSIONS_NOT_RESOLVED'] };

    const missing: string[] = [];
    if (!permissions.has(PermissionFlagsBits.ViewChannel)) missing.push('ViewChannel');
    if (!permissions.has(PermissionFlagsBits.ManageRoles)) missing.push('ManageRoles');

    return missing.length === 0 ? { ok: true } : { ok: false, missing };
}

/**
 * BR-03 — ตั้ง `Connect = Deny` เฉพาะสมาชิกคนนี้ใน channel นี้
 *
 * ห้ามใช้ disconnect หรือ kick แทนวิธีนี้ (FR-BOT-06)
 */
export async function denyConnect(
    channel: VoiceBasedChannel,
    userId: string,
    reason: string,
): Promise<void> {
    // `edit` merge กับ overwrite เดิมของ target จึงไม่ล้าง bit อื่นที่ตั้งไว้ก่อน
    await channel.permissionOverwrites.edit(userId, { Connect: false }, { reason });
}

/** BR-05 / AC-07 — คืนสถานะ Connect กลับเป็นค่าเดิมก่อนถูกระงับ */
export async function restoreConnect(
    channel: VoiceBasedChannel,
    userId: string,
    state: ConnectState,
    reason: string,
): Promise<void> {
    const { allow, deny } = currentBits(channel, userId);
    const plan = computeRestorePlan(allow, deny, state);

    if (plan.action === 'DELETE_OVERWRITE') {
        await channel.permissionOverwrites.delete(userId, reason);
        return;
    }

    const connect = readConnectStateFromBits(plan.allow, plan.deny);

    await channel.permissionOverwrites.edit(
        userId,
        { Connect: connect === 'ALLOW' ? true : connect === 'DENY' ? false : null },
        { reason },
    );
}
