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
    const [error, setError] = useState<ApiError | null>(null);
    const [loading, setLoading] = useState(path !== null);
    const [nonce, setNonce] = useState(0);

    const reload = useCallback(() => setNonce((value) => value + 1), []);

    useEffect(() => {
        if (path === null) {
            setLoading(false);
            return;
        }

        let cancelled = false;
        setLoading(true);
        setError(null);

        apiFetch<T>(path)
            .then((result) => {
                if (!cancelled) setData(result);
            })
            .catch((caught: unknown) => {
                if (cancelled) return;
                setError(
                    caught instanceof ApiError ? caught : new ApiError(0, "Cannot reach the API", caught),
                );
            })
            .finally(() => {
                if (!cancelled) setLoading(false);
            });

        return () => {
            cancelled = true;
        };
    }, [path, nonce]);

    return { data, error, loading, reload };
}
