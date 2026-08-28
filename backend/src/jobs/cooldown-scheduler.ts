import type { Client } from 'discord.js';
import { env } from '../shared/env.js';
import { logger } from '../shared/logger.js';
import { runDailySummaries } from '../ai/services/summary-service.js';
import { runRetention } from './retention-job.js';
import { sweepDueCooldowns } from './sweep.js';

const log = logger.child({ component: 'cooldown-scheduler' });

const RETENTION_INTERVAL_MS = 6 * 60 * 60 * 1000;

/**
 * รอบตรวจว่าถึงเวลาโพสต์สรุปประจำวันหรือยัง
 *
 * เดินทุกชั่วโมงเพราะแต่ละ guild มี timezone ของตัวเอง — ตัวจับเวลาตัวเดียวที่
 * ยิงตอน 9 โมงตามเวลาของเครื่อง จะโพสต์ผิดเวลาสำหรับ server ที่อยู่คนละโซน
 * ตัวงานเป็นคนเทียบเองว่า guild ไหนถึงเวลาแล้ว และกันส่งซ้ำด้วย AIRequestLog
 */
const SUMMARY_INTERVAL_MS = 60 * 60 * 1000;

export type JobRunnerHandle = {
    stop: () => Promise<void>;
};

/**
 * FR-CD-02, AC-04 — ปลด cooldown ที่ครบกำหนดแบบ in-process
 *
 * ใช้เมื่อไม่ได้ตั้ง `REDIS_URL` ถูกต้องกับการรัน bot ตัวเดียว เพราะ DB
 * เป็นแหล่งความจริง แต่ถ้ารันหลาย instance พร้อมกันควรใช้ BullMQ แทน (DEC-06)
 */
export function startInProcessScheduler(client: Client): JobRunnerHandle {
    const intervalMs = env.COOLDOWN_SWEEP_INTERVAL_SECONDS * 1000;

    let sweeping = false;
    let stopped = false;

    const sweep = async (): Promise<void> => {
        // กันรอบซ้อนกันเอง ถ้ารอบก่อนยังคุยกับ Discord ไม่จบ
        if (sweeping || stopped) return;
        sweeping = true;

        try {
            await sweepDueCooldowns(client);
        } catch (error) {
            log.error({ err: error }, 'cooldown sweep failed');
        } finally {
            sweeping = false;
        }
    };

    const retention = async (): Promise<void> => {
        if (stopped) return;
        try {
            await runRetention();
        } catch (error) {
            log.error({ err: error }, 'retention run failed');
        }
    };

    const summary = async (): Promise<void> => {
        if (stopped) return;
        try {
            await runDailySummaries(client);
        } catch (error) {
            // AC-AI-01 — ความล้มเหลวของ AI ต้องไม่ทำให้ตัวปลด cooldown หยุดเดิน
            log.error({ err: error }, 'daily summary run failed');
        }
    };

    void sweep();
    const sweepTimer = setInterval(() => void sweep(), intervalMs);
    const retentionTimer = setInterval(() => void retention(), RETENTION_INTERVAL_MS);
    const summaryTimer = setInterval(() => void summary(), SUMMARY_INTERVAL_MS);

    log.info(
        { intervalSeconds: env.COOLDOWN_SWEEP_INTERVAL_SECONDS, mode: 'in-process' },
        'job runner started',
    );

    return {
        stop: async () => {
            stopped = true;
            clearInterval(sweepTimer);
            clearInterval(retentionTimer);
            clearInterval(summaryTimer);
            await Promise.resolve();
        },
    };
}
