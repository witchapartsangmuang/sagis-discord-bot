"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import type { ReactNode } from "react";
import { Card, Field, inputClass } from "@/components/ui";

export type Filters = {
    /** คำค้นเดียวที่ยิงข้ามทุก field */
    q: string;
    /** YYYY-MM-DD ตามวันของเครื่องผู้ใช้ */
    from: string;
    to: string;
    /** ตัวกรองเฉพาะหน้า เช่น action / result ของ Audit Log */
    extra: Record<string, string>;
};

/**
 * วันที่ในรูป YYYY-MM-DD **ตาม timezone ของเครื่อง** ไม่ใช่ UTC
 *
 * รับ offset เป็นวันเพื่อให้ปุ่มช่วงเวลาทุกตัวใช้ตรรกะเดียวกัน — ก่อนหน้านี้
 * ปุ่ม "Last 7 days" จัดรูปวันที่เองในตัว handler ซึ่งจะกลายเป็นโค้ดซ้ำทันที
 * ที่เพิ่มปุ่มที่สอง
 *
 * ใช้ `setDate` กับค่าติดลบได้ตรง ๆ เพราะมันปรับเดือนและปีให้เอง
 * ไม่ต้องคิดเรื่องข้ามเดือนหรือปีอธิกสุรทิน
 */
export function localDate(offsetDays = 0): string {
    const date = new Date();
    date.setDate(date.getDate() + offsetDays);

    const month = String(date.getMonth() + 1).padStart(2, "0");
    const day = String(date.getDate()).padStart(2, "0");
    return `${date.getFullYear()}-${month}-${day}`;
}

/**
 * ช่วงเวลาสำเร็จรูป — `days` คือจำนวนวันที่ย้อนหลังไปจากวันนี้
 *
 * `days: 6` = 7 วันรวมวันนี้ ตามความหมายที่คนอ่าน "Last 7 days" คาดหวัง
 */
const PRESETS: { label: string; days: number }[] = [
    { label: "Today", days: 0 },
    { label: "Last 7 days", days: 6 },
    { label: "Last 30 days", days: 29 },
];

/**
 * ตัวกรองที่อยู่ใน URL
 *
 * ## ทำไมเก็บใน URL ไม่ใช่ state เฉย ๆ
 *
 * ผู้ดูแลที่เจออะไรน่าสงสัยต้องส่งลิงก์ให้คนอื่นดูตรงจุดเดียวกันได้ และการกด
 * refresh หรือ back ต้องไม่ล้างตัวกรองที่ตั้งไว้ทั้งหมด
 *
 * ใช้ `replace` ไม่ใช่ `push` เพราะการพิมพ์คำค้นทีละตัวอักษรจะสร้างประวัติ
 * ย้อนกลับเป็นสิบรายการ แล้วปุ่ม back ของ browser จะใช้งานไม่ได้จริง
 *
 * ## วันที่เป็นวันของเครื่องผู้ใช้ ไม่ใช่ UTC
 *
 * URL เก็บเป็น `YYYY-MM-DD` ซึ่งอ่านและแชร์ได้ ส่วนตอนยิง API จะแปลงเป็นช่วง
 * เวลาจริงของวันนั้นตาม timezone ของเครื่อง — ข้อมูลใน DB เป็น UTC ถ้าส่ง
 * `YYYY-MM-DD` ไปตรง ๆ ผู้ใช้ที่ UTC+7 จะไม่เห็นเหตุการณ์ช่วงเช้าของวันตัวเอง
 */
export function useUrlFilters(extraKeys: string[] = []): {
    filters: Filters;
    setFilters: (next: Partial<Filters>) => void;
    /** query string ที่ต่อท้าย URL ของ API ได้เลย */
    apiQuery: string;
} {
    const router = useRouter();
    const pathname = usePathname();
    const params = useSearchParams();

    const today = localDate();

    const filters: Filters = {
        q: params.get("q") ?? "",
        from: params.get("from") ?? today,
        to: params.get("to") ?? today,
        extra: Object.fromEntries(extraKeys.map((key) => [key, params.get(key) ?? ""])),
    };

    /**
     * ไม่ห่อ `useCallback` โดยเจตนา
     *
     * `filters` ถูกสร้างใหม่ทุก render (มาจาก `useSearchParams`) ดังนั้น deps ของ
     * `useCallback` จะเปลี่ยนทุกครั้งอยู่ดี — เป็น memo ที่ไม่เคยได้ผลแต่หลอกให้
     * คนอ่านคิดว่าฟังก์ชันนี้คงที่ ฟังก์ชันนี้ไม่ได้ถูกส่งให้ component ที่ memo ไว้
     * จึงไม่มีอะไรต้องรักษา identity
     */
    const setFilters = (next: Partial<Filters>) => {
        const merged = { ...filters, ...next, extra: { ...filters.extra, ...next.extra } };
        const search = new URLSearchParams();

        if (merged.q.trim()) search.set("q", merged.q.trim());
        // เขียนวันที่ลง URL เสมอ เพื่อให้ลิงก์ที่แชร์ไปเห็นช่วงเดียวกันแน่นอน
        if (merged.from) search.set("from", merged.from);
        if (merged.to) search.set("to", merged.to);

        for (const [key, value] of Object.entries(merged.extra)) {
            if (value) search.set(key, value);
        }

        router.replace(`${pathname}?${search.toString()}`, { scroll: false });
    };

    /** แปลงวันของเครื่องเป็นช่วงเวลาจริง แล้วต่อเป็น query ของ API */
    const apiParams = new URLSearchParams();
    if (filters.q.trim()) apiParams.set("q", filters.q.trim());
    if (filters.from) apiParams.set("from", new Date(`${filters.from}T00:00:00`).toISOString());
    if (filters.to) apiParams.set("to", new Date(`${filters.to}T23:59:59.999`).toISOString());
    for (const [key, value] of Object.entries(filters.extra)) {
        if (value) apiParams.set(key, value);
    }

    return { filters, setFilters, apiQuery: apiParams.toString() };
}

/**
 * แถบตัวกรองที่ทั้ง Prompt History และ Audit Log ใช้ร่วมกัน
 *
 * เป็นการ์ดของตัวเองเหนือรายการ ไม่ยัดใน `actions` ของการ์ดรายการ เพราะสามช่อง
 * บวกตัวกรองเฉพาะหน้ากว้างเกินกว่าจะอยู่มุมขวาของหัวการ์ดได้
 */
export function FilterBar({
    filters,
    onChange,
    placeholder,
    children,
}: {
    filters: Filters;
    onChange: (next: Partial<Filters>) => void;
    placeholder: string;
    /** ตัวกรองเฉพาะหน้า วางต่อในกริดเดียวกันเพื่อให้แนวเดียวกันทั้งสองหน้า */
    children?: ReactNode;
}) {
    const today = localDate();

    return (
        <Card>
            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                <div className="sm:col-span-2">
                    <Field label="Search" hint="Matches every field shown in the list">
                        <input
                            value={filters.q}
                            onChange={(event) => onChange({ q: event.target.value })}
                            placeholder={placeholder}
                            className={inputClass}
                        />
                    </Field>
                </div>

                <Field label="From">
                    <input
                        type="date"
                        value={filters.from}
                        max={filters.to || undefined}
                        onChange={(event) => onChange({ from: event.target.value })}
                        className={inputClass}
                    />
                </Field>

                <Field label="To">
                    <input
                        type="date"
                        value={filters.to}
                        min={filters.from || undefined}
                        onChange={(event) => onChange({ to: event.target.value })}
                        className={inputClass}
                    />
                </Field>

                {children}
            </div>

            <div className="mt-4 flex flex-wrap items-center gap-3 text-xs">
                {PRESETS.map((preset) => {
                    const from = localDate(-preset.days);
                    /** ปุ่มที่ตรงกับช่วงที่เลือกอยู่จะสว่าง เพื่อบอกว่ากำลังดูช่วงไหน */
                    const active = filters.from === from && filters.to === today;

                    return (
                        <button
                            key={preset.label}
                            onClick={() => onChange({ from, to: today })}
                            aria-pressed={active}
                            className={`rounded-lg border px-2.5 py-1 font-medium transition ${
                                active
                                    ? "border-accent bg-accent text-on-accent"
                                    : "border-line hover:bg-line/40"
                            }`}
                        >
                            {preset.label}
                        </button>
                    );
                })}

                <span className="text-faint">Dates follow this browser&apos;s timezone</span>
            </div>
        </Card>
    );
}
