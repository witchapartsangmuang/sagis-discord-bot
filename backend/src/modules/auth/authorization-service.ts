import { PermissionFlagsBits } from 'discord.js';
import { logger } from '../../shared/logger.js';
import { listActiveBotGuilds } from '../discord/guild-registry-service.js';
import {
    computeGuildPermissions,
    getGuild,
    getGuildMember,
    getGuildRoles,
    hasPermission,
} from '../discord/discord-rest.js';

const log = logger.child({ component: 'authorization' });

export type ManageableGuild = {
    id: string;
    name: string;
    icon: string | null;
    isOwner: boolean;
    isAdministrator: boolean;
    /**
     * มีสิทธิ์ Manage Server
     *
     * ส่งออกมาตรง ๆ แทนที่จะให้ frontend อนุมานจาก `!isOwner && !isAdministrator`
     * เพราะการอนุมานแบบนั้นถูกเฉพาะตอนที่เงื่อนไขผ่าน guard มีสามทางเท่านั้น
     * ถ้าวันหนึ่งเพิ่มทางที่สี่ ป้ายจะผิดเงียบ ๆ โดยไม่มีอะไรฟ้อง
     *
     * owner และ administrator จะเป็น true ด้วย — ให้ฝั่งแสดงผลเลือกตามลำดับความสำคัญ
     */
    isManager: boolean;
};

/**
 * cache สั้น ๆ เพื่อไม่ให้ทุก request ยิง Discord ซ้ำ
 *
 * ตั้ง TTL ไว้ 30 วินาที — สั้นพอที่การถอดสิทธิ์ผู้ดูแลจะมีผลเกือบทันที
 * แต่ยาวพอให้การเปิดหน้า Dashboard หนึ่งหน้าไม่ยิง Discord หลายสิบครั้ง
 */
const CACHE_TTL_MS = 30_000;
const cache = new Map<string, { expiresAt: number; permissions: bigint | null }>();

function cacheKey(guildId: string, userId: string): string {
    return `${guildId}:${userId}`;
}

/**
 * FR-AUTH-01 / FR-AUTH-02 / NFR-05 — ตรวจสิทธิ์จาก Discord ทุกครั้ง
 *
 * ห้ามเชื่อ `guildId` ที่ client ส่งมาโดยไม่ตรวจซ้ำ ทุก endpoint ที่รับ guildId
 * ต้องผ่านฟังก์ชันนี้ก่อน คืน `null` เมื่อผู้ใช้ไม่มีสิทธิ์หรือไม่ได้อยู่ใน guild
 */
export async function resolveGuildPermissions(
    guildId: string,
    userId: string,
): Promise<bigint | null> {
    const key = cacheKey(guildId, userId);
    const cached = cache.get(key);
    if (cached && cached.expiresAt > Date.now()) return cached.permissions;

    let permissions: bigint | null = null;

    try {
        const [guild, member, roles] = await Promise.all([
            getGuild(guildId),
            getGuildMember(guildId, userId),
            getGuildRoles(guildId),
        ]);

        if (member) {
            permissions = computeGuildPermissions(guild, member, roles, userId);
        }
    } catch (error) {
        // bot ไม่ได้อยู่ใน guild นั้น หรือ guildId ที่ส่งมาไม่มีจริง
        log.debug({ err: error, guildId, userId }, 'cannot resolve guild permissions');
        permissions = null;
    }

    cache.set(key, { expiresAt: Date.now() + CACHE_TTL_MS, permissions });
    return permissions;
}

export async function canManageGuild(guildId: string, userId: string): Promise<boolean> {
    const permissions = await resolveGuildPermissions(guildId, userId);
    if (permissions === null) return false;

    return (
        hasPermission(permissions, PermissionFlagsBits.ManageGuild) ||
        hasPermission(permissions, PermissionFlagsBits.Administrator)
    );
}

/**
 * FR-WEB-02 — แสดงเฉพาะ Server ที่ผู้ใช้มีสิทธิ์บริหารและ Bot ถูกติดตั้ง
 *
 * เริ่มจากรายชื่อ guild ที่ **bot** อยู่ ไม่ใช่รายชื่อที่ผู้ใช้ส่งมา แล้วกรอง
 * ด้วยสิทธิ์ของผู้ใช้ในแต่ละ guild ทำให้ทั้งสองเงื่อนไขถูกตรวจจากฝั่ง server
 */
export async function listManageableGuilds(userId: string): Promise<ManageableGuild[]> {
    let botGuilds: Awaited<ReturnType<typeof listActiveBotGuilds>>;

    try {
        botGuilds = await listActiveBotGuilds();
    } catch (error) {
        log.error({ err: error }, 'failed to list registered bot guilds');
        return [];
    }

    const results = await Promise.all(
        botGuilds.map(async (guild) => {
            const permissions = await resolveGuildPermissions(guild.guildId, userId);
            if (permissions === null) return null;

            const isAdministrator = hasPermission(permissions, PermissionFlagsBits.Administrator);
            const isManager =
                (permissions & PermissionFlagsBits.ManageGuild) === PermissionFlagsBits.ManageGuild;

            if (!isAdministrator && !isManager) return null;

            return {
                id: guild.guildId,
                name: guild.name,
                icon: guild.iconHash,
                isOwner: guild.ownerId === userId,
                isAdministrator,
                isManager,
            } satisfies ManageableGuild;
        }),
    );

    return results.filter((guild): guild is ManageableGuild => guild !== null);
}

/** ใช้หลังเปลี่ยนสิทธิ์เพื่อให้ผลมีทันทีโดยไม่ต้องรอ TTL */
export function invalidatePermissionCache(guildId?: string): void {
    if (!guildId) {
        cache.clear();
        return;
    }

    for (const key of cache.keys()) {
        if (key.startsWith(`${guildId}:`)) cache.delete(key);
    }
}
