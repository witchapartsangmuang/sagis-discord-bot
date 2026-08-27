import { prisma } from '../../database/prisma.js';
import { aiLimits } from '../config.js';

/** 1 USD = 1_000_000 micro-USD */
const MICRO_PER_USD = 1_000_000;

export type UsageWindow = {
    requests: number;
    inputTokens: number;
    outputTokens: number;
    costUsd: number;
};

export type AiUsageReport = {
    today: UsageWindow;
    month: UsageWindow;
    limits: {
        dailyBudgetUsd: number;
        monthlyBudgetUsd: number;
        perUserHourly: number;
        perGuildDaily: number;
        monthlyRequestLimit: number | null;
    };
    /** true เมื่อชนเพดานใดเพดานหนึ่งแล้ว */
    exhausted: boolean;
    /** เหตุผลที่ชนเพดาน ใช้แสดงให้ผู้ดูแลรู้ว่าติดอะไร */
    reasons: string[];
};

/**
 * NFR-AI-03 — รวมยอดใช้งานจาก `AIRequestLog` โดยตรง
 *
 * ไม่ทำตาราง counter แยก เพราะจะกลายเป็นแหล่งความจริงที่สองที่ต้องคอยให้ตรงกับ log
 * ถ้า counter เพี้ยนจะไปรู้ตอนงบบานแล้ว การรวมจาก log มี index รองรับอยู่แล้ว
 * (`guildId, createdAt`) และจำนวน request ต่อเดือนอยู่ในระดับหลักพัน ไม่ใช่ปัญหา
 *
 * นับเฉพาะ request ที่ยิงออกไปจริง — สถานะที่ถูกปฏิเสธก่อนเรียก OpenAI
 * (`RATE_LIMITED`, `BUDGET_EXCEEDED`) ไม่คิดเงินและไม่ควรกินโควตา
 */
const BILLABLE = ['SUCCESS', 'SCHEMA_REJECTED', 'UPSTREAM_ERROR', 'TIMEOUT'] as const;

async function sumWindow(guildId: string, since: Date): Promise<UsageWindow> {
    const result = await prisma.aIRequestLog.aggregate({
        where: { guildId, createdAt: { gte: since }, status: { in: [...BILLABLE] } },
        _count: { _all: true },
        _sum: { inputTokens: true, outputTokens: true, costMicroUsd: true },
    });

    return {
        requests: result._count._all,
        inputTokens: result._sum.inputTokens ?? 0,
        outputTokens: result._sum.outputTokens ?? 0,
        costUsd: (result._sum.costMicroUsd ?? 0) / MICRO_PER_USD,
    };
}

export async function getAiUsage(
    guildId: string,
    monthlyRequestLimit: number | null,
    now = new Date(),
): Promise<AiUsageReport> {
    const startOfDay = new Date(now);
    startOfDay.setUTCHours(0, 0, 0, 0);

    const startOfMonth = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1, 0, 0, 0, 0),
    );

    const [today, month] = await Promise.all([
        sumWindow(guildId, startOfDay),
        sumWindow(guildId, startOfMonth),
    ]);

    const limits = aiLimits();
    const reasons: string[] = [];

    if (today.costUsd >= limits.dailyBudgetUsd) {
        reasons.push(`ใช้งบวันนี้ครบ ${limits.dailyBudgetUsd} USD แล้ว`);
    }
    if (month.costUsd >= limits.monthlyBudgetUsd) {
        reasons.push(`ใช้งบเดือนนี้ครบ ${limits.monthlyBudgetUsd} USD แล้ว`);
    }
    if (monthlyRequestLimit !== null && month.requests >= monthlyRequestLimit) {
        reasons.push(`ใช้ครบเพดาน ${monthlyRequestLimit} request ของเดือนนี้แล้ว`);
    }
    if (today.requests >= limits.perGuildDaily) {
        reasons.push(`ใช้ครบเพดาน ${limits.perGuildDaily} request ต่อวันของ server นี้แล้ว`);
    }

    return {
        today,
        month,
        limits: { ...limits, monthlyRequestLimit },
        exhausted: reasons.length > 0,
        reasons,
    };
}

/** NFR-AI-03 — เพดานต่อผู้ใช้ต่อชั่วโมง กันคนเดียวใช้งบหมด */
export async function countUserRequestsLastHour(
    guildId: string,
    actorUserId: string,
    now = new Date(),
): Promise<number> {
    return prisma.aIRequestLog.count({
        where: {
            guildId,
            actorUserId,
            createdAt: { gte: new Date(now.getTime() - 60 * 60 * 1000) },
            status: { in: [...BILLABLE] },
        },
    });
}

/**
 * นับการค้นเว็บของทั้งระบบวันนี้ — ไม่แยกตาม guild
 *
 * โควตา Tavily เป็นก้อนเดียวของเจ้าของระบบ (ไม่ใช่ของแต่ละ guild เหมือน key
 * ของ OpenAI) เพดานจึงต้องนับรวมทุก guild ไม่งั้น guild เดียวใช้หมดได้
 */
export async function countWebSearchesToday(feature: string, now = new Date()): Promise<number> {
    const startOfDay = new Date(now);
    startOfDay.setUTCHours(0, 0, 0, 0);

    return prisma.aIRequestLog.count({
        where: { feature, createdAt: { gte: startOfDay }, status: { in: [...BILLABLE] } },
    });
}
