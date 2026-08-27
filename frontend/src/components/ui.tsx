"use client";

import type { ReactNode } from "react";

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

export function Button({
    children,
    onClick,
    type = "button",
    variant = "primary",
    disabled,
}: {
    children: ReactNode;
    onClick?: () => void;
    type?: "button" | "submit";
    variant?: "primary" | "secondary" | "danger";
    disabled?: boolean;
}) {
    const styles = {
        primary: "bg-accent text-on-accent hover:bg-accent-strong",
        secondary: "border border-line hover:bg-line/40",
        danger: "bg-danger text-canvas hover:bg-danger-strong",
    }[variant];

    return (
        <button
            type={type}
            onClick={onClick}
            disabled={disabled}
            className={`rounded-lg px-3 py-1.5 text-sm font-medium transition disabled:cursor-not-allowed disabled:opacity-50 ${styles}`}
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

    return (
        <span className={`inline-flex rounded-md px-2 py-0.5 text-xs font-medium ${styles}`}>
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
        <label className="block">
            <span className="text-sm font-medium">{label}</span>
            {children}
            {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
        </label>
    );
}

export const inputClass =
    "mt-1 w-full rounded-lg border border-line bg-canvas px-3 py-1.5 text-sm";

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
                className={`mt-0.5 inline-flex shrink-0 items-center rounded-full border px-0.5 transition group-focus-visible:ring-2 group-focus-visible:ring-accent-strong group-focus-visible:ring-offset-2 group-focus-visible:ring-offset-canvas ${dims.track} ${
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
