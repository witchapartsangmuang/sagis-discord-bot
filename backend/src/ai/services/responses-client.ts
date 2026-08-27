import OpenAI from 'openai';
import type { ApiStyle } from '../provider-registry.js';

export type StructuredCall = {
    apiKey: string;
    baseUrl: string | undefined;
    model: string;
    /**
     * รูปแบบ API ของผู้ให้บริการนั้น
     *
     * FR-AI-02 ระบุ Responses API แต่ **Gemini ไม่มี endpoint นั้น** (ยืนยันแล้วว่า
     * `/responses` คืน 404) การบังคับทั้งระบบจึงเท่ากับตัดผู้ให้บริการทิ้ง
     * โดยไม่จำเป็น จึงเลือกตามผู้ให้บริการ ไม่ใช่ตั้งค่าเดียวทั้งระบบ
     */
    apiStyle: ApiStyle;
    timeoutMs: number;
    maxRetries: number;
    maxOutputTokens: number;
    instruction: string;
    input: string;
    schemaName: string;
    schema: unknown;
};

export type StructuredResult =
    | {
            ok: true;
            /** ข้อความคำตอบ — reasoning ถูกตัดออกก่อนแล้ว */
            raw: string;
            inputTokens: number;
            outputTokens: number;
            incomplete: string | null;
        }
    | { ok: false; kind: 'TIMEOUT' | 'UPSTREAM_ERROR'; message: string };

function client(call: Pick<StructuredCall, 'apiKey' | 'baseUrl' | 'timeoutMs' | 'maxRetries'>) {
    return new OpenAI({
        apiKey: call.apiKey,
        baseURL: call.baseUrl,
        timeout: call.timeoutMs,
        maxRetries: call.maxRetries,
    });
}

/** Responses API — ใช้กับผู้ให้บริการที่รองรับ เช่น Groq, OpenAI */
async function callResponses(call: StructuredCall): Promise<StructuredResult> {
    const response = await client(call).responses.create({
        model: call.model,
        instructions: call.instruction,
        input: call.input,
        max_output_tokens: call.maxOutputTokens,
        /**
         * reasoning model กิน output token ไปกับการคิด ตั้ง `low` เพราะถ้าคิดยาว
         * จนชนเพดานจะได้ `status: incomplete` ที่ไม่มี output_text เลย
         */
        reasoning: { effort: 'low' },
        text: {
            format: {
                type: 'json_schema',
                name: call.schemaName,
                strict: true,
                schema: call.schema as Record<string, unknown>,
            },
        },
    });

    /**
     * ตัด reasoning ออกก่อนส่งต่อ — ห้ามแสดง Chain-of-Thought (§4.5)
     *
     * การรับเฉพาะ `type === 'message'` ทำให้ข้อห้ามนี้เห็นได้ในโค้ดตรง ๆ
     * และปลอดภัยกว่าการไล่ตัดชนิดที่ไม่ต้องการทีละอย่าง
     */
    const parts: string[] = [];

    for (const item of response.output) {
        if (item.type !== 'message') continue;

        for (const part of item.content) {
            if (part.type === 'output_text') parts.push(part.text);
        }
    }

    return {
        ok: true,
        raw: parts.join('').trim(),
        inputTokens: response.usage?.input_tokens ?? 0,
        outputTokens: response.usage?.output_tokens ?? 0,
        incomplete: response.incomplete_details?.reason ?? null,
    };
}

/** Chat Completions — ทางเดียวที่ Gemini กับ OpenRouter รองรับ */
async function callChat(call: StructuredCall): Promise<StructuredResult> {
    const completion = await client(call).chat.completions.create({
        model: call.model,
        messages: [
            { role: 'system', content: call.instruction },
            { role: 'user', content: call.input },
        ],
        max_tokens: call.maxOutputTokens,
        /**
         * คุม thinking ของโมเดลฝั่ง chat ด้วย — เทียบเท่า `reasoning.effort` ของ Responses
         *
         * Gemini เป็น thinking model และคิดยาวโดยค่าเริ่มต้น ตอนทดสอบโหมดค้นเว็บ
         * มันใช้ token หมดไปกับการคิดจนได้ `finish_reason: length` แล้วไม่มีคำตอบ
         * ซึ่งต้อง reject ทิ้งตาม AC-AI-05 — เสียโควตาเปล่าทั้งครั้ง
         *
         * ตั้ง `low` ไม่ใช่ `none` เพราะ `none` ถูกปฏิเสธ (คืน error array)
         */
        reasoning_effort: 'low',
        response_format: {
            type: 'json_schema',
            json_schema: {
                name: call.schemaName,
                strict: true,
                schema: call.schema as Record<string, unknown>,
            },
        },
    });

    const choice = completion.choices[0];

    return {
        ok: true,
        raw: (choice?.message?.content ?? '').trim(),
        inputTokens: completion.usage?.prompt_tokens ?? 0,
        outputTokens: completion.usage?.completion_tokens ?? 0,
        /** `length` = ตอบไม่จบเพราะชนเพดาน เทียบเท่า incomplete_details ของอีกฝั่ง */
        incomplete: choice?.finish_reason === 'length' ? 'max_output_tokens' : null,
    };
}

/**
 * FR-AI-02 — เรียกผ่าน official Node SDK
 *
 * `baseURL` ทำให้ยิงไปผู้ให้บริการที่ compatible ได้โดยใช้ SDK ตัวเดียว
 * ส่วน `apiStyle` เลือก endpoint ตามที่ผู้ให้บริการนั้นรองรับจริง
 */
export async function callStructured(call: StructuredCall): Promise<StructuredResult> {
    try {
        return call.apiStyle === 'chat' ? await callChat(call) : await callResponses(call);
    } catch (error) {
        // AC-AI-01 — ความล้มเหลวของ AI ต้องไม่ throw ออกไปทำให้ส่วนอื่นพัง
        if (error instanceof OpenAI.APIConnectionTimeoutError) {
            return { ok: false, kind: 'TIMEOUT', message: 'เรียก AI ไม่ทันเวลา' };
        }

        const message =
            error instanceof OpenAI.APIError
                ? `${String(error.status ?? '')} ${error.message}`.trim()
                : error instanceof Error
                    ? error.message
                    : 'unknown upstream error';

        return { ok: false, kind: 'UPSTREAM_ERROR', message };
    }
}

/**
 * ดึงรายชื่อ model จากผู้ให้บริการโดยตรง
 *
 * ## ทำไมไม่ใช้ catalog ที่เขียนไว้ใน env
 *
 * catalog ในไฟล์ค้างเก่าได้ และค้างจริง — `AI_MODEL_CATALOG` ถูกตั้งเป็น model
 * ของ Groq ไว้ พอเปลี่ยนไป Gemini รายชื่อก็ผิดทั้งชุด ที่แย่กว่านั้นคือ Gemini
 * list `gemini-2.5-flash` ออกมาแต่ปฏิเสธเมื่อเรียกด้วย key ใหม่ ("no longer
 * available to new users") ซึ่งเขียนดักไว้ล่วงหน้าในไฟล์ไม่ได้เลย
 *
 * ถามผู้ให้บริการทุกครั้งจึงได้ความจริงของวันนั้น
 */
export async function listProviderModels(input: {
    apiKey: string;
    baseUrl: string;
    timeoutMs: number;
}): Promise<{ ok: true; models: string[] } | { ok: false; message: string }> {
    try {
        const page = await client({ ...input, maxRetries: 0 }).models.list();

        // Gemini คืน id เป็น `models/gemini-3.6-flash` — ตัด prefix ให้เทียบง่าย
        const models = page.data.map((model) => model.id.replace(/^models\//, ''));

        return { ok: true, models: [...new Set(models)].sort() };
    } catch (error) {
        const message =
            error instanceof OpenAI.APIError
                ? `${String(error.status ?? '')} ${error.message}`.trim()
                : error instanceof Error
                    ? error.message
                    : 'unknown error';

        return { ok: false, message };
    }
}
