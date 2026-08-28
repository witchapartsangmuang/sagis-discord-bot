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
/**
 * `layout` เลือกทรงตามที่ทางที่มันไปอยู่ ไม่ใช่ตามความชอบ
 *
 * `inline` สำหรับแถบแนวนอนที่มีที่กว้าง (หน้าเลือก server, แถบบนของจอแคบ)
 * `stacked` สำหรับก้น sidebar ที่กว้างแค่ 240px ซึ่งวางเรียงแนวนอนไม่พอ —
 * ชื่อ Discord ยาวได้ถึง 32 ตัวและเป็นภาษาไทยได้ พอมาอยู่ข้างปุ่มในพื้นที่นั้น
 * จะเบียดปุ่มจนอ่านไม่ออกทั้งคู่
 */
export function SessionMenu({
    user,
    layout = "inline",
}: {
    user?: SessionUser | null;
    layout?: "inline" | "stacked";
}) {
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

    const stacked = layout === "stacked";
    const displayName = current.globalName ?? current.username;

    return (
        <div className={stacked ? "space-y-2 text-sm" : "flex items-center gap-2 text-sm"}>
            <span className="flex min-w-0 items-center gap-2">
                {current.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={current.avatarUrl} alt="" className="size-6 shrink-0 rounded-full" />
                ) : null}

                {/*
                    ทรง stacked แสดงชื่อเสมอและตัดด้วย `truncate` — ที่ก้น sidebar
                    ชื่อคือสิ่งเดียวที่ตอบว่า "ตอนนี้เป็นใคร" จะซ่อนตามความกว้าง
                    เหมือนทรง inline ไม่ได้ ส่วน `title` ไว้ให้เห็นชื่อเต็มตอนถูกตัด
                */}
                <span
                    title={stacked ? displayName : undefined}
                    className={`min-w-0 truncate text-muted ${stacked ? "" : "hidden sm:inline"}`}
                >
                    {displayName}
                </span>
            </span>

            <button
                onClick={signOut}
                disabled={busy}
                title={failed ? "Sign-out failed — your session is still active. Try again." : undefined}
                className={`inline-flex h-7 items-center justify-center rounded-md border px-2.5 font-medium whitespace-nowrap transition focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-strong disabled:cursor-not-allowed disabled:opacity-50 ${
                    stacked ? "w-full" : ""
                } ${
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
