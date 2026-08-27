import { logger } from '../../shared/logger.js';
import { getGuildChannels, getGuildMember, getUser } from './discord-rest.js';

const log = logger.child({ component: 'display-names' });

export type UserDisplay = {
    id: string;
    /** nickname ใน guild ถ้ามี ไม่มีก็ global name แล้วค่อย username */
    displayName: string;
    avatarUrl: string | null;
    /** false = ออกจาก server ไปแล้ว แต่ยังมีประวัติค้างอยู่ */
    inGuild: boolean;
};

export type ChannelDisplay = {
    id: string;
    name: string;
};

/**
 * แปลง snowflake เป็นชื่อที่ผู้ดูแลอ่านได้
 *
 * ## ทำไมต้อง cache
 *
 * Discord ไม่มี endpoint ที่ดึงสมาชิกหลายคนพร้อมกันโดยไม่ต้องใช้ privileged
 * intent (`GET /guilds/{id}/members` ต้องเปิด GUILD_MEMBERS) จึงต้องถามทีละคน
 * ถ้าไม่ cache การเปิดหน้า cooldown ที่มี 20 แถวจะยิง Discord 20 ครั้งทุกครั้ง
 * ที่ refresh ซึ่งเสี่ยงติด rate limit เพื่อข้อมูลที่แทบไม่เปลี่ยน
 *
 * TTL 5 นาที — ชื่อกับรูปเปลี่ยนไม่บ่อย และถ้าเก่าไป 5 นาทีก็ไม่มีผลต่อการตัดสินใจ
 * ของผู้ดูแล ต่างจากสิทธิ์ที่ต้องสดเสมอ (ดู authorization-service ที่ตั้ง TTL 30 วิ)
 */
const TTL_MS = 5 * 60 * 1000;

const userCache = new Map<string, { expiresAt: number; value: UserDisplay }>();
const channelCache = new Map<string, { expiresAt: number; value: Map<string, string> }>();

function avatarUrl(userId: string, hash: string | null): string | null {
    return hash ? `https://cdn.discordapp.com/avatars/${userId}/${hash}.png?size=32` : null;
}

async function fetchUserDisplay(guildId: string, userId: string): Promise<UserDisplay> {
    const member = await getGuildMember(guildId, userId).catch(() => null);

    if (member?.user) {
        return {
            id: userId,
            displayName: member.nick ?? member.user.global_name ?? member.user.username,
            avatarUrl: avatarUrl(userId, member.user.avatar),
            inGuild: true,
        };
    }

    // ออกจาก server ไปแล้ว — ยังดึงชื่อระดับ Discord ได้
    const user = await getUser(userId).catch(() => null);

    if (user) {
        return {
            id: userId,
            displayName: user.global_name ?? user.username,
            avatarUrl: avatarUrl(userId, user.avatar),
            inGuild: false,
        };
    }

    // บัญชีถูกลบไปแล้วจริง ๆ — คืน id เพื่อให้ยังอ้างอิงได้
    return { id: userId, displayName: `ผู้ใช้ ${userId}`, avatarUrl: null, inGuild: false };
}

export async function resolveUserDisplays(
    guildId: string,
    userIds: string[],
): Promise<Map<string, UserDisplay>> {
    const unique = [...new Set(userIds)];
    const result = new Map<string, UserDisplay>();
    const now = Date.now();
    const missing: string[] = [];

    for (const userId of unique) {
        const cached = userCache.get(`${guildId}:${userId}`);
        if (cached && cached.expiresAt > now) result.set(userId, cached.value);
        else missing.push(userId);
    }

    if (missing.length === 0) return result;

    const fetched = await Promise.all(
        missing.map(async (userId) => {
            try {
                return await fetchUserDisplay(guildId, userId);
            } catch (error) {
                log.warn({ err: error, userId }, 'cannot resolve user display name');
                return { id: userId, displayName: `ผู้ใช้ ${userId}`, avatarUrl: null, inGuild: false };
            }
        }),
    );

    for (const value of fetched) {
        userCache.set(`${guildId}:${value.id}`, { expiresAt: now + TTL_MS, value });
        result.set(value.id, value);
    }

    return result;
}

/** ชื่อ channel ทั้ง guild ดึงครั้งเดียวได้ จึง cache เป็นก้อน */
export async function resolveChannelNames(guildId: string): Promise<Map<string, string>> {
    const now = Date.now();
    const cached = channelCache.get(guildId);
    if (cached && cached.expiresAt > now) return cached.value;

    try {
        const channels = await getGuildChannels(guildId);
        const map = new Map(channels.map((channel) => [channel.id, channel.name]));
        channelCache.set(guildId, { expiresAt: now + TTL_MS, value: map });
        return map;
    } catch (error) {
        log.warn({ err: error, guildId }, 'cannot resolve channel names');
        return cached?.value ?? new Map();
    }
}

export function invalidateDisplayCache(guildId?: string): void {
    if (!guildId) {
        userCache.clear();
        channelCache.clear();
        return;
    }

    channelCache.delete(guildId);
    for (const key of userCache.keys()) {
        if (key.startsWith(`${guildId}:`)) userCache.delete(key);
    }
}
