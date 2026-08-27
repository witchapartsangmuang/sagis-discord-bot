"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { API_BASE, apiFetch, ApiError } from "@/lib/api";
import { Badge, Button, Card, Empty, ErrorBox, Spinner } from "@/components/ui";
import { useApi } from "@/hooks/use-api";
import { formatRelative } from "@/lib/format";
import type { GuildStats, SystemAlert } from "@/lib/types";

function Stat({ label, value, tone }: { label: string; value: number; tone?: "danger" }) {
        return (
                <div className="rounded-xl border border-line p-4">
                        <p className="text-sm text-muted">{label}</p>
                        <p
                                className={`mt-1 text-2xl font-semibold ${tone === "danger" && value > 0 ? "text-danger" : ""
                                        }`}
                        >
                                {value}
                        </p>
                </div>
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

        const unresolved = alerts.data?.alerts.filter((alert) => !alert.resolvedAt) ?? [];

        /**
         * ปิด alert ที่แก้แล้ว
         *
         * ไม่ปิดเองเมื่อ stats บอกว่าเหลือศูนย์ เพราะ `unresolvedAlerts` ใน stats กับ
         * รายการนี้มาคนละ query — ต้องให้ผู้ดูแลยืนยันว่าแก้จริงแล้วเท่านั้น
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
                        <div className="grid gap-3 sm:grid-cols-3">
                                <Stat label="Currently suspended" value={stats.data.activeCooldowns} />
                                <Stat label="Locks (24h)" value={stats.data.locks24h} />
                                <Stat label="Locks (7d)" value={stats.data.locks7d} />
                                <Stat label="Counted leaves (24h)" value={stats.data.leaves24h} />
                                <Stat label="Ignored leaves (24h)" value={stats.data.ignoredLeaves24h} />
                                <Stat label="Open alerts" value={stats.data.unresolvedAlerts} tone="danger" />
                        </div>

                        <Card
                                title="Unresolved issues"
                                description="Missing bot permissions, dropped gateway, or failed releases"
                        >
                                {resolveError && <ErrorBox message={resolveError} />}
                                {unresolved.length === 0 && <Empty>No open issues</Empty>}

                                <ul className="space-y-3">
                                        {unresolved.map((alert) => (
                                                <li key={alert.id} className="flex items-start gap-3 text-sm">
                                                        <Badge
                                                                tone={
                                                                        alert.severity === "CRITICAL"
                                                                                ? "danger"
                                                                                : alert.severity === "WARNING"
                                                                                        ? "warning"
                                                                                        : "info"
                                                                }
                                                        >
                                                                {alert.kind}
                                                        </Badge>
                                                        <div className="flex-1">
                                                                <p>{alert.message}</p>
                                                                {alert.detail && (
                                                                        <p className="mt-1 font-mono text-xs text-muted">
                                                                                {alert.detail}
                                                                        </p>
                                                                )}
                                                        </div>
                                                        <span className="whitespace-nowrap text-xs text-faint">
                                                                {formatRelative(alert.createdAt)}
                                                        </span>

                                                        <Button
                                                                variant="secondary"
                                                                onClick={() => resolve(alert.id)}
                                                                disabled={resolvingId === alert.id}
                                                        >
                                                                {resolvingId === alert.id ? "Resolving…" : "Resolve"}
                                                        </Button>
                                                </li>
                                        ))}
                                </ul>
                        </Card>

                        <Card title="Most locked channels" description="Over the last 7 days">
                                {stats.data.topChannels.length === 0 && <Empty>No locks yet</Empty>}

                                <ul className="space-y-2 text-sm">
                                        {stats.data.topChannels.map((row) => (
                                                <li key={row.channelId} className="flex justify-between">
                                                        <span className="font-mono text-xs text-muted">
                                                                {row.channelId}
                                                        </span>
                                                        <span className="font-medium">{row.locks} locks</span>
                                                </li>
                                        ))}
                                </ul>
                        </Card>

                        <Card title="Export configuration" description="Rules, exemptions, and settings for this server">
                                <a
                                        href={`${API_BASE}/api/guilds/${guildId}/export`}
                                        className="inline-flex rounded-lg border border-line px-3 py-1.5 text-sm font-medium transition hover:bg-line/40"
                                >
                                        Download JSON
                                </a>
                        </Card>
                </div>
        );
}
