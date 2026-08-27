import type { Client, Guild } from 'discord.js';
import { prisma } from '../../database/prisma.js';
import { logger } from '../../shared/logger.js';

const log = logger.child({ component: 'guild-registry' });
const SYNC_INTERVAL_MS = 5 * 60 * 1000;

export type GuildRegistryHandle = {
    stop: () => void;
};

function guildData(guild: Guild, status: 'ACTIVE' | 'UNAVAILABLE' | 'LEFT') {
    const now = new Date();

    return {
        guildId: guild.id,
        name: guild.name,
        iconHash: guild.icon,
        ownerId: guild.ownerId,
        status,
        lastSeenAt: now,
        ...(status === 'ACTIVE'
            ? { leftAt: null }
            : status === 'LEFT'
                ? { leftAt: now }
                : {}),
    };
}

/** บันทึกหรือคืนสถานะ Server หลัง Bot ได้รับ event จาก Discord */
export async function upsertBotGuild(
    guild: Guild,
    status: 'ACTIVE' | 'UNAVAILABLE' | 'LEFT' = 'ACTIVE',
): Promise<void> {
    const data = guildData(guild, status);

    await prisma.botGuild.upsert({
        where: { guildId: guild.id },
        create: {
            ...data,
            installedAt: new Date(),
        },
        update: data,
    });
}

/**
 * Sync รายชื่อจาก Gateway cache ตอน boot และเป็นระยะ ๆ
 * ใช้ snapshot ชุดเดียวเพื่อไม่ mark guild เป็น LEFT จาก event ที่มาช้ากว่า
 */
export async function syncBotGuilds(client: Client): Promise<void> {
    const guilds = [...client.guilds.cache.values()];
    const guildIds = guilds.map((guild) => guild.id);

    for (const guild of guilds) {
        await upsertBotGuild(guild);
    }

    if (guildIds.length > 0) {
        await prisma.botGuild.updateMany({
            where: { status: 'ACTIVE', guildId: { notIn: guildIds } },
            data: { status: 'LEFT', leftAt: new Date() },
        });
    } else {
        await prisma.botGuild.updateMany({
            where: { status: 'ACTIVE' },
            data: { status: 'LEFT', leftAt: new Date() },
        });
    }

    log.info({ count: guilds.length }, 'guild registry synchronized');
}

/** รายการ Server ที่ DB ทราบว่า Bot ยัง active อยู่ */
export async function listActiveBotGuilds() {
    return prisma.botGuild.findMany({
        where: { status: 'ACTIVE' },
        orderBy: { name: 'asc' },
    });
}

/** ลงทะเบียน lifecycle event และกันกรณี event หายด้วย periodic sync */
export function registerGuildLifecycle(client: Client): GuildRegistryHandle {
    const onCreate = (guild: Guild): void => {
        void upsertBotGuild(guild).catch((error: unknown) => {
            log.error({ err: error, guildId: guild.id }, 'failed to register joined guild');
        });
    };

    const onUpdate = (_oldGuild: Guild, guild: Guild): void => {
        void upsertBotGuild(guild).catch((error: unknown) => {
            log.error({ err: error, guildId: guild.id }, 'failed to update guild registry');
        });
    };

    const onDelete = (guild: Guild): void => {
        const status = guild.available === false ? 'UNAVAILABLE' : 'LEFT';
        void upsertBotGuild(guild, status).catch((error: unknown) => {
            log.error({ err: error, guildId: guild.id, status }, 'failed to update removed guild');
        });
    };

    client.on('guildCreate', onCreate);
    client.on('guildUpdate', onUpdate);
    client.on('guildDelete', onDelete);

    const interval = setInterval(() => {
        void syncBotGuilds(client).catch((error: unknown) => {
            log.error({ err: error }, 'periodic guild registry sync failed');
        });
    }, SYNC_INTERVAL_MS);
    interval.unref();

    return {
        stop: () => {
            clearInterval(interval);
            client.off('guildCreate', onCreate);
            client.off('guildUpdate', onUpdate);
            client.off('guildDelete', onDelete);
        },
    };
}
