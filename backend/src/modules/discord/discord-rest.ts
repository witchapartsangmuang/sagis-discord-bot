import { PermissionFlagsBits } from 'discord.js';
import { env } from '../../shared/env.js';
import { logger } from '../../shared/logger.js';

const log = logger.child({ component: 'discord-rest' });

const API_BASE = 'https://discord.com/api/v10';

export class DiscordRestError extends Error {
    constructor(
        readonly status: number,
        readonly endpoint: string,
        message: string,
    ) {
        super(message);
        this.name = 'DiscordRestError';
    }
}

/**
 * Discord REST client สำหรับ API process
 *
 * API รันแยก process จาก bot จึงไม่มี gateway cache ให้ใช้ ทุกอย่างต้องถาม
 * Discord สด ๆ ด้วย bot token — ซึ่งเป็นข้อดีด้านความปลอดภัย เพราะการตรวจสิทธิ์
 * จะไม่ได้อ่านจาก cache ที่อาจเก่า และไม่ต้องเก็บ token ของผู้ใช้ไว้เลย (FR-AUTH-01)
 */
async function botRequest<T>(
    endpoint: string,
    init?: { method?: string; body?: unknown; reason?: string },
): Promise<T> {
    const token = env.DISCORD_BOT_TOKEN;
    if (!token) {
        throw new Error('DISCORD_BOT_TOKEN ยังไม่ได้ตั้งค่า — API ต้องใช้ token นี้ตรวจสิทธิ์');
    }

    const headers: Record<string, string> = {
        Authorization: `Bot ${token}`,
        'Content-Type': 'application/json',
    };
    if (init?.reason) headers['X-Audit-Log-Reason'] = encodeURIComponent(init.reason);

    const response = await fetch(`${API_BASE}${endpoint}`, {
        method: init?.method ?? 'GET',
        headers,
        body: init?.body === undefined ? undefined : JSON.stringify(init.body),
    });

    if (response.status === 429) {
        const retryAfter = response.headers.get('retry-after');
        log.warn({ endpoint, retryAfter }, 'discord rate limited');
        throw new DiscordRestError(429, endpoint, `Discord rate limited (retry-after=${retryAfter})`);
    }

    if (!response.ok) {
        const text = await response.text().catch(() => '');
        throw new DiscordRestError(response.status, endpoint, `${response.status} ${text.slice(0, 300)}`);
    }

    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
}

// ── Types ที่ใช้จริง (ไม่ได้ประกาศครบทุก field ของ Discord)

export type DiscordGuildSummary = {
    id: string;
    name: string;
    icon: string | null;
    owner_id?: string;
};

export type DiscordRole = {
    id: string;
    name: string;
    permissions: string;
    position: number;
    color: number;
    managed: boolean;
};

export type DiscordOverwrite = {
    id: string;
    /** 0 = role, 1 = member */
    type: number;
    allow: string;
    deny: string;
};

export type DiscordChannel = {
    id: string;
    name: string;
    type: number;
    position: number;
    parent_id: string | null;
    permission_overwrites?: DiscordOverwrite[];
};

export type DiscordMember = {
    user?: { id: string; username: string; global_name?: string | null; avatar: string | null };
    nick: string | null;
    roles: string[];
};

export type DiscordUser = {
    id: string;
    username: string;
    global_name: string | null;
    avatar: string | null;
};

/** ChannelType.GuildVoice = 2, GuildStageVoice = 13 */
export const VOICE_CHANNEL_TYPES = new Set([2, 13]);

/**
 * ChannelType.GuildText = 0, GuildAnnouncement = 5
 *
 * ไม่รวม thread (10/11/12) เพราะ thread ถูกปิดอัตโนมัติได้และ id เปลี่ยนบ่อย
 * ไม่เหมาะเป็นปลายทางที่ตั้งค่าไว้ถาวร
 */
export const TEXT_CHANNEL_TYPES = new Set([0, 5]);

export const getBotGuilds = (): Promise<DiscordGuildSummary[]> =>
    botRequest<DiscordGuildSummary[]>('/users/@me/guilds');

export const getGuild = (guildId: string): Promise<DiscordGuildSummary> =>
    botRequest<DiscordGuildSummary>(`/guilds/${guildId}`);

export const getGuildRoles = (guildId: string): Promise<DiscordRole[]> =>
    botRequest<DiscordRole[]>(`/guilds/${guildId}/roles`);

export const getGuildChannels = (guildId: string): Promise<DiscordChannel[]> =>
    botRequest<DiscordChannel[]>(`/guilds/${guildId}/channels`);

export const getChannel = (channelId: string): Promise<DiscordChannel> =>
    botRequest<DiscordChannel>(`/channels/${channelId}`);

export const getBotUser = (): Promise<DiscordUser> => botRequest<DiscordUser>('/users/@me');

/**
 * ข้อมูลผู้ใช้ระดับ Discord ไม่ผูกกับ guild
 *
 * ใช้เป็น fallback ตอนที่คนออกจาก server ไปแล้ว แต่ยังมีประวัติค้างอยู่ใน DB
 * จึงยังต้องแสดงชื่อให้ผู้ดูแลอ่านได้ ไม่ใช่โชว์เลข snowflake เปล่า ๆ
 */
export async function getUser(userId: string): Promise<DiscordUser | null> {
    try {
        return await botRequest<DiscordUser>(`/users/${userId}`);
    } catch (error) {
        if (error instanceof DiscordRestError && error.status === 404) return null;
        throw error;
    }
}

/** คืน null เมื่อผู้ใช้ไม่ได้อยู่ใน guild นั้น ซึ่งเป็นเคสปกติไม่ใช่ error */
export async function getGuildMember(
    guildId: string,
    userId: string,
): Promise<DiscordMember | null> {
    try {
        return await botRequest<DiscordMember>(`/guilds/${guildId}/members/${userId}`);
    } catch (error) {
        if (error instanceof DiscordRestError && (error.status === 404 || error.status === 403)) {
            return null;
        }
        throw error;
    }
}

export function putChannelOverwrite(
    channelId: string,
    targetId: string,
    bits: { allow: bigint; deny: bigint },
    reason: string,
): Promise<void> {
    return botRequest<void>(`/channels/${channelId}/permissions/${targetId}`, {
        method: 'PUT',
        // type 1 = member override
        body: { type: 1, allow: bits.allow.toString(), deny: bits.deny.toString() },
        reason,
    });
}

export function deleteChannelOverwrite(
    channelId: string,
    targetId: string,
    reason: string,
): Promise<void> {
    return botRequest<void>(`/channels/${channelId}/permissions/${targetId}`, {
        method: 'DELETE',
        reason,
    });
}

/**
 * ส่งข้อความเข้า text channel
 *
 * `suppressMentions` มีเพราะบางข้อความตั้งใจให้ปิงจริง (แจ้งสมาชิกที่ปิด DM)
 * ส่วนบันทึกของผู้ดูแลไม่ควรปิงใครเลย — ผู้เรียกเป็นคนตัดสินทีละข้อความ
 * ไม่ใช่ตั้งเป็นนโยบายเดียวตายตัวที่นี่
 */
export function sendChannelMessage(
    channelId: string,
    content: string,
    options: { suppressMentions?: boolean } = {},
): Promise<unknown> {
    return botRequest(`/channels/${channelId}/messages`, {
        method: 'POST',
        body: {
            content,
            // `allowed_mentions` เป็น snake_case เพราะเป็นรูปแบบของ Discord API เอง
            ...(options.suppressMentions ? { allowed_mentions: { parse: [] } } : {}),
        },
    });
}

/**
 * FR-AUTH-01 — คำนวณ permission ระดับ guild ของสมาชิกจาก role ที่ถืออยู่
 *
 * ไม่รวม channel overwrite เพราะสิทธิ์ที่ใช้ตัดสินการเข้า Dashboard คือ
 * `Administrator` หรือ `Manage Guild` ซึ่งเป็นสิทธิ์ระดับ server เท่านั้น
 */
export function computeGuildPermissions(
    guild: DiscordGuildSummary,
    member: DiscordMember,
    roles: DiscordRole[],
    userId: string,
): bigint {
    if (guild.owner_id === userId) return ~0n;

    const roleById = new Map(roles.map((role) => [role.id, role]));

    // @everyone role มี id เท่ากับ guild id เสมอ
    let permissions = BigInt(roleById.get(guild.id)?.permissions ?? '0');

    for (const roleId of member.roles) {
        const role = roleById.get(roleId);
        if (role) permissions |= BigInt(role.permissions);
    }

    if ((permissions & PermissionFlagsBits.Administrator) === PermissionFlagsBits.Administrator) {
        return ~0n;
    }

    return permissions;
}

export function hasPermission(permissions: bigint, flag: bigint): boolean {
    if ((permissions & PermissionFlagsBits.Administrator) === PermissionFlagsBits.Administrator) {
        return true;
    }
    return (permissions & flag) === flag;
}

/** หัวข้อ 9 — ตรวจว่า bot ยังแก้ override ที่ channel นี้ได้จริง (FR-WEB-08) */
export function computeBotChannelCapability(
    guild: DiscordGuildSummary,
    botMember: DiscordMember,
    roles: DiscordRole[],
    channel: DiscordChannel,
    botUserId: string,
): { ok: boolean; missing: string[] } {
    const base = computeGuildPermissions(guild, botMember, roles, botUserId);

    if ((base & PermissionFlagsBits.Administrator) === PermissionFlagsBits.Administrator) {
        return { ok: true, missing: [] };
    }

    let allow = 0n;
    let deny = 0n;

    for (const overwrite of channel.permission_overwrites ?? []) {
        const isEveryone = overwrite.id === guild.id;
        const isBotRole = overwrite.type === 0 && botMember.roles.includes(overwrite.id);
        const isBotMember = overwrite.type === 1 && overwrite.id === botUserId;

        if (isEveryone || isBotRole || isBotMember) {
            allow |= BigInt(overwrite.allow);
            deny |= BigInt(overwrite.deny);
        }
    }

    const effective = (base & ~deny) | allow;

    const missing: string[] = [];
    if (!hasPermission(effective, PermissionFlagsBits.ViewChannel)) missing.push('ViewChannel');
    if (!hasPermission(effective, PermissionFlagsBits.ManageRoles)) missing.push('ManageRoles');

    return { ok: missing.length === 0, missing };
}
