import type { Client } from 'discord.js';
import { env } from '../shared/env.js';
import { logger } from '../shared/logger.js';
import { startInProcessScheduler, type JobRunnerHandle } from './cooldown-scheduler.js';

const log = logger.child({ component: 'jobs' });

/**
 * เลือกกลไก background job ตาม `REDIS_URL` (DEC-06 ยัง Pending)
 *
 * BullMQ ถูก import แบบ dynamic เพื่อไม่ต้องต่อ Redis หรือโหลด ioredis
 * ในกรณีที่ยังไม่ได้ใช้ — ทำให้รัน bot ได้โดยไม่ต้องมี Redis
 */
export async function startBackgroundJobs(client: Client): Promise<JobRunnerHandle> {
    const redisUrl = env.REDIS_URL;

    if (!redisUrl) {
        return startInProcessScheduler(client);
    }

    try {
        const { startQueueRunner } = await import('./cooldown-queue.js');
        return startQueueRunner(client, redisUrl);
    } catch (error) {
        // ต่อ Redis ไม่ได้ต้องไม่ทำให้ bot ปลด cooldown ไม่ได้เลย
        log.error({ err: error }, 'failed to start BullMQ runner, falling back to in-process scheduler');
        return startInProcessScheduler(client);
    }
}

export type { JobRunnerHandle };
