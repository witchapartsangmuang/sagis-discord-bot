"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { Badge, Button, Card, Empty, ErrorBox, inputClass, Spinner } from "@/components/ui";
import { useApi } from "@/hooks/use-api";
import { apiFetch, ApiError } from "@/lib/api";
import { formatDateTime, formatDuration } from "@/lib/format";
import type { Cooldown, CooldownStatus } from "@/lib/types";

const STATUS_TABS: { value: CooldownStatus; label: string }[] = [
  { value: "ACTIVE", label: "กำลังระงับ" },
  { value: "EXPIRED", label: "หมดเวลาแล้ว" },
  { value: "MANUALLY_RELEASED", label: "ปลดโดยผู้ดูแล" },
  { value: "FAILED", label: "ล้มเหลว" },
];

function ReleaseForm({
  guildId,
  cooldownId,
  onDone,
}: {
  guildId: string;
  cooldownId: string;
  onDone: () => void;
}) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submit = () => {
    setBusy(true);
    setError(null);

    apiFetch(`/api/guilds/${guildId}/cooldowns/${cooldownId}/release`, {
      method: "POST",
      body: JSON.stringify({ reason }),
    })
      .then(onDone)
      .catch((caught: unknown) => {
        setError(caught instanceof ApiError ? caught.message : "ปลดระงับไม่สำเร็จ");
        setBusy(false);
      });
  };

  return (
    <div className="mt-3 space-y-3 rounded-lg bg-black/[0.03] p-3 dark:bg-white/[0.04]">
      <input
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        placeholder="เหตุผลที่ปลดระงับ (บันทึกลง Audit Log)"
        className={inputClass}
      />

      {error && <ErrorBox message={error} />}

      <div className="flex gap-2">
        <Button onClick={submit} disabled={busy || reason.trim().length < 3}>
          {busy ? "กำลังปลด…" : "ยืนยันปลดระงับ"}
        </Button>
        <Button variant="secondary" onClick={onDone} disabled={busy}>
          ยกเลิก
        </Button>
      </div>
    </div>
  );
}

export default function CooldownsPage() {
  const { guildId } = useParams<{ guildId: string }>();
  const [status, setStatus] = useState<CooldownStatus>("ACTIVE");
  const [releasingId, setReleasingId] = useState<string | null>(null);

  const cooldowns = useApi<{ cooldowns: Cooldown[] }>(
    `/api/guilds/${guildId}/cooldowns?status=${status}`,
  );

  return (
    <Card
      title="สมาชิกที่ถูกระงับ"
      description="ปลดก่อนกำหนดได้ โดยระบบจะคืน permission เดิมและบันทึกผู้กระทำ"
      actions={
        <div className="flex flex-wrap gap-1">
          {STATUS_TABS.map((tab) => (
            <button
              key={tab.value}
              onClick={() => setStatus(tab.value)}
              className={`rounded-lg px-2.5 py-1 text-xs font-medium transition ${
                status === tab.value
                  ? "bg-indigo-600 text-white"
                  : "border border-black/15 hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10"
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      }
    >
      {cooldowns.loading && <Spinner />}
      {cooldowns.error && <ErrorBox message={cooldowns.error.message} />}
      {cooldowns.data?.cooldowns.length === 0 && <Empty>ไม่มีรายการในสถานะนี้</Empty>}

      <ul className="divide-y divide-black/10 dark:divide-white/10">
        {cooldowns.data?.cooldowns.map((cooldown) => (
          <li key={cooldown.id} className="py-4 text-sm">
            <div className="flex flex-wrap items-center gap-3">
              <span className="font-mono text-xs">
                user {cooldown.userId} · ห้อง {cooldown.channelId}
              </span>

              {cooldown.status === "ACTIVE" && (
                <Badge tone="warning">เหลือ {formatDuration(cooldown.remainingSeconds)}</Badge>
              )}
              {cooldown.status === "FAILED" && <Badge tone="danger">ล้มเหลว</Badge>}

              <Badge>ออก {cooldown.triggerLeaveCount} ครั้ง</Badge>
              <Badge tone="info">คืนเป็น {cooldown.originalConnectState}</Badge>

              {cooldown.status === "ACTIVE" && releasingId !== cooldown.id && (
                <Button
                  variant="secondary"
                  onClick={() => setReleasingId(cooldown.id)}
                >
                  ปลดระงับ
                </Button>
              )}
            </div>

            <p className="mt-1 text-xs text-black/50 dark:text-white/50">
              ระงับ {formatDateTime(cooldown.lockedAt)} · ครบกำหนด{" "}
              {formatDateTime(cooldown.expiresAt)} · rule v{cooldown.ruleVersion}
              {cooldown.releaseReason && ` · เหตุผล: ${cooldown.releaseReason}`}
              {cooldown.failureReason && ` · ปัญหา: ${cooldown.failureReason}`}
            </p>

            {releasingId === cooldown.id && (
              <ReleaseForm
                guildId={guildId}
                cooldownId={cooldown.id}
                onDone={() => {
                  setReleasingId(null);
                  cooldowns.reload();
                }}
              />
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}
