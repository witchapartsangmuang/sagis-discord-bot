"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Button, Card, ErrorBox, Field, inputClass, Spinner } from "@/components/ui";
import { useApi } from "@/hooks/use-api";
import { apiFetch, ApiError } from "@/lib/api";
import type { GuildSettings } from "@/lib/types";

export default function SettingsPage() {
  const { guildId } = useParams<{ guildId: string }>();
  const settings = useApi<GuildSettings>(`/api/guilds/${guildId}/settings`);

  const [draft, setDraft] = useState<GuildSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (settings.data) setDraft(settings.data);
  }, [settings.data]);

  if (settings.loading || !draft) return <Spinner />;
  if (settings.error) return <ErrorBox message={settings.error.message} />;

  const save = () => {
    setSaving(true);
    setError(null);
    setSaved(false);

    apiFetch(`/api/guilds/${guildId}/settings`, {
      method: "PATCH",
      body: JSON.stringify({
        notificationChannelId: draft.notificationChannelId || null,
        timezone: draft.timezone,
        warningEnabled: draft.warningEnabled,
        dmNotificationsEnabled: draft.dmNotificationsEnabled,
        leaveEventRetentionDays: draft.leaveEventRetentionDays,
      }),
    })
      .then(() => setSaved(true))
      .catch((caught: unknown) => {
        setError(caught instanceof ApiError ? caught.message : "บันทึกไม่สำเร็จ");
      })
      .finally(() => setSaving(false));
  };

  return (
    <Card title="ตั้งค่า Server" description="มีผลกับทุกห้องใน server นี้">
      <div className="space-y-5">
        <Field
          label="Channel สำหรับแจ้งเตือนผู้ดูแล"
          hint="ใช้แจ้งเมื่อ bot ขาด permission หรือปลดระงับไม่สำเร็จ — ปล่อยว่างเพื่อปิด"
        >
          <input
            value={draft.notificationChannelId ?? ""}
            onChange={(event) =>
              setDraft({ ...draft, notificationChannelId: event.target.value || null })
            }
            placeholder="Channel ID"
            className={inputClass}
          />
        </Field>

        <Field label="Timezone" hint="ใช้แสดงเวลาในรายงาน">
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

        {error && <ErrorBox message={error} />}

        <div className="flex items-center gap-3">
          <Button onClick={save} disabled={saving}>
            {saving ? "กำลังบันทึก…" : "บันทึก"}
          </Button>
          {saved && <span className="text-sm text-emerald-600 dark:text-emerald-400">บันทึกแล้ว</span>}
        </div>
      </div>
    </Card>
  );
}
