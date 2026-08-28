"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import {
  Badge,
  Button,
  Card,
  Empty,
  ErrorBox,
  Field,
  inputClass,
  Spinner,
  Toggle,
} from "@/components/ui";
import { useApi } from "@/hooks/use-api";
import { apiFetch, ApiError } from "@/lib/api";
import { formatDateTime, formatDuration } from "@/lib/format";
import type { RuleHistoryEntry, RuleSnapshot, VoiceChannelRow, RuleValues } from "@/lib/types";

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
        setError(caught instanceof ApiError ? caught.message : "Failed to save");
      })
      .finally(() => setSaving(false));
  };

  return (
    <div className="mt-4 space-y-4 border-t border-line pt-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Detection window (seconds)" hint={formatDuration(values.windowSeconds)}>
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

        <Field label="Allowed leaves" hint={`Locks on leave #${values.allowedLeaveCount + 1}`}>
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

        <Field label="Cooldown duration (seconds)" hint={formatDuration(values.cooldownSeconds)}>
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

      <div className="flex flex-wrap items-center gap-x-8 gap-y-3">
        <Toggle
          checked={values.enabled}
          onChange={(checked) => setValues({ ...values, enabled: checked })}
          label="Enable the rule for this channel"
        />

        <Toggle
          checked={values.countChannelMoves}
          onChange={(checked) => setValues({ ...values, countChannelMoves: checked })}
          label="Count moving to another channel as a leave"
        />
      </div>

      {error && <ErrorBox message={error} />}

      <div className="flex items-center gap-3">
        <Button onClick={save} loading={saving}>
          Save rule
        </Button>
        <span className="text-xs text-muted">
          Once saved, the bot uses the new values from the next event on
        </span>
      </div>
    </div>
  );
}

/** field ที่แสดงเมื่อเทียบ before/after — ตัด version ออกเพราะขึ้นทุกครั้งอยู่แล้ว */
const TRACKED: { key: keyof RuleSnapshot; label: string; seconds?: boolean }[] = [
  { key: "enabled", label: "Rule" },
  { key: "windowSeconds", label: "Window", seconds: true },
  { key: "allowedLeaveCount", label: "Allowed leaves" },
  { key: "cooldownSeconds", label: "Cooldown", seconds: true },
  { key: "countChannelMoves", label: "Count moves" },
  { key: "progressiveEnabled", label: "Progressive" },
  { key: "escalationResetSeconds", label: "Escalation reset", seconds: true },
];

const show = (value: unknown, seconds?: boolean): string => {
  if (typeof value === "boolean") return value ? "on" : "off";
  if (typeof value === "number") return seconds ? formatDuration(value) : String(value);
  if (Array.isArray(value)) return value.join(", ") || "—";
  return String(value ?? "—");
};

/**
 * Phase 3 item 9 — Rule Change History
 *
 * อยู่ใต้ห้องที่แก้ ไม่ใช่แท็บแยก เพราะเป็นข้อมูลรายห้อง ถ้าแยกหน้าผู้ดูแลต้อง
 * จำเองว่าเพิ่งแก้ห้องไหนแล้วไปเปิดอีกที่
 *
 * เทียบ before/after แล้วแสดงเฉพาะ field ที่เปลี่ยนจริง การโชว์ทั้ง snapshot
 * ทำให้หาไม่เจอว่าใครเปลี่ยนอะไร ซึ่งเป็นคำถามเดียวที่หน้านี้ต้องตอบ
 */
function RuleHistory({ guildId, channelId }: { guildId: string; channelId: string }) {
  const history = useApi<{ history: RuleHistoryEntry[] }>(
    `/api/guilds/${guildId}/rules/history?channelId=${channelId}`,
  );

  if (history.loading) return <Spinner label="Loading history" />;
  if (history.error) return <ErrorBox message={history.error.message} />;

  const rows = history.data?.history ?? [];
  if (rows.length === 0) {
    return <Empty>No rule changes recorded for this channel</Empty>;
  }

  return (
    <ul className="mt-3 space-y-3 rounded-lg bg-canvas p-3">
      {rows.map((entry) => {
        const changes = entry.before
          ? TRACKED.filter(
              (field) =>
                show(entry.before?.[field.key]) !== show(entry.after[field.key]),
            )
          : [];

        return (
          <li key={entry.id} className="text-xs">
            <p className="text-faint">
              {formatDateTime(entry.createdAt)} · v{entry.after.version} · by{" "}
              <span className="font-mono">{entry.actorUserId}</span>
            </p>

            {entry.before === null ? (
              <p className="mt-1">Rule created</p>
            ) : changes.length === 0 ? (
              <p className="mt-1 text-muted">Saved without changing any value</p>
            ) : (
              <ul className="mt-1 space-y-0.5">
                {changes.map((field) => (
                  <li key={String(field.key)}>
                    {field.label}:{" "}
                    <span className="text-muted line-through">
                      {show(entry.before?.[field.key], field.seconds)}
                    </span>{" "}
                    → <span className="font-medium">{show(entry.after[field.key], field.seconds)}</span>
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}

export default function ChannelsPage() {
  const { guildId } = useParams<{ guildId: string }>();
  const channels = useApi<{ channels: VoiceChannelRow[] }>(`/api/guilds/${guildId}/channels`);
  const [openChannelId, setOpenChannelId] = useState<string | null>(null);
  const [historyChannelId, setHistoryChannelId] = useState<string | null>(null);

  if (channels.loading) return <Spinner />;
  if (channels.error) return <ErrorBox message={channels.error.message} />;

  const rows = channels.data?.channels ?? [];

  return (
    <Card
      title="Voice channels & rules"
      description="Channels without a rule fall back to the system defaults"
    >
      {rows.length === 0 && <Empty>No voice channels found in this server</Empty>}

      <ul className="divide-y divide-line">
        {rows.map((channel) => (
          <li key={channel.channelId} className="py-4">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-medium">🔊 {channel.name}</span>

              {channel.rule.enabled ? (
                <Badge tone="success">Rule on</Badge>
              ) : (
                <Badge>Rule off</Badge>
              )}

              <Badge tone={channel.rule.source === "database" ? "info" : "neutral"}>
                {channel.rule.source === "database" ? `v${channel.rule.version}` : "Default"}
              </Badge>

              {!channel.botHealth.ok && (
                <Badge tone="danger">
                  Missing permission: {channel.botHealth.missing.join(", ")}
                </Badge>
              )}

              <span className="ml-auto text-xs text-muted">
                {formatDuration(channel.rule.windowSeconds)} / {channel.rule.allowedLeaveCount} leaves /{" "}
                {formatDuration(channel.rule.cooldownSeconds)}
              </span>

              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  setOpenChannelId(openChannelId === channel.channelId ? null : channel.channelId)
                }
              >
                {openChannelId === channel.channelId ? "X" : "Edit rule"}
              </Button>

              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  setHistoryChannelId(
                    historyChannelId === channel.channelId ? null : channel.channelId,
                  )
                }
              >
                {historyChannelId === channel.channelId ? "Hide history" : "History"}
              </Button>
            </div>

            {historyChannelId === channel.channelId && (
              <RuleHistory guildId={guildId} channelId={channel.channelId} />
            )}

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
