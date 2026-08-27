import type { Client } from 'discord.js';
import { findDueCooldowns, releaseCooldown } from '../modules/voice-guard/cooldown-service.js';
import { logger } from '../shared/logger.js';

const log = logger.child({ component: 'sweep' });

/**
 * ปลด cooldown ที่ครบกำหนดทั้งหมดในรอบเดียว
 *
 * ตัวสั่งงานเป็นได้ทั้ง in-process interval หรือ BullMQ worker — ตรรกะเดียวกัน
 * เพราะ DB เป็นแหล่งความจริง ไม่ใช่ตัว scheduler
 *
 * ทำทีละรายการโดยตั้งใจ เพื่อไม่ยิง Discord API รวดเดียวจนติด rate limit
 */
export async function sweepDueCooldowns(client: Client): Promise<number> {
    const due = await findDueCooldowns(new Date());
    if (due.length === 0) return 0;

    log.info({ count: due.length }, 'releasing expired cooldowns');

    let released = 0;
    for (const cooldown of due) {
        const result = await releaseCooldown({ client, cooldownId: cooldown.id, mode: 'AUTO' });
        if (result === 'RELEASED' || result === 'CHANNEL_GONE') released += 1;
    }

    return released;
}
