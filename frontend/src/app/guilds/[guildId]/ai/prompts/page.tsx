"use client";

import { useParams } from "next/navigation";
import { Suspense, useState } from "react";
import { FilterBar, useUrlFilters } from "@/components/filter-bar";
import { Badge, Card, Empty, ErrorBox, Spinner } from "@/components/ui";
import { UserLabel } from "@/components/user-label";
import { useApi } from "@/hooks/use-api";
import { formatDateTime, formatRelative } from "@/lib/format";
import type { AiPromptEntry, AiPromptsResponse } from "@/lib/types";

/**
 * ประวัติการใช้ `/ai`
 *
 * ## แสดงทุกครั้งที่มีการเรียก ไม่ใช่แค่ครั้งที่มีข้อความเก็บไว้
 *
 * ครั้งที่ถูกปฏิเสธเพราะโควตาหมดหรือคำตอบผิด schema ก็ยังต้องเห็น ไม่งั้นผู้ดูแล
 * จะเข้าใจผิดว่าไม่เคยมีปัญหา แถวที่ไม่มีข้อความจะบอกตรง ๆ ว่าไม่ได้เก็บ
 *
 * ## จัดองค์ประกอบเหมือนหน้า Audit Log
 *
 * ทั้งสองหน้าเป็นรายการเหตุการณ์ย้อนหลังที่ต้องค้นและกรองตามช่วงเวลาเหมือนกัน
 * จึงใช้ `FilterBar` ตัวเดียวกันวางเป็นการ์ดเหนือรายการ แล้วรายการอยู่การ์ดล่าง
 */

const STATUS_TONE: Record<string, "success" | "warning" | "danger" | "neutral"> = {
    SUCCESS: "success",
    SCHEMA_REJECTED: "warning",
    RATE_LIMITED: "warning",
    BUDGET_EXCEEDED: "warning",
    UPSTREAM_ERROR: "danger",
    TIMEOUT: "danger",
    BLOCKED_BY_MODERATION: "danger",
};

function Entry({ entry }: { entry: AiPromptEntry }) {
    const [open, setOpen] = useState(false);
    const hasText = entry.prompt !== null;

    return (
        <li className="py-4 text-sm">
            <div className="flex flex-wrap items-center gap-3">
                <Badge tone={STATUS_TONE[entry.status] ?? "neutral"}>{entry.status}</Badge>

                {entry.feature === "ASK_WEB" && <Badge tone="info">web</Badge>}

                <UserLabel user={entry.actor} fallbackId={entry.actorUserId} avatar />

                <span className="ml-auto whitespace-nowrap text-xs text-faint">
                    {formatRelative(entry.createdAt)}
                </span>
            </div>

            {hasText ? (
                <>
                    <p className="mt-2 rounded-lg bg-canvas p-3">{entry.prompt}</p>

                    <button
                        onClick={() => setOpen(!open)}
                        className="mt-2 rounded-sm text-xs text-muted underline transition hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-strong"
                    >
                        {open ? "hide the answer" : "show the answer"}
                    </button>

                    {open && (
                        <p className="mt-2 whitespace-pre-wrap rounded-lg border border-line p-3 text-muted">
                            {entry.answer}
                        </p>
                    )}
                </>
            ) : (
                <p className="mt-2 text-xs text-faint">
                    The text was not stored for this request.
                </p>
            )}

            <p className="mt-2 text-xs text-faint">
                {entry.provider ?? "unknown provider"} · {entry.model} · {entry.inputTokens} in /{" "}
                {entry.outputTokens} out · {entry.latencyMs} ms
                {entry.citedCount > 0 && ` · cited ${entry.citedCount}`}
                {entry.errorCode && ` · ${entry.errorCode}`}
                {" · "}
                {formatDateTime(entry.createdAt)}
            </p>
        </li>
    );
}

function PromptHistoryContent() {
    const { guildId } = useParams<{ guildId: string }>();
    const { filters, setFilters, apiQuery } = useUrlFilters();

    const history = useApi<AiPromptsResponse>(
        `/api/guilds/${guildId}/ai/prompts?limit=50&${apiQuery}`,
    );

    const entries = history.data?.entries ?? [];

    return (
        <div className="space-y-4">
            <FilterBar
                filters={filters}
                onChange={setFilters}
                placeholder="user, provider, model, status, prompt or answer text…"
            />

            <Card
                title="Prompt History"
                description="Every /ai call — who asked, which provider and model answered, and how many tokens it used"
            >
                {history.loading && <Spinner />}
                {history.error && <ErrorBox message={history.error.message} />}

                {history.data && !history.data.storingPrompts && (
                    <p className="mb-4 rounded-lg border border-warning/30 bg-warning/10 p-3 text-xs text-warning">
                        Storing prompt text is off, so new requests will appear here without their
                        text. Turn it on under <strong>3 · Access</strong> on the AI page.
                    </p>
                )}

                {!history.loading && entries.length === 0 && (
                    <Empty>No /ai request matches these filters</Empty>
                )}

                <ul className="divide-y divide-line">
                    {entries.map((entry) => (
                        <Entry key={entry.id} entry={entry} />
                    ))}
                </ul>

                {history.data && entries.length > 0 && (
                    <p className="mt-4 text-xs text-faint">
                        {entries.length} shown (newest first, max 50) · deleted automatically after{" "}
                        {history.data.retentionDays} days
                    </p>
                )}
            </Card>
        </div>
    );
}

/**
 * `useSearchParams` ต้องอยู่ใต้ Suspense
 *
 * Next บังคับข้อนี้เพราะค่าใน query string ยังไม่มีตอน prerender — แบบเดียวกับที่
 * หน้า login ทำอยู่
 */
export default function PromptHistoryPage() {
    return (
        <Suspense fallback={<Spinner />}>
            <PromptHistoryContent />
        </Suspense>
    );
}
