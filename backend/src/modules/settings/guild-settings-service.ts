import { prisma } from '../../database/prisma.js';
import { providerOfKey } from '../../ai/provider-registry.js';
import { decryptSecret, encryptSecret, secretPreview } from '../../shared/crypto.js';
import { env } from '../../shared/env.js';

/**
 * ค่าที่ส่งออก API ได้
 *
 * **`aiApiKeyCipher` ไม่อยู่ใน type นี้โดยเจตนา** — ทุก route ส่งค่าที่เป็น
 * `GuildSettingsView` ออกไป ถ้า ciphertext ไม่เคยเข้ามาในนี้เลย มันก็รั่วออก
 * response ไม่ได้ต่อให้เผลอ (AC-AI-06) การถอดรหัสมีทางเดียวคือ
 * `getGuildAiApiKey` ซึ่งฝั่ง AI module เรียกตอนจะยิง OpenAI เท่านั้น
 */
export type GuildSettingsView = {
    guildId: string;
    notificationChannelId: string | null;
    timezone: string;
    warningEnabled: boolean;
    dmNotificationsEnabled: boolean;
    leaveEventRetentionDays: number;
    /** null = ยังไม่ได้เลือกห้องสำหรับถาม AI */
    aiPromptChannelId: string | null;
    /** FR-AI-14 — flag ระดับ server แยกจาก `AI_ENABLED` ของระบบ */
    aiEnabled: boolean;
    /** DEC-AI-02 — ว่าง = เฉพาะผู้ที่มี Manage Server ขึ้นไป */
    aiAllowedRoleIds: string[];
    /** null = ใช้เพดานของระบบ */
    aiMonthlyRequestLimit: number | null;
    aiLogRetentionDays: number;
    /** id ของผู้ให้บริการโมเดล เช่น `gemini`, `groq` — null = ค่าเริ่มต้นของระบบ */
    /** true = ค้นเว็บต่อเองเมื่อข้อมูลใน DB ตอบไม่ได้ */
    /** DEC-AI-04 — true = เก็บข้อความ prompt/คำตอบ (ปิดเป็นค่าเริ่มต้น) */
    aiStorePrompts: boolean;
    aiWebFallback: boolean;
    aiProvider: string | null;
    /** DEC-AI-06 — model ที่ผู้ดูแล guild อนุญาต เป็น subset ของ AI_MODEL_CATALOG */
    aiAllowedModels: string[];
    /** ใช้เมื่อผู้ใช้ไม่ระบุ model — ต้องอยู่ใน aiAllowedModels */
    aiDefaultModel: string | null;
    /** true = guild นี้บันทึก API key ไว้แล้ว (ไม่บอกว่าคืออะไร) */
    aiApiKeyConfigured: boolean;
    aiApiKeyLast4: string | null;
    aiApiKeySetAt: Date | null;
    aiApiKeySetBy: string | null;
    /** ผู้ให้บริการที่เดาได้จากรูปแบบ key — null = รูปแบบไม่ตรงกับเจ้าที่รู้จัก */
    aiApiKeyProvider: string | null;
    /** flag ระดับ server ของฟีเจอร์เพลง แยกจาก `MUSIC_ENABLED` ของระบบ */
    musicEnabled: boolean;
    /** ว่าง = ทุกคนที่อยู่ในห้อง voice นั้นสั่งเพลงได้ */
    musicAllowedRoleIds: string[];
    /** null = ใช้เพดานความยาวของระบบ */
    musicMaxDurationSeconds: number | null;

    /** Phase 4C — null = ปิด join-to-create เพราะไม่มีห้อง hub ให้เฝ้า */
    tempVoiceHubChannelId: string | null;
    /** null = สร้างห้องใน category เดียวกับห้อง hub */
    tempVoiceCategoryId: string | null;
    tempVoiceNameTemplate: string;
    /** 0 = ไม่จำกัดจำนวนคน */
    tempVoiceUserLimit: number;
    afkAutoMoveEnabled: boolean;
    /** null = ใช้ห้อง AFK ที่ตั้งไว้ใน server settings ของ Discord */
    afkChannelId: string | null;
    afkTimeoutSeconds: number;
    /** Phase 4C — บันทึกช่วงเวลาที่อยู่ในห้อง ไม่บันทึกเสียงสนทนา */
    sessionTrackingEnabled: boolean;
    sessionRetentionDays: number;
    /** null = ไม่ประกาศการบังคับใช้กฎลงห้องไหน */
    modLogChannelId: string | null;
};

/** field ที่แก้ผ่าน `PATCH /settings` ได้ — ไม่รวม credential โดยเจตนา */
export type GuildSettingsPatch = Partial<
    Pick<
        GuildSettingsView,
        | 'notificationChannelId'
        | 'timezone'
        | 'warningEnabled'
        | 'dmNotificationsEnabled'
        | 'leaveEventRetentionDays'
        | 'aiPromptChannelId'
        | 'aiEnabled'
        | 'aiAllowedRoleIds'
        | 'aiMonthlyRequestLimit'
        | 'aiLogRetentionDays'
        | 'aiStorePrompts'
        | 'aiWebFallback'
        | 'aiProvider'
        | 'aiAllowedModels'
        | 'aiDefaultModel'
        | 'musicEnabled'
        | 'musicAllowedRoleIds'
        | 'musicMaxDurationSeconds'
        | 'tempVoiceHubChannelId'
        | 'tempVoiceCategoryId'
        | 'tempVoiceNameTemplate'
        | 'tempVoiceUserLimit'
        | 'afkAutoMoveEnabled'
        | 'afkChannelId'
        | 'afkTimeoutSeconds'
        | 'sessionTrackingEnabled'
        | 'sessionRetentionDays'
        | 'modLogChannelId'
    >
>;

const DEFAULTS = {
    notificationChannelId: null,
    timezone: 'Asia/Bangkok',
    warningEnabled: true,
    dmNotificationsEnabled: true,
    leaveEventRetentionDays: 60,
    aiPromptChannelId: null,
    aiEnabled: false,
    aiAllowedRoleIds: [] as string[],
    aiMonthlyRequestLimit: null,
    aiStorePrompts: false,
    aiWebFallback: false,
    aiProvider: null,
    aiAllowedModels: [] as string[],
    aiDefaultModel: null,
    musicEnabled: false,
    musicAllowedRoleIds: [] as string[],
    musicMaxDurationSeconds: null,
    tempVoiceHubChannelId: null,
    tempVoiceCategoryId: null,
    tempVoiceNameTemplate: '🔊 {user}',
    tempVoiceUserLimit: 0,
    afkAutoMoveEnabled: false,
    afkChannelId: null,
    afkTimeoutSeconds: 900,
    sessionTrackingEnabled: true,
    sessionRetentionDays: 90,
    modLogChannelId: null,
} as const;

type SettingsRow = NonNullable<Awaited<ReturnType<typeof prisma.guildSettings.findUnique>>>;

function toView(guildId: string, row: SettingsRow | null): GuildSettingsView {
    return {
        guildId,
        notificationChannelId: row?.notificationChannelId ?? DEFAULTS.notificationChannelId,
        timezone: row?.timezone ?? DEFAULTS.timezone,
        warningEnabled: row?.warningEnabled ?? DEFAULTS.warningEnabled,
        dmNotificationsEnabled: row?.dmNotificationsEnabled ?? DEFAULTS.dmNotificationsEnabled,
        leaveEventRetentionDays: row?.leaveEventRetentionDays ?? DEFAULTS.leaveEventRetentionDays,
        aiPromptChannelId: row?.aiPromptChannelId ?? DEFAULTS.aiPromptChannelId,
        aiEnabled: row?.aiEnabled ?? DEFAULTS.aiEnabled,
        aiAllowedRoleIds: row?.aiAllowedRoleIds ?? DEFAULTS.aiAllowedRoleIds,
        aiMonthlyRequestLimit: row?.aiMonthlyRequestLimit ?? DEFAULTS.aiMonthlyRequestLimit,
        // ค่าเริ่มต้นมาจาก env เพื่อให้ผู้ดูแลระบบตั้งนโยบายกลางได้ แล้ว guild ค่อย override
        aiLogRetentionDays: row?.aiLogRetentionDays ?? env.AI_LOG_RETENTION_DAYS,
        aiStorePrompts: row?.aiStorePrompts ?? DEFAULTS.aiStorePrompts,
        aiWebFallback: row?.aiWebFallback ?? DEFAULTS.aiWebFallback,
        aiProvider: row?.aiProvider ?? DEFAULTS.aiProvider,
        aiAllowedModels: row?.aiAllowedModels ?? DEFAULTS.aiAllowedModels,
        aiDefaultModel: row?.aiDefaultModel ?? DEFAULTS.aiDefaultModel,
        aiApiKeyConfigured: Boolean(row?.aiApiKeyCipher),
        aiApiKeyLast4: row?.aiApiKeyLast4 ?? null,
        aiApiKeySetAt: row?.aiApiKeySetAt ?? null,
        aiApiKeySetBy: row?.aiApiKeySetBy ?? null,
        aiApiKeyProvider: row?.aiApiKeyProvider ?? null,
        musicEnabled: row?.musicEnabled ?? DEFAULTS.musicEnabled,
        musicAllowedRoleIds: row?.musicAllowedRoleIds ?? DEFAULTS.musicAllowedRoleIds,
        musicMaxDurationSeconds:
            row?.musicMaxDurationSeconds ?? DEFAULTS.musicMaxDurationSeconds,
        tempVoiceHubChannelId: row?.tempVoiceHubChannelId ?? DEFAULTS.tempVoiceHubChannelId,
        tempVoiceCategoryId: row?.tempVoiceCategoryId ?? DEFAULTS.tempVoiceCategoryId,
        tempVoiceNameTemplate: row?.tempVoiceNameTemplate ?? DEFAULTS.tempVoiceNameTemplate,
        tempVoiceUserLimit: row?.tempVoiceUserLimit ?? DEFAULTS.tempVoiceUserLimit,
        afkAutoMoveEnabled: row?.afkAutoMoveEnabled ?? DEFAULTS.afkAutoMoveEnabled,
        afkChannelId: row?.afkChannelId ?? DEFAULTS.afkChannelId,
        afkTimeoutSeconds: row?.afkTimeoutSeconds ?? DEFAULTS.afkTimeoutSeconds,
        sessionTrackingEnabled: row?.sessionTrackingEnabled ?? DEFAULTS.sessionTrackingEnabled,
        sessionRetentionDays: row?.sessionRetentionDays ?? DEFAULTS.sessionRetentionDays,
        modLogChannelId: row?.modLogChannelId ?? DEFAULTS.modLogChannelId,
    };
}

/** คืนค่า default เมื่อ guild ยังไม่เคยตั้งค่า โดยไม่เขียนแถวเปล่าลง DB */
export async function getGuildSettings(guildId: string): Promise<GuildSettingsView> {
    return toView(guildId, await prisma.guildSettings.findUnique({ where: { guildId } }));
}

export async function upsertGuildSettings(
    guildId: string,
    patch: GuildSettingsPatch,
): Promise<GuildSettingsView> {
    const row = await prisma.guildSettings.upsert({
        where: { guildId },
        create: { guildId, ...patch },
        update: patch,
    });

    return toView(guildId, row);
}

/**
 * บันทึก OpenAI API key ของ guild
 *
 * แยกจาก `upsertGuildSettings` โดยเจตนา ไม่ใช่แค่เรื่องความสะอาดของโค้ด —
 * handler ของ `PATCH /settings` เขียน audit ด้วยการไล่ `Object.entries(body)`
 * แล้วต่อเป็น `key=value` ถ้า API key เดินผ่านทางนั้นได้เมื่อไหร่ มันจะไปโผล่
 * ใน Audit Log ทันที ซึ่งผิด AC-AI-06 ตรง ๆ การทำให้ credential ไม่มีทาง
 * เข้าไปใน patch object ได้เลยจึงปลอดภัยกว่าการเขียนโน้ตเตือนไว้เฉย ๆ
 */
export async function setGuildAiApiKey(input: {
    guildId: string;
    apiKey: string;
    actorUserId: string;
    /** เลือกผู้ให้บริการพร้อมกับ key — null = คงค่าเดิมไว้ */
    providerId?: string | null;
}): Promise<GuildSettingsView> {
    const credential = {
        aiApiKeyCipher: encryptSecret(input.apiKey),
        aiApiKeyLast4: secretPreview(input.apiKey),
        aiApiKeySetAt: new Date(),
        aiApiKeySetBy: input.actorUserId,
        /**
         * เดาจากรูปแบบตอนบันทึก ไม่ใช่ตอนอ่าน — ตอนอ่านเรามีแต่ ciphertext
         * และการถอดรหัสสงวนไว้สำหรับตอนจะเรียกโมเดลจริงเท่านั้น
         */
        aiApiKeyProvider: providerOfKey(input.apiKey)?.label ?? null,
        ...(input.providerId ? { aiProvider: input.providerId } : {}),
    };

    const row = await prisma.guildSettings.upsert({
        where: { guildId: input.guildId },
        create: { guildId: input.guildId, ...credential },
        update: credential,
    });

    return toView(input.guildId, row);
}

export async function clearGuildAiApiKey(guildId: string): Promise<GuildSettingsView> {
    const row = await prisma.guildSettings.upsert({
        where: { guildId },
        create: { guildId },
        update: {
            aiApiKeyCipher: null,
            aiApiKeyLast4: null,
            aiApiKeySetAt: null,
            aiApiKeySetBy: null,
            aiApiKeyProvider: null,
        },
    });

    return toView(guildId, row);
}

/**
 * ถอดรหัส key ของ guild — ทางเดียวที่ได้ค่าจริง
 *
 * ห้ามเรียกจาก route handler ที่ส่งผลลัพธ์ออกไปหา client โดยตรง ให้เรียกเฉพาะ
 * ตอนกำลังจะยิง OpenAI เท่านั้น และห้าม log ค่าที่ได้ไม่ว่ากรณีใด
 */
export async function getGuildAiApiKey(guildId: string): Promise<string | null> {
    const row = await prisma.guildSettings.findUnique({
        where: { guildId },
        select: { aiApiKeyCipher: true },
    });

    return row?.aiApiKeyCipher ? decryptSecret(row.aiApiKeyCipher) : null;
}

/** DEC-05 — รายการ guild ที่มีการตั้ง retention เอง ใช้ในงานลบข้อมูลเก่า */
export async function listRetentionPolicies(): Promise<
    {
        guildId: string;
        leaveEventRetentionDays: number;
        aiLogRetentionDays: number;
        sessionRetentionDays: number;
    }[]
> {
    return prisma.guildSettings.findMany({
        select: {
            guildId: true,
            leaveEventRetentionDays: true,
            aiLogRetentionDays: true,
            sessionRetentionDays: true,
        },
    });
}

export const DEFAULT_RETENTION_DAYS = DEFAULTS.leaveEventRetentionDays;
export const DEFAULT_SESSION_RETENTION_DAYS = DEFAULTS.sessionRetentionDays;
