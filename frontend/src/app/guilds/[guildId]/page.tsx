"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useState, type ReactNode } from "react";
import { apiFetch, ApiError } from "@/lib/api";
import { Badge, Button, buttonClass, Card, Empty, ErrorBox, Spinner } from "@/components/ui";
import { useApi } from "@/hooks/use-api";
import { formatDuration, formatRelative, percentChange } from "@/lib/format";
import type { GuildStats, SystemAlert } from "@/lib/types";

/**
 * หน้า Overview — ตอบคำถามเดียวว่า "ตอนนี้มีอะไรต้องทำไหม"
 *
 * ## ลำดับของการ์ดคือลำดับความเร่งด่วน
 *
 * ของที่ค้างรอคนตัดสินใจอยู่บนสุดเสมอ ถัดมาคือสถานะสด แล้วค่อยเป็นยอดของ 24 ชม.
 * และภาพ 7 วัน — คนที่เปิดหน้านี้ทุกเช้าควรได้คำตอบตั้งแต่การ์ดแรกโดยไม่ต้องเลื่อน
 *
 * ## ตัวเลขทุกตัวที่บอกว่ามีของค้าง ต้องกดไปทำต่อได้
 *
 * เดิมหน้านี้บอกว่ามี alert กี่อัน แต่คำร้องที่รอตัดสินกับ cooldown ที่ปลดไม่สำเร็จ
 * ไม่โผล่ที่ไหนเลยจนกว่าจะเข้าไปเปิดหน้านั้นเอง ซึ่งแปลว่าไม่มีใครรู้ว่าต้องเข้าไป
 */

function Tile({
    label,
    value,
    hint,
    tone,
}: {
    label: string;
    value: ReactNode;
    hint?: ReactNode;
    /** ใช้เมื่อค่าที่ไม่เป็นศูนย์คือเรื่องที่ต้องสนใจ ไม่ใช่ทุกตัวเลขที่ใหญ่ */
    tone?: "danger";
}) {
    return (
        <div className="rounded-lg border border-line bg-canvas p-4">
            <p className="text-xs text-muted">{label}</p>
            <p className={`mt-1.5 text-2xl font-semibold tabular-nums ${tone === "danger" ? "text-danger" : ""}`}>
                {value}
            </p>
            {hint && <p className="mt-1 text-xs text-faint">{hint}</p>}
        </div>
    );
}

/** ลูกศรของค่าเทียบ — วาดเป็น svg ไม่ใช่อักขระ เพราะ ↑ ↓ ขนาดไม่เท่ากันข้ามฟอนต์ */
function Arrow({ up }: { up: boolean }) {
    return (
        <svg
            width="12"
            height="12"
            viewBox="0 0 12 12"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden
            className="shrink-0"
        >
            {up ? (
                <>
                    <path d="M6 9.5V2.5" />
                    <path d="M2.8 5.7 6 2.5l3.2 3.2" />
                </>
            ) : (
                <>
                    <path d="M6 2.5v7" />
                    <path d="M2.8 6.3 6 9.5l3.2-3.2" />
                </>
            )}
        </svg>
    );
}

function Delta({ value, previous }: { value: number; previous: number }) {
    const change = percentChange(value, previous);

    if (change === null) {
        return (
            <span className="text-faint">
                {value === 0 ? "same as yesterday" : "nothing yesterday to compare with"}
            </span>
        );
    }

    if (change === 0) return <span className="text-faint">same as yesterday</span>;

    return (
        <span className="inline-flex items-center gap-1">
            <Arrow up={change > 0} />
            {change > 0 ? "+" : "−"}
            {Math.abs(change)}% vs yesterday
        </span>
    );
}

/** แถวของสิ่งที่ต้องลงมือทำ — ทุกแถวจบด้วยทางไปทำต่อเสมอ */
function QueueRow({
    tone,
    label,
    children,
    meta,
    action,
}: {
    tone: "danger" | "warning" | "info";
    label: string;
    children: ReactNode;
    meta?: string;
    action: ReactNode;
}) {
    return (
        <li className="flex flex-wrap items-center gap-3 border-b border-line py-3 text-sm last:border-b-0 last:pb-0">
            <Badge tone={tone}>{label}</Badge>
            <span className="min-w-64 flex-1">{children}</span>
            {meta && <span className="whitespace-nowrap text-xs text-faint">{meta}</span>}
            {action}
        </li>
    );
}

export default function GuildOverviewPage() {
    const { guildId } = useParams<{ guildId: string }>();
    const stats = useApi<GuildStats>(`/api/guilds/${guildId}/stats`);
    const alerts = useApi<{ alerts: SystemAlert[] }>(`/api/guilds/${guildId}/alerts`);
    const [resolveError, setResolveError] = useState<string | null>(null);
    const [resolvingId, setResolvingId] = useState<string | null>(null);

    if (stats.loading) return <Spinner />;
    if (stats.error) return <ErrorBox message={stats.error.message} />;
    if (!stats.data) return null;

    const data = stats.data;
    const base = `/guilds/${guildId}`;
    const unresolved = alerts.data?.alerts.filter((alert) => !alert.resolvedAt) ?? [];
    const nothingWaiting =
        unresolved.length === 0 &&
        data.queue.pendingAppeals === 0 &&
        data.queue.failedCooldowns === 0;

    /**
     * ปิด alert ที่แก้แล้ว
     *
     * ไม่ปิดเองเมื่อ stats บอกว่าเหลือศูนย์ เพราะ `queue.unresolvedAlerts` ใน stats
     * กับรายการนี้มาคนละ query — ต้องให้ผู้ดูแลยืนยันว่าแก้จริงแล้วเท่านั้น
     */
    const resolve = (alertId: string) => {
        setResolvingId(alertId);
        setResolveError(null);

        apiFetch(`/api/guilds/${guildId}/alerts/${alertId}/resolve`, { method: "POST" })
            .then(() => {
                alerts.reload();
                stats.reload();
            })
            .catch((caught: unknown) => {
                setResolveError(caught instanceof ApiError ? caught.message : "Failed to resolve");
            })
            .finally(() => setResolvingId(null));
    };

    return (
        <div className="space-y-6">
            <Card
                title="Needs attention"
                description="Everything here is waiting on a decision from you"
            >
                {resolveError && (
                    <div className="mb-4">
                        <ErrorBox message={resolveError} />
                    </div>
                )}

                {nothingWaiting ? (
                    <Empty>Nothing is waiting — the bot is running the rules on its own</Empty>
                ) : (
                    <ul>
                        {data.queue.failedCooldowns > 0 && (
                            <QueueRow
                                tone="danger"
                                label="Failed"
                                action={
                                    <Link
                                        href={`${base}/cooldowns`}
                                        className={buttonClass({ size: "sm", variant: "secondary" })}
                                    >
                                        Open
                                    </Link>
                                }
                            >
                                {data.queue.failedCooldowns === 1
                                    ? "A suspension could not be released — that member is still locked on Discord"
                                    : `${data.queue.failedCooldowns} suspensions could not be released — those members are still locked on Discord`}
                            </QueueRow>
                        )}

                        {data.queue.pendingAppeals > 0 && (
                            <QueueRow
                                tone="warning"
                                label="Appeals"
                                action={
                                    <Link
                                        href={`${base}/appeals`}
                                        className={buttonClass({ size: "sm", variant: "secondary" })}
                                    >
                                        Review
                                    </Link>
                                }
                            >
                                {data.queue.pendingAppeals === 1
                                    ? "A member is waiting for a decision"
                                    : `${data.queue.pendingAppeals} members are waiting for a decision`}
                            </QueueRow>
                        )}

                        {unresolved.map((alert) => (
                            <QueueRow
                                key={alert.id}
                                tone={
                                    alert.severity === "CRITICAL"
                                        ? "danger"
                                        : alert.severity === "WARNING"
                                          ? "warning"
                                          : "info"
                                }
                                label={alert.kind}
                                meta={formatRelative(alert.createdAt)}
                                action={
                                    <Button
                                        size="sm"
                                        variant="secondary"
                                        onClick={() => resolve(alert.id)}
                                        loading={resolvingId === alert.id}
                                    >
                                        Resolve
                                    </Button>
                                }
                            >
                                {alert.message}
                                {alert.detail && (
                                    <span className="mt-1 block font-mono text-xs text-muted">
                                        {alert.detail}
                                    </span>
                                )}
                            </QueueRow>
                        ))}
                    </ul>
                )}
            </Card>

            <Card title="Right now" description="Live state, not a count over a period">
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <Tile
                        label="Suspended"
                        value={data.live.activeCooldowns}
                        hint={data.live.activeCooldowns > 0 ? "Connect is denied for them" : "nobody is locked"}
                    />
                    <Tile
                        label="In voice"
                        value={data.live.membersInVoice}
                        hint={
                            data.live.channelsInUse === 1
                                ? "in 1 channel"
                                : `across ${data.live.channelsInUse} channels`
                        }
                    />
                    <Tile
                        label="Temp rooms open"
                        value={data.live.tempRooms}
                        hint="created by the bot"
                    />
                    <Tile
                        label="Locks this week"
                        value={data.locks7d}
                        hint="last 7 days"
                    />
                </div>
            </Card>

            <Card title="Last 24 hours" description="Compared with the 24 hours before it">
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <Tile
                        label="Suspensions"
                        value={data.last24h.locks.value}
                        hint={<Delta {...data.last24h.locks} />}
                    />
                    <Tile
                        label="Warnings sent"
                        value={data.last24h.warnings.value}
                        hint={<Delta {...data.last24h.warnings} />}
                    />
                    <Tile
                        label="Leaves counted"
                        value={data.last24h.countedLeaves.value}
                        hint={<Delta {...data.last24h.countedLeaves} />}
                    />
                    <Tile
                        label="Leaves not counted"
                        value={data.last24h.ignoredLeaves.value}
                        hint={
                            data.last24h.ignoredLeaves.byReason.length === 0 ? (
                                <Delta {...data.last24h.ignoredLeaves} />
                            ) : (
                                /*
                                    เหตุผลสำคัญกว่าจำนวน — 30 ครั้งเพราะเป็นสมาชิกยกเว้นคือเรื่องปกติ
                                    แต่ 30 ครั้งเพราะกฎถูกปิดอยู่แปลว่ากฎห้องนั้นไม่ได้ทำงานเลย
                                */
                                data.last24h.ignoredLeaves.byReason
                                    .slice(0, 3)
                                    .map((row) => `${reasonLabel(row.reason)} ${row.count}`)
                                    .join(" · ")
                            )
                        }
                    />
                </div>
            </Card>

            <Card
                title="Most locked channels"
                description="Last 7 days, shown against the rule each channel runs"
            >
                {data.topChannels.length === 0 ? (
                    <Empty>No locks in the last 7 days</Empty>
                ) : (
                    <ul>
                        {data.topChannels.map((row) => (
                            <li
                                key={row.channelId}
                                className="flex flex-wrap items-center gap-3 border-b border-line py-3 text-sm last:border-b-0 last:pb-0"
                            >
                                <span className="w-52 shrink-0 font-medium">
                                    🔊 {row.channelName ?? row.channelId}
                                </span>

                                <span className="w-48 shrink-0 font-mono text-xs text-muted">
                                    {row.rule.enabled
                                        ? `${row.rule.allowedLeaveCount} leaves / ${formatDuration(row.rule.windowSeconds)} → ${formatDuration(row.rule.cooldownSeconds)}`
                                        : "rule disabled"}
                                </span>

                                <span className="h-2 min-w-24 flex-1 overflow-hidden rounded-full bg-line">
                                    <span
                                        className="block h-full rounded-full bg-accent"
                                        style={{
                                            width: `${(row.locks / data.topChannels[0].locks) * 100}%`,
                                        }}
                                    />
                                </span>

                                <span className="w-20 shrink-0 text-right font-mono text-xs tabular-nums">
                                    {row.locks} locks
                                </span>

                                <Link
                                    href={`${base}/channels`}
                                    className={buttonClass({ size: "sm", variant: "ghost" })}
                                >
                                    Edit rule
                                </Link>
                            </li>
                        ))}
                    </ul>
                )}
            </Card>
        </div>
    );
}

/** ชื่อเหตุผลแบบที่ผู้ดูแลอ่านออก — ค่าดิบเป็น SCREAMING_SNAKE ของ enum ใน DB */
function reasonLabel(reason: string): string {
    const labels: Record<string, string> = {
        DUPLICATE_EVENT: "duplicate",
        GRACE_PERIOD_REJOIN: "rejoin",
        MODERATOR_MOVE: "mod move",
        MODERATOR_DISCONNECT: "mod disconnect",
        EXEMPT_MEMBER: "exempt",
        RULE_DISABLED: "rule off",
        MOVE_NOT_COUNTED: "move",
        SYSTEM_MOVE: "bot move",
    };

    return labels[reason] ?? reason.toLowerCase();
}
