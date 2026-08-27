"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorBox, Field, inputClass, Spinner } from "@/components/ui";
import { useApi } from "@/hooks/use-api";
import { apiFetch, ApiError } from "@/lib/api";
import { DAY_LABELS, formatDuration, formatMinuteOfDay, parseMinuteOfDay } from "@/lib/format";
import type { GuildSettings, ScheduledRule, VoiceChannelRow } from "@/lib/types";

type Draft = {
    channelId: string;
    dayOfWeek: number;
    start: string;
    end: string;
    windowSeconds: string;
    allowedLeaveCount: string;
    cooldownSeconds: string;
    priority: string;
    note: string;
};

const EMPTY_DRAFT: Draft = {
    channelId: "",
    dayOfWeek: 1,
    start: "20:00",
    end: "23:00",
    windowSeconds: "",
    allowedLeaveCount: "",
    cooldownSeconds: "",
    priority: "0",
    note: "",
};

/** ปล่อยว่าง = ไม่ทับค่านั้น ต้องส่ง null ไม่ใช่ 0 ไม่งั้นกลายเป็นทับด้วยศูนย์ */
const optionalNumber = (value: string): number | null =>
    value.trim() === "" ? null : Number(value);

function ScheduleForm({
    guildId,
    channels,
    onCreated,
}: {
    guildId: string;
    channels: VoiceChannelRow[];
    onCreated: () => void;
}) {
    const [draft, setDraft] = useState<Draft>(EMPTY_DRAFT);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const startMinute = parseMinuteOfDay(draft.start);
    const endMinute = parseMinuteOfDay(draft.end);

    const overrides = [draft.windowSeconds, draft.allowedLeaveCount, draft.cooldownSeconds];
    const hasOverride = overrides.some((value) => value.trim() !== "");

    // backend ปฏิเสธทั้งสองกรณีนี้อยู่แล้ว แต่บอกล่วงหน้าดีกว่าปล่อยให้กดแล้วค่อยฟ้อง
    const invalid =
        draft.channelId === "" ||
        startMinute === null ||
        endMinute === null ||
        startMinute === endMinute ||
        !hasOverride;

    const submit = () => {
        setBusy(true);
        setError(null);

        apiFetch(`/api/guilds/${guildId}/schedules`, {
            method: "POST",
            body: JSON.stringify({
                channelId: draft.channelId,
                dayOfWeek: draft.dayOfWeek,
                startMinute,
                endMinute,
                windowSeconds: optionalNumber(draft.windowSeconds),
                allowedLeaveCount: optionalNumber(draft.allowedLeaveCount),
                cooldownSeconds: optionalNumber(draft.cooldownSeconds),
                enabled: true,
                priority: Number(draft.priority || "0"),
                note: draft.note.trim() || undefined,
            }),
        })
            .then(() => {
                setDraft(EMPTY_DRAFT);
        onCreated();
      })
      .catch((caught: unknown) => {
        setError(caught instanceof ApiError ? caught.message : "Failed to add");
      })
      .finally(() => setBusy(false));
  };

  return (
    <Card
      title="Add a scheduled override"
      description="Overrides the channel rule while the window is active — leave a field blank to keep the channel value"
    >
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Channel">
          <select
            value={draft.channelId}
            onChange={(event) => setDraft({ ...draft, channelId: event.target.value })}
            className={inputClass}
          >
            <option value="">— Select —</option>
            {channels.map((channel) => (
              <option key={channel.channelId} value={channel.channelId}>
                {channel.name}
              </option>
            ))}
          </select>
        </Field>

        <Field label="Day">
          <select
            value={draft.dayOfWeek}
            onChange={(event) => setDraft({ ...draft, dayOfWeek: Number(event.target.value) })}
            className={inputClass}
          >
            {DAY_LABELS.map((label, index) => (
              <option key={label} value={index}>
                {label}
              </option>
            ))}
          </select>
        </Field>

        <Field
          label="From"
          hint={startMinute === null ? "Use HH:MM" : undefined}
        >
          <input
            value={draft.start}
            onChange={(event) => setDraft({ ...draft, start: event.target.value })}
            placeholder="20:00"
            className={inputClass}
          />
        </Field>

        <Field
          label="To"
          hint={
            startMinute !== null && endMinute !== null && startMinute > endMinute
              ? "Crosses midnight — the day above is the day it starts"
              : endMinute === null
                ? "Use HH:MM"
                : undefined
          }
        >
          <input
            value={draft.end}
            onChange={(event) => setDraft({ ...draft, end: event.target.value })}
            placeholder="23:00"
            className={inputClass}
          />
        </Field>
      </div>

      <div className="mt-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field
          label="Detection window (seconds)"
          hint={draft.windowSeconds ? formatDuration(Number(draft.windowSeconds)) : "unchanged"}
        >
          <input
            type="number"
            min={10}
            max={86400}
            value={draft.windowSeconds}
            onChange={(event) => setDraft({ ...draft, windowSeconds: event.target.value })}
            className={inputClass}
          />
        </Field>

        <Field label="Allowed leaves" hint={draft.allowedLeaveCount ? undefined : "unchanged"}>
          <input
            type="number"
            min={0}
            max={1000}
            value={draft.allowedLeaveCount}
            onChange={(event) => setDraft({ ...draft, allowedLeaveCount: event.target.value })}
            className={inputClass}
          />
        </Field>

        <Field
          label="Cooldown duration (seconds)"
          hint={draft.cooldownSeconds ? formatDuration(Number(draft.cooldownSeconds)) : "unchanged"}
        >
          <input
            type="number"
            min={10}
            max={86400}
            value={draft.cooldownSeconds}
            onChange={(event) => setDraft({ ...draft, cooldownSeconds: event.target.value })}
            className={inputClass}
          />
        </Field>

        <Field label="Priority" hint="Higher wins when windows overlap">
          <input
            type="number"
            min={0}
            max={100}
            value={draft.priority}
            onChange={(event) => setDraft({ ...draft, priority: event.target.value })}
            className={inputClass}
          />
        </Field>
      </div>

      <div className="mt-4">
        <Field label="Note">
          <input
            value={draft.note}
            onChange={(event) => setDraft({ ...draft, note: event.target.value })}
            placeholder="e.g. stricter on raid night"
            className={inputClass}
          />
        </Field>
      </div>

      {error && (
        <div className="mt-4">
          <ErrorBox message={error} />
        </div>
      )}

      <div className="mt-4 flex items-center gap-3">
        <Button onClick={submit} disabled={busy || invalid}>
          {busy ? "Adding…" : "Add schedule"}
        </Button>
        {!hasOverride && (
          <span className="text-xs text-faint">Set at least one value to override.</span>
        )}
      </div>
    </Card>
  );
}

export default function SchedulesPage() {
  const { guildId } = useParams<{ guildId: string }>();
  const schedules = useApi<{ schedules: ScheduledRule[] }>(`/api/guilds/${guildId}/schedules`);
  const channels = useApi<{ channels: VoiceChannelRow[] }>(`/api/guilds/${guildId}/channels`);
  const settings = useApi<GuildSettings>(`/api/guilds/${guildId}/settings`);
  const [error, setError] = useState<string | null>(null);

  const channelName = (id: string) =>
    channels.data?.channels.find((channel) => channel.channelId === id)?.name ?? id;

  const remove = (id: string) => {
    apiFetch(`/api/guilds/${guildId}/schedules/${id}`, { method: "DELETE" })
      .then(() => schedules.reload())
      .catch((caught: unknown) => {
        setError(caught instanceof ApiError ? caught.message : "Failed to remove");
      });
  };

  if (channels.loading) return <Spinner />;

  const rows = schedules.data?.schedules ?? [];

  return (
    <div className="space-y-6">
      <ScheduleForm
        guildId={guildId}
        channels={channels.data?.channels ?? []}
        onCreated={() => schedules.reload()}
      />

      <Card
        title="Active schedules"
        description={`Times follow the server timezone${settings.data ? ` — ${settings.data.timezone}` : ""}`}
      >
        {schedules.loading && <Spinner />}
        {schedules.error && <ErrorBox message={schedules.error.message} />}
        {error && <ErrorBox message={error} />}
        {!schedules.loading && rows.length === 0 && <Empty>No scheduled overrides yet</Empty>}

        <ul className="divide-y divide-line">
          {rows.map((schedule) => {
            const overnight = schedule.startMinute > schedule.endMinute;

            return (
              <li key={schedule.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                <Badge tone={schedule.enabled ? "success" : "neutral"}>
                  {DAY_LABELS[schedule.dayOfWeek]} {formatMinuteOfDay(schedule.startMinute)}–
                  {formatMinuteOfDay(schedule.endMinute)}
                </Badge>

                {overnight && <Badge tone="info">crosses midnight</Badge>}

                <span className="font-medium">🔊 {channelName(schedule.channelId)}</span>

                <span className="text-muted">
                  {[
                    schedule.windowSeconds !== null &&
                      `window ${formatDuration(schedule.windowSeconds)}`,
                    schedule.allowedLeaveCount !== null &&
                      `${schedule.allowedLeaveCount} leaves`,
                    schedule.cooldownSeconds !== null &&
                      `cooldown ${formatDuration(schedule.cooldownSeconds)}`,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>

                {schedule.priority > 0 && <Badge>priority {schedule.priority}</Badge>}

                {schedule.note && <span className="text-faint">{schedule.note}</span>}

                <span className="ml-auto">
                  <Button variant="danger" onClick={() => remove(schedule.id)}>
                    Remove
                  </Button>
                </span>
              </li>
            );
          })}
        </ul>
      </Card>
    </div>
  );
}
