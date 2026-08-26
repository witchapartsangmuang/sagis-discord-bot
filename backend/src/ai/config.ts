import { env, systemAiBlockers } from '../shared/env.js';
import type { GuildSettingsView } from '../modules/settings/guild-settings-service.js';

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
  if (!settings.aiPromptChannelId) blockers.push('ยังไม่ได้เลือกห้องสำหรับถาม AI');
  if (settings.aiMonthlyRequestLimit !== null && settings.aiMonthlyRequestLimit <= 0) {
    blockers.push('เพดาน request ต่อเดือนของ server นี้เป็น 0');
  }

  return { available: blockers.length === 0, blockers, systemLevel: false };
}

/** ค่าที่ AI module ใช้ตอนเรียก OpenAI — เรียกได้เมื่อ availability ผ่านแล้วเท่านั้น */
export function requireAiConfig(): {
  apiKey: string;
  baseUrl: string | undefined;
  model: string;
  fallbackModel: string | undefined;
  timeoutMs: number;
  maxRetries: number;
  maxOutputTokens: number;
} {
  const blockers = systemAiBlockers();
  if (blockers.length > 0) {
    throw new Error(`AI ยังตั้งค่าไม่ครบ: ${blockers.join(', ')}`);
  }

  return {
    apiKey: env.OPENAI_API_KEY as string,
    baseUrl: env.OPENAI_BASE_URL,
    model: env.OPENAI_MODEL as string,
    fallbackModel: env.OPENAI_FALLBACK_MODEL,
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
