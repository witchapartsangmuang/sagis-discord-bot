"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorBox, Field, inputClass, Spinner } from "@/components/ui";
import { useApi } from "@/hooks/use-api";
import { apiFetch, ApiError } from "@/lib/api";
import type { Exemption, GuildRole } from "@/lib/types";

export default function ExemptionsPage() {
    const { guildId } = useParams<{ guildId: string }>();
    const exemptions = useApi<{ exemptions: Exemption[] }>(`/api/guilds/${guildId}/exemptions`);
    const roles = useApi<{ roles: GuildRole[] }>(`/api/guilds/${guildId}/roles`);

    const [kind, setKind] = useState<"USER" | "ROLE">("ROLE");
    const [targetId, setTargetId] = useState("");
    const [note, setNote] = useState("");
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const roleName = (id: string) =>
        roles.data?.roles.find((role) => role.id === id)?.name ?? id;

    const add = () => {
        setBusy(true);
        setError(null);

        apiFetch(`/api/guilds/${guildId}/exemptions`, {
            method: "POST",
            body: JSON.stringify({ kind, targetId, note: note || undefined }),
        })
            .then(() => {
                setTargetId("");
                setNote("");
                exemptions.reload();
            })
            .catch((caught: unknown) => {
                setError(caught instanceof ApiError ? caught.message : "Failed to add");
            })
            .finally(() => setBusy(false));
    };

    const remove = (id: string) => {
        apiFetch(`/api/guilds/${guildId}/exemptions/${id}`, { method: "DELETE" })
            .then(() => exemptions.reload())
            .catch((caught: unknown) => {
                setError(caught instanceof ApiError ? caught.message : "Failed to remove");
            });
    };

    return (
        <div className="space-y-6">
            <Card
                title="Add exemption"
                description="The bot is always exempt — no need to add it"
            >
                <div className="grid gap-4 sm:grid-cols-3">
                    <Field label="Type">
                        <select
                            value={kind}
                            onChange={(event) => {
                                setKind(event.target.value as "USER" | "ROLE");
                                setTargetId("");
                            }}
                            className={inputClass}
                        >
                            <option value="ROLE">Role</option>
                            <option value="USER">User</option>
                        </select>
                    </Field>

                    <Field
                        label={kind === "ROLE" ? "Select role" : "Discord User ID"}
                        hint={kind === "USER" ? "Enable Developer Mode in Discord to copy the ID" : undefined}
                    >
                        {kind === "ROLE" ? (
                            <select
                                value={targetId}
                                onChange={(event) => setTargetId(event.target.value)}
                                className={inputClass}
                            >
                                <option value="">— Select —</option>
                                {roles.data?.roles.map((role) => (
                                    <option key={role.id} value={role.id}>
                                        {role.name}
                                    </option>
                                ))}
                            </select>
                        ) : (
                            <input
                                value={targetId}
                                onChange={(event) => setTargetId(event.target.value)}
                                placeholder="123456789012345678"
                                className={inputClass}
                            />
                        )}
                    </Field>

                    <Field label="Note">
                        <input
                            value={note}
                            onChange={(event) => setNote(event.target.value)}
                            placeholder="e.g. staff"
                            className={inputClass}
                        />
                    </Field>
                </div>

                {error && (
                    <div className="mt-4">
                        <ErrorBox message={error} />
                    </div>
                )}

                <div className="mt-4">
                    <Button
                        onClick={add}
                        disabled={!/^\d{17,20}$/.test(targetId)}
                        loading={busy}
                    >
                        Add exemption
                    </Button>
                </div>
            </Card>

            <Card title="Current exemptions">
                {exemptions.loading && <Spinner />}
                {exemptions.data?.exemptions.length === 0 && <Empty>No exemptions yet</Empty>}

                <ul className="divide-y divide-line">
                    {exemptions.data?.exemptions.map((exemption) => (
                        <li key={exemption.id} className="flex items-center gap-3 py-3 text-sm">
                            <Badge tone={exemption.kind === "ROLE" ? "info" : "neutral"}>
                                {exemption.kind}
                            </Badge>

                            <span className="font-medium">
                                {exemption.kind === "ROLE" ? roleName(exemption.targetId) : exemption.targetId}
                            </span>

                            {exemption.note && (
                                <span className="text-muted">{exemption.note}</span>
                            )}

                            <Button
                                size="sm"
                                variant="danger-ghost"
                                onClick={() => remove(exemption.id)}
                            >
                                Remove
                            </Button>
                        </li>
                    ))}
                </ul>
            </Card>
        </div>
    );
}
