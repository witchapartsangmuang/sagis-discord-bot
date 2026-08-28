"use client";

import type { ReactNode } from "react";

/*
    ## สเกลของ control ทั้งแดชบอร์ด

    ทุก control ในไฟล์นี้ล็อกความสูงด้วย `h-*` ไม่ใช่ `py-*` เพราะ padding แนวตั้ง
    ทำให้ความสูงเปลี่ยนตามฟอนต์และเส้นขอบ ปุ่มที่มีขอบจะสูงกว่าปุ่มที่ไม่มีอยู่ 2px
    ทันที (ซึ่งเป็นอาการเดิมของหน้านี้ — primary 32px แต่ secondary 34px)

    sm 28px · md 32px · lg 40px — ตรงกับสเกลของ Primer และ Radix Themes
    ช่องกรอกใช้ความสูงเดียวกับปุ่ม แต่ padding แนวนอนน้อยกว่า 2px เพราะข้อความ
    ในปุ่มอยู่กึ่งกลางส่วนในช่องกรอกชิดซ้าย ให้เท่ากันเป๊ะแล้วช่องกรอกจะดูอ้วนกว่า
*/

/*
    โฟกัสใช้ `outline` ไม่ใช่ `ring` + `ring-offset`

    ring-offset ต้องระบายสีช่องว่างด้วยสีพื้นที่กำหนดไว้ล่วงหน้า ซึ่งเดาไม่ได้ว่า
    ปุ่มจะไปวางบน canvas หรือบน surface ของการ์ด ส่วน outline-offset ปล่อยให้
    ช่องว่างโปร่งจริง จึงถูกต้องบนพื้นทุกแบบโดยไม่ต้องส่ง prop บอก
*/
const FOCUS =
    "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-strong";

export function Card({
    title,
    description,
    actions,
    children,
}: {
    title?: string;
    description?: string;
    actions?: ReactNode;
    children: ReactNode;
}) {
    return (
        <section className="rounded-xl border border-line bg-surface p-5">
            {(title || actions) && (
                <header className="mb-4 flex items-start justify-between gap-4">
                    <div>
                        {title && <h2 className="text-base font-semibold">{title}</h2>}
                        {description && (
                            <p className="mt-1 text-sm text-muted">{description}</p>
                        )}
                    </div>
                    {actions}
                </header>
            )}
            {children}
        </section>
    );
}

type ButtonSize = "sm" | "md" | "lg";
type ButtonVariant = "primary" | "secondary" | "ghost" | "danger" | "danger-ghost";

/**
 * คลาสของปุ่ม แยกออกมาจาก `<Button>` เพื่อให้ `<Link>` ใช้ชุดเดียวกันได้
 *
 * `<Button>` เรนเดอร์ `<button>` ซึ่งพาไปหน้าอื่นเองไม่ได้ ส่วนการห่อ `<Link>`
 * ด้วย `<Button>` ก็ได้ปุ่มซ้อนลิงก์ที่ screen reader อ่านเป็นสองอย่าง — ลิงก์ที่
 * หน้าตาเหมือนปุ่มจึงต้องหยิบคลาสไปใช้ตรง ๆ ไม่ใช่ประกอบขึ้นใหม่ทีละหน้า
 */
export function buttonClass({
    size = "md",
    variant = "primary",
    icon = false,
}: {
    size?: ButtonSize;
    variant?: ButtonVariant;
    icon?: boolean;
} = {}): string {
    const sizes: Record<ButtonSize, string> = icon
        ? { sm: "size-7", md: "size-8", lg: "size-10" }
        : {
              sm: "h-7 gap-1.5 px-2.5 text-[13px]",
              md: "h-8 px-3 text-sm",
              lg: "h-10 px-4 text-[15px]",
          };

    /*
        ทุก variant ประกาศสีขอบของตัวเอง รวมถึงตัวที่ "ไม่มีขอบ" ที่ใช้ transparent
        ความหนาขอบจึงเท่ากันหมด 1px และปุ่มทุกแบบสูงเท่ากันโดยไม่ต้องชดเชย padding
    */
    const variants: Record<ButtonVariant, string> = {
        primary: "border-transparent bg-accent text-on-accent hover:bg-accent-strong",
        secondary: "border-line hover:bg-line/40",
        ghost: "border-transparent text-muted hover:bg-line/40 hover:text-ink",
        danger: "border-transparent bg-danger text-canvas hover:bg-danger-strong",
        "danger-ghost": "border-transparent text-danger hover:bg-danger/10",
    };

    return `inline-flex shrink-0 items-center justify-center gap-2 rounded-md border font-medium whitespace-nowrap transition ${FOCUS} disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0 ${sizes[size]} ${variants[variant]}`;
}

/**
 * ปุ่มเดียวของทั้งแดชบอร์ด
 *
 * `icon` = ปุ่มที่มีแต่สัญลักษณ์ ไม่มีข้อความ จะกลายเป็นสี่เหลี่ยมจัตุรัสเท่าความสูง
 * ของขนาดนั้น และต้องส่ง `ariaLabel` มาด้วยเสมอ เพราะไม่มีข้อความให้ screen reader อ่าน
 *
 * `loading` ล็อกปุ่มไว้พร้อมแสดงวงหมุน โดยยังคงข้อความเดิมไว้ ความกว้างปุ่มจึงไม่
 * กระโดดระหว่างทำงาน — เดิมแต่ละหน้าสลับข้อความเป็น "Saving…" เองซึ่งเขียนไม่เหมือนกัน
 */
export function Button({
    children,
    onClick,
    type = "button",
    variant = "primary",
    size = "md",
    icon = false,
    disabled,
    loading = false,
    title,
    ariaLabel,
}: {
    children: ReactNode;
    onClick?: () => void;
    type?: "button" | "submit";
    variant?: ButtonVariant;
    size?: ButtonSize;
    /** ปุ่มสัญลักษณ์ล้วน — บังคับให้มี `ariaLabel` */
    icon?: boolean;
    disabled?: boolean;
    loading?: boolean;
    title?: string;
    ariaLabel?: string;
}) {
    return (
        <button
            type={type}
            onClick={onClick}
            disabled={disabled || loading}
            aria-busy={loading || undefined}
            aria-label={ariaLabel}
            title={title}
            className={buttonClass({ size, variant, icon })}
        >
            {loading && (
                <span
                    aria-hidden
                    className="size-3.5 shrink-0 animate-spin rounded-full border-2 border-current border-r-transparent motion-reduce:animate-none"
                />
            )}
            {children}
        </button>
    );
}

/**
 * ปุ่มตัวกรองแบบกลุ่ม — ใช้ที่ Appeals, Suspended, Commands และแถบช่วงวันที่
 *
 * เดิมทั้งสี่ที่คัดลอกคลาสชุดเดียวกันไว้เอง และตัวที่ถูกเลือก (ไม่มีขอบ) เตี้ยกว่า
 * ตัวที่ไม่ถูกเลือก (มีขอบ) อยู่ 2px ทำให้แถวปุ่มขยับตอนสลับตัวเลือก
 */
export function Chip({
    children,
    active,
    onClick,
}: {
    children: ReactNode;
    active: boolean;
    onClick: () => void;
}) {
    return (
        <button
            type="button"
            onClick={onClick}
            aria-pressed={active}
            className={`inline-flex h-7 shrink-0 items-center rounded-md border px-2.5 text-xs font-medium whitespace-nowrap transition ${FOCUS} ${
                active
                    ? "border-accent bg-accent text-on-accent"
                    : "border-line hover:bg-line/40"
            }`}
        >
            {children}
        </button>
    );
}

export function Badge({
    children,
    tone = "neutral",
}: {
    children: ReactNode;
    tone?: "neutral" | "success" | "warning" | "danger" | "info";
}) {
    const styles = {
        neutral: "bg-line text-ink",
        success: "bg-success/15 text-success",
        warning: "bg-warning/15 text-warning",
        danger: "bg-danger/15 text-danger",
        info: "bg-info/15 text-info",
    }[tone];

    // min-h แทน h เพราะป้ายอย่าง "Missing permission: …" ยาวพอจะขึ้นบรรทัดที่สอง
    return (
        <span
            className={`inline-flex min-h-5 items-center rounded-md px-2 py-0.5 text-xs font-medium ${styles}`}
        >
            {children}
        </span>
    );
}

export function Spinner({ label = "Loading" }: { label?: string }) {
    return (
        <p className="py-8 text-center text-sm text-muted" role="status">
            {label}…
        </p>
    );
}

export function ErrorBox({ message, hint }: { message: string; hint?: string }) {
    return (
        <div
            role="alert"
            className="rounded-lg border border-danger/30 bg-danger/10 p-4 text-sm text-danger"
        >
            <p className="font-medium">{message}</p>
            {hint && <p className="mt-1 opacity-80">{hint}</p>}
        </div>
    );
}

export function Empty({ children }: { children: ReactNode }) {
    return (
        <p className="py-8 text-center text-sm text-muted">{children}</p>
    );
}

/**
 * ป้ายกำกับ + control + คำอธิบาย
 *
 * ระยะห่างเป็นหน้าที่ของ `Field` ไม่ใช่ของ `inputClass` — เดิม `inputClass` แบก
 * `mt-1` ติดตัวไปทุกที่ ทำให้ช่องกรอกที่อยู่นอกฟอร์ม (เช่นในหัวการ์ด) ต้องเขียน
 * `mt-0` ทับ ซึ่งเป็นการหวังพึ่งลำดับของ utility ที่ Tailwind ไม่ได้รับประกัน
 */
export function Field({
    label,
    hint,
    children,
}: {
    label: string;
    hint?: string;
    children: ReactNode;
}) {
    return (
        <label className="grid gap-1">
            <span className="text-sm font-medium">{label}</span>
            {children}
            {hint && <span className="text-xs text-muted">{hint}</span>}
        </label>
    );
}

/** ใช้กับทั้ง `<input>` และ `<select>` — สูง 32px เท่าปุ่มขนาด md */
export const inputClass =
    `h-8 w-full rounded-md border border-line bg-canvas px-2.5 text-sm text-ink transition placeholder:text-faint ${FOCUS} disabled:cursor-not-allowed disabled:opacity-50`;

/*
    Toggle switch — ใช้แทน <input type="checkbox"> ทุกที่ในแดชบอร์ด

    ทั้งแถว (สวิตช์ + ข้อความ) เป็น <button role="switch"> ตัวเดียว ผู้ใช้จึงกดที่
    label ก็ได้ และ screen reader อ่านสถานะจาก aria-checked โดยไม่ต้องพึ่ง <label>
    ปุ่มจับ (knob) ใช้ on-accent ตอนเปิดและ faint ตอนปิด เพื่อให้คอนทราสต์พอ
    ทั้งโหมดสว่างและมืด — canvas จะกลืนกับ accent ในโหมดสว่าง
*/
export function Toggle({
    checked,
    onChange,
    label,
    hint,
    disabled,
    size = "md",
}: {
    checked: boolean;
    onChange: (checked: boolean) => void;
    label?: ReactNode;
    hint?: string;
    disabled?: boolean;
    size?: "sm" | "md";
}) {
    const dims = {
        sm: { track: "h-4 w-7", knob: "size-3", offset: "translate-x-2.5" },
        md: { track: "h-5 w-9", knob: "size-4", offset: "translate-x-3.5" },
    }[size];

    return (
        <button
            type="button"
            role="switch"
            aria-checked={checked}
            disabled={disabled}
            onClick={() => onChange(!checked)}
            className="group flex items-start gap-2.5 text-left disabled:cursor-not-allowed disabled:opacity-50"
        >
            <span
                aria-hidden
                className={`mt-0.5 inline-flex shrink-0 items-center rounded-full border px-0.5 transition group-focus-visible:outline-2 group-focus-visible:outline-offset-2 group-focus-visible:outline-accent-strong ${dims.track} ${
                    checked
                        ? "border-accent-strong bg-accent"
                        : "border-line bg-line group-enabled:group-hover:border-accent"
                }`}
            >
                <span
                    className={`rounded-full transition-transform ${dims.knob} ${
                        checked ? `bg-on-accent ${dims.offset}` : "bg-faint"
                    }`}
                />
            </span>
            {label && (
                <span className="text-sm">
                    {label}
                    {hint && <span className="mt-0.5 block text-xs text-muted">{hint}</span>}
                </span>
            )}
        </button>
    );
}
