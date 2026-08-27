"use client";

import { inputClass } from "@/components/ui";
import type { TextChannelRow } from "@/lib/types";

const NONE = "";

/**
 * เลือก text channel จาก dropdown ไม่ใช่ให้พิมพ์ snowflake
 *
 * การให้กรอก id เองทำให้ผิดง่ายและตรวจไม่ได้ว่าเป็นห้องของ server นี้จริง
 * (backend ตรวจซ้ำอยู่แล้ว แต่ปล่อยให้ผู้ใช้ผิดก่อนแล้วค่อยฟ้องเป็น UX ที่แย่)
 *
 * อยู่ที่นี่เพราะทั้งหน้า Settings และหน้า AI ต้องเลือก text channel เหมือนกัน
 */
export function ChannelSelect({
    value,
    channels,
    onChange,
    emptyLabel,
}: {
    value: string | null;
    channels: TextChannelRow[];
    onChange: (value: string | null) => void;
    emptyLabel: string;
}) {
    // ห้องที่ตั้งไว้เดิมอาจถูกลบไปแล้ว ต้องยังแสดงให้เห็นว่าค่าปัจจุบันคืออะไร
    const missing = value !== null && !channels.some((channel) => channel.channelId === value);

    return (
        <select
            value={value ?? NONE}
            onChange={(event) => onChange(event.target.value === NONE ? null : event.target.value)}
            className={inputClass}
        >
            <option value={NONE}>{emptyLabel}</option>
            {missing && <option value={value}>Deleted channel ({value})</option>}
            {channels.map((channel) => (
                <option key={channel.channelId} value={channel.channelId}>
                    # {channel.name}
                </option>
            ))}
        </select>
    );
}
