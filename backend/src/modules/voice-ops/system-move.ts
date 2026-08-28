import { logger } from '../../shared/logger.js';

const log = logger.child({ component: 'system-move' });

/**
 * ทะเบียนการย้ายที่ **bot เป็นผู้สั่งเอง**
 *
 * ## ทำไมต้องมี ทั้งที่ `detectModeratorAction()` จับการย้ายโดย bot ได้อยู่แล้ว
 *
 * ตัวนั้นอ่านจาก Discord audit log ซึ่งใช้ได้ก็ต่อเมื่อ `IGNORE_MODERATOR_MOVES`
 * เปิดอยู่ **และ** bot มีสิทธิ์ `View Audit Log` — สองเงื่อนไขที่ผู้ดูแลปิดหรือลืม
 * ให้ได้ ถ้าเงื่อนไขใดขาด การย้ายไปห้อง AFK จะถูกนับเป็น "สมาชิกออกจากห้อง"
 * แล้วสมาชิกที่ไม่ได้ทำอะไรเลยจะถูกระงับเพราะ bot ย้ายเขาเอง
 *
 * ที่นี่ไม่ใช่ heuristic — เราเป็นคนสั่งย้าย เราจึงรู้แน่นอน ไม่ต้องเดาจากหลักฐาน
 * ภายนอกและไม่ขึ้นกับสิทธิ์ใด ๆ
 *
 * ## ทำไมอยู่ใน memory ไม่ลง DB
 *
 * อายุของข้อมูลนี้สั้นมาก — event ของ Discord ตามมาภายในเสี้ยววินาทีหลังเราสั่งย้าย
 * ถ้า process ตายระหว่างนั้น การย้ายก็ไม่เคยเกิดขึ้นจริงอยู่แล้ว จึงไม่มีอะไรต้อง
 * reconcile ต่างจาก cooldown ที่ AC-05 บังคับให้เขียน DB ก่อน
 */

/** เผื่อเวลาให้ event ของ Discord เดินทางมาถึง — กว้างพอสำหรับ gateway ที่หน่วง */
const SYSTEM_MOVE_TTL_MS = 15_000;

const pending = new Map<string, number>();

const keyOf = (guildId: string, userId: string): string => `${guildId}:${userId}`;

/** เรียก **ก่อน** สั่ง Discord ย้ายเสมอ ไม่ใช่หลัง */
export function markSystemMove(guildId: string, userId: string): void {
    pending.set(keyOf(guildId, userId), Date.now());
}

/**
 * ถามว่าการย้ายครั้งนี้เป็นของ bot หรือเปล่า — ถามได้ครั้งเดียวแล้วหายไป
 *
 * ใช้แล้วลบทิ้งเพราะการย้ายหนึ่งครั้งให้ event หนึ่งชุด ถ้าปล่อยค้างไว้ การที่
 * สมาชิกออกจากห้องเองในไม่กี่วินาทีถัดมาจะถูกยกเว้นไปด้วยโดยไม่มีเหตุผล
 */
export function consumeSystemMove(guildId: string, userId: string): boolean {
    const key = keyOf(guildId, userId);
    const markedAt = pending.get(key);

    if (markedAt === undefined) return false;

    pending.delete(key);

    if (Date.now() - markedAt > SYSTEM_MOVE_TTL_MS) {
        log.debug({ guildId, userId }, 'system move หมดอายุก่อนถูกใช้');
        return false;
    }

    return true;
}

/**
 * เก็บกวาดรายการที่ไม่มี event ตามมา
 *
 * เกิดได้เมื่อสั่งย้ายแล้วสมาชิกหลุดออกจาก voice ไปก่อน — Discord จะส่ง LEAVE
 * แทน MOVE แล้วไม่มีใครมาเรียก `consumeSystemMove()` ให้ ถ้าไม่กวาด map นี้จะโต
 * ขึ้นเรื่อย ๆ ตลอดอายุ process ที่ตั้งใจให้รันเป็นเดือน
 */
export function sweepExpiredSystemMoves(now = Date.now()): void {
    for (const [key, markedAt] of pending) {
        if (now - markedAt > SYSTEM_MOVE_TTL_MS) pending.delete(key);
    }
}
