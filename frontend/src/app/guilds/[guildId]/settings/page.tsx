"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import {
    Button,
    Card,
    ErrorBox,
    Field,
    inputClass,
    Spinner,
    Toggle,
} from "@/components/ui";
import { ChannelSelect } from "@/components/channel-select";
import { useApi } from "@/hooks/use-api";
import { apiFetch, ApiError } from "@/lib/api";
import type { GuildSettings, TextChannelRow } from "@/lib/types";

export default function SettingsPage() {
    const { guildId } = useParams<{ guildId: string }>();
    const settings = useApi<GuildSettings>(`/api/guilds/${guildId}/settings`);
    const textChannels = useApi<{ channels: TextChannelRow[] }>(
        `/api/guilds/${guildId}/text-channels`,
    );

    const [edits, setEdits] = useState<GuildSettings | null>(null);
    const [saving, setSaving] = useState(false);
    const [saved, setSaved] = useState(false);
    const [error, setError] = useState<string | null>(null);

    /**
     * ยึดค่าจาก server จนกว่าผู้ใช้จะแก้ แทนการ copy ลง state ผ่าน effect
     *
     * การ setState ใน effect ทำให้ render ซ้อนรอบโดยไม่จำเป็น และพอ save เสร็จ
     * เราล้าง `edits` ทิ้งเพื่อกลับไปแสดงค่าที่ server ตอบกลับมา ซึ่งเป็นค่าที่
     * ผ่าน validation จริงแล้ว ไม่ใช่ค่าที่ผู้ใช้พิมพ์
     */
    const draft = edits ?? settings.data;

    // เช็ค error ก่อน — ไม่งั้นตอน API ล้ม draft จะเป็น null แล้วค้างที่ spinner ตลอด
    if (settings.error) return <ErrorBox message={settings.error.message} />;
    if (!draft) return <Spinner />;

    const channels = textChannels.data?.channels ?? [];

    const save = () => {
        setSaving(true);
        setError(null);
        setSaved(false);

        apiFetch(`/api/guilds/${guildId}/settings`, {
            method: "PATCH",
            body: JSON.stringify({
                notificationChannelId: draft.notificationChannelId,
                timezone: draft.timezone,
                warningEnabled: draft.warningEnabled,
                dmNotificationsEnabled: draft.dmNotificationsEnabled,
                leaveEventRetentionDays: draft.leaveEventRetentionDays,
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
            <Card title="Server settings" description="Applies to every channel in this server">
                <div className="space-y-5">
                    <Field
                        label="Admin notification channel"
                        hint="Used when the bot lacks a permission or a release fails"
                    >
                        <ChannelSelect
                            value={draft.notificationChannelId}
                            channels={channels}
                            emptyLabel="— Notifications off —"
                            onChange={(value) => setEdits({ ...draft, notificationChannelId: value })}
                        />
                    </Field>

                    <Field label="Timezone" hint="Used by scheduled rules and report timestamps">
                        <input
                            value={draft.timezone}
                            onChange={(event) => setEdits({ ...draft, timezone: event.target.value })}
                            className={inputClass}
                        />
                    </Field>

                    <Field
                        label="Leave history retention (days)"
                        hint="Anything older than this is deleted automatically"
                    >
                        <input
                            type="number"
                            min={1}
                            max={365}
                            value={draft.leaveEventRetentionDays}
                            onChange={(event) =>
                                setEdits({ ...draft, leaveEventRetentionDays: Number(event.target.value) })
                            }
                            className={inputClass}
                        />
                    </Field>

                    <div className="space-y-3">
                        <Toggle
                            checked={draft.warningEnabled}
                            onChange={(checked) => setEdits({ ...draft, warningEnabled: checked })}
                            label="Warn members before they reach the lock threshold"
                        />

                        <Toggle
                            checked={draft.dmNotificationsEnabled}
                            onChange={(checked) => setEdits({ ...draft, dmNotificationsEnabled: checked })}
                            label="Send notifications by DM (if the member accepts them)"
                        />
                    </div>
                </div>
            </Card>

            {error && <ErrorBox message={error} />}

            <div className="flex items-center gap-3">
                <Button onClick={save} disabled={saving}>
                    {saving ? "Saving…" : "Save"}
                </Button>
                {saved && (
                    <span className="text-sm text-success">Saved</span>
                )}
            </div>
        </div>
    );
}
