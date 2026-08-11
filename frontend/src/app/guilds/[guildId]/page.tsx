"use client";

import { useParams } from "next/navigation";
import { API_BASE } from "@/lib/api";
import { Badge, Card, Empty, ErrorBox, Spinner } from "@/components/ui";
import { useApi } from "@/hooks/use-api";
import { formatRelative } from "@/lib/format";
import type { GuildStats, SystemAlert } from "@/lib/types";

function Stat({ label, value, tone }: { label: string; value: number; tone?: "danger" }) {
  return (
    <div className="rounded-xl border border-black/10 p-4 dark:border-white/10">
      <p className="text-sm text-black/60 dark:text-white/60">{label}</p>
      <p
        className={`mt-1 text-2xl font-semibold ${
          tone === "danger" && value > 0 ? "text-red-600 dark:text-red-400" : ""
        }`}
      >
        {value}
      </p>
    </div>
  );
}

export default function GuildOverviewPage() {
  const { guildId } = useParams<{ guildId: string }>();
  const stats = useApi<GuildStats>(`/api/guilds/${guildId}/stats`);
  const alerts = useApi<{ alerts: SystemAlert[] }>(`/api/guilds/${guildId}/alerts`);

  if (stats.loading) return <Spinner />;
  if (stats.error) return <ErrorBox message={stats.error.message} />;
  if (!stats.data) return null;

  const unresolved = alerts.data?.alerts.filter((alert) => !alert.resolvedAt) ?? [];

  return (
    <div className="space-y-6">
      <div className="grid gap-3 sm:grid-cols-3">
        <Stat label="กำลังถูกระงับ" value={stats.data.activeCooldowns} />
        <Stat label="ระงับใน 24 ชม." value={stats.data.locks24h} />
        <Stat label="ระงับใน 7 วัน" value={stats.data.locks7d} />
        <Stat label="ออกจากห้อง 24 ชม. (นับ)" value={stats.data.leaves24h} />
        <Stat label="ไม่นับ 24 ชม." value={stats.data.ignoredLeaves24h} />
        <Stat label="Alert ค้างอยู่" value={stats.data.unresolvedAlerts} tone="danger" />
      </div>

      <Card
        title="ปัญหาที่ยังไม่ถูกแก้"
        description="Bot ขาด permission, gateway หลุด หรือปลดระงับไม่สำเร็จ"
      >
        {unresolved.length === 0 && <Empty>ไม่มีปัญหาค้างอยู่</Empty>}

        <ul className="space-y-3">
          {unresolved.map((alert) => (
            <li key={alert.id} className="flex items-start gap-3 text-sm">
              <Badge
                tone={
                  alert.severity === "CRITICAL"
                    ? "danger"
                    : alert.severity === "WARNING"
                      ? "warning"
                      : "info"
                }
              >
                {alert.kind}
              </Badge>
              <div className="flex-1">
                <p>{alert.message}</p>
                {alert.detail && (
                  <p className="mt-1 font-mono text-xs text-black/50 dark:text-white/50">
                    {alert.detail}
                  </p>
                )}
              </div>
              <span className="whitespace-nowrap text-xs text-black/40 dark:text-white/40">
                {formatRelative(alert.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      </Card>

      <Card title="ห้องที่ถูกระงับบ่อยที่สุด" description="ช่วง 7 วันที่ผ่านมา">
        {stats.data.topChannels.length === 0 && <Empty>ยังไม่มีการระงับ</Empty>}

        <ul className="space-y-2 text-sm">
          {stats.data.topChannels.map((row) => (
            <li key={row.channelId} className="flex justify-between">
              <span className="font-mono text-xs text-black/60 dark:text-white/60">
                {row.channelId}
              </span>
              <span className="font-medium">{row.locks} ครั้ง</span>
            </li>
          ))}
        </ul>
      </Card>

      <Card title="ส่งออกการตั้งค่า" description="กฎ รายการยกเว้น และค่าตั้งของ server นี้">
        <a
          href={`${API_BASE}/api/guilds/${guildId}/export`}
          className="inline-flex rounded-lg border border-black/15 px-3 py-1.5 text-sm font-medium transition hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10"
        >
          ดาวน์โหลด JSON
        </a>
      </Card>
    </div>
  );
}
