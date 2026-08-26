"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge, Button, Card, Empty, ErrorBox, inputClass, Spinner } from "@/components/ui";
import { useApi } from "@/hooks/use-api";
import { apiFetch, ApiError } from "@/lib/api";
import { countdownFrom, formatDateTime } from "@/lib/format";
import type { Cooldown, CooldownStatus, UserDisplay } from "@/lib/types";

const STATUS_TABS: { value: CooldownStatus; label: string }[] = [
  { value: "ACTIVE", label: "กำลังระงับ" },
  { value: "EXPIRED", label: "หมดเวลาแล้ว" },
  { value: "MANUALLY_RELEASED", label: "ปลดโดยผู้ดูแล" },
  { value: "FAILED", label: "ล้มเหลว" },
];

/**
 * นาฬิกาเดียวของหน้านี้
 *
 * ใช้ state ก้อนเดียวแล้วให้ทุกแถวคำนวณจากมัน ดีกว่าตั้ง interval แยกต่อแถว
 * เพราะจำนวน timer ไม่โตตามจำนวนรายการ และทุกแถวขยับพร้อมกัน
 *
 * หยุด tick เมื่อไม่ได้ดูแท็บ "กำลังระงับ" เพราะแท็บประวัติไม่มีอะไรต้องนับ
 */
function useClock(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    if (!active) return;

    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);

  return now;
}

function UserLabel({ user }: { user: UserDisplay }) {
  return (
    <span className="flex items-center gap-2">
      {user.avatarUrl ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={user.avatarUrl} alt="" className="size-6 rounded-full" />
      ) : (
        <span className="flex size-6 items-center justify-center rounded-full bg-black/10 text-[10px] font-semibold dark:bg-white/10">
          {user.displayName.slice(0, 2)}
        </span>
      )}
      <span className="font-medium">{user.displayName}</span>
      {!user.inGuild && <Badge>ออกจาก server แล้ว</Badge>}
    </span>
  );
}

function Countdown({ expiresAt, now }: { expiresAt: string; now: number }) {
  const { seconds, label, expired } = countdownFrom(expiresAt, now);

  if (expired) {
    return <Badge tone="info">ครบกำหนดแล้ว — รอระบบปลด</Badge>;
  }

  // ใกล้หมดเวลาให้เปลี่ยนสี เพื่อให้ผู้ดูแลเห็นว่าไม่ต้องรีบปลดเองก็ได้
  return (
    <Badge tone={seconds <= 60 ? "success" : "warning"}>
      เหลือ <span className="font-mono tabular-nums">{label}</span>
    </Badge>
  );
}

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

  const isActiveTab = status === "ACTIVE";
  const now = useClock(isActiveTab);

  const rows = cooldowns.data?.cooldowns ?? [];

  /**
   * แถวที่นับถอยหลังถึง 0 แล้วยังอยู่ในรายการ = กำลังรอ scheduler กวาด
   * ดึงข้อมูลใหม่เป็นระยะเพื่อให้แถวหายไปเองเมื่อถูกปลด ไม่ต้องกด refresh
   */
  const hasExpired = isActiveTab && rows.some((row) => new Date(row.expiresAt).getTime() <= now);

  useEffect(() => {
    if (!hasExpired) return;

    const timer = setInterval(() => cooldowns.reload(), 10_000);
    return () => clearInterval(timer);
  }, [hasExpired, cooldowns.reload]);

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
      {!cooldowns.loading && rows.length === 0 && <Empty>ไม่มีรายการในสถานะนี้</Empty>}

      <ul className="divide-y divide-black/10 dark:divide-white/10">
        {rows.map((cooldown) => (
          <li key={cooldown.id} className="py-4 text-sm">
            <div className="flex flex-wrap items-center gap-3">
              <UserLabel user={cooldown.user} />

              <span className="text-black/50 dark:text-white/50">
                🔊 {cooldown.channel.name}
              </span>

              {cooldown.status === "ACTIVE" && (
                <Countdown expiresAt={cooldown.expiresAt} now={now} />
              )}
              {cooldown.status === "FAILED" && <Badge tone="danger">ล้มเหลว</Badge>}

              <Badge>ออก {cooldown.triggerLeaveCount} ครั้ง</Badge>
              <Badge tone="info">คืนเป็น {cooldown.originalConnectState}</Badge>

              {cooldown.status === "ACTIVE" && releasingId !== cooldown.id && (
                <Button variant="secondary" onClick={() => setReleasingId(cooldown.id)}>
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

            <p className="mt-0.5 font-mono text-[10px] text-black/30 dark:text-white/30">
              user {cooldown.user.id} · channel {cooldown.channel.id}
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
