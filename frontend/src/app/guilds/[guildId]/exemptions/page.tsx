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
        setError(caught instanceof ApiError ? caught.message : "เพิ่มไม่สำเร็จ");
      })
      .finally(() => setBusy(false));
  };

  const remove = (id: string) => {
    apiFetch(`/api/guilds/${guildId}/exemptions/${id}`, { method: "DELETE" })
      .then(() => exemptions.reload())
      .catch((caught: unknown) => {
        setError(caught instanceof ApiError ? caught.message : "ลบไม่สำเร็จ");
      });
  };

  return (
    <div className="space-y-6">
      <Card
        title="เพิ่มรายการยกเว้น"
        description="Bot ถูกยกเว้นอยู่แล้วเสมอ ไม่ต้องเพิ่มเอง"
      >
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="ประเภท">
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
            label={kind === "ROLE" ? "เลือก Role" : "Discord User ID"}
            hint={kind === "USER" ? "เปิด Developer Mode ใน Discord เพื่อคัดลอก ID" : undefined}
          >
            {kind === "ROLE" ? (
              <select
                value={targetId}
                onChange={(event) => setTargetId(event.target.value)}
                className={inputClass}
              >
                <option value="">— เลือก —</option>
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

          <Field label="หมายเหตุ">
            <input
              value={note}
              onChange={(event) => setNote(event.target.value)}
              placeholder="เช่น ทีมงาน"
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
          <Button onClick={add} disabled={busy || !/^\d{17,20}$/.test(targetId)}>
            {busy ? "กำลังเพิ่ม…" : "เพิ่มรายการยกเว้น"}
          </Button>
        </div>
      </Card>

      <Card title="รายการยกเว้นปัจจุบัน">
        {exemptions.loading && <Spinner />}
        {exemptions.data?.exemptions.length === 0 && <Empty>ยังไม่มีรายการยกเว้น</Empty>}

        <ul className="divide-y divide-black/10 dark:divide-white/10">
          {exemptions.data?.exemptions.map((exemption) => (
            <li key={exemption.id} className="flex items-center gap-3 py-3 text-sm">
              <Badge tone={exemption.kind === "ROLE" ? "info" : "neutral"}>
                {exemption.kind}
              </Badge>

              <span className="font-medium">
                {exemption.kind === "ROLE" ? roleName(exemption.targetId) : exemption.targetId}
              </span>

              {exemption.note && (
                <span className="text-black/50 dark:text-white/50">{exemption.note}</span>
              )}

              <Button variant="danger" onClick={() => remove(exemption.id)}>
                ลบ
              </Button>
            </li>
          ))}
        </ul>
      </Card>
    </div>
  );
}
