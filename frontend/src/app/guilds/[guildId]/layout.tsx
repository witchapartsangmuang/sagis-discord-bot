"use client";

import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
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
      /*
        Reports อยู่ต่อจาก Overview เพราะทั้งคู่คือการ "อ่านสถานการณ์"
        ส่วน Suspended กับ Appeals คือการ "ลงมือทำ" ซึ่งเป็นคนละจังหวะการใช้งาน
      */
      { segment: "reports", label: "Reports" },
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
      /*
        Voice Ops อยู่ใน Configuration ไม่ใช่ Operations

        มันคือการตั้งว่า bot ได้รับอนุญาตให้สร้างห้องและย้ายคนไหม ซึ่งเป็นค่าที่ตั้ง
        แล้วแทบไม่แตะอีก ส่วนผลของมันไปโผล่ที่หน้า Reports ซึ่งเป็นงานประจำวัน
      */
      { segment: "voice-ops", label: "Voice Ops" },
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
    /*
      เพลงเป็นกลุ่มของตัวเอง ไม่ใช่หน้าย่อยของ Settings

      หน้า Queue เป็นงานประจำวัน (ดูว่ามีอะไรค้างอยู่ แล้วสั่งข้าม/ลบ) ส่วนหน้า
      Settings ของมันเป็นการตั้งค่าที่นาน ๆ แตะที ทั้งสองอย่างเป็นคนละจังหวะการใช้
      แต่เป็นเรื่องเดียวกัน — โครงเดียวกับกลุ่ม Artificial Intelligence ที่มีทั้ง
      หน้าใช้งานและหน้าตั้งค่าอยู่ด้วยกัน
    */
    heading: "Music",
    items: [
      { segment: "music", label: "Queue" },
      { segment: "music/settings", label: "Settings" },
    ],
  },
  {
    heading: "System",
    items: [
      /*
        Commands มาก่อน Audit Log เพราะเป็นเอกสารอ่านอย่างเดียวที่คนเปิดบ่อยกว่า
        โดยเฉพาะตอนต้องไปบอกสมาชิกว่าพิมพ์อะไร ส่วน Audit Log เปิดเมื่อมีเรื่อง
      */
      { segment: "commands", label: "Commands" },
      { segment: "audit", label: "Audit Log" },
      { segment: "settings", label: "Settings" },
    ],
  },
];

/**
 * รายการเมนู ใช้ร่วมกันทั้ง sidebar ของจอกว้างและ drawer ของจอแคบ
 *
 * ## ทำไมแยกออกมาเป็นคอมโพเนนต์
 *
 * ก่อนหน้านี้ nav ก้อนเดียวรับสองหน้าที่ด้วย utility ของ Tailwind — เป็นแถวเลื่อน
 * แนวนอนบนจอแคบ แล้วพลิกเป็นคอลัมน์ที่ `lg:` ผลคือทุกชั้นต้องมี `lg:` กำกับ
 * (`lg:flex-col`, `lg:contents`, `hidden … lg:block`) และหัวข้อกลุ่ม **ถูกซ่อนบน
 * จอแคบ** เพราะแนวนอนไม่มีที่ให้มัน — เมนู 16 อันจึงไหลต่อกันเป็นพืดโดยไม่มีอะไร
 * บอกว่าอันไหนอยู่กลุ่มไหน และต้องเลื่อนแนวนอนหาเอง
 *
 * drawer เป็นคอลัมน์เหมือน sidebar ทุกอย่าง รายการเมนูจึงกลายเป็น **ทรงเดียว**
 * ที่ใช้ได้ทั้งสองที่ `lg:` ทั้งชุดในนี้หายไป และหัวข้อกลุ่มกลับมาแสดงบนมือถือด้วย
 */
function NavTree({
  base,
  pathname,
  pendingCount,
  onNavigate,
}: {
  base: string;
  pathname: string;
  pendingCount: number;
  /** drawer ส่งมาเพื่อปิดตัวเองเมื่อกดเมนู — sidebar ของจอกว้างไม่ต้องส่ง */
  onNavigate?: () => void;
}) {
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

  return (
    <div className="flex flex-col gap-5">
      {NAV.map((group) => (
        <div key={group.heading} className="flex flex-col gap-1">
          <p className="px-2 text-xs font-semibold tracking-wide text-faint uppercase">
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
            const nested = group.items.some((other) =>
              other.segment.startsWith(`${item.segment}/`),
            );
            const active = isActive(item.segment, nested);
            const badge = item.segment === "appeals" && pendingCount > 0;

            return (
              <div key={item.segment || "overview"} className="contents">
                <Link
                  href={hrefOf(item.segment)}
                  onClick={onNavigate}
                  aria-current={active ? "page" : undefined}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium transition ${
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
                  <div className="ml-3 flex flex-col gap-1 border-l border-line pl-2">
                    {item.children.map((child) => {
                      const childActive = isActive(child.segment, true);

                      return (
                        <Link
                          key={child.segment}
                          href={hrefOf(child.segment)}
                          onClick={onNavigate}
                          aria-current={childActive ? "page" : undefined}
                          className={`rounded-lg px-3 py-1 text-sm transition ${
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
    </div>
  );
}

function MenuIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden
      className="size-5"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
    >
      <path d="M4 7h16M4 12h16M4 17h16" />
    </svg>
  );
}

function CloseIcon() {
  return (
    <svg
      viewBox="0 0 24 24"
      aria-hidden
      className="size-5"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
    >
      <path d="M6 6l12 12M18 6L6 18" />
    </svg>
  );
}

/** ชื่อผู้ใช้กับปุ่มออกจากระบบ อยู่ก้นสุดนอกพื้นที่ที่ scroll ได้ */
function SidebarFooter() {
  return (
    <div className="shrink-0 border-t border-line p-4">
      <SessionMenu layout="stacked" />
    </div>
  );
}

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
 * ## จอแคบเป็น drawer ไม่ใช่แถวเลื่อนแนวนอน
 *
 * แถวแนวนอนพอไหวตอนมี 6 เมนู แต่ตอนนี้ 16 เมนูใน 5 กลุ่ม มันบังคับให้ซ่อนหัวข้อ
 * กลุ่มทิ้ง (แนวนอนไม่มีที่ให้) แล้วเมนูก็ไหลต่อกันเป็นพืดที่ต้องเลื่อนหาเอง
 * drawer ได้ทั้งลำดับชั้นครบเหมือนจอกว้างและคืนพื้นที่แนวตั้งให้เนื้อหา
 */
export default function GuildLayout({ children }: { children: ReactNode }) {
  const params = useParams<{ guildId: string }>();
  const pathname = usePathname();
  const base = `/guilds/${params.guildId}`;

  const [menuOpen, setMenuOpen] = useState(false);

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

  /**
   * Escape ปิด drawer และล็อกการเลื่อนของหน้าหลังระหว่างเปิด
   *
   * ทั้งสองอย่างเป็นการซิงก์กับของนอก React (keyboard ของ window, style ของ
   * documentElement) ซึ่งเป็นงานที่ `useEffect` มีไว้ทำจริง ๆ — ไม่ใช่การตั้ง state
   * ตาม state อื่น และ `setMenuOpen` ที่นี่อยู่ในตัว handler ไม่ได้ถูกเรียกตรง ๆ
   * ในตัว effect
   *
   * ล็อกที่ `documentElement` ไม่ใช่ `body` เพราะ `body` เป็น `min-h-full` อยู่ใน
   * `html` ที่ `h-full` ตัวที่เลื่อนจริงจึงเป็น `html` การใส่ `overflow:hidden`
   * ที่ `body` จะไม่หยุดอะไรเลย
   */
  useEffect(() => {
    if (!menuOpen) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") setMenuOpen(false);
    };

    window.addEventListener("keydown", onKeyDown);

    const root = document.documentElement;
    const previousOverflow = root.style.overflow;
    root.style.overflow = "hidden";

    return () => {
      window.removeEventListener("keydown", onKeyDown);
      root.style.overflow = previousOverflow;
    };
  }, [menuOpen]);

  const closeMenu = () => setMenuOpen(false);

  /**
   * `flex-1` ไม่ใช่ `min-h-full` — body เป็น `flex flex-col` อยู่แล้ว การให้ลูก
   * ยืดเต็มที่ว่างจึงแน่นอนกว่าการอิง height ของ parent ที่เป็น auto
   * ผลคือเส้นขอบขวาของ sidebar ลากยาวเต็มความสูงจริง ไม่ขาดกลางหน้า
   */
  return (
    <div className="flex flex-1 flex-col lg:flex-row lg:items-start">
      {/*
        แถบบนของจอแคบ — sticky เพื่อให้ปุ่มเมนูอยู่ในระยะนิ้วตลอดแม้เลื่อนลงไปไกล
        ต้องมี `bg-canvas` เพราะของที่ sticky ทับเนื้อหาที่เลื่อนผ่านใต้มัน
      */}
      <div className="sticky top-0 z-30 flex items-center gap-3 border-b border-line bg-canvas px-4 py-3 lg:hidden">
        <button
          type="button"
          onClick={() => setMenuOpen(true)}
          aria-label="Open menu"
          aria-expanded={menuOpen}
          aria-controls="guild-nav-drawer"
          className="-ml-1 inline-flex size-8 shrink-0 items-center justify-center rounded-md border border-line transition hover:bg-line/40 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-strong"
        >
          <MenuIcon />
        </button>

        <Link
          href="/"
          className="rounded-lg text-sm text-muted transition hover:text-ink"
        >
          ← Servers
        </Link>

        <div className="ml-auto">
          <SessionMenu />
        </div>
      </div>

      {/*
        ## ทำไม drawer อยู่ใน DOM เสมอแทนการ mount ตอนเปิด

        การ mount ตอนเปิดทำให้ animate ตอน "ปิด" ไม่ได้ — ของหายไปก่อนที่
        transition จะได้เริ่ม แผ่นเมนูจึงกระพริบหายแทนที่จะเลื่อนออก ซึ่งเป็น
        จุดที่ทำให้รู้สึกว่าไม่เหมือนแอปมือถือ

        ราคาที่ต้องจ่ายคือลิงก์ที่ซ่อนอยู่ยัง tab เข้าถึงได้ `inert` ปิดตรงนั้น
        ให้ทั้งก้อน (React 19 ส่งต่อเป็น attribute จริง) คู่กับ `pointer-events-none`
        ที่กันการกดทะลุตอนโปร่งใส
      */}
      <div
        className={`fixed inset-0 z-40 lg:hidden ${menuOpen ? "" : "pointer-events-none"}`}
        inert={!menuOpen}
      >
        {/*
          scrim ใช้ `bg-black` ไม่ใช่ `bg-ink`

          `ink` คือสีตัวอักษร ซึ่งกลับเป็นสีสว่างในโหมดมืด แผ่นบังจะกลายเป็นสีขาว
          จ้าทับจอมืด ส่วนดำโปร่งทำหน้าที่เดิมได้ทั้งสองโหมด
        */}
        <button
          type="button"
          onClick={closeMenu}
          aria-label="Close menu"
          tabIndex={menuOpen ? 0 : -1}
          className={`absolute inset-0 bg-black transition-opacity duration-200 ${
            menuOpen ? "opacity-50" : "opacity-0"
          }`}
        />

        <div
          id="guild-nav-drawer"
          role="dialog"
          aria-modal="true"
          aria-label="Dashboard menu"
          className={`absolute inset-y-0 left-0 flex w-72 max-w-[85%] flex-col border-r border-line bg-canvas transition-transform duration-200 ease-out ${
            menuOpen ? "translate-x-0" : "-translate-x-full"
          }`}
        >
          <div className="flex shrink-0 items-center justify-between gap-2 p-4">
            <Link
              href="/"
              onClick={closeMenu}
              className="-mx-2 inline-flex rounded-lg px-2 py-1.5 text-sm text-muted transition hover:bg-line/40"
            >
              ← Servers
            </Link>

            <button
              type="button"
              onClick={closeMenu}
              aria-label="Close menu"
              className="inline-flex size-8 shrink-0 items-center justify-center rounded-md text-muted transition hover:bg-line/40 hover:text-ink focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent-strong"
            >
              <CloseIcon />
            </button>
          </div>

          {/* เมนูเป็นตัวเดียวที่ scroll ได้ ชื่อผู้ใช้ที่ก้นจึงอยู่กับที่เสมอ */}
          <nav className="min-h-0 flex-1 overflow-y-auto px-4 pb-4">
            <NavTree
              base={base}
              pathname={pathname}
              pendingCount={pendingCount}
              onNavigate={closeMenu}
            />
          </nav>

          <SidebarFooter />
        </div>
      </div>

      {/*
        ## ทำไม sidebar เป็น sticky เต็มความสูงจอ

        เนื้อหาของหลายหน้า (Audit Log, Commands, คิวเพลง) ยาวกว่าจอหลายเท่า
        พอเลื่อนลงไปแล้วเมนูหลุดหายไปด้านบน การจะไปหน้าอื่นต้องเลื่อนกลับขึ้นสุดก่อน
        ทุกครั้ง — `sticky` แก้ตรงนี้โดยไม่ต้องเปลี่ยนไปให้ `main` เป็นตัว scroll เอง
        ซึ่งจะพา scrollbar ของเบราว์เซอร์หายไปจากขอบจอและทำให้ปุ่ม back/forward
        กลับมาที่ตำแหน่งเดิมไม่ได้

        `lg:items-start` ที่ตัวแม่จำเป็น — ค่าเริ่มต้นของ flex คือ `stretch` ซึ่งจะ
        ยืด aside ให้สูงเท่าเนื้อหาทั้งหน้า แล้วของที่สูงเท่าพื้นที่ของตัวเองก็
        "ติด" อะไรไม่ได้เลย
      */}
      <aside className="hidden shrink-0 border-line lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-60 lg:flex-col lg:border-r">
        <div className="shrink-0 p-4">
          <Link
            href="/"
            className="-mx-2 inline-flex rounded-lg px-2 py-1.5 text-sm text-muted transition hover:bg-line/40"
          >
            ← Servers
          </Link>
        </div>

        {/*
          `min-h-0` ขาดไม่ได้ — flex item มี `min-height: auto` เป็นค่าเริ่มต้น
          ซึ่งทำให้มันไม่ยอมหดลงต่ำกว่าความสูงของเนื้อหา ผลคือ `overflow-y-auto`
          ไม่มีอะไรให้ล้นเลย แล้ว sidebar ก็ดันยาวทะลุจอไปทั้งอันแทน
        */}
        <nav className="min-h-0 flex-1 overflow-y-auto px-4 pb-6">
          <NavTree base={base} pathname={pathname} pendingCount={pendingCount} />
        </nav>

        <SidebarFooter />
      </aside>

      {/* `min-w-0` จำเป็น ไม่งั้นตารางที่กว้างจะดัน flex item ให้ล้นจอทั้งหน้า */}
      <main className="min-w-0 flex-1 p-6">{children}</main>
    </div>
  );
}
