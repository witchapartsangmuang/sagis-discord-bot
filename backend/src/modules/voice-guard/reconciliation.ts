import type { Client } from 'discord.js';
import { prisma } from '../../database/prisma.js';
import { logger } from '../../shared/logger.js';
import { AlertKind, raiseAlert } from '../monitoring/alert-service.js';
import { resolveVoiceChannel } from './channel-resolver.js';
import { releaseCooldown } from './cooldown-service.js';
import { denyConnect, readConnectState } from './permission-service.js';

const log = logger.child({ component: 'reconciliation' });

export type ReconcileReport = {
    checked: number;
    released: number;
    repaired: number;
    closedMissingChannel: number;
    failed: number;
};

/**
 * Phase 2 item 3 / AC-05 — Reconciliation เมื่อ Bot เริ่มต้นใหม่
 *
 * DB เป็นแหล่งความจริงของ cooldown ส่วน Discord เป็นสถานะจริงที่ผู้ใช้เจอ
 * สองอย่างนี้หลุดจากกันได้เมื่อ bot ตายกลางทาง หรือมีคนลบ override ด้วยมือ
 *
 * รอบ reconcile จะ:
 *     1. ปิดแถวที่ channel ถูกลบไปแล้ว
 *     2. ปลดแถวที่หมดอายุระหว่างที่ bot ไม่ทำงาน
 *     3. ตั้ง Deny กลับให้แถวที่ยังไม่หมดอายุแต่ override หายไป แล้วแจ้งผู้ดูแล
 *
 * ข้อ 3 เลือกยึด DB เป็นหลักโดยเจตนา ถ้าผู้ดูแลต้องการปลดจริงต้องกดปลดผ่าน
 * Dashboard เพื่อให้มี Audit Log ไม่ใช่ลบ override เงียบ ๆ
 */
export async function reconcileCooldowns(client: Client): Promise<ReconcileReport> {
    const report: ReconcileReport = {
        checked: 0,
        released: 0,
        repaired: 0,
        closedMissingChannel: 0,
        failed: 0,
    };

    const active = await prisma.voiceCooldown.findMany({
        where: { status: 'ACTIVE' },
        orderBy: { expiresAt: 'asc' },
    });

    if (active.length === 0) {
        log.info('reconciliation: no active cooldowns');
        return report;
    }

    const now = new Date();

    for (const cooldown of active) {
        report.checked += 1;
        const { guildId, channelId, userId } = cooldown;

        try {
            const channel = await resolveVoiceChannel(client, guildId, channelId);

            if (!channel) {
                await prisma.voiceCooldown.updateMany({
                    where: { id: cooldown.id, status: 'ACTIVE' },
                    data: {
                        status: 'EXPIRED',
                        activeKey: null,
                        releasedAt: now,
                        failureReason: 'reconcile: voice channel ไม่พบแล้ว',
                    },
                });
                report.closedMissingChannel += 1;
                continue;
            }

            if (cooldown.expiresAt <= now) {
                const result = await releaseCooldown({ client, cooldownId: cooldown.id, mode: 'AUTO' });
                if (result === 'RELEASED' || result === 'CHANNEL_GONE') report.released += 1;
                else report.failed += 1;
                continue;
            }

            const current = readConnectState(channel, userId);
            if (current === 'DENY') continue;

            await denyConnect(channel, userId, 'Voice Guard: reconcile หลัง bot เริ่มทำงานใหม่');
            report.repaired += 1;

            log.warn(
                { guildId, channelId, userId, foundState: current, expiresAt: cooldown.expiresAt },
                'reconciliation repaired missing deny override',
            );

            await raiseAlert({
                kind: AlertKind.ReconciliationDrift,
                severity: 'WARNING',
                guildId,
                channelId,
                message:
                    `พบ override ของ <@${userId}> ที่ห้อง <#${channelId}> หายไประหว่าง cooldown ` +
                    `จึงตั้ง Deny กลับให้ตามข้อมูลใน DB`,
                detail: `foundState=${current} expiresAt=${cooldown.expiresAt.toISOString()}`,
                notify: true,
                client,
            });
        } catch (error) {
            report.failed += 1;
            log.error({ err: error, guildId, channelId, userId }, 'reconciliation failed for cooldown');
        }
    }

    log.info(report, 'reconciliation complete');
    return report;
}
