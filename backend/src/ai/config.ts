import { env, systemAiBlockers } from '../shared/env.js';
import { isTextModel, resolveProvider, type ProviderSpec } from './provider-registry.js';
import {
    getGuildAiApiKey,
    type GuildSettingsView,
} from '../modules/settings/guild-settings-service.js';

export type AiAvailability = {
    available: boolean;
    /** เหตุผลที่ยังใช้ไม่ได้ — ว่างเมื่อพร้อมใช้ */
    blockers: string[];
    /** true เมื่อติดที่ระดับระบบ ซึ่งผู้ดูแล server แก้เองไม่ได้ */
    systemLevel: boolean;
};

/**
 * ประตูชั้นเดียวที่ทุก AI endpoint ต้องผ่าน
 *
 * ## ทำไม fail closed
 *
 * FR-AI-14 บังคับให้ปิด AI ได้ทั้งระดับระบบและระดับ server และ NFR-AI-03 บังคับ
 * ให้มีงบและ rate limit ค่าเริ่มต้นของทุกตัวจึงตั้งให้ "ปิด" ไว้ก่อน
 *
 * **`0` ในช่องงบและ rate limit หมายถึงห้ามใช้ ไม่ใช่ไม่จำกัด** — เป็นจุดที่พลาดกันบ่อย
 * ถ้าตีความ 0 ว่าไม่จำกัด การลืมตั้งค่าจะกลายเป็นการเปิดใช้แบบไร้เพดานทันที
 *
 * ## ทำไมคืนรายการเหตุผล
 *
 * เพื่อให้ Dashboard บอกได้ว่าต้องไปตั้งอะไรต่อ แทนที่จะขึ้นแค่ "AI ใช้ไม่ได้"
 * แล้วปล่อยให้ผู้ดูแลไปเดาว่าติดที่ env, ที่ flag ของ server หรือที่งบ
 */
export function resolveAiAvailability(settings: GuildSettingsView): AiAvailability {
    const systemBlockers = systemAiBlockers();

    if (systemBlockers.length > 0) {
        return { available: false, blockers: systemBlockers, systemLevel: true };
    }

    const blockers: string[] = [];

    if (!settings.aiEnabled) blockers.push('ยังไม่ได้เปิด AI ให้ server นี้');

    /**
     * ไม่มี fallback ไป key ของระบบโดยเจตนา
     *
     * แต่ละ server ต้องใช้ key ของตัวเอง ค่าใช้จ่ายจึงตกที่เจ้าของ server นั้นจริง
     * ถ้ามี fallback เงียบ ๆ server ที่ลืมตั้ง key จะไปใช้โควตาของผู้ดูแลระบบ
     * โดยไม่มีใครรู้จนกว่าจะเห็นบิล
     */
    if (!settings.aiApiKeyConfigured) {
        blockers.push(`ยังไม่ได้ตั้ง API key ของ ${guildProvider(settings).label} ให้ server นี้`);
    }

    if (settings.aiAllowedModels.length === 0) {
        blockers.push('ยังไม่ได้เลือก model ที่อนุญาตให้ใช้');
    }

    if (settings.aiMonthlyRequestLimit !== null && settings.aiMonthlyRequestLimit <= 0) {
        blockers.push('เพดาน request ต่อเดือนของ server นี้เป็น 0');
    }

    return { available: blockers.length === 0, blockers, systemLevel: false };
}

/** model ที่เจ้าของระบบตรวจแล้วว่าใช้ได้ — เพดานบนของทุก guild (DEC-AI-06) */
export const modelCatalog = (): string[] => env.AI_MODEL_CATALOG;

/**
 * กรอง model ที่ guild อนุญาตให้เหลือเฉพาะตัวที่ยังอยู่ใน catalog
 *
 * จำเป็นเพราะ catalog เปลี่ยนได้หลัง guild ติ๊กเลือกไปแล้ว ถ้าเจ้าของระบบถอด
 * model ตัวหนึ่งออก guild ที่เคยติ๊กไว้ต้องหยุดใช้ทันที ไม่ใช่ใช้ต่อได้เพราะ
 * ค่าเก่าค้างอยู่ใน DB — กรองตอนอ่านจึงถูกกว่าไล่ล้างข้อมูลตอนแก้ env
 */
export function effectiveModels(settings: GuildSettingsView): string[] {
    const catalog = modelCatalog();

    // catalog ว่าง = เจ้าของระบบไม่ได้จำกัด ให้ใช้ได้ทุกตัวที่ guild ติ๊กไว้
    if (catalog.length === 0) return settings.aiAllowedModels;

    const allowed = new Set(catalog);
    return settings.aiAllowedModels.filter((model) => allowed.has(model));
}

/** ผู้ให้บริการที่ guild นี้ใช้ — กำหนดทั้ง endpoint และรูปแบบ API */
export function guildProvider(settings: GuildSettingsView): ProviderSpec {
    return resolveProvider(settings.aiProvider);
}

/** กรองรายชื่อจากผู้ให้บริการให้เหลือเฉพาะ model ที่ใช้กับงานข้อความได้ */
export function textModelsFor(settings: GuildSettingsView, models: string[]): string[] {
    const provider = guildProvider(settings);
    const catalog = modelCatalog();

    return models
        .filter((model) => isTextModel(provider, model))
        .filter((model) => catalog.length === 0 || catalog.includes(model));
}

/**
 * เลือก model ที่จะใช้จริง จากตัวที่ผู้ใช้ขอมา
 *
 * ผู้ใช้ใน Discord เลือกได้เฉพาะตัวที่ผู้ดูแล guild ติ๊กไว้ และผู้ดูแลติ๊กได้
 * เฉพาะตัวที่อยู่ใน catalog ของระบบ — ตรวจที่นี่อีกชั้นเพราะค่าที่ผู้ใช้ส่งมา
 * เป็น untrusted input เสมอ (§11)
 */
export function resolveModel(
    settings: GuildSettingsView,
    requested?: string | null,
): { model: string } | { error: string } {
    const allowed = effectiveModels(settings);

    if (allowed.length === 0) {
        return { error: 'server นี้ยังไม่มี model ที่ใช้ได้' };
    }

    if (requested) {
        if (!allowed.includes(requested)) {
            return { error: `model "${requested}" ไม่อยู่ในรายการที่ server นี้อนุญาต` };
        }
        return { model: requested };
    }

    // ค่า default อาจถูกถอดออกจาก catalog ไปแล้ว จึงต้องตรวจก่อนใช้
    const fallback =
        settings.aiDefaultModel && allowed.includes(settings.aiDefaultModel)
            ? settings.aiDefaultModel
            : allowed[0];

    return { model: fallback as string };
}

/**
 * ค่าที่ AI module ใช้ตอนเรียก OpenAI — เรียกได้เมื่อ availability ผ่านแล้วเท่านั้น
 *
 * คืน `apiKey` ที่ถอดรหัสแล้ว ห้าม log ห้ามใส่ prompt และห้ามส่งกลับไปหา client
 */
export async function requireGuildAiConfig(
    settings: GuildSettingsView,
    requestedModel?: string | null,
): Promise<{
    apiKey: string;
    baseUrl: string;
    apiStyle: ProviderSpec['apiStyle'];
    model: string;
    timeoutMs: number;
    maxRetries: number;
    maxOutputTokens: number;
}> {
    const availability = resolveAiAvailability(settings);
    if (!availability.available) {
        throw new Error(`AI ยังตั้งค่าไม่ครบ: ${availability.blockers.join(', ')}`);
    }

    const resolved = resolveModel(settings, requestedModel);
    if ('error' in resolved) throw new Error(resolved.error);

    const apiKey = await getGuildAiApiKey(settings.guildId);
    if (!apiKey) throw new Error('อ่าน API key ของ server นี้ไม่ได้');

    const provider = guildProvider(settings);

    return {
        apiKey,
        /**
         * base URL มาจากผู้ให้บริการที่ guild เลือก ไม่ใช่ env ตัวเดียวของทั้งระบบ
         *
         * `OPENAI_BASE_URL` ยังใช้ override ได้เผื่อ proxy หรือ self-host แต่ไม่ใช่
         * แหล่งความจริงหลักอีกแล้ว — เดิมที่เป็นแบบนั้นทำให้ guild ที่ใช้ผู้ให้บริการ
         * ต่างกันยิงไปที่เดียวกันหมดแล้วพังทั้งคู่
         */
        baseUrl: env.OPENAI_BASE_URL ?? provider.baseUrl,
        apiStyle: provider.apiStyle,
        model: resolved.model,
        timeoutMs: env.OPENAI_TIMEOUT_MS,
        maxRetries: env.OPENAI_MAX_RETRIES,
        maxOutputTokens: env.AI_MAX_OUTPUT_TOKENS,
    };
}

export const aiLimits = () => ({
    dailyBudgetUsd: env.AI_DAILY_BUDGET_USD,
    monthlyBudgetUsd: env.AI_MONTHLY_BUDGET_USD,
    perUserHourly: env.AI_RATE_LIMIT_PER_USER_HOURLY,
    perGuildDaily: env.AI_RATE_LIMIT_PER_GUILD_DAILY,
});
