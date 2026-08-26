"use client";

import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { SessionMenu } from "@/components/session-menu";

const TABS = [
  { segment: "", label: "ภาพรวม" },
  { segment: "channels", label: "ห้องและกฎ" },
  { segment: "cooldowns", label: "ถูกระงับ" },
  { segment: "exemptions", label: "ยกเว้น" },
  { segment: "audit", label: "Audit Log" },
  { segment: "settings", label: "ตั้งค่า" },
];

/**
 * ใช้ client component + `useParams` แทน server component ที่รับ `params`
 *
 * เพราะทุกหน้าใน Dashboard ต้องยิง API ด้วย session cookie ของ browser
 * ถ้า fetch จากฝั่ง server ของ Next cookie จะไม่ถูกส่งไปให้ backend
 */
export default function GuildLayout({ children }: { children: ReactNode }) {
  const params = useParams<{ guildId: string }>();
  const pathname = usePathname();
  const base = `/guilds/${params.guildId}`;

  return (
    <div className="mx-auto w-full max-w-5xl p-6">
      <nav className="mb-6 flex flex-wrap items-center gap-1 border-b border-black/10 pb-1 dark:border-white/10">
        <Link
          href="/"
          className="mr-2 rounded-lg px-2 py-1.5 text-sm text-black/50 transition hover:bg-black/5 dark:text-white/50 dark:hover:bg-white/10"
        >
          ← Server
        </Link>

        {TABS.map((tab) => {
          const href = tab.segment ? `${base}/${tab.segment}` : base;
          const active = pathname === href;

          return (
            <Link
              key={tab.segment}
              href={href}
              aria-current={active ? "page" : undefined}
              className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                active
                  ? "bg-indigo-600 text-white"
                  : "hover:bg-black/5 dark:hover:bg-white/10"
              }`}
            >
              {tab.label}
            </Link>
          );
        })}

        {/* ดันไปขวาสุด เพื่อไม่ให้ปนกับ tab นำทาง */}
        <div className="ml-auto">
          <SessionMenu />
        </div>
      </nav>

      {children}
    </div>
  );
}
