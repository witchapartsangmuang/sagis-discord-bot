"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorBox, Field, inputClass, Spinner } from "@/components/ui";
import { useApi } from "@/hooks/use-api";
import { apiFetch, ApiError } from "@/lib/api";
import { formatDuration } from "@/lib/format";
import type { RuleValues, VoiceChannelRow } from "@/lib/types";

function RuleEditor({
  guildId,
  channel,
  onSaved,
}: {
  guildId: string;
  channel: VoiceChannelRow;
  onSaved: () => void;
}) {
  const [values, setValues] = useState<RuleValues>({
    windowSeconds: channel.rule.windowSeconds,
    allowedLeaveCount: channel.rule.allowedLeaveCount,
    cooldownSeconds: channel.rule.cooldownSeconds,
    countChannelMoves: channel.rule.countChannelMoves,
    enabled: channel.rule.enabled,
  });
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const save = () => {
    setSaving(true);
    setError(null);

    apiFetch(`/api/guilds/${guildId}/rules/${channel.channelId}`, {
      method: "PUT",
      body: JSON.stringify(values),
    })
      .then(onSaved)
      .catch((caught: unknown) => {
        setError(caught instanceof ApiError ? caught.message : "บันทึกไม่สำเร็จ");
      })
      .finally(() => setSaving(false));
  };

  return (
    <div className="mt-4 space-y-4 border-t border-black/10 pt-4 dark:border-white/10">
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="ช่วงเวลาตรวจสอบ (วินาที)" hint={formatDuration(values.windowSeconds)}>
          <input
            type="number"
            min={10}
            max={86400}
            value={values.windowSeconds}
            onChange={(event) =>
              setValues({ ...values, windowSeconds: Number(event.target.value) })
            }
            className={inputClass}
          />
        </Field>

        <Field label="อนุญาตให้ออก (ครั้ง)" hint={`ระงับเมื่อออกครั้งที่ ${values.allowedLeaveCount + 1}`}>
          <input
            type="number"
            min={0}
            max={1000}
            value={values.allowedLeaveCount}
            onChange={(event) =>
              setValues({ ...values, allowedLeaveCount: Number(event.target.value) })
            }
            className={inputClass}
          />
        </Field>

        <Field label="ระยะเวลาระงับ (วินาที)" hint={formatDuration(values.cooldownSeconds)}>
          <input
            type="number"
            min={10}
            max={86400}
            value={values.cooldownSeconds}
            onChange={(event) =>
              setValues({ ...values, cooldownSeconds: Number(event.target.value) })
            }
            className={inputClass}
          />
        </Field>
      </div>

      <div className="flex flex-wrap items-center gap-6 text-sm">
        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={values.enabled}
            onChange={(event) => setValues({ ...values, enabled: event.target.checked })}
          />
          เปิดใช้กฎที่ห้องนี้
        </label>

        <label className="flex items-center gap-2">
          <input
            type="checkbox"
            checked={values.countChannelMoves}
            onChange={(event) =>
              setValues({ ...values, countChannelMoves: event.target.checked })
            }
          />
          นับการย้ายไปห้องอื่นเป็นการออก
        </label>
      </div>

      {error && <ErrorBox message={error} />}

      <div className="flex items-center gap-3">
        <Button onClick={save} disabled={saving}>
          {saving ? "กำลังบันทึก…" : "บันทึกกฎ"}
        </Button>
        <span className="text-xs text-black/50 dark:text-white/50">
          บันทึกแล้ว bot ใช้ค่าใหม่ทันทีในเหตุการณ์ถัดไป
        </span>
      </div>
    </div>
  );
}

export default function ChannelsPage() {
  const { guildId } = useParams<{ guildId: string }>();
  const channels = useApi<{ channels: VoiceChannelRow[] }>(`/api/guilds/${guildId}/channels`);
  const [openChannelId, setOpenChannelId] = useState<string | null>(null);

  if (channels.loading) return <Spinner />;
  if (channels.error) return <ErrorBox message={channels.error.message} />;

  const rows = channels.data?.channels ?? [];

  return (
    <Card
      title="Voice Channel และกฎ"
      description="ห้องที่ยังไม่ตั้งกฎจะใช้ค่าเริ่มต้นของระบบ"
    >
      {rows.length === 0 && <Empty>ไม่พบ voice channel ใน server นี้</Empty>}

      <ul className="divide-y divide-black/10 dark:divide-white/10">
        {rows.map((channel) => (
          <li key={channel.channelId} className="py-4">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-medium">🔊 {channel.name}</span>

              {channel.rule.enabled ? (
                <Badge tone="success">เปิดกฎ</Badge>
              ) : (
                <Badge>ปิดกฎ</Badge>
              )}

              <Badge tone={channel.rule.source === "database" ? "info" : "neutral"}>
                {channel.rule.source === "database" ? `v${channel.rule.version}` : "ค่าเริ่มต้น"}
              </Badge>

              {!channel.botHealth.ok && (
                <Badge tone="danger">
                  ขาด permission: {channel.botHealth.missing.join(", ")}
                </Badge>
              )}

              <span className="ml-auto text-xs text-black/50 dark:text-white/50">
                {formatDuration(channel.rule.windowSeconds)} / {channel.rule.allowedLeaveCount} ครั้ง /{" "}
                {formatDuration(channel.rule.cooldownSeconds)}
              </span>

              <Button
                variant="secondary"
                onClick={() =>
                  setOpenChannelId(openChannelId === channel.channelId ? null : channel.channelId)
                }
              >
                {openChannelId === channel.channelId ? "ปิด" : "แก้กฎ"}
              </Button>
            </div>

            {openChannelId === channel.channelId && (
              <RuleEditor
                guildId={guildId}
                channel={channel}
                onSaved={() => {
                  setOpenChannelId(null);
                  channels.reload();
                }}
              />
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
