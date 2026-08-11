import { logger } from '../../shared/logger.js';

const log = logger.child({ component: 'pending-evaluation' });

/**
 * Phase 2 item 6 — Grace Period และ Network Reconnect Tolerance
 *
 * ## ทำไมต้องหน่วงการตัดสิน
 *
 * เน็ตหลุดแล้ว Discord กลับมาเองในไม่กี่วินาที หน้าตาเหมือนการออกจากห้อง 100%
 * ถ้าตัดสินทันทีจะกลายเป็น false positive ที่พิสูจน์ไม่ได้ เพราะเมื่อถูกระงับแล้ว
 * สมาชิกกลับเข้ามาเพื่อแสดงว่าตัวเองไม่ได้ตั้งใจออกไม่ได้อีก
 *
 * จึงหน่วงการ "ตัดสิน" ไว้เท่ากับ grace period ถ้าสมาชิกกลับเข้าห้องเดิมทันเวลา
 * ให้ยกเลิกการตัดสินและตัด event นั้นออกจากการนับ
 *
 * ## ข้อแลกเปลี่ยนที่ต้องรู้
 *
 * ระหว่างหน่วงอยู่ สมาชิกยังกลับเข้าห้องได้อย่างอิสระ — เท่ากับการบังคับใช้กฎ
 * ช้าลงเท่ากับ grace period ตั้ง `LEAVE_GRACE_PERIOD_SECONDS=0` เพื่อกลับไปเป็น
 * พฤติกรรมแบบ Phase 1 ที่ตัดสินทันที (ใช้ตอนทดสอบ AC-01)
 *
 * timer เก็บใน memory ถ้า process restart ระหว่างหน่วง การตัดสินรอบนั้นจะหายไป
 * แต่ไม่เสียหาย เพราะ leave event ถูกบันทึกลง DB แล้ว และการออกครั้งถัดไป
 * จะนับรวมเหตุการณ์นี้ในหน้าต่างเวลาอยู่ดี
 */
type PendingEntry = {
  timer: NodeJS.Timeout;
  /** id ของ leave event ที่รอตัดสิน ใช้ทำเครื่องหมายว่าไม่ต้องนับถ้าถูกยกเลิก */
  leaveEventId: string;
};

const pending = new Map<string, PendingEntry>();

const keyOf = (guildId: string, channelId: string, userId: string): string =>
  `${guildId}:${channelId}:${userId}`;

export function schedulePendingEvaluation(input: {
  guildId: string;
  channelId: string;
  userId: string;
  leaveEventId: string;
  delayMs: number;
  run: () => Promise<void>;
}): void {
  const { guildId, channelId, userId } = input;
  const key = keyOf(guildId, channelId, userId);

  // การออกครั้งใหม่แทนที่การตัดสินที่ยังค้างอยู่ของชุดข้อมูลเดียวกัน
  const existing = pending.get(key);
  if (existing) clearTimeout(existing.timer);

  const timer = setTimeout(() => {
    pending.delete(key);
    void input.run().catch((error: unknown) => {
      log.error({ err: error, guildId, channelId, userId }, 'deferred evaluation failed');
    });
  }, input.delayMs);

  pending.set(key, { timer, leaveEventId: input.leaveEventId });
}

/** คืน leaveEventId เมื่อมีการตัดสินค้างอยู่จริงและถูกยกเลิกสำเร็จ */
export function cancelPendingEvaluation(
  guildId: string,
  channelId: string,
  userId: string,
): string | null {
  const key = keyOf(guildId, channelId, userId);
  const entry = pending.get(key);
  if (!entry) return null;

  clearTimeout(entry.timer);
  pending.delete(key);
  return entry.leaveEventId;
}

export function clearAllPendingEvaluations(): void {
  for (const entry of pending.values()) clearTimeout(entry.timer);
  pending.clear();
}
