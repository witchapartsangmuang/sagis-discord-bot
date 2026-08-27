"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorBox, inputClass, Spinner } from "@/components/ui";
import { useApi } from "@/hooks/use-api";
import { apiFetch, ApiError } from "@/lib/api";
import { UserLabel } from "@/components/user-label";
import { formatDateTime, formatRelative } from "@/lib/format";
import type { Appeal, AppealStatus, VoiceChannelRow } from "@/lib/types";

const STATUS_TABS: { value: AppealStatus; label: string }[] = [
    { value: "PENDING", label: "Pending" },
    { value: "APPROVED", label: "Approved" },
    { value: "REJECTED", label: "Rejected" },
];

/**
 * Phase 4B item 3 — Appeal Review
 *
 * ปุ่ม Approve บังคับให้กรอกเหตุผลเหมือนหน้า manual unlock เพราะการอนุมัติ
 * คำร้องคือการปลด cooldown จริง ๆ ตัวเหตุผลจึงต้องเข้า Audit Log ด้วย
 */
function ReviewForm({
    guildId,
    appeal,
    onDone,
}: {
    guildId: string;
    appeal: Appeal;
    onDone: () => void;
}) {
    const [note, setNote] = useState("");
    const [busy, setBusy] = useState<"APPROVE" | "REJECT" | null>(null);
    const [error, setError] = useState<string | null>(null);

    const submit = (decision: "APPROVE" | "REJECT") => {
        setBusy(decision);
        setError(null);

        apiFetch(`/api/guilds/${guildId}/appeals/${appeal.id}/review`, {
            method: "POST",
            body: JSON.stringify({ decision, note: note.trim() || undefined }),
        })
            .then(onDone)
            .catch((caught: unknown) => {
                setError(caught instanceof ApiError ? caught.message : "Failed to review");
                setBusy(null);
            });
    };

    return (
        <div className="mt-3 space-y-3 rounded-lg bg-canvas p-3">
            <input
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder="Note for the member (recorded in the audit log)"
                className={inputClass}
            />

            {error && <ErrorBox message={error} />}

            <div className="flex flex-wrap gap-2">
                <Button onClick={() => submit("APPROVE")} disabled={busy !== null}>
                    {busy === "APPROVE" ? "Approving…" : "Approve & release"}
                </Button>
                <Button variant="danger" onClick={() => submit("REJECT")} disabled={busy !== null}>
                    {busy === "REJECT" ? "Rejecting…" : "Reject"}
                </Button>
                <Button variant="secondary" onClick={onDone} disabled={busy !== null}>
                    Cancel
                </Button>
            </div>

            <p className="text-xs text-faint">
                Approving releases the cooldown and restores the original permission. Rejecting only
                records the decision — the cooldown keeps running.
            </p>
        </div>
    );
}

export default function AppealsPage() {
    const { guildId } = useParams<{ guildId: string }>();
    const [status, setStatus] = useState<AppealStatus>("PENDING");
    const [reviewingId, setReviewingId] = useState<string | null>(null);

    const appeals = useApi<{ appeals: Appeal[] }>(
        `/api/guilds/${guildId}/appeals?status=${status}`,
    );

    // API ส่ง channelId ดิบมา ไม่ได้ join ชื่อห้องให้ จึงแปลงเองจากรายการห้อง
    const channels = useApi<{ channels: VoiceChannelRow[] }>(`/api/guilds/${guildId}/channels`);
    const channelName = (id: string) =>
        channels.data?.channels.find((channel) => channel.channelId === id)?.name ?? id;

    const rows = appeals.data?.appeals ?? [];

    return (
        <Card
            title="Appeals"
            description="Requests from members asking to be released early — approving here releases the cooldown"
            actions={
                <div className="flex flex-wrap gap-1">
                    {STATUS_TABS.map((tab) => (
                        <button
                            key={tab.value}
                            onClick={() => setStatus(tab.value)}
                            className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                                status === tab.value
                                    ? "bg-accent text-on-accent"
                                    : "border border-line hover:bg-line/40"
                            }`}
                        >
                            {tab.label}
                        </button>
                    ))}
                </div>
            }
        >
            {appeals.loading && <Spinner />}
            {appeals.error && <ErrorBox message={appeals.error.message} />}
            {!appeals.loading && rows.length === 0 && <Empty>No appeals with this status</Empty>}

            <ul className="divide-y divide-line">
                {rows.map((appeal) => (
                    <li key={appeal.id} className="py-4 text-sm">
                        <div className="flex flex-wrap items-center gap-3">
                            <Badge
                                tone={
                                    appeal.status === "PENDING"
                                        ? "warning"
                                        : appeal.status === "APPROVED"
                                            ? "success"
                                            : "danger"
                                }
                            >
                                {appeal.status}
                            </Badge>

                            <span className="text-muted">🔊 {channelName(appeal.channelId)}</span>

                            <UserLabel user={appeal.user} fallbackId={appeal.userId} avatar />

                            <span className="ml-auto whitespace-nowrap text-xs text-faint">
                                {formatRelative(appeal.createdAt)}
                            </span>

                            {appeal.status === "PENDING" && reviewingId !== appeal.id && (
                                <Button variant="secondary" onClick={() => setReviewingId(appeal.id)}>
                                    Review
                                </Button>
                            )}
                        </div>

                        <p className="mt-2 rounded-lg bg-canvas p-3 text-sm">{appeal.reason}</p>

                        <p className="mt-1 text-xs text-faint">
                            Submitted {formatDateTime(appeal.createdAt)}
                            {appeal.cooldownId === null && " · the cooldown is no longer on record"}
                            {appeal.reviewedAt &&
                                ` · reviewed ${formatDateTime(appeal.reviewedAt)} by ${
                                    appeal.reviewer
                                        ? `${appeal.reviewer.displayName} (${appeal.reviewer.id})`
                                        : (appeal.reviewedBy ?? "unknown")
                                }`}
                            {appeal.reviewNote && ` · note: ${appeal.reviewNote}`}
                        </p>

                        {reviewingId === appeal.id && (
                            <ReviewForm
                                guildId={guildId}
                                appeal={appeal}
                                onDone={() => {
                                    setReviewingId(null);
                                    appeals.reload();
                                }}
                            />
                        )}
                    </li>
                ))}
            </ul>
        </Card>
    );
}
