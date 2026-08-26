"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Button, Card, ErrorBox, Field, inputClass, Spinner } from "@/components/ui";
import { useApi } from "@/hooks/use-api";
import { apiFetch, ApiError } from "@/lib/api";
import type {
  AiUsageResponse,
  GuildRole,
  GuildSettings,
  TextChannelRow,
} from "@/lib/types";

const NONE = "";

/**
 * เลือก text channel จาก dropdown ไม่ใช่ให้พิมพ์ snowflake
 *
 * การให้กรอก id เองทำให้ผิดง่ายและตรวจไม่ได้ว่าเป็นห้องของ server นี้จริง
 * (backend ตรวจซ้ำอยู่แล้ว แต่ปล่อยให้ผู้ใช้ผิดก่อนแล้วค่อยฟ้องเป็น UX ที่แย่)
 */
function ChannelSelect({
  value,
  channels,
  onChange,
  emptyLabel,
}: {
  value: string | null;
  channels: TextChannelRow[];
  onChange: (value: string | null) => void;
  emptyLabel: string;
}) {
  // ห้องที่ตั้งไว้เดิมอาจถูกลบไปแล้ว ต้องยังแสดงให้เห็นว่าค่าปัจจุบันคืออะไร
  const missing = value !== null && !channels.some((channel) => channel.channelId === value);

  return (
    <select
      value={value ?? NONE}
      onChange={(event) => onChange(event.target.value === NONE ? null : event.target.value)}
      className={inputClass}
    >
      <option value={NONE}>{emptyLabel}</option>
      {missing && <option value={value}>ห้องที่ถูกลบแล้ว ({value})</option>}
      {channels.map((channel) => (
        <option key={channel.channelId} value={channel.channelId}>
          # {channel.name}
        </option>
      ))}
    </select>
  );
}

export default function SettingsPage() {
  const { guildId } = useParams<{ guildId: string }>();
  const settings = useApi<GuildSettings>(`/api/guilds/${guildId}/settings`);
  const textChannels = useApi<{ channels: TextChannelRow[] }>(
    `/api/guilds/${guildId}/text-channels`,
  );
  const roles = useApi<{ roles: GuildRole[] }>(`/api/guilds/${guildId}/roles`);
  const ai = useApi<AiUsageResponse>(`/api/guilds/${guildId}/ai/usage`);

  const [draft, setDraft] = useState<GuildSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (settings.data) setDraft(settings.data);
  }, [settings.data]);

  if (settings.loading || !draft) return <Spinner />;
  if (settings.error) return <ErrorBox message={settings.error.message} />;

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
        aiPromptChannelId: draft.aiPromptChannelId,
        aiEnabled: draft.aiEnabled,
        aiAllowedRoleIds: draft.aiAllowedRoleIds,
        aiMonthlyRequestLimit: draft.aiMonthlyRequestLimit,
        aiLogRetentionDays: draft.aiLogRetentionDays,
      }),
    })
      .then(() => {
        setSaved(true);
        settings.reload();
        ai.reload();
      })
      .catch((caught: unknown) => {
        setError(caught instanceof ApiError ? caught.message : "บันทึกไม่สำเร็จ");
      })
      .finally(() => setSaving(false));
  };

  return (
    <div className="space-y-6">
      <Card title="ตั้งค่า Server" description="มีผลกับทุกห้องใน server นี้">
        <div className="space-y-5">
          <Field
            label="Channel สำหรับแจ้งเตือนผู้ดูแล"
            hint="ใช้แจ้งเมื่อ bot ขาด permission หรือปลดระงับไม่สำเร็จ"
          >
            <ChannelSelect
              value={draft.notificationChannelId}
              channels={channels}
              emptyLabel="— ปิดการแจ้งเตือน —"
              onChange={(value) => setDraft({ ...draft, notificationChannelId: value })}
            />
          </Field>

          <Field label="Timezone" hint="ใช้กับ Scheduled Rules และการแสดงเวลาในรายงาน">
            <input
              value={draft.timezone}
              onChange={(event) => setDraft({ ...draft, timezone: event.target.value })}
              className={inputClass}
            />
          </Field>

          <Field
            label="เก็บประวัติการออกจากห้อง (วัน)"
            hint="ข้อมูลที่เก่ากว่านี้จะถูกลบอัตโนมัติ"
          >
            <input
              type="number"
              min={1}
              max={365}
              value={draft.leaveEventRetentionDays}
              onChange={(event) =>
                setDraft({ ...draft, leaveEventRetentionDays: Number(event.target.value) })
              }
              className={inputClass}
            />
          </Field>

          <div className="space-y-2 text-sm">
            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={draft.warningEnabled}
                onChange={(event) => setDraft({ ...draft, warningEnabled: event.target.checked })}
              />
              เตือนสมาชิกก่อนถึงเกณฑ์ระงับ
            </label>

            <label className="flex items-center gap-2">
              <input
                type="checkbox"
                checked={draft.dmNotificationsEnabled}
                onChange={(event) =>
                  setDraft({ ...draft, dmNotificationsEnabled: event.target.checked })
                }
              />
              ส่งการแจ้งเตือนทาง DM (ถ้าสมาชิกเปิดรับ)
            </label>
          </div>
        </div>
      </Card>

      <Card
        title="AI Assistant"
        description="ปิดไว้เป็นค่าเริ่มต้น — ต้องตั้งค่าครบทุกข้อจึงจะใช้ได้"
      >
        {/* บอกตรง ๆ ว่าเหลือต้องตั้งอะไร ไม่ใช่แค่ว่า "ใช้ไม่ได้" */}
        {ai.data && !ai.data.availability.available && (
          <div className="mb-5 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-800 dark:text-amber-300">
            <p className="font-medium">
              AI ยังใช้งานไม่ได้
              {ai.data.availability.systemLevel &&
                " — ติดที่ระดับระบบ ต้องแก้ที่ backend/.env"}
            </p>
            <ul className="mt-1 list-inside list-disc space-y-0.5">
              {ai.data.availability.blockers.map((blocker) => (
                <li key={blocker}>{blocker}</li>
              ))}
            </ul>
          </div>
        )}

        <div className="space-y-5">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={draft.aiEnabled}
              onChange={(event) => setDraft({ ...draft, aiEnabled: event.target.checked })}
            />
            เปิดใช้ AI สำหรับ server นี้
          </label>

          <Field
            label="Channel สำหรับพิมพ์ prompt ถาม AI"
            hint="เลือกได้ 1 ห้องต่อ server — ถามได้เฉพาะในห้องนี้"
          >
            <ChannelSelect
              value={draft.aiPromptChannelId}
              channels={channels}
              emptyLabel="— ยังไม่เลือก —"
              onChange={(value) => setDraft({ ...draft, aiPromptChannelId: value })}
            />
          </Field>

          <Field
            label="Role ที่ใช้ AI ได้"
            hint="ไม่เลือกเลย = เฉพาะผู้ที่มี Manage Server ขึ้นไป (เลือกได้สูงสุด 20)"
          >
            <div className="mt-1 max-h-40 space-y-1 overflow-y-auto rounded-lg border border-black/15 p-2 dark:border-white/20">
              {roles.data?.roles.length === 0 && (
                <p className="text-xs text-black/50 dark:text-white/50">
                  ไม่มี role ใน server นี้
                </p>
              )}
              {roles.data?.roles.map((role) => (
                <label key={role.id} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={draft.aiAllowedRoleIds.includes(role.id)}
                    onChange={(event) =>
                      setDraft({
                        ...draft,
                        aiAllowedRoleIds: event.target.checked
                          ? [...draft.aiAllowedRoleIds, role.id]
                          : draft.aiAllowedRoleIds.filter((id) => id !== role.id),
                      })
                    }
                  />
                  {role.name}
                </label>
              ))}
            </div>
          </Field>

          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="เพดาน request ต่อเดือน"
              hint="ปล่อยว่าง = ใช้เพดานของระบบ / 0 = ห้ามใช้"
            >
              <input
                type="number"
                min={0}
                value={draft.aiMonthlyRequestLimit ?? ""}
                onChange={(event) =>
                  setDraft({
                    ...draft,
                    aiMonthlyRequestLimit:
                      event.target.value === "" ? null : Number(event.target.value),
                  })
                }
                className={inputClass}
              />
            </Field>

            <Field label="เก็บ AI log (วัน)" hint="แยกจาก retention ของ voice event">
              <input
                type="number"
                min={1}
                max={365}
                value={draft.aiLogRetentionDays}
                onChange={(event) =>
                  setDraft({ ...draft, aiLogRetentionDays: Number(event.target.value) })
                }
                className={inputClass}
              />
            </Field>
          </div>
        </div>

        {ai.data && (
          <div className="mt-5 border-t border-black/10 pt-4 text-sm dark:border-white/10">
            <p className="mb-2 font-medium">การใช้งาน</p>
            <div className="grid gap-2 text-xs sm:grid-cols-2">
              <p>
                วันนี้: {ai.data.usage.today.requests} request ·{" "}
                {ai.data.usage.today.costUsd.toFixed(4)} /{" "}
                {ai.data.usage.limits.dailyBudgetUsd} USD
              </p>
              <p>
                เดือนนี้: {ai.data.usage.month.requests} request ·{" "}
                {ai.data.usage.month.costUsd.toFixed(4)} /{" "}
                {ai.data.usage.limits.monthlyBudgetUsd} USD
              </p>
            </div>
            {ai.data.usage.reasons.length > 0 && (
              <p className="mt-2 text-xs text-red-700 dark:text-red-400">
                {ai.data.usage.reasons.join(" · ")}
              </p>
            )}
          </div>
        )}

        <p className="mt-4 rounded-lg border border-black/10 bg-black/[0.03] p-3 text-xs text-black/60 dark:border-white/10 dark:bg-white/[0.04] dark:text-white/60">
          ยังไม่มี endpoint ที่เรียก AI จริง (Phase 5) — ตอนนี้บันทึกการตั้งค่า คุมงบ คุมสิทธิ์
          และ log ไว้ก่อน ค่าที่ตั้งจะมีผลทันทีเมื่อฟีเจอร์พร้อม
        </p>
      </Card>

      {error && <ErrorBox message={error} />}

      <div className="flex items-center gap-3">
        <Button onClick={save} disabled={saving}>
          {saving ? "กำลังบันทึก…" : "บันทึก"}
        </Button>
        {saved && (
          <span className="text-sm text-emerald-600 dark:text-emerald-400">บันทึกแล้ว</span>
        )}
      </div>
    </div>
  );
}
