"use client";

import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { SessionMenu } from "@/components/session-menu";
import { useApi } from "@/hooks/use-api";
import type { Appeal } from "@/lib/types";

type NavItem = {
  /** ต่อท้าย `/guilds/<id>` — ว่าง = หน้าภาพรวม */
  segment: string;
  label: string;
  /** หน้าย่อยที่อยู่ใต้เมนูนี้ แสดงเมื่อเมนูแม่ active */
  children?: { segment: string; label: string }[];
};

/**
 * จัดกลุ่มตามหน้าที่ ไม่ใช่เรียงยาวเป็นแถวเดียว
 *
 * แถวเดียวใช้ได้ตอนมี 6 เมนู แต่ตอนนี้ 8 เมนูและมีหน้าย่อยด้วย การไล่หาว่าเมนู
 * ไหนทำอะไรจึงยากขึ้นเรื่อย ๆ — หัวข้อกลุ่มช่วยแยกงานประจำวันออกจากการตั้งค่า
 */
const NAV: { heading: string; items: NavItem[] }[] = [
  {
    heading: "Operations",
    items: [
      { segment: "", label: "Overview" },
      { segment: "cooldowns", label: "Suspended" },
      { segment: "appeals", label: "Appeals" },
    ],
  },
  {
    heading: "Configuration",
    items: [
      {
        segment: "channels",
        label: "Channels & Rules",
        /**
         * Scheduled Rules อยู่ใต้ Channels เพราะมันคือค่าที่ไป **ทับกฎของห้อง**
         * ตามช่วงเวลา ไม่ใช่คนละเรื่องกับกฎ — requirements หัวข้อ 5 ก็นับ
         * "Voice Channel Rules" เป็นหน้าจอเดียว
         */
        children: [
          { segment: "channels", label: "Rules" },
          { segment: "channels/schedules", label: "Schedules" },
        ],
      },
      { segment: "exemptions", label: "Exemptions" },
    ],
  },
  {
    heading: "Artificial Intelligence",
    items: [
      { segment: "ai", label: "AI" },
      { segment: "ai/prompts", label: "Prompt History" },
    ],
  },
  {
    heading: "System",
    items: [
      { segment: "audit", label: "Audit Log" },
      { segment: "settings", label: "Settings" },
    ],
  },
];

/**
 * ใช้ client component + `useParams` แทน server component ที่รับ `params`
 *
 * เพราะทุกหน้าใน Dashboard ต้องยิง API ด้วย session cookie ของ browser
 * ถ้า fetch จากฝั่ง server ของ Next cookie จะไม่ถูกส่งไปให้ backend
 *
 * ## ทำไมเป็น sidebar ไม่ใช่แถวแท็บ
 *
 * บางเมนูมีหน้าย่อย ถ้าใช้แถวแท็บด้านบนต้องมีแถวที่สองซ้อนลงมา ซึ่งกินที่และ
 * ทำให้ไม่รู้ว่าแท็บย่อยเป็นของเมนูไหน sidebar แสดงลำดับชั้นได้ในที่เดียว
 *
 * ## ทำไมเลิกจำกัดความกว้าง
 *
 * sidebar กินความกว้างส่วนหนึ่งไปแล้ว การจำกัด max-width อีกชั้นทำให้เนื้อหา
 * เหลือแคบกว่าเดิมบนจอกว้าง โดยเฉพาะตารางของ Audit Log ที่ scroll ในตัวเอง
 */
export default function GuildLayout({ children }: { children: ReactNode }) {
  const params = useParams<{ guildId: string }>();
  const pathname = usePathname();
  const base = `/guilds/${params.guildId}`;

  /**
   * คำร้องที่รอพิจารณาต้องเห็นได้จากทุกหน้า
   *
   * สมาชิกยื่น `/appeal` แล้วไม่มีสัญญาณใด ๆ ในแดชบอร์ด คำร้องจะค้างจนกว่า
   * จะมีคนบังเอิญเปิดแท็บนั้น — Gate ของ Phase 4 กำหนดว่าต้องมีผู้ดูแลอนุมัติ
   * ระบบจึงต้องบอกเองว่ามีอะไรรออยู่
   */
  const pending = useApi<{ appeals: Appeal[] }>(
    `/api/guilds/${params.guildId}/appeals?status=PENDING`,
  );
  const pendingCount = pending.data?.appeals.length ?? 0;

  const hrefOf = (segment: string) => (segment ? `${base}/${segment}` : base);

  /**
   * เทียบ `href + "/"` ไม่ใช่ `startsWith(href)` เฉย ๆ
   *
   * ไม่งั้นวันที่เพิ่มเมนูที่ชื่อขึ้นต้นเหมือนกัน (เช่น "ai" กับ "ai-logs") มันจะ
   * สว่างพร้อมกันสองอัน ส่วนหน้าภาพรวมเทียบตรง ๆ อย่างเดียว ไม่งั้น active ทุกหน้า
   */
  const isActive = (segment: string, exact = false) => {
    const href = hrefOf(segment);
    if (segment === "" || exact) return pathname === href;
    return pathname === href || pathname.startsWith(`${href}/`);
  };

  /**
   * `flex-1` ไม่ใช่ `min-h-full` — body เป็น `flex flex-col` อยู่แล้ว การให้ลูก
   * ยืดเต็มที่ว่างจึงแน่นอนกว่าการอิง height ของ parent ที่เป็น auto
   * ผลคือเส้นขอบขวาของ sidebar ลากยาวเต็มความสูงจริง ไม่ขาดกลางหน้า
   */
  return (
    <div className="flex flex-1 flex-col lg:flex-row">
      <aside className="shrink-0 border-b border-line lg:w-60 lg:border-b-0 lg:border-r">
        <div className="flex items-center justify-between gap-2 p-4 lg:block">
          <Link
            href="/"
            className="-mx-2 inline-flex rounded-lg px-2 py-1.5 text-sm text-muted transition hover:bg-line/40"
          >
            ← Servers
          </Link>

          <div className="lg:hidden">
            <SessionMenu />
          </div>
        </div>

        {/*
          บนจอแคบ nav เป็นแถวเลื่อนแนวนอน ไม่ใช่รายการยาวแนวตั้ง
          ไม่งั้นเนื้อหาจะถูกดันลงไปพ้นจอบนมือถือ
        */}
        <nav className="flex gap-4 overflow-x-auto px-4 pb-3 lg:flex-col lg:gap-5 lg:pb-6">
          {NAV.map((group) => (
            <div key={group.heading} className="flex gap-1 lg:flex-col">
              <p className="hidden px-2 text-xs font-semibold uppercase tracking-wide text-faint lg:block">
                {group.heading}
              </p>

              {group.items.map((item) => {
                /**
                 * เมนูที่มีเมนูอื่นซ้อนอยู่ใต้ path ของตัวเองต้องเทียบแบบตรงตัว
                 *
                 * `ai` กับ `ai/prompts` เป็นเมนูพี่น้องกัน ไม่ใช่แม่ลูก ถ้า `ai` ยัง
                 * prefix-match อยู่ การเปิด Prompt History จะทำให้สว่างทั้งสองอัน
                 * คำนวณจากรายการเองแทนการมาร์กด้วยมือ เพื่อไม่ต้องจำตอนเพิ่มเมนูใหม่
                 */
                const nested = group.items.some(
                  (other) => other.segment.startsWith(`${item.segment}/`),
                );
                const active = isActive(item.segment, nested);
                const badge = item.segment === "appeals" && pendingCount > 0;

                return (
                  <div key={item.segment || "overview"} className="flex gap-1 lg:contents">
                    <Link
                      href={hrefOf(item.segment)}
                      aria-current={active ? "page" : undefined}
                      className={`flex items-center gap-1.5 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-medium transition ${
                        active ? "bg-accent text-on-accent" : "hover:bg-line/40"
                      }`}
                    >
                      {item.label}
                      {badge && (
                        <span
                          aria-label={`${pendingCount} pending`}
                          className={`rounded-md px-1.5 text-xs tabular-nums ${
                            active ? "bg-on-accent/15" : "bg-warning/20 text-warning"
                          }`}
                        >
                          {pendingCount}
                        </span>
                      )}
                    </Link>

                    {/* หน้าย่อยโผล่เฉพาะตอนอยู่ในเมนูแม่ ไม่รบกวนตอนอื่น */}
                    {item.children && active && (
                      <div className="flex gap-1 lg:ml-3 lg:flex-col lg:border-l lg:border-line lg:pl-2">
                        {item.children.map((child) => {
                          const childActive = isActive(child.segment, true);

                          return (
                            <Link
                              key={child.segment}
                              href={hrefOf(child.segment)}
                              aria-current={childActive ? "page" : undefined}
                              className={`whitespace-nowrap rounded-lg px-3 py-1 text-sm transition ${
                                childActive
                                  ? "font-medium text-ink"
                                  : "text-muted hover:bg-line/40 hover:text-ink"
                              }`}
                            >
                              {child.label}
                            </Link>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          ))}
        </nav>
      </aside>

      {/* `min-w-0` จำเป็น ไม่งั้นตารางที่กว้างจะดัน flex item ให้ล้นจอทั้งหน้า */}
      <main className="min-w-0 flex-1 p-6">
        <div className="mb-4 hidden justify-end lg:flex">
          <SessionMenu />
        </div>

        {children}
      </main>
    </div>
  );
}
