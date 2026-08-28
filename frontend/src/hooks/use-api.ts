"use client";

import { useCallback, useEffect, useState } from "react";
import { ApiError, apiFetch } from "@/lib/api";

export type ApiState<T> = {
    data: T | null;
    error: ApiError | null;
    loading: boolean;
    reload: () => void;
};

/**
 * fetch hook เล็ก ๆ ที่ไม่ต้องพึ่ง library เพิ่ม
 *
 * ส่ง `path = null` เพื่อหยุดยิง request ชั่วคราว เช่นตอนที่ยังไม่รู้ guildId
 */
export function useApi<T>(path: string | null): ApiState<T> {
    const [data, setData] = useState<T | null>(null);
    const [nonce, setNonce] = useState(0);
    /** ผลของคำขอที่จบแล้ว พร้อม key ของคำขอนั้น — ใช้บอกว่าเป็นผลของ path ปัจจุบันหรือของเก่า */
    const [settled, setSettled] = useState<{ key: string; error: ApiError | null } | null>(null);

    const reload = useCallback(() => setNonce((value) => value + 1), []);

    /** ตัวระบุคำขอปัจจุบัน — null = ไม่ต้องยิง */
    const key = path === null ? null : `${nonce}:${path}`;

    /**
     * ## ทำไม `loading` ไม่ใช่ state
     *
     * เดิม effect สั่ง `setLoading(true)` แล้ว `setLoading(false)` ซึ่งเป็น setState
     * แบบ synchronous ในตัว effect ทำให้เกิด render ซ้อนทุกครั้งที่ path เปลี่ยน
     * (`react-hooks/set-state-in-effect`) และมีบั๊กติดมาด้วย — ตอน path กลายเป็น
     * `null` ต้องมี `setLoading(false)` คอยล้างค่าที่ค้าง ถ้าลืมก็ค้างเป็น true
     *
     * เมื่อคำนวณจาก "คำขอปัจจุบันมีผลลัพธ์แล้วหรือยัง" ทั้งสองเรื่องหมดไปพร้อมกัน
     * — ไม่มี setState ใน effect และไม่มีสถานะที่ต้องคอยล้าง
     */
    useEffect(() => {
        if (path === null || key === null) return;

        let cancelled = false;

        apiFetch<T>(path)
            .then((result) => {
                if (cancelled) return;
                setData(result);
                setSettled({ key, error: null });
            })
            .catch((caught: unknown) => {
                if (cancelled) return;
                setSettled({
                    key,
                    error:
                        caught instanceof ApiError
                            ? caught
                            : new ApiError(0, "Cannot reach the API", caught),
                });
            });

        return () => {
            cancelled = true;
        };
    }, [path, key]);

    const current = settled?.key === key ? settled : null;

    return {
        // คง data ของคำขอก่อนหน้าไว้ระหว่างโหลดใหม่ เพื่อไม่ให้หน้าจอกระพริบเป็นค่าว่าง
        data,
        error: current?.error ?? null,
        loading: key !== null && current === null,
        reload,
    };
}
