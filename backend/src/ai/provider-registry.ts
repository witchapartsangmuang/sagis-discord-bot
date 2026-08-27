/**
 * ผู้ให้บริการโมเดลที่ระบบรู้จัก
 *
 * ## ทำไมต้องมีทะเบียนนี้
 *
 * เดิม base URL อยู่ใน env ตัวเดียว (`OPENAI_BASE_URL`) แต่ API key อยู่ระดับ guild
 * ทำให้เกิดสภาพที่ผู้ดูแลเห็นแค่ช่องใส่ key แต่มองไม่เห็นว่ามันจะถูกยิงไปที่ไหน —
 * เป็นต้นเหตุที่ key ของบริการอื่นถูกบันทึกเข้าไปได้และไม่มีใครรู้จนกว่าจะ 401
 *
 * ทะเบียนนี้ผูก base URL, รูปแบบ API และรูปแบบ key ไว้ด้วยกัน แล้วให้ guild
 * เลือกเป็นชื่อผู้ให้บริการชื่อเดียว ที่เหลือระบบเติมให้เอง
 *
 * ## `apiStyle` ไม่ใช่รายละเอียดที่มองข้ามได้
 *
 * FR-AI-02 ระบุให้ใช้ Responses API แต่ **Gemini ไม่มี endpoint นั้นเลย** (404)
 * รองรับแค่ `/chat/completions` การบังคับ Responses API ทั้งระบบจึงเท่ากับตัด
 * Gemini ทิ้ง ต้องเลือกตามผู้ให้บริการ ไม่ใช่ตั้งค่าเดียวทั้งระบบ
 */

export type ApiStyle = 'responses' | 'chat';

export type ProviderSpec = {
    id: string;
    label: string;
    baseUrl: string;
    apiStyle: ApiStyle;
    /** prefix ของ key ที่ผู้ให้บริการนี้ออกให้ — ว่าง = ไม่มีรูปแบบเฉพาะตัว */
    keyPrefixes: string[];
    /** ตัวอย่างที่แสดงในช่องกรอกของ Dashboard */
    keyHint: string;
    /** คำที่ใช้กรองรายชื่อ model ให้เหลือเฉพาะตัวที่ใช้กับงานข้อความได้ */
    excludeModelPatterns: string[];
    docsUrl: string;
};

/** ประกาศเป็น tuple ที่มีสมาชิกแน่นอนหนึ่งตัว เพื่อให้ fallback ไม่เป็น undefined */
export const PROVIDERS: [ProviderSpec, ...ProviderSpec[]] = [
    {
        id: 'groq',
        label: 'Groq',
        baseUrl: 'https://api.groq.com/openai/v1',
        apiStyle: 'responses',
        keyPrefixes: ['gsk_'],
        keyHint: 'gsk_…',
        excludeModelPatterns: ['whisper', 'tts', 'orpheus', 'guard', 'safeguard'],
        docsUrl: 'https://console.groq.com/keys',
    },
    {
        id: 'gemini',
        label: 'Google Gemini',
        baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
        /** ไม่มี /responses — ยืนยันแล้วว่าคืน 404 */
        apiStyle: 'chat',
        keyPrefixes: ['AIza', 'AQ.'],
        keyHint: 'AIza… หรือ AQ.…',
        excludeModelPatterns: [
            'embedding',
            'tts',
            'image',
            'transcribe',
            'computer-use',
            'deep-research',
            'antigravity',
            'veo',
            'imagen',
        ],
        docsUrl: 'https://aistudio.google.com/apikey',
    },
    {
        id: 'openai',
        label: 'OpenAI',
        baseUrl: 'https://api.openai.com/v1',
        apiStyle: 'responses',
        keyPrefixes: ['sk-proj-', 'sk-svcacct-', 'sk-admin-', 'sk-'],
        keyHint: 'sk-proj-…',
        excludeModelPatterns: ['whisper', 'tts', 'dall-e', 'embedding', 'moderation', 'audio'],
        docsUrl: 'https://platform.openai.com/api-keys',
    },
    {
        id: 'openrouter',
        label: 'OpenRouter',
        baseUrl: 'https://openrouter.ai/api/v1',
        apiStyle: 'chat',
        keyPrefixes: ['sk-or-v1-'],
        keyHint: 'sk-or-v1-…',
        excludeModelPatterns: ['whisper', 'tts', 'embedding'],
        docsUrl: 'https://openrouter.ai/keys',
    },
    {
        id: 'cerebras',
        label: 'Cerebras',
        baseUrl: 'https://api.cerebras.ai/v1',
        apiStyle: 'chat',
        keyPrefixes: ['csk-'],
        keyHint: 'csk-…',
        excludeModelPatterns: ['whisper', 'tts', 'embedding'],
        docsUrl: 'https://cloud.cerebras.ai',
    },
];

export const DEFAULT_PROVIDER_ID = 'gemini';

export function findProvider(id: string | null | undefined): ProviderSpec | null {
    if (!id) return null;
    return PROVIDERS.find((provider) => provider.id === id) ?? null;
}

/** ใช้เมื่อ guild ยังไม่ได้เลือก — ไม่ throw เพื่อให้ rule engine ไม่พังตาม (FR-AI-05) */
export function resolveProvider(id: string | null | undefined): ProviderSpec {
    return findProvider(id) ?? findProvider(DEFAULT_PROVIDER_ID) ?? PROVIDERS[0];
}

/**
 * เดาผู้ให้บริการจากรูปแบบ key
 *
 * เรียงเทียบจาก prefix ยาวไปสั้น เพราะ prefix ซ้อนกันเอง — `sk-or-v1-` และ
 * `sk-proj-` ล้วนขึ้นต้นด้วย `sk-` ถ้าเทียบไม่เรียง key ของ OpenRouter
 * จะถูกอ่านเป็นของ OpenAI ตามตัวที่เจอก่อน
 */
export function providerOfKey(apiKey: string): ProviderSpec | null {
    const candidates = PROVIDERS.flatMap((provider) =>
        provider.keyPrefixes.map((prefix) => ({ provider, prefix })),
    ).sort((left, right) => right.prefix.length - left.prefix.length);

    return candidates.find((entry) => apiKey.startsWith(entry.prefix))?.provider ?? null;
}

/**
 * key ของบริการที่ไม่ใช่ผู้ให้บริการโมเดลเลย
 *
 * แยกจาก `providerOfKey` เพราะเป็นความผิดพลาดคนละแบบ — ไม่ใช่ "เลือกเจ้าผิด"
 * แต่เป็น "เอา key ของเครื่องมืออื่นมาใส่" ซึ่งเกิดขึ้นจริงกับ key ของ Tavily
 */
const NON_MODEL_SERVICES: { prefix: string; service: string }[] = [
    { prefix: 'tvly-', service: 'Tavily (search API)' },
    { prefix: 'hf_', service: 'Hugging Face (token ไม่ใช่ inference key)' },
    { prefix: 'r8_', service: 'Replicate' },
    { prefix: 'sk-ant-', service: 'Anthropic (ยังไม่รองรับในระบบนี้)' },
];

export function nonModelService(apiKey: string): string | null {
    return NON_MODEL_SERVICES.find((entry) => apiKey.startsWith(entry.prefix))?.service ?? null;
}

/** กรองรายชื่อ model จากผู้ให้บริการให้เหลือเฉพาะตัวที่ใช้กับงานข้อความได้ */
export function isTextModel(provider: ProviderSpec, modelId: string): boolean {
    const lowered = modelId.toLowerCase();
    return !provider.excludeModelPatterns.some((pattern) => lowered.includes(pattern));
}
