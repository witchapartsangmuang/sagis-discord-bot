/**
 * Type ของ API response
 *
 * ประกาศแยกจาก backend โดยเจตนาตามข้อกำหนดหัวข้อ 7 — backend เป็นเจ้าของ
 * API contract และในอนาคตจะ generate ไฟล์นี้จาก OpenAPI แทนการเขียนมือ
 */

export type SessionUser = {
    discordUserId: string;
    username: string;
    globalName: string | null;
    avatarUrl: string | null;
};

export type ManageableGuild = {
    id: string;
    name: string;
    icon: string | null;
    isOwner: boolean;
    isAdministrator: boolean;
    /** มีสิทธิ์ Manage Server — owner กับ administrator จะเป็น true ด้วย */
    isManager: boolean;
};

export type RuleValues = {
    windowSeconds: number;
    allowedLeaveCount: number;
    cooldownSeconds: number;
    countChannelMoves: boolean;
    enabled: boolean;
};

export type ChannelRule = RuleValues & {
    source: "database" | "default";
    version: number;
};

export type BotHealth = { ok: boolean; missing: string[] };

export type VoiceChannelRow = {
    channelId: string;
    name: string;
    type: number;
    parentId: string | null;
    botHealth: BotHealth;
    rule: ChannelRule;
};

export type CooldownStatus = "ACTIVE" | "EXPIRED" | "MANUALLY_RELEASED" | "FAILED";

export type UserDisplay = {
    id: string;
    displayName: string;
    avatarUrl: string | null;
    /** false = ออกจาก server ไปแล้ว แต่ยังมีประวัติค้างอยู่ */
    inGuild: boolean;
};

export type ChannelDisplay = {
    id: string;
    name: string;
};

export type Cooldown = {
    id: string;
    guildId: string;
    channelId: string;
    userId: string;
    lockedAt: string;
    expiresAt: string;
    status: CooldownStatus;
    originalConnectState: "ALLOW" | "DENY" | "INHERIT";
    releasedAt: string | null;
    releasedBy: string | null;
    releaseReason: string | null;
    failureReason: string | null;
    triggerLeaveCount: number;
    ruleVersion: number;
    unlockAttempts: number;
    remainingSeconds: number;
    user: UserDisplay;
    channel: ChannelDisplay;
};

export type Exemption = {
    id: string;
    guildId: string;
    kind: "USER" | "ROLE";
    targetId: string;
    note: string | null;
    createdBy: string | null;
    createdAt: string;
};

export type GuildRole = {
    id: string;
    name: string;
    color: number;
    managed: boolean;
};

export type AuditEntry = {
    id: string;
    guildId: string;
    channelId: string | null;
    targetUserId: string | null;
    actorUserId: string | null;
    action: string;
    result: "SUCCESS" | "FAILED";
    detail: string | null;
    createdAt: string;
};

export type GuildStats = {
    activeCooldowns: number;
    locks24h: number;
    locks7d: number;
    leaves24h: number;
    ignoredLeaves24h: number;
    unresolvedAlerts: number;
    topChannels: { channelId: string; locks: number }[];
};

export type SystemAlert = {
    id: string;
    kind: string;
    severity: "INFO" | "WARNING" | "CRITICAL";
    message: string;
    detail: string | null;
    channelId: string | null;
    resolvedAt: string | null;
    createdAt: string;
};

export type GuildSettings = {
    guildId: string;
    notificationChannelId: string | null;
    timezone: string;
    warningEnabled: boolean;
    dmNotificationsEnabled: boolean;
    leaveEventRetentionDays: number;
    /** 1 guild ตั้งได้ 1 channel เท่านั้น */
    aiPromptChannelId: string | null;
    /** FR-AI-14 — flag ระดับ server แยกจาก flag ระดับระบบ */
    aiEnabled: boolean;
    /** ว่าง = เฉพาะผู้ที่มี Manage Server ขึ้นไป */
    aiAllowedRoleIds: string[];
    /** null = ใช้เพดานของระบบ */
    aiMonthlyRequestLimit: number | null;
    aiLogRetentionDays: number;
    /** id ของผู้ให้บริการโมเดลที่เลือก เช่น "gemini" — null = ค่าเริ่มต้นของระบบ */
    aiProvider: string | null;
    /** true = ค้นเว็บต่อเองเมื่อข้อมูลใน DB ตอบไม่ได้ */
    aiWebFallback: boolean;
    /** DEC-AI-04 — true = เก็บข้อความ prompt/คำตอบไว้ดูย้อนหลัง */
    aiStorePrompts: boolean;
    /** DEC-AI-06 — model ที่ผู้ดูแล server ติ๊กอนุญาต */
    aiAllowedModels: string[];
    /** ใช้เมื่อผู้ใช้ไม่ระบุ model — ต้องอยู่ใน aiAllowedModels */
    aiDefaultModel: string | null;
    /** true = guild นี้บันทึก API key ไว้แล้ว — API ไม่เคยส่งตัว key ออกมา (AC-AI-06) */
    aiApiKeyConfigured: boolean;
    aiApiKeyLast4: string | null;
    aiApiKeySetAt: string | null;
    aiApiKeySetBy: string | null;
    /** ผู้ให้บริการที่เดาได้จากรูปแบบ key */
    aiApiKeyProvider: string | null;
};

export type UsageWindow = {
    requests: number;
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
};

export type AiUsageResponse = {
    availability: {
        available: boolean;
        blockers: string[];
        /** true = ติดที่ระดับระบบ ผู้ดูแล server แก้เองไม่ได้ */
        systemLevel: boolean;
    };
    usage: {
        today: UsageWindow;
        month: UsageWindow;
        limits: {
            dailyBudgetUsd: number;
            monthlyBudgetUsd: number;
            perUserHourly: number;
            perGuildDaily: number;
            monthlyRequestLimit: number | null;
        };
        exhausted: boolean;
        reasons: string[];
    };
    /** AC-AI-06 — มีแค่ 4 ตัวท้ายกับเวลาที่ตั้ง ไม่มีตัว key */
    credentials: {
        configured: boolean;
        last4: string | null;
        setAt: string | null;
        setBy: string | null;
        /** null = รูปแบบ key ไม่ตรงกับผู้ให้บริการที่รู้จัก ไม่ได้แปลว่าผิด */
        provider: string | null;
    };
    /** ปลายทางที่ guild นี้ยิงจริง — เห็นได้จากหน้าเว็บ ไม่ต้องเดาจาก env */
    provider: AiProviderOption;
    models: {
        /** ที่ guild ติ๊กไว้ และผ่านเพดานของระบบ */
        allowed: string[];
        /** ที่ guild ติ๊กไว้ตามค่าใน DB */
        selected: string[];
        default: string | null;
    };
    featuresImplemented: string[];
};

export type TextChannelRow = {
    channelId: string;
    name: string;
    type: number;
    parentId: string | null;
};

export type AppealStatus = "PENDING" | "APPROVED" | "REJECTED";

export type Appeal = {
    id: string;
    guildId: string;
    channelId: string;
    userId: string;
    /** null ได้เมื่อ cooldown ถูกลบไปแล้ว แต่คำร้องยังอยู่ */
    cooldownId: string | null;
    reason: string;
    status: AppealStatus;
    reviewedBy: string | null;
    reviewNote: string | null;
    reviewedAt: string | null;
    /** null = backend แปลงชื่อไม่ได้ */
    user: UserDisplay | null;
    reviewer: UserDisplay | null;
    createdAt: string;
    updatedAt: string;
};

export type ScheduledRule = {
    id: string;
    guildId: string;
    channelId: string;
    /** 0 = อาทิตย์ ถึง 6 = เสาร์ */
    dayOfWeek: number;
    startMinute: number;
    endMinute: number;
    /** null = ไม่ทับ ใช้ค่าจากกฎของห้อง */
    windowSeconds: number | null;
    allowedLeaveCount: number | null;
    cooldownSeconds: number | null;
    enabled: boolean;
    /** เลขสูงชนะเมื่อมีหลายช่วงตรงกัน */
    priority: number;
    note: string | null;
    createdBy: string | null;
    createdAt: string;
    updatedAt: string;
};

/** snapshot ของ VoiceRule — มี field มากกว่า RuleValues ที่หน้าแก้กฎให้แก้ได้ */
export type RuleSnapshot = RuleValues & {
    version: number;
    progressiveEnabled: boolean;
    progressiveSteps: number[];
    escalationResetSeconds: number;
};

export type RuleHistoryEntry = {
    id: string;
    guildId: string;
    channelId: string;
    actorUserId: string;
    /** null = เป็นการสร้างกฎครั้งแรก */
    before: RuleSnapshot | null;
    after: RuleSnapshot;
    createdAt: string;
};

export type VoiceEventType = "JOIN" | "LEAVE" | "MOVE";

export type VoiceActivityEvent = {
    id: string;
    guildId: string;
    channelId: string;
    userId: string;
    eventType: VoiceEventType;
    wasMove: boolean;
    occurredAt: string;
    /** ไม่ null = เหตุการณ์นี้ถูกตัดออกจากการนับ */
    ignoredAt: string | null;
    ignoredReason: string | null;
};

export type VoiceWarning = {
    id: string;
    guildId: string;
    channelId: string;
    userId: string;
    leaveCount: number;
    threshold: number;
    delivery: "DIRECT_MESSAGE" | "NOTIFICATION_CHANNEL" | "NOT_DELIVERED";
    createdAt: string;
};

/** หลักฐานทั้งหมดที่ใช้ตัดสินระงับ — ใช้ประกอบการพิจารณา appeal ด้วย */
export type CooldownEvidence = {
    ruleAtDecision: RuleValues & { version: number };
    windowStart: string;
    activityEvents: VoiceActivityEvent[];
    warnings: VoiceWarning[];
};

/** GET /api/ai/providers — ผู้ให้บริการที่ระบบรองรับ */
export type AiProviderOption = {
    id: string;
    label: string;
    baseUrl: string;
    /** Gemini รองรับแค่ chat — ไม่มี /responses */
    apiStyle: "responses" | "chat";
    keyHint: string;
    docsUrl: string;
};

export type AiProvidersResponse = {
    providers: AiProviderOption[];
    /** ว่าง = เจ้าของระบบไม่ได้จำกัดรายชื่อ model */
    catalog: string[];
    /** ไม่ null = env บังคับปลายทางทับผู้ให้บริการที่เลือก */
    baseUrlOverride: string | null;
};

/** GET /api/guilds/:id/ai/models — รายชื่อสดจากผู้ให้บริการ */
export type AiModelsResponse = {
    models: string[];
    /** จำนวนดิบก่อนกรอง ใช้บอกว่ามีของถูกกรองออกไปเท่าไร */
    totalOffered: number;
    /** ไม่ null = ถามรายชื่อไม่ได้ พร้อมเหตุผล */
    reason: string | null;
};

/** GET /api/guilds/:id/ai/prompts — ประวัติการใช้ /ai */
export type AiPromptEntry = {
    id: string;
    actorUserId: string;
    /** null = backend แปลงชื่อไม่ได้ */
    actor: UserDisplay | null;
    /** ASK = ถามจากข้อมูล server · ASK_WEB = ค้นเว็บประกอบ */
    feature: string;
    /** id ของผู้ให้บริการ — null = log เก่าก่อนมี field นี้ */
    provider: string | null;
    model: string;
    status: string;
    inputTokens: number;
    outputTokens: number;
    latencyMs: number;
    citedCount: number;
    errorCode: string | null;
    createdAt: string;
    /** null = ครั้งนั้นไม่ได้เก็บข้อความไว้ */
    prompt: string | null;
    answer: string | null;
};

export type AiPromptsResponse = {
    /** false = ครั้งต่อไปจะไม่มีข้อความเก็บ */
    storingPrompts: boolean;
    retentionDays: number;
    entries: AiPromptEntry[];
};
