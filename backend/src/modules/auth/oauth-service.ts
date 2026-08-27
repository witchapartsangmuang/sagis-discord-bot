import { randomBytes } from 'node:crypto';
import { env, requireOAuthConfig } from '../../shared/env.js';
import type { DiscordUser } from '../discord/discord-rest.js';

const DISCORD_AUTHORIZE_URL = 'https://discord.com/oauth2/authorize';
const DISCORD_TOKEN_URL = 'https://discord.com/api/v10/oauth2/token';
const DISCORD_ME_URL = 'https://discord.com/api/v10/users/@me';

/**
 * FR-WEB-01 — Discord OAuth2 login
 *
 * ## ขอ scope น้อยที่สุดเท่าที่จำเป็น
 *
 * ขอแค่ `identify` ไม่ขอ `guilds` เพราะรายชื่อ server และสิทธิ์ผู้ดูแล
 * เราตรวจเองด้วย bot token ได้แม่นกว่า และไม่ต้องเชื่อข้อมูลที่ผ่านมือ client
 * (FR-AUTH-02) OAuth จึงทำหน้าที่แค่ยืนยันว่า "คนนี้คือ Discord user id ไหน"
 *
 * ผลพลอยได้คือไม่ต้องเก็บ access/refresh token ของผู้ใช้ไว้ในระบบเลย
 */
const OAUTH_SCOPE = 'identify';

export function createOAuthState(): string {
    return randomBytes(32).toString('base64url');
}

export function buildAuthorizeUrl(state: string): string {
    const { clientId, redirectUri } = requireOAuthConfig();

    const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: redirectUri,
        response_type: 'code',
        scope: OAUTH_SCOPE,
        state,
        prompt: 'none',
    });

    return `${DISCORD_AUTHORIZE_URL}?${params.toString()}`;
}

/**
 * แลก authorization code เป็น access token แล้วดึงตัวตนทันที
 *
 * token ถูกใช้ครั้งเดียวในฟังก์ชันนี้และไม่ถูกส่งออกไปที่ไหน — ผู้เรียกได้แค่
 * ข้อมูลตัวตนกลับไป จึงไม่มีทางเผลอเก็บ credential ของผู้ใช้ลง DB หรือ log
 */
export async function exchangeCodeForIdentity(code: string): Promise<DiscordUser> {
    const { clientId, clientSecret, redirectUri } = requireOAuthConfig();

    const tokenResponse = await fetch(DISCORD_TOKEN_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            client_id: clientId,
            client_secret: clientSecret,
            grant_type: 'authorization_code',
            code,
            redirect_uri: redirectUri,
        }),
    });

    if (!tokenResponse.ok) {
        const text = await tokenResponse.text().catch(() => '');
        throw new Error(`แลก OAuth code ไม่สำเร็จ: ${tokenResponse.status} ${text.slice(0, 200)}`);
    }

    const token = (await tokenResponse.json()) as { access_token?: string };
    if (!token.access_token) {
        throw new Error('Discord ไม่ได้คืน access_token');
    }

    const userResponse = await fetch(DISCORD_ME_URL, {
        headers: { Authorization: `Bearer ${token.access_token}` },
    });

    if (!userResponse.ok) {
        throw new Error(`อ่านข้อมูลผู้ใช้จาก Discord ไม่สำเร็จ: ${userResponse.status}`);
    }

    return (await userResponse.json()) as DiscordUser;
}

export function dashboardUrl(path = ''): string {
    return `${env.DASHBOARD_ORIGIN.replace(/\/$/, '')}${path}`;
}
