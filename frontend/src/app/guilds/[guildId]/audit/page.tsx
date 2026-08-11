"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { Badge, Card, Empty, ErrorBox, inputClass, Spinner } from "@/components/ui";
import { useApi } from "@/hooks/use-api";
import { formatDateTime } from "@/lib/format";
import type { AuditEntry } from "@/lib/types";

export default function AuditPage() {
  const { guildId } = useParams<{ guildId: string }>();
  const [action, setAction] = useState("");
  const [result, setResult] = useState("");

  const actions = useApi<{ actions: { action: string; count: number }[] }>(
    `/api/guilds/${guildId}/audit/actions`,
  );

  const query = new URLSearchParams({ limit: "100" });
  if (action) query.set("action", action);
  if (result) query.set("result", result);

  const audit = useApi<{ entries: AuditEntry[]; nextCursor: string | null }>(
    `/api/guilds/${guildId}/audit?${query.toString()}`,
  );

  return (
    <Card
      title="Audit Log"
      description="บันทึกการระงับ ปลดระงับ แก้กฎ และข้อผิดพลาด"
      actions={
        <div className="flex gap-2">
          <select
            value={action}
            onChange={(event) => setAction(event.target.value)}
            className={`${inputClass} mt-0 w-auto`}
          >
            <option value="">ทุก action</option>
            {actions.data?.actions.map((row) => (
              <option key={row.action} value={row.action}>
                {row.action} ({row.count})
              </option>
            ))}
          </select>

          <select
            value={result}
            onChange={(event) => setResult(event.target.value)}
            className={`${inputClass} mt-0 w-auto`}
          >
            <option value="">ทุกผลลัพธ์</option>
            <option value="SUCCESS">สำเร็จ</option>
            <option value="FAILED">ล้มเหลว</option>
          </select>
        </div>
      }
    >
      {audit.loading && <Spinner />}
      {audit.error && <ErrorBox message={audit.error.message} />}
      {audit.data?.entries.length === 0 && <Empty>ไม่มีรายการตามตัวกรองนี้</Empty>}

      <div className="overflow-x-auto">
        <table className="w-full text-left text-sm">
          <tbody className="divide-y divide-black/10 dark:divide-white/10">
            {audit.data?.entries.map((entry) => (
              <tr key={entry.id} className="align-top">
                <td className="whitespace-nowrap py-3 pr-4 text-xs text-black/50 dark:text-white/50">
                  {formatDateTime(entry.createdAt)}
                </td>
                <td className="py-3 pr-4">
                  <Badge tone={entry.result === "SUCCESS" ? "success" : "danger"}>
                    {entry.action}
                  </Badge>
                </td>
                <td className="py-3 pr-4 font-mono text-xs">
                  {entry.targetUserId && <div>target {entry.targetUserId}</div>}
                  {entry.actorUserId && <div>actor {entry.actorUserId}</div>}
                  {entry.channelId && <div>ห้อง {entry.channelId}</div>}
                </td>
                <td className="py-3 text-xs text-black/60 dark:text-white/60">{entry.detail}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {audit.data?.nextCursor && (
        <p className="mt-4 text-xs text-black/50 dark:text-white/50">
          แสดง 100 รายการล่าสุด — ใช้ตัวกรองเพื่อดูรายการเก่ากว่านี้
        </p>
      )}
    </Card>
  );
}
