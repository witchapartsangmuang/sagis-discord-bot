"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";
import { FilterBar, useUrlFilters } from "@/components/filter-bar";
import { Badge, Card, Empty, ErrorBox, Field, inputClass, Spinner } from "@/components/ui";
import { useApi } from "@/hooks/use-api";
import { formatDateTime, formatRelative } from "@/lib/format";
import type { AuditEntry } from "@/lib/types";

/**
 * FR-WEB-07 — Audit Log พร้อมตัวกรอง
 *
 * ## จัดองค์ประกอบเหมือนหน้า Prompt History
 *
 * ทั้งสองหน้าเป็นรายการเหตุการณ์ย้อนหลังที่ต้องค้นและกรองตามช่วงเวลาเหมือนกัน
 * จึงใช้ `FilterBar` ตัวเดียวกันวางเป็นการ์ดเหนือรายการ แล้วรายการอยู่การ์ดล่าง
 * ตัวกรองเฉพาะหน้า (action, result) วางต่อในกริดเดียวกันเพื่อให้แนวตรงกัน
 */

/** ตัวกรองเฉพาะหน้านี้ ต้องอยู่ใน URL ด้วยเหมือน q/from/to */
const EXTRA_KEYS = ["action", "result"];

function AuditContent() {
    const { guildId } = useParams<{ guildId: string }>();
    const { filters, setFilters, apiQuery } = useUrlFilters(EXTRA_KEYS);

    const actions = useApi<{ actions: { action: string; count: number }[] }>(
        `/api/guilds/${guildId}/audit/actions`,
    );

    const audit = useApi<{ entries: AuditEntry[]; nextCursor: string | null }>(
        `/api/guilds/${guildId}/audit?limit=100&${apiQuery}`,
    );

    const entries = audit.data?.entries ?? [];

    return (
        <div className="space-y-4">
            <FilterBar
                filters={filters}
                onChange={setFilters}
                placeholder="action, detail, user id or channel id…"
            >
                <Field label="Action">
                    <select
                        value={filters.extra.action ?? ""}
                        onChange={(event) =>
                            setFilters({ extra: { action: event.target.value } })
                        }
                        className={inputClass}
                    >
                        <option value="">All actions</option>
                        {actions.data?.actions.map((row) => (
                            <option key={row.action} value={row.action}>
                                {row.action} ({row.count})
                            </option>
                        ))}
                    </select>
                </Field>

                <Field label="Result">
                    <select
                        value={filters.extra.result ?? ""}
                        onChange={(event) =>
                            setFilters({ extra: { result: event.target.value } })
                        }
                        className={inputClass}
                    >
                        <option value="">All results</option>
                        <option value="SUCCESS">Success</option>
                        <option value="FAILED">Failed</option>
                    </select>
                </Field>
            </FilterBar>

            <Card
                title="Audit Log"
                description="Locks, releases, rule changes, and errors"
            >
                {audit.loading && <Spinner />}
                {audit.error && <ErrorBox message={audit.error.message} />}

                {!audit.loading && entries.length === 0 && (
                    <Empty>No entry matches these filters</Empty>
                )}

                <ul className="divide-y divide-line">
                    {entries.map((entry) => (
                        <li key={entry.id} className="py-3 text-sm">
                            <div className="flex flex-wrap items-center gap-3">
                                <Badge tone={entry.result === "SUCCESS" ? "success" : "danger"}>
                                    {entry.action}
                                </Badge>

                                {entry.result === "FAILED" && <Badge tone="danger">FAILED</Badge>}

                                <span className="ml-auto whitespace-nowrap text-xs text-faint">
                                    {formatRelative(entry.createdAt)}
                                </span>
                            </div>

                            {entry.detail && (
                                <p className="mt-1 break-words text-xs text-muted">{entry.detail}</p>
                            )}

                            {/*
                              id ยังเป็น mono เพราะเป็นเลขที่ต้องคัดลอกไปใช้ต่อ และหนึ่งแถว
                              มีได้ถึงสามตัว การใส่ชื่อทั้งหมดจะทำให้แถวยาวจนอ่านไม่ไหว
                            */}
                            <p className="mt-1 font-mono text-[10px] text-faint">
                                {entry.targetUserId && `target ${entry.targetUserId}  `}
                                {entry.actorUserId && `actor ${entry.actorUserId}  `}
                                {entry.channelId && `channel ${entry.channelId}  `}
                                {formatDateTime(entry.createdAt)}
                            </p>
                        </li>
                    ))}
                </ul>

                {entries.length > 0 && (
                    <p className="mt-4 text-xs text-faint">
                        {entries.length} shown (newest first, max 100)
                        {audit.data?.nextCursor && " — narrow the filters to see older entries"}
                    </p>
                )}
            </Card>
        </div>
    );
}

/** `useSearchParams` ต้องอยู่ใต้ Suspense เหมือนหน้า login และ Prompt History */
export default function AuditPage() {
    return (
        <Suspense fallback={<Spinner />}>
            <AuditContent />
        </Suspense>
    );
}
