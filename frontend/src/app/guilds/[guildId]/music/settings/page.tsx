"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { Button, Card, ErrorBox, Field, inputClass, Spinner, Toggle } from "@/components/ui";
import { useApi } from "@/hooks/use-api";
import { ApiError, apiFetch } from "@/lib/api";
import { formatClock, formatDuration } from "@/lib/format";
import type { GuildRole, GuildSettings, MusicState } from "@/lib/types";

/**
 * ตั้งค่าฟีเจอร์เพลงระดับ server
 *
 * ## ทำไมแยกจากหน้า Settings รวม
 *
 * หน้า Settings เป็นค่าของ **rule engine** (timezone, การแจ้งเตือน, retention)
 * ซึ่งเป็นหน้าที่หลักของระบบ ส่วนเพลงเป็นฟีเจอร์เสริมที่ปิดได้ทั้งก้อน การเอามา
 * ปนกันทำให้สวิตช์ที่ปิดแล้วไม่กระทบอะไรเลย ไปนั่งอยู่ข้างค่าที่ปิดแล้วกฎหยุดทำงาน
 * — แบบเดียวกับที่ AI มีหน้าของตัวเองอยู่แล้ว
 */
export default function MusicSettingsPage() {
  const { guildId } = useParams<{ guildId: string }>();
  const settings = useApi<GuildSettings>(`/api/guilds/${guildId}/settings`);
  const roles = useApi<{ roles: GuildRole[] }>(`/api/guilds/${guildId}/roles`);
  const music = useApi<MusicState>(`/api/guilds/${guildId}/music/state`);

  const [edits, setEdits] = useState<GuildSettings | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  /** ยึดค่าจาก server จนกว่าผู้ใช้จะแก้ — รูปแบบเดียวกับหน้า AI */
  const draft = edits ?? settings.data;

  if (settings.error) return <ErrorBox message={settings.error.message} />;
  if (!draft) return <Spinner />;

  const save = () => {
    setSaving(true);
    setError(null);
    setSaved(false);

    apiFetch(`/api/guilds/${guildId}/settings`, {
      method: "PATCH",
      body: JSON.stringify({
        musicEnabled: draft.musicEnabled,
        musicAllowedRoleIds: draft.musicAllowedRoleIds,
        musicMaxDurationSeconds: draft.musicMaxDurationSeconds,
      }),
    })
      .then(() => {
        setSaved(true);
        setEdits(null);
        settings.reload();
        music.reload();
      })
      .catch((caught: unknown) => {
        setError(caught instanceof ApiError ? caught.message : "Failed to save");
      })
      .finally(() => setSaving(false));
  };

  const availability = music.data?.availability;
  const limits = music.data?.limits;

  return (
    <div className="space-y-6">
      {availability && !availability.available && (
        <div className="rounded-lg border border-warning/30 bg-warning/10 p-4 text-sm text-warning">
          <p className="font-medium">
            Music is not available yet
            {availability.systemLevel &&
              " — blocked at the system level; fix it in backend/.env"}
          </p>
          <ul className="mt-2 list-inside list-disc space-y-0.5 text-xs">
            {availability.blockers.map((blocker) => (
              <li key={blocker}>{blocker}</li>
            ))}
          </ul>
        </div>
      )}

      <Card title="1 · Access" description="Who may queue music on this server">
        <div className="space-y-5">
          <Toggle
            checked={draft.musicEnabled}
            onChange={(checked) => setEdits({ ...draft, musicEnabled: checked })}
            label="Enable music for this server"
            hint="MUSIC_ENABLED must also be on at the system level"
          />

          <Field
            label="Roles allowed to use the music commands"
            hint="None ticked = anybody in the voice channel may queue (up to 20)"
          >
            <div className="mt-1 max-h-40 space-y-1 overflow-y-auto rounded-lg border border-line p-2">
              {roles.data?.roles.length === 0 && (
                <p className="text-xs text-muted">No roles in this server</p>
              )}
              {roles.data?.roles.map((role) => (
                <Toggle
                  key={role.id}
                  size="sm"
                  checked={draft.musicAllowedRoleIds.includes(role.id)}
                  onChange={(checked) =>
                    setEdits({
                      ...draft,
                      musicAllowedRoleIds: checked
                        ? [...draft.musicAllowedRoleIds, role.id]
                        : draft.musicAllowedRoleIds.filter((id) => id !== role.id),
                    })
                  }
                  label={role.name}
                />
              ))}
            </div>
          </Field>

          <p className="text-xs text-muted">
            Moderators bypass this list, and this is separate from having to be in the same voice
            channel as the bot to skip or stop.
          </p>
        </div>
      </Card>

      <Card title="2 · Limits" description="Ceilings for this server, inside the system ceilings">
        <div className="grid gap-4 sm:grid-cols-2">
          <Field
            label="Max track length (seconds)"
            hint="Empty = use the system ceiling. Live streams are always rejected."
          >
            <input
              type="number"
              min={30}
              max={21600}
              value={draft.musicMaxDurationSeconds ?? ""}
              onChange={(event) =>
                setEdits({
                  ...draft,
                  musicMaxDurationSeconds:
                    event.target.value === "" ? null : Number(event.target.value),
                })
              }
              className={inputClass}
            />
          </Field>

          <div className="text-sm">
            <p className="font-medium">In effect right now</p>
            <ul className="mt-1 space-y-0.5 text-xs text-muted">
              {/*
                แสดงค่าที่ใช้จริง ไม่ใช่ค่าที่กรอก — ค่าของ guild ถูกบีบด้วยเพดาน
                ของระบบเสมอ การเห็นแค่ช่องกรอกทำให้เข้าใจว่าตั้งได้ตามใจ แล้วงงว่า
                ทำไมคลิปที่อยู่ในเพดานที่ตัวเองตั้งยังถูกปฏิเสธ
              */}
              <li>
                Max track length:{" "}
                {limits ? formatClock(limits.maxDurationSeconds) : "— bot unreachable"}
              </li>
              <li>Max queue size: {limits ? `${limits.maxQueueSize} tracks` : "—"}</li>
              <li>
                Leaves the channel after:{" "}
                {limits ? formatDuration(limits.idleDisconnectSeconds) : "—"}
              </li>
            </ul>
          </div>
        </div>
      </Card>

      {error && <ErrorBox message={error} />}

      <div className="flex items-center gap-3">
        <Button onClick={save} disabled={edits === null} loading={saving}>
          Save changes
        </Button>
        {saved && edits === null && <span className="text-sm text-success">Saved</span>}
      </div>
    </div>
  );
}
