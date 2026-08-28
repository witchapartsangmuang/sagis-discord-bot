import { Queue, Worker } from 'bullmq';
import { Redis } from 'ioredis';
import type { Client } from 'discord.js';
import { env } from '../shared/env.js';
import { logger } from '../shared/logger.js';
import type { JobRunnerHandle } from './cooldown-scheduler.js';
import { runDailySummaries } from '../ai/services/summary-service.js';
import { runRetention } from './retention-job.js';
import { sweepDueCooldowns } from './sweep.js';

const log = logger.child({ component: 'cooldown-queue' });

const QUEUE_NAME = 'voice-guard';
const JOB_SWEEP = 'cooldown-sweep';
const JOB_RETENTION = 'retention';
const JOB_SUMMARY = 'daily-summary';

const RETENTION_INTERVAL_MS = 6 * 60 * 60 * 1000;
/** เดินทุกชั่วโมงเพราะแต่ละ guild มี timezone ของตัวเอง — ตัวงานเป็นคนเทียบเวลาเอง */
const SUMMARY_INTERVAL_MS = 60 * 60 * 1000;

/**
 * DEC-06 — Persistent Background Job ด้วย BullMQ
 *
 * ใช้เมื่อตั้ง `REDIS_URL` ไว้ ข้อได้เปรียบจริงคือ **การประสานงานหลาย instance**:
 * repeatable job ถูกเก็บใน Redis จึงไม่หายเมื่อ restart และ BullMQ รับประกันว่า
 * job หนึ่งใบถูกประมวลผลโดย worker เดียว ไม่มีสอง process มาปลด cooldown ชนกัน
 *
 * ตรรกะการปลดยังเป็นตัวเดียวกับ in-process scheduler และ DB ยังเป็นแหล่งความจริง
 * Redis ทำหน้าที่แค่ตารางเวลาและการล็อก ไม่ได้เก็บสถานะ cooldown
 *
 * หมายเหตุความแม่นยำ: ใช้การกวาดเป็นรอบ ไม่ได้ enqueue delayed job ต่อ 1 cooldown
 * การปลดจึงช้ากว่า `expiresAt` ได้ไม่เกิน 1 รอบกวาด (ค่าเริ่มต้น 15 วินาที)
 */
export function startQueueRunner(client: Client, redisUrl: string): JobRunnerHandle {
    // BullMQ ต้องการ maxRetriesPerRequest: null และแยก connection ของ queue กับ worker
    const queueConnection = new Redis(redisUrl, { maxRetriesPerRequest: null });
    const workerConnection = new Redis(redisUrl, { maxRetriesPerRequest: null });

    const queue = new Queue(QUEUE_NAME, { connection: queueConnection });

    const worker = new Worker(
        QUEUE_NAME,
        async (job) => {
            if (job.name === JOB_SWEEP) return sweepDueCooldowns(client);
            if (job.name === JOB_RETENTION) return runRetention();
            if (job.name === JOB_SUMMARY) return runDailySummaries(client);
            log.warn({ jobName: job.name }, 'unknown job name');
            return null;
        },
        { connection: workerConnection, concurrency: 1 },
    );

    worker.on('failed', (job, error) => {
        log.error({ err: error, jobId: job?.id, jobName: job?.name }, 'background job failed');
    });

    const scheduled = (async () => {
        // repeat key มาจาก name + repeat options จึงเพิ่มซ้ำได้โดยไม่เกิด job ซ้อน
        await queue.add(
            JOB_SWEEP,
            {},
            {
                repeat: { every: env.COOLDOWN_SWEEP_INTERVAL_SECONDS * 1000 },
                removeOnComplete: true,
                removeOnFail: 50,
            },
        );

        await queue.add(
            JOB_RETENTION,
            {},
            { repeat: { every: RETENTION_INTERVAL_MS }, removeOnComplete: true, removeOnFail: 10 },
        );

        await queue.add(
            JOB_SUMMARY,
            {},
            { repeat: { every: SUMMARY_INTERVAL_MS }, removeOnComplete: true, removeOnFail: 10 },
        );

        // กวาดทันทีหนึ่งรอบเพื่อเก็บงานที่ค้างจากก่อน restart ไม่ต้องรอครบรอบแรก
        await queue.add(JOB_SWEEP, {}, { removeOnComplete: true });
    })();

    void scheduled.catch((error: unknown) => {
        log.error({ err: error }, 'failed to schedule repeatable jobs');
    });

    log.info(
        { intervalSeconds: env.COOLDOWN_SWEEP_INTERVAL_SECONDS, mode: 'bullmq' },
        'job runner started',
    );

    return {
        stop: async () => {
            await worker.close();
            await queue.close();
            await queueConnection.quit();
            await workerConnection.quit();
        },
    };
}
