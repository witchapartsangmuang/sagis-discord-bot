"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useApi } from "@/hooks/use-api";
import { logout } from "@/lib/api";
import type { SessionUser } from "@/lib/types";

/**
 * แสดงว่า login อยู่ในชื่อใคร พร้อมปุ่มออกจากระบบ
 *
 * ต้องอยู่ทุกหน้าที่ต้อง login เพราะผู้ดูแลอยู่ในหน้า Dashboard ของ server
 * เกือบทั้งเวลา ถ้าปุ่มอยู่แค่หน้าเลือก server จะต้องออกไปหน้าอื่นก่อนจึงจะ logout ได้
 *
 * รับ `user` เข้ามาได้เมื่อหน้านั้นดึงข้อมูล session ไปแล้ว เพื่อไม่ยิง
 * `/api/auth/me` ซ้ำสองครั้งในหน้าเดียว
 */
export function SessionMenu({ user }: { user?: SessionUser | null }) {
    const router = useRouter();
    const fetched = useApi<SessionUser>(user === undefined ? "/api/auth/me" : null);
    const [busy, setBusy] = useState(false);
    const [failed, setFailed] = useState(false);

    const current = user ?? fetched.data;
    if (!current) return null;

    const signOut = () => {
        setBusy(true);
        setFailed(false);

        /**
         * ห้ามกลืน error ของ logout
         *
         * cookie เป็น httpOnly ฝั่ง browser ลบเองไม่ได้ ถ้า request ล้มแล้วเรายังพา
         * ไปหน้า login ผู้ใช้จะเห็นว่า "ออกแล้ว" ทั้งที่ session ยังใช้งานได้อยู่จริง
         * ซึ่งอันตรายบนเครื่องที่ใช้ร่วมกัน — เดิมโค้ดนี้ `.catch(() => undefined)`
         * แล้วบั๊กที่ทำให้ logout ล้มทุกครั้งจึงถูกซ่อนไว้โดยไม่มีใครเห็น
         */
        void logout()
            .then(() => router.replace("/login"))
            .catch(() => {
                setFailed(true);
                setBusy(false);
            });
    };

    return (
        <div className="flex items-center gap-2 text-sm">
            {current.avatarUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={current.avatarUrl} alt="" className="size-6 rounded-full" />
            ) : null}

            <span className="hidden text-muted sm:inline">
                {current.globalName ?? current.username}
            </span>

            <button
                onClick={signOut}
                disabled={busy}
                title={failed ? "Sign-out failed — your session is still active. Try again." : undefined}
                className={`rounded-lg border px-2.5 py-1 font-medium transition disabled:opacity-50 ${
                    failed
                        ? "border-danger/50 text-danger hover:bg-danger/10"
                        : "border-line hover:bg-line/40"
                }`}
            >
                {busy ? "Signing out…" : failed ? "Try again" : "Sign out"}
            </button>
        </div>
    );
}
