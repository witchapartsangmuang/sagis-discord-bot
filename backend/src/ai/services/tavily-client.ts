import { env } from '../../shared/env.js';

/**
 * หลักฐานจากเว็บหนึ่งชิ้น
 *
 * `id` สั้นโดยเจตนา (`w1`, `w2`) เพราะโมเดลต้องอ้างมันกลับมาใน `citedWebIds`
 * ถ้าให้อ้างเป็น URL เต็ม จะกิน output token ไปกับการพิมพ์ URL ซ้ำ และพิมพ์ผิด
 * ได้ง่ายจนตรวจว่า "อ้างของจริงไหม" ไม่ได้ — id สั้นเทียบกันแบบ exact ได้เลย
 */
export type WebEvidence = {
    id: string;
    title: string;
    url: string;
    excerpt: string;
};

export type SearchOutcome =
    | { ok: true; evidence: WebEvidence[] }
    | { ok: false; kind: 'TIMEOUT' | 'UPSTREAM_ERROR'; message: string };

type TavilyResponse = {
    results?: { url?: string; title?: string; content?: string }[];
};

/**
 * ดึงผลค้นหาเอง แทนที่จะให้โมเดลค้นให้
 *
 * ## ทำไมต้องดึงเอง
 *
 * ตอนแรกใช้ `groq/compound-mini` ที่ค้นเว็บได้ในตัว แต่ `search_settings` ของมัน
 * รองรับแค่ `include_domains` / `exclude_domains` / `country` — **ไม่มีตัวคุมจำนวน
 * ผลหรือความยาวเนื้อหา** ผลคือคำถามที่ผลค้นหายาวจะทำให้ request ชนเพดานขนาดของ
 * free tier แล้วได้ `413 Request Entity Too Large` ซึ่งแก้จากฝั่งเราไม่ได้เลย
 *
 * พอดึงเอง เราคุมได้ทั้งจำนวนผลและความยาวของแต่ละชิ้น จึงไม่ชนเพดาน และได้
 * structured output กับการตรวจการอ้างอิงกลับมาด้วย เพราะส่งเข้า model ปกติได้
 *
 * (Groq ก็ใช้ Tavily เป็นเครื่องยนต์ค้นหาอยู่ข้างในเหมือนกัน — เราแค่เข้าถึงตรง)
 */
export async function searchTavily(input: {
    query: string;
    maxResults: number;
    excerptChars: number;
    timeoutMs: number;
}): Promise<SearchOutcome> {
    const apiKey = env.TAVILY_API_KEY;

    if (!apiKey) {
        return { ok: false, kind: 'UPSTREAM_ERROR', message: 'ยังไม่ได้ตั้ง TAVILY_API_KEY' };
    }

    try {
        const response = await fetch('https://api.tavily.com/search', {
            method: 'POST',
            headers: {
                authorization: `Bearer ${apiKey}`,
                'content-type': 'application/json',
            },
            body: JSON.stringify({
                query: input.query,
                max_results: input.maxResults,
                /**
                 * `basic` ไม่ใช่ `advanced` — advanced กิน credit มากกว่าและคืนเนื้อหา
                 * ยาวกว่า ซึ่งเราต้องตัดทิ้งอยู่แล้วเพื่อคุมงบ token
                 */
                search_depth: 'basic',
            }),
            signal: AbortSignal.timeout(input.timeoutMs),
        });

        if (!response.ok) {
            return {
                ok: false,
                kind: 'UPSTREAM_ERROR',
                message: `tavily ${response.status}`,
            };
        }

        const payload = (await response.json()) as TavilyResponse;

        const evidence: WebEvidence[] = [];
        const seen = new Set<string>();

        for (const result of payload.results ?? []) {
            if (!result.url || seen.has(result.url)) continue;
            seen.add(result.url);

            evidence.push({
                id: `w${evidence.length + 1}`,
                title: (result.title ?? result.url).slice(0, 120),
                url: result.url,
                /**
                 * ตัดความยาวที่นี่คือหัวใจของทั้งเรื่อง
                 *
                 * Tavily คืน `content` ที่ยาวหลายพันตัวอักษรได้ (หน้า Wikipedia คืนมา
                 * เกือบทั้งหน้า) ถ้าส่งดิบ ๆ ไปจะชนเพดาน TPM ทันทีเหมือนตอนใช้ compound
                 */
                excerpt: (result.content ?? '').replace(/\s+/g, ' ').trim().slice(0, input.excerptChars),
            });
        }

        return { ok: true, evidence };
    } catch (error) {
        // AC-AI-01 — ความล้มเหลวของการค้นหาต้องไม่ throw ออกไปทำให้ส่วนอื่นพัง
        if (error instanceof Error && error.name === 'TimeoutError') {
            return { ok: false, kind: 'TIMEOUT', message: 'ค้นเว็บไม่ทันเวลา' };
        }

        return {
            ok: false,
            kind: 'UPSTREAM_ERROR',
            message: error instanceof Error ? error.message : 'unknown search error',
        };
    }
}
