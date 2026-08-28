"use client";

import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { Badge, Button, Card, Chip, Empty, ErrorBox, inputClass, Spinner } from "@/components/ui";
import { useApi } from "@/hooks/use-api";
import { apiFetch, ApiError } from "@/lib/api";
import { UserLabel } from "@/components/user-label";
import { countdownFrom, formatDateTime, formatDuration } from "@/lib/format";
import type {
  Cooldown,
  CooldownEvidence,
  CooldownStatus,
} from "@/lib/types";

const STATUS_TABS: { value: CooldownStatus; label: string }[] = [
  { value: "ACTIVE", label: "Active" },
  { value: "EXPIRED", label: "Expired" },
  { value: "MANUALLY_RELEASED", label: "Manually released" },
  { value: "FAILED", label: "Failed" },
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

  /**
   * ## ทำไมการล้างค่าค้างต้องอยู่ใน `setTimeout` ไม่ใช่ใน body ของ effect
   *
   * ค่า `now` ค้างอยู่ที่เวลาที่หยุด tick ครั้งก่อน พอกลับมาแท็บนี้จึงต้องล้างก่อน
   * ไม่ให้เห็นเวลาเก่าค้างหนึ่งวินาที เดิมเรียก `setNow(Date.now())` ตรง ๆ ใน effect
   * ซึ่งเป็น setState แบบ synchronous ที่ทำให้ React render ซ้อนรอบทันที
   * (`react-hooks/set-state-in-effect`)
   *
   * ทางที่ดูสั้นกว่าคือ `return Date.now()` ตอน render ไปเลย แต่ `react-hooks/purity`
   * ห้ามเรียกฟังก์ชันที่ไม่ pure ระหว่าง render เพราะค่าจะไม่คงที่ระหว่างรอบ render
   * ของ concurrent rendering
   *
   * `setTimeout(…, 0)` ทำให้ setState ไปเกิดใน callback รอบถัดไปแทน ได้ทั้งค่าที่สด
   * และไม่ผิดกฎทั้งสองข้อ ผู้ใช้มองไม่เห็นความต่างเพราะเป็นแค่ macrotask เดียว
   */
  useEffect(() => {
    if (!active) return;

    const immediate = setTimeout(() => setNow(Date.now()), 0);
    const timer = setInterval(() => setNow(Date.now()), 1000);

    return () => {
      clearTimeout(immediate);
      clearInterval(timer);
    };
  }, [active]);

  return now;
}

function Countdown({ expiresAt, now }: { expiresAt: string; now: number }) {
  const { seconds, label, expired } = countdownFrom(expiresAt, now);

  if (expired) {
    return <Badge tone="info">Expired — waiting for release</Badge>;
  }

  // ใกล้หมดเวลาให้เปลี่ยนสี เพื่อให้ผู้ดูแลเห็นว่าไม่ต้องรีบปลดเองก็ได้
  return (
    <Badge tone={seconds <= 60 ? "success" : "warning"}>
      Ends in <span className="font-mono tabular-nums">{label}</span>
    </Badge>
  );
}

const EVENT_TONE = {
  JOIN: "neutral",
  LEAVE: "warning",
  MOVE: "info",
} as const;

/**
 * หลักฐานที่ระบบใช้ตัดสินระงับ
 *
 * โหลดตอนกางเท่านั้น เพราะหน้านี้แสดงได้ทีละหลายสิบแถว ถ้าดึงล่วงหน้าทุกแถว
 * จะยิง request ตามจำนวนรายการโดยที่ผู้ดูแลอาจไม่เปิดดูสักอัน
 *
 * แสดง **ทุกเหตุการณ์** รวมที่ไม่ถูกนับ เพื่อให้เห็นว่าอะไรถูกตัดออกเพราะอะไร —
 * เป็นข้อมูลชุดเดียวกับที่ควรใช้ประกอบการพิจารณา appeal
 */
function Evidence({ guildId, cooldownId }: { guildId: string; cooldownId: string }) {
  const evidence = useApi<CooldownEvidence>(
    `/api/guilds/${guildId}/cooldowns/${cooldownId}/evidence`,
  );

  if (evidence.loading) return <Spinner label="Loading evidence" />;
  if (evidence.error) return <ErrorBox message={evidence.error.message} />;
  if (!evidence.data) return null;

  const { ruleAtDecision, windowStart, activityEvents, warnings } = evidence.data;
  const counted = activityEvents.filter(
    (event) => event.ignoredAt === null && event.eventType !== "JOIN",
  );

  return (
    <div className="mt-3 space-y-4 rounded-lg bg-canvas p-3">
      <div>
        <p className="text-xs font-medium">Rule at the time of the decision</p>
        <p className="mt-1 text-xs text-muted">
          v{ruleAtDecision.version} · window {formatDuration(ruleAtDecision.windowSeconds)} ·{" "}
          {ruleAtDecision.allowedLeaveCount} allowed leaves · cooldown{" "}
          {formatDuration(ruleAtDecision.cooldownSeconds)} ·{" "}
          {ruleAtDecision.countChannelMoves ? "moves counted" : "moves not counted"}
        </p>
        <p className="mt-1 text-xs text-faint">
          Window opened {formatDateTime(windowStart)} · {counted.length} of{" "}
          {activityEvents.length} events counted
        </p>
      </div>

      <div>
        <p className="text-xs font-medium">Voice activity in the window</p>
        {activityEvents.length === 0 ? (
          <p className="mt-1 text-xs text-faint">
            No events on record — they may have passed the retention window.
          </p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {activityEvents.map((event) => (
              <li key={event.id} className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-mono text-faint">{formatDateTime(event.occurredAt)}</span>
                <Badge tone={EVENT_TONE[event.eventType]}>{event.eventType}</Badge>
                {event.wasMove && <span className="text-muted">moved room</span>}
                {event.ignoredAt !== null && (
                  <span className="text-faint">
                    not counted{event.ignoredReason ? ` — ${event.ignoredReason}` : ""}
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>

      <div>
        <p className="text-xs font-medium">Warnings sent</p>
        {warnings.length === 0 ? (
          <p className="mt-1 text-xs text-faint">None — warnings may be off for this server.</p>
        ) : (
          <ul className="mt-2 space-y-1.5">
            {warnings.map((warning) => (
              <li key={warning.id} className="flex flex-wrap items-center gap-2 text-xs">
                <span className="font-mono text-faint">{formatDateTime(warning.createdAt)}</span>
                <span>
                  leave {warning.leaveCount} of {warning.threshold}
                </span>
                <Badge tone={warning.delivery === "NOT_DELIVERED" ? "danger" : "neutral"}>
                  {warning.delivery}
                </Badge>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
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
        setError(caught instanceof ApiError ? caught.message : "Failed to release");
        setBusy(false);
      });
  };

  return (
    <div className="mt-3 space-y-3 rounded-lg bg-canvas p-3">
      <input
        value={reason}
        onChange={(event) => setReason(event.target.value)}
        placeholder="Reason for releasing (recorded in the audit log)"
        className={inputClass}
      />

      {error && <ErrorBox message={error} />}

      <div className="flex gap-2">
        <Button onClick={submit} disabled={reason.trim().length < 3} loading={busy}>
          Confirm release
        </Button>
        <Button variant="secondary" onClick={onDone} disabled={busy}>
          Cancel
        </Button>
      </div>
    </div>
  );
}

export default function CooldownsPage() {
  const { guildId } = useParams<{ guildId: string }>();
  const [status, setStatus] = useState<CooldownStatus>("ACTIVE");
  const [releasingId, setReleasingId] = useState<string | null>(null);
  const [evidenceId, setEvidenceId] = useState<string | null>(null);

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

  // ดึง reload ออกมาเป็นตัวแปรก่อน เพื่อให้ dependency เป็นฟังก์ชันตัวนั้นตรง ๆ
  // ไม่ใช่ member access ที่ exhaustive-deps ต้องขอทั้ง object
  const { reload: reloadCooldowns } = cooldowns;

  useEffect(() => {
    if (!hasExpired) return;

    const timer = setInterval(() => reloadCooldowns(), 10_000);
    return () => clearInterval(timer);
  }, [hasExpired, reloadCooldowns]);

  return (
    <Card
      title="Suspended members"
      description="You can release early — the original permission is restored and the actor is recorded"
      actions={
        <div className="flex flex-wrap gap-1">
          {STATUS_TABS.map((tab) => (
            <Chip
              key={tab.value}
              active={status === tab.value}
              onClick={() => setStatus(tab.value)}
            >
              {tab.label}
            </Chip>
          ))}
        </div>
      }
    >
      {cooldowns.loading && <Spinner />}
      {cooldowns.error && <ErrorBox message={cooldowns.error.message} />}
      {!cooldowns.loading && rows.length === 0 && <Empty>No entries with this status</Empty>}

      <ul className="divide-y divide-line">
        {rows.map((cooldown) => (
          <li key={cooldown.id} className="py-4 text-sm">
            <div className="flex flex-wrap items-center gap-3">
              <UserLabel user={cooldown.user} fallbackId={cooldown.user.id} avatar />

              <span className="text-muted">
                🔊 {cooldown.channel.name}
              </span>

              {cooldown.status === "ACTIVE" && (
                <Countdown expiresAt={cooldown.expiresAt} now={now} />
              )}
              {cooldown.status === "FAILED" && <Badge tone="danger">Failed</Badge>}

              <Badge>{cooldown.triggerLeaveCount} leaves</Badge>
              <Badge tone="info">Restores to {cooldown.originalConnectState}</Badge>

              <Button
                size="sm"
                variant="ghost"
                onClick={() =>
                  setEvidenceId(evidenceId === cooldown.id ? null : cooldown.id)
                }
              >
                {evidenceId === cooldown.id ? "Hide evidence" : "Evidence"}
              </Button>

              {cooldown.status === "ACTIVE" && releasingId !== cooldown.id && (
                <Button size="sm" variant="secondary" onClick={() => setReleasingId(cooldown.id)}>
                  Release
                </Button>
              )}
            </div>

            <p className="mt-1 text-xs text-muted">
              Locked {formatDateTime(cooldown.lockedAt)} · ends{" "}
              {formatDateTime(cooldown.expiresAt)} · rule v{cooldown.ruleVersion}
              {cooldown.releaseReason && ` · reason: ${cooldown.releaseReason}`}
              {cooldown.failureReason && ` · failure: ${cooldown.failureReason}`}
            </p>

            <p className="mt-0.5 font-mono text-[10px] text-faint">
              user {cooldown.user.id} · channel {cooldown.channel.id}
            </p>

            {evidenceId === cooldown.id && (
              <Evidence guildId={guildId} cooldownId={cooldown.id} />
            )}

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
