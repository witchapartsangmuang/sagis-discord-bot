"use client";

import type { UserDisplay } from "@/lib/types";

/**
 * แสดงผู้ใช้เป็น `ชื่อ (id)`
 *
 * ## ทำไมต้องมี id ต่อท้าย ไม่ใช่ชื่อเดียว
 *
 * ชื่อใน Discord ซ้ำกันได้และเปลี่ยนได้ตลอด ผู้ดูแลที่ต้องไปตามเรื่องต่อ (ค้นใน
 * Audit Log, ใช้กับคำสั่ง `/voice-status`, แจ้ง Discord) ต้องได้ snowflake จริง
 * การมีทั้งสองอย่างจึงอ่านออกและยังใช้อ้างอิงได้ในบรรทัดเดียว
 *
 * ## ทำไมเป็น component กลาง
 *
 * มีสามหน้าที่ต้องแสดงผู้ใช้ (Suspended, Appeals, Prompt History) ถ้าแต่ละหน้า
 * ประกอบสตริงเอง รูปแบบจะเริ่มไม่ตรงกันทีละน้อยจนผู้ดูแลสับสน
 */
export function UserLabel({
    user,
    /** ใช้เมื่อ backend แปลงชื่อไม่ได้ — เช่น actor ที่มาจาก script ไม่ใช่ผู้ใช้จริง */
    fallbackId,
    avatar = false,
}: {
    user: UserDisplay | null;
    fallbackId: string;
    avatar?: boolean;
}) {
    if (!user) {
        return <span className="font-mono text-xs text-faint">{fallbackId}</span>;
    }

    return (
        <span className="inline-flex min-w-0 items-center gap-2">
            {avatar &&
                (user.avatarUrl ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={user.avatarUrl} alt="" className="size-6 shrink-0 rounded-full" />
                ) : (
                    <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-line text-[10px] font-semibold">
                        {user.displayName.slice(0, 2)}
                    </span>
                ))}

            <span className="min-w-0 truncate font-medium">{user.displayName}</span>
            <span className="shrink-0 font-mono text-xs text-faint">({user.id})</span>

            {/* ประวัติยังอยู่แม้คนออกจาก server ไปแล้ว ต้องบอกให้เห็น */}
            {!user.inGuild && (
                <span className="shrink-0 text-xs text-faint">left server</span>
            )}
        </span>
    );
}
