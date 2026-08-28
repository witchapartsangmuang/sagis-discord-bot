"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { ChannelSelect } from "@/components/channel-select";
import { Button, Card, ErrorBox, Field, inputClass, Spinner, Toggle } from "@/components/ui";
import { useApi } from "@/hooks/use-api";
import { ApiError, apiFetch } from "@/lib/api";
import type { GuildSettings, VoiceChannelOptions } from "@/lib/types";

/**
 * Phase 4C — ตั้งค่า Voice Operations
 *
 * ## ทำไมแยกจากหน้า Settings
 *
 * หน้า Settings เป็นค่าที่มีผลกับการบังคับใช้กฎ (ช่องแจ้งเตือน retention การเตือน)
 * ส่วนหน้านี้เป็นฟีเจอร์ที่ **สร้างและย้ายของจริงบน server** — สร้างห้อง ย้ายคน
 * ผู้ดูแลควรเห็นทั้งสามอย่างนี้อยู่ด้วยกันตอนตัดสินใจว่าจะให้ bot ทำอะไรได้บ้าง
 * แทนที่จะกระจายอยู่ท้ายหน้าตั้งค่าที่ยาวอยู่แล้ว
 */
export default function VoiceOpsPage() {
    const { guildId } = useParams<{ guildId: string }>();
    const settings = useApi<GuildSettings>(`/api/guilds/${guildId}/settings`);
    const options = useApi<VoiceChannelOptions>(`/api/guilds/${guildId}/voice-channels`);

    const [edits, setEdits] = useState<GuildSettings | null>(null);
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState(false);
    const [error, setError] = useState<string | null>(null);

    // ยึดค่าจาก server จนกว่าผู้ใช้จะแก้ — รูปแบบเดียวกับหน้า Settings
    const draft = edits ?? settings.data;

    if (settings.error) return <ErrorBox message={settings.error.message} />;
    if (!draft) return <Spinner />;

    const voiceChannels = options.data?.channels ?? [];
    const categories = options.data?.categories ?? [];

    const save = () => {
        setSaving(true);
        setError(null);
        setSaved(false);

        apiFetch(`/api/guilds/${guildId}/settings`, {
            method: "PATCH",
            body: JSON.stringify({
                tempVoiceHubChannelId: draft.tempVoiceHubChannelId,
                tempVoiceCategoryId: draft.tempVoiceCategoryId,
                tempVoiceNameTemplate: draft.tempVoiceNameTemplate,
                tempVoiceUserLimit: draft.tempVoiceUserLimit,
                afkAutoMoveEnabled: draft.afkAutoMoveEnabled,
                afkChannelId: draft.afkChannelId,
                afkTimeoutSeconds: draft.afkTimeoutSeconds,
                sessionTrackingEnabled: draft.sessionTrackingEnabled,
                sessionRetentionDays: draft.sessionRetentionDays,
            }),
        })
            .then(() => {
                setSaved(true);
                setEdits(null);
                settings.reload();
            })
            .catch((caught: unknown) => {
                setError(caught instanceof ApiError ? caught.message : "Failed to save");
            })
            .finally(() => setSaving(false));
    };

    return (
        <div className="space-y-6">
            <Card
                title="Temporary voice channels"
                description="Joining the hub creates a room and moves the member into it — the room is deleted once it is empty"
            >
                <div className="space-y-5">
                    <Field
                        label="Hub channel"
                        hint="Nobody stays in this room — it exists to be joined"
                    >
                        <ChannelSelect
                            value={draft.tempVoiceHubChannelId}
                            channels={voiceChannels}
                            prefix="🔊"
                            emptyLabel="— Join-to-create off —"
                            onChange={(value) => setEdits({ ...draft, tempVoiceHubChannelId: value })}
                        />
                    </Field>

                    <Field label="Category for new rooms" hint="Defaults to the hub's own category">
                        <ChannelSelect
                            value={draft.tempVoiceCategoryId}
                            channels={categories}
                            prefix="📁"
                            emptyLabel="— Same as the hub —"
                            onChange={(value) => setEdits({ ...draft, tempVoiceCategoryId: value })}
                        />
                    </Field>

                    <Field label="Room name" hint="{user} is replaced with the member's display name">
                        <input
                            value={draft.tempVoiceNameTemplate}
                            onChange={(event) =>
                                setEdits({ ...draft, tempVoiceNameTemplate: event.target.value })
                            }
                            maxLength={90}
                            className={inputClass}
                        />
                    </Field>

                    <Field label="User limit" hint="0 means no limit, same as Discord">
                        <input
                            type="number"
                            min={0}
                            max={99}
                            value={draft.tempVoiceUserLimit}
                            onChange={(event) =>
                                setEdits({ ...draft, tempVoiceUserLimit: Number(event.target.value) })
                            }
                            className={inputClass}
                        />
                    </Field>
                </div>

                {/*
                    เขียนไว้ตรงนี้เพราะผู้ดูแลที่คุ้นกับบอทอื่นจะมองหาปุ่มนี้แล้วไม่เจอ
                    เหตุผลเต็มอยู่ในหัวไฟล์ของ temp-channel-service.ts
                */}
                <p className="mt-4 text-xs text-muted">
                    Rooms are owned by the bot alone — members never get Manage Channel on them.
                    That permission would let anybody delete the Connect overwrite this bot uses to
                    enforce the rules, which is how a suspended member could unlock themselves.
                </p>
            </Card>

            <Card
                title="AFK auto move"
                description="Moves members who have deafened themselves for too long"
            >
                <div className="space-y-5">
                    <Toggle
                        checked={draft.afkAutoMoveEnabled}
                        onChange={(checked) => setEdits({ ...draft, afkAutoMoveEnabled: checked })}
                        label="Move idle members to the AFK channel"
                    />

                    <Field
                        label="AFK channel"
                        hint="Defaults to the AFK channel set in this server's Discord settings"
                    >
                        <ChannelSelect
                            value={draft.afkChannelId}
                            channels={voiceChannels}
                            prefix="🔊"
                            emptyLabel="— Use the server's AFK channel —"
                            onChange={(value) => setEdits({ ...draft, afkChannelId: value })}
                        />
                    </Field>

                    <Field label="Idle timeout (seconds)" hint="Between 60 and 21600">
                        <input
                            type="number"
                            min={60}
                            max={21_600}
                            value={draft.afkTimeoutSeconds}
                            onChange={(event) =>
                                setEdits({ ...draft, afkTimeoutSeconds: Number(event.target.value) })
                            }
                            className={inputClass}
                        />
                    </Field>
                </div>

                <p className="mt-4 text-xs text-muted">
                    Only self-deafened or server-deafened members are moved. Muting your microphone
                    while still listening is normal behaviour and is left alone. A move made by the
                    bot never counts against the member&apos;s leave count.
                </p>
            </Card>

            <Card
                title="Voice session tracking"
                description="Feeds the Reports page — who was in which room, and for how long"
            >
                <div className="space-y-5">
                    <Toggle
                        checked={draft.sessionTrackingEnabled}
                        onChange={(checked) => setEdits({ ...draft, sessionTrackingEnabled: checked })}
                        label="Record how long members stay in voice channels"
                    />

                    <Field
                        label="Session retention (days)"
                        hint="Separate from leave history because reports look further back"
                    >
                        <input
                            type="number"
                            min={1}
                            max={365}
                            value={draft.sessionRetentionDays}
                            onChange={(event) =>
                                setEdits({ ...draft, sessionRetentionDays: Number(event.target.value) })
                            }
                            className={inputClass}
                        />
                    </Field>
                </div>

                <p className="mt-4 text-xs text-muted">
                    No conversation audio is recorded or stored. The bot never opens a receive
                    stream — only join and leave times are kept.
                </p>
            </Card>

            {error && <ErrorBox message={error} />}

            <div className="flex items-center gap-3">
                <Button onClick={save} loading={saving}>
                    Save
                </Button>
                {saved && <span className="text-sm text-success">Saved</span>}
            </div>
        </div>
    );
}
