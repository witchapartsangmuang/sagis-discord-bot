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
    const [busy, setBusy] = useState(false);
    const [importResult, setImportResult] = useState<string | null>(null);

    /**
     * ดาวน์โหลดไฟล์ตั้งค่า
     *
     * ดึงด้วย `apiFetch` แล้วสร้าง blob เอง ไม่ใช่ `<a href>` ชี้ไป API ตรง ๆ
     * เพราะ Dashboard กับ API อยู่คนละ origin การ navigate ไปที่ API ฝากผลไว้กับ
     * SameSite ของ cookie ทั้งหมด และถ้าล้มผู้ใช้จะเจอหน้า JSON เปล่า ๆ แทนข้อความ
     */
    const exportConfig = () => {
        setBusy(true);
        setError(null);

        apiFetch<unknown>(`/api/guilds/${guildId}/config/export`)
            .then((payload) => {
                const blob = new Blob([JSON.stringify(payload, null, 2)], {
                    type: "application/json",
                });
                const url = URL.createObjectURL(blob);
                const link = document.createElement("a");

                link.href = url;
                link.download = `sagis-config-${guildId}.json`;
                link.click();
                URL.revokeObjectURL(url);
            })
            .catch((caught: unknown) => {
                setError(caught instanceof ApiError ? caught.message : "Export failed");
            })
            .finally(() => setBusy(false));
    };

    const importConfig = async (file: File) => {
        setBusy(true);
        setError(null);
        setImportResult(null);

        try {
            // อ่านและ parse ในเบราว์เซอร์ก่อน เพื่อให้ไฟล์ที่ไม่ใช่ JSON ตอบทันทีโดยไม่ต้องยิง API
            const parsed: unknown = JSON.parse(await file.text());

            const result = await apiFetch<{
                applied: { settings: boolean; rules: number; schedules: number; exemptions: number };
            }>(`/api/guilds/${guildId}/config/import`, {
                method: "POST",
                body: JSON.stringify(parsed),
            });

            const { applied } = result;

            setImportResult(
                `Restored ${applied.rules} rules, ${applied.schedules} schedules, ` +
                    `${applied.exemptions} exemptions`,
            );
            settings.reload();
        } catch (caught: unknown) {
            setError(
                caught instanceof ApiError
                    ? caught.message
                    : caught instanceof SyntaxError
                        ? "That file is not valid JSON"
                        : "Restore failed",
            );
        } finally {
            setBusy(false);
        }
    };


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
                modLogChannelId: draft.modLogChannelId,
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

                    <Field
                        label="Moderator log channel"
                        hint="Every lock, release and appeal is posted here for the whole team to see"
                    >
                        <ChannelSelect
                            value={draft.modLogChannelId}
                            channels={channels}
                            emptyLabel="— No moderator log —"
                            onChange={(value) => setEdits({ ...draft, modLogChannelId: value })}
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

            <Card
                title="Backup & restore"
                description="Rules, schedules, exemptions and the portable settings — never API keys or member history"
            >
                <div className="flex flex-wrap items-center gap-3">
                    <Button variant="secondary" onClick={exportConfig} disabled={busy}>
                        Download JSON
                    </Button>

                    {/*
                        input ซ่อนไว้แล้วให้ปุ่มเป็นตัวเปิด เพราะ <input type="file"> เปลี่ยนหน้าตา
                        ตามเบราว์เซอร์และเข้ากับปุ่มอื่นบนหน้านี้ไม่ได้เลย
                    */}
                    <label className="inline-flex h-8 cursor-pointer items-center rounded-md border border-line px-3 text-sm font-medium transition hover:bg-line/40 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-accent-strong">
                        Restore from file
                        <input
                            type="file"
                            accept="application/json,.json"
                            className="hidden"
                            disabled={busy}
                            onChange={(event) => {
                                const file = event.target.files?.[0];
                                // ล้างค่าเพื่อให้เลือกไฟล์เดิมซ้ำแล้วยัง trigger onChange อีกครั้ง
                                event.target.value = "";
                                if (file) void importConfig(file);
                            }}
                        />
                    </label>

                    {importResult && <span className="text-sm text-success">{importResult}</span>}
                </div>

                <p className="mt-3 text-xs text-muted">
                    Restoring merges into what is already here: a rule for the same channel is
                    overwritten, everything else is added. Nothing is ever deleted, so an old file
                    cannot wipe work you have done since.
                </p>
            </Card>

            {error && <ErrorBox message={error} />}

            <div className="flex items-center gap-3">
                <Button onClick={save} loading={saving}>
                    Save
                </Button>
                {saved && (
                    <span className="text-sm text-success">Saved</span>
                )}
            </div>
        </div>
    );
}
