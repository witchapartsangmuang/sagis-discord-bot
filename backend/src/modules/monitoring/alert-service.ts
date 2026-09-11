import type { Client } from 'discord.js';
import { prisma } from '../../database/prisma.js';
import { logger } from '../../shared/logger.js';
import { getGuildSettings } from '../settings/guild-settings-service.js';

const log = logger.child({ component: 'alert' });

/** Phase 2 item 9 — เหตุการณ์ที่ผู้ดูแลต้องรู้ */
export const AlertKind = {
    MissingPermission: 'MISSING_PERMISSION',
    GatewayDisconnected: 'GATEWAY_DISCONNECTED',
    GatewayReconnected: 'GATEWAY_RECONNECTED',
    UnlockRetryExhausted: 'UNLOCK_RETRY_EXHAUSTED',
    ReconciliationDrift: 'RECONCILIATION_DRIFT',
    /** ช่องสั่งงานคิวเพลงเปิดไม่ได้ — bot ยังทำงานปกติ แค่หน้าจัดการคิวใช้ไม่ได้ */
    MusicControlUnavailable: 'MUSIC_CONTROL_UNAVAILABLE',
} as const;

export type AlertKindValue = (typeof AlertKind)[keyof typeof AlertKind];

export type AlertInput = {
    kind: AlertKindValue;
    severity: 'INFO' | 'WARNING' | 'CRITICAL';
    message: string;
    guildId?: string | null;
    channelId?: string | null;
    detail?: string | null;
    /** ส่งข้อความเข้า notification channel ของ guild ด้วย ถ้าตั้งค่าไว้ */
    notify?: boolean;
    client?: Client;
};

/**
 * บันทึก alert ลง DB และแจ้งเข้า Discord channel ถ้าผู้ดูแลตั้งค่าไว้
 *
 * ห้าม throw ออกไปข้างนอก — งาน monitoring ต้องไม่ทำให้การบังคับใช้กฎล้ม
 */
export async function raiseAlert(input: AlertInput): Promise<void> {
    try {
        await prisma.systemAlert.create({
            data: {
                kind: input.kind,
                severity: input.severity,
                message: input.message,
                guildId: input.guildId ?? null,
                channelId: input.channelId ?? null,
                detail: input.detail ?? null,
            },
        });
    } catch (error) {
        log.error({ err: error, kind: input.kind }, 'failed to persist alert');
    }

    if (!input.notify || !input.client || !input.guildId) return;

    try {
        const settings = await getGuildSettings(input.guildId);
        if (!settings.notificationChannelId) return;

        const channel = await input.client.channels
            .fetch(settings.notificationChannelId)
            .catch(() => null);

        if (!channel?.isTextBased() || !channel.isSendable()) return;

        const prefix = input.severity === 'CRITICAL' ? '🔴' : input.severity === 'WARNING' ? '🟠' : 'ℹ️';
        const detail = input.detail ? `\n\`\`\`${input.detail}\`\`\`` : '';

        await channel.send(`${prefix} **Voice Guard** — ${input.message}${detail}`);
    } catch (error) {
        log.warn({ err: error, kind: input.kind }, 'failed to deliver alert to discord');
    }
}

/** ปิด alert ประเภทเดียวกันที่ยังค้างอยู่ เช่นเมื่อ gateway กลับมาแล้ว */
export async function resolveAlerts(kind: AlertKindValue, guildId?: string): Promise<void> {
    try {
        await prisma.systemAlert.updateMany({
            where: { kind, resolvedAt: null, ...(guildId ? { guildId } : {}) },
            data: { resolvedAt: new Date() },
        });
    } catch (error) {
        log.error({ err: error, kind }, 'failed to resolve alerts');
    }
}
