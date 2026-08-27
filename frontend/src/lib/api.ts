export const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://localhost:3001";

export class ApiError extends Error {
    constructor(
        readonly status: number,
        message: string,
        readonly detail?: unknown,
    ) {
        super(message);
        this.name = "ApiError";
    }
}

/**
 * ทุก request ต้องส่ง cookie ไปด้วย เพราะ session อยู่ใน httpOnly cookie
 * ที่ backend ตั้งไว้ ไม่ได้เก็บ token ใน localStorage
 *
 * `credentials: "include"` จำเป็นเพราะ Dashboard กับ API อยู่คนละ origin
 */
export async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
    const headers = new Headers(init?.headers);

    /**
     * ใส่ `Content-Type: application/json` เฉพาะเมื่อมี body จริง
     *
     * Fastify ปฏิเสธ request ที่ประกาศ content-type เป็น json แต่ body ว่าง
     * ด้วย `FST_ERR_CTP_EMPTY_JSON_BODY` — เกิดกับทุก DELETE และ POST ที่ไม่ส่ง body
     * เช่น ลบรายการยกเว้น และปุ่มออกจากระบบ
     */
    if (init?.body !== undefined && init.body !== null && !headers.has("Content-Type")) {
        headers.set("Content-Type", "application/json");
    }

    const response = await fetch(`${API_BASE}${path}`, {
        ...init,
        credentials: "include",
        headers,
    });

    if (response.status === 204) return undefined as T;

    const payload: unknown = await response.json().catch(() => null);

    if (!response.ok) {
        const body = payload as { message?: string; error?: string } | null;
        throw new ApiError(
            response.status,
            body?.message ?? body?.error ?? `Request failed (${response.status})`,
            payload,
        );
    }

    return payload as T;
}

export const discordLoginUrl = `${API_BASE}/api/auth/discord/login`;

export function logout(): Promise<void> {
    return apiFetch("/api/auth/logout", { method: "POST" });
}

export function guildIconUrl(guildId: string, icon: string | null): string | null {
    return icon ? `https://cdn.discordapp.com/icons/${guildId}/${icon}.png?size=64` : null;
}
