import { PermissionFlagsBits } from 'discord.js';

/**
 * ตรรกะ bit ของ Connect override — เป็น pure function ทั้งหมด
 *
 * แยกออกมาเพราะมีสองทางที่ต้องแก้ permission จริง:
 *     1. Bot process ผ่าน discord.js gateway cache
 *     2. API process ผ่าน Discord REST (ตอน manual unlock จาก Dashboard)
 *
 * ความหมายของ AC-07 ต้องอยู่ที่เดียวเท่านั้น ไม่ให้สองทางนั้นตีความต่างกัน
 */
export const CONNECT_BIT = PermissionFlagsBits.Connect;

export type ConnectState = 'ALLOW' | 'DENY' | 'INHERIT';

export function readConnectStateFromBits(allow: bigint, deny: bigint): ConnectState {
    if ((allow & CONNECT_BIT) === CONNECT_BIT) return 'ALLOW';
    if ((deny & CONNECT_BIT) === CONNECT_BIT) return 'DENY';
    return 'INHERIT';
}

/** BR-03 — ตั้ง deny โดยคง bit อื่นใน overwrite เดิมไว้ */
export function computeDenyBits(allow: bigint, deny: bigint): { allow: bigint; deny: bigint } {
    return {
        allow: allow & ~CONNECT_BIT,
        deny: deny | CONNECT_BIT,
    };
}

export type RestorePlan =
    | { action: 'DELETE_OVERWRITE' }
    | { action: 'SET_BITS'; allow: bigint; deny: bigint };

/**
 * AC-07 — คืนสถานะ Connect กลับเป็นค่าเดิมก่อนถูกระงับ
 *
 * `INHERIT` ต้องล้าง bit ทิ้ง ไม่ใช่ตั้ง Allow เพราะการตั้ง Allow คือการให้สิทธิ์
 * เกินกว่าที่ Role หรือ Category กำหนดไว้เดิม และถ้า overwrite ก้อนนั้นไม่เหลือ
 * bit อื่นเลย ให้ลบทั้งก้อนเพื่อไม่ทิ้ง override เปล่าค้างไว้ใน channel
 */
export function computeRestorePlan(
    allow: bigint,
    deny: bigint,
    original: ConnectState,
): RestorePlan {
    const allowRest = allow & ~CONNECT_BIT;
    const denyRest = deny & ~CONNECT_BIT;

    if (original === 'ALLOW') {
        return { action: 'SET_BITS', allow: allowRest | CONNECT_BIT, deny: denyRest };
    }

    if (original === 'DENY') {
        // ก่อน lock ก็ถูก deny อยู่แล้ว — คืนค่าเดิมจึงเท่ากับคงสถานะ deny ไว้
        return { action: 'SET_BITS', allow: allowRest, deny: denyRest | CONNECT_BIT };
    }

    if (allowRest === 0n && denyRest === 0n) {
        return { action: 'DELETE_OVERWRITE' };
    }

    return { action: 'SET_BITS', allow: allowRest, deny: denyRest };
}
