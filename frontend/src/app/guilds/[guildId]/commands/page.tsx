"use client";

import { useState } from "react";
import { Badge, Card, Chip, Empty, ErrorBox, inputClass, Spinner } from "@/components/ui";
import { useApi } from "@/hooks/use-api";
import type {
  CommandAccess,
  CommandCategory,
  CommandDoc,
  CommandsResponse,
} from "@/lib/types";

/**
 * เอกสารอ้างอิงคำสั่งทั้งหมดของ bot
 *
 * ## รายการนี้มาจากของจริง ไม่ได้พิมพ์ไว้ที่นี่
 *
 * `GET /api/commands` อ่านจาก array เดียวกับที่ bot ส่งขึ้นทะเบียนกับ Discord
 * ตอน boot เพิ่มหรือลบคำสั่งในโค้ดแล้วหน้านี้เปลี่ยนตามเอง — ไม่มีรายการที่ต้อง
 * มาไล่แก้ให้ตรงกันสองที่ ซึ่งเป็นวิธีเดียวที่เอกสารจะไม่ค่อย ๆ กลายเป็นของผิด
 *
 * ## ทำไมไม่บอกว่าคำสั่งไหน "ใช้ได้ตอนนี้"
 *
 * สถานะเปิด/ปิดของเพลงและ AI มีหน้าของตัวเองอยู่แล้ว (Music, AI) ซึ่งบอกได้ละเอียด
 * กว่าว่าติดอะไร หน้านี้ตอบคำถามเดียวคือ "มีคำสั่งอะไรและใช้อย่างไร" การยัดสถานะ
 * เข้ามาด้วยจะทำให้ทั้งสองหน้าตอบเรื่องเดียวกันคนละแบบ
 */

const CATEGORY_ORDER: CommandCategory[] = ["MEMBER", "MODERATOR", "MUSIC", "AI", "SYSTEM"];

const CATEGORY_INFO: Record<CommandCategory, { label: string; description: string }> = {
  MEMBER: {
    label: "Members",
    description: "Anybody in the server can run these — they only ever show that member's own data",
  },
  MODERATOR: {
    label: "Moderation",
    description: "Require Manage Server. Everything here is written to the Audit Log",
  },
  MUSIC: {
    label: "Music",
    description: "Need Music enabled for this server — see Music → Settings",
  },
  AI: {
    label: "Artificial Intelligence",
    description: "Need AI enabled with an API key — see the AI page. AI can read data but never enforce",
  },
  SYSTEM: {
    label: "System",
    description: "Health and configuration checks",
  },
};

const ACCESS_INFO: Record<
  CommandAccess,
  { label: string; tone: "neutral" | "warning" | "info" }
> = {
  EVERYONE: { label: "Everyone", tone: "neutral" },
  MODERATOR: { label: "Manage Server", tone: "warning" },
  AI_ROLE: { label: "Allowed AI roles", tone: "info" },
  MUSIC_ROLE: { label: "Allowed music roles", tone: "info" },
};

function Options({ command }: { command: CommandDoc }) {
  if (command.options.length === 0) return null;

  return (
    <div className="mt-3 overflow-x-auto">
      <table className="w-full min-w-md text-left text-xs">
        <thead className="text-faint">
          <tr>
            <th className="pb-1 pr-4 font-medium">Option</th>
            <th className="pb-1 pr-4 font-medium">Type</th>
            <th className="pb-1 font-medium">What it does</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line/60">
          {command.options.map((option) => (
            <tr key={option.name} className="align-top">
              <td className="py-1.5 pr-4 whitespace-nowrap">
                <span className="font-mono">{option.name}</span>
                {option.required ? (
                  <span className="ml-1.5 text-danger" title="Required">
                    *
                  </span>
                ) : (
                  <span className="ml-1.5 text-faint">optional</span>
                )}
              </td>
              <td className="py-1.5 pr-4 whitespace-nowrap text-muted">
                {option.type}
                {option.min !== null && option.max !== null && (
                  <span className="text-faint">
                    {" "}
                    {option.min}–{option.max}
                  </span>
                )}
                {/* บอกว่าไม่ต้องพิมพ์เอง เพราะเป็นสิ่งที่ประหยัดเวลาผู้ใช้ที่สุด */}
                {option.autocomplete && <span className="text-faint"> · picker</span>}
              </td>
              <td className="py-1.5 text-muted">
                {option.description}
                {option.choices.length > 0 && (
                  <span className="mt-0.5 block text-faint">
                    Choices: {option.choices.join(" · ")}
                  </span>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CommandRow({ command }: { command: CommandDoc }) {
  return (
    <li className="py-4">
      <div className="flex flex-wrap items-center gap-2">
        <code className="font-mono text-sm font-semibold">/{command.name}</code>

        <Badge tone={ACCESS_INFO[command.access].tone}>
          {ACCESS_INFO[command.access].label}
        </Badge>

        {command.requiresSameVoiceChannel && (
          <Badge tone="info">Same voice channel</Badge>
        )}

        {/*
          แยก "ซ่อนจากเมนู" ออกจากสิทธิ์จริง เพราะเป็นคนละเรื่อง — ค่านี้ผู้ดูแล
          server ปรับทับได้จากหน้า Integrations ของ Discord ส่วนด่านสิทธิ์ปรับไม่ได้
        */}
        {command.hiddenFromMembersByDefault && (
          <span className="text-xs text-faint">hidden from members by default</span>
        )}
      </div>

      <p className="mt-1 text-sm text-muted">{command.description}</p>

      <Options command={command} />

      {command.usage.length > 0 && (
        <div className="mt-3 space-y-1">
          {command.usage.map((example) => (
            <code
              key={example}
              className="block overflow-x-auto rounded-md bg-canvas px-2 py-1 font-mono text-xs whitespace-pre"
            >
              {example}
            </code>
          ))}
        </div>
      )}

      {command.notes && <p className="mt-2 text-xs text-faint">{command.notes}</p>}
    </li>
  );
}

export default function CommandsPage() {
  const catalog = useApi<CommandsResponse>("/api/commands");
  const [term, setTerm] = useState("");
  const [category, setCategory] = useState<CommandCategory | "ALL">("ALL");

  if (catalog.error) return <ErrorBox message={catalog.error.message} />;
  if (!catalog.data) return <Spinner />;

  const { commands, registrationScope } = catalog.data;
  const needle = term.trim().toLowerCase();

  /**
   * ค้นทั้งชื่อ คำอธิบาย หมายเหตุ และชื่อ option
   *
   * ผู้ดูแลที่มาหน้านี้มักจำได้แค่ว่า "มีคำสั่งที่ทำอะไรได้อย่างหนึ่ง" ไม่ใช่ชื่อ
   * ของมัน การค้นแค่ชื่อจึงตอบคำถามที่คนถามจริงไม่ได้
   */
  const matches = commands.filter((command) => {
    if (category !== "ALL" && command.category !== category) return false;
    if (needle === "") return true;

    return (
      command.name.includes(needle) ||
      command.description.toLowerCase().includes(needle) ||
      (command.notes ?? "").toLowerCase().includes(needle) ||
      command.options.some(
        (option) =>
          option.name.includes(needle) ||
          option.description.toLowerCase().includes(needle),
      )
    );
  });

  const countOf = (value: CommandCategory) =>
    commands.filter((command) => command.category === value).length;

  return (
    <div className="space-y-6">
      <Card
        title={`Bot commands (${commands.length})`}
        description="Read straight from what the bot registers with Discord, so it cannot fall out of date"
        actions={
          <div className="flex flex-wrap gap-1">
            {(["ALL", ...CATEGORY_ORDER] as const).map((value) => (
              <Chip
                key={value}
                active={category === value}
                onClick={() => setCategory(value)}
              >
                {value === "ALL"
                  ? `All ${commands.length}`
                  : `${CATEGORY_INFO[value].label} ${countOf(value)}`}
              </Chip>
            ))}
          </div>
        }
      >
        <input
          value={term}
          onChange={(event) => setTerm(event.target.value)}
          placeholder="Search a command, an option, or what it does…"
          className={inputClass}
        />

        <p className="mt-3 text-xs text-faint">
          {registrationScope === "guild"
            ? "DEV_GUILD_ID is set, so commands are registered to that one server only and appear instantly. Clear it to register globally."
            : "Commands are registered globally. Discord can take a while to propagate newly added ones."}
        </p>
      </Card>

      {matches.length === 0 && <Empty>No command matches that search</Empty>}

      {CATEGORY_ORDER.filter((value) =>
        matches.some((command) => command.category === value),
      ).map((value) => (
        <Card
          key={value}
          title={CATEGORY_INFO[value].label}
          description={CATEGORY_INFO[value].description}
        >
          <ul className="divide-y divide-line">
            {matches
              .filter((command) => command.category === value)
              .map((command) => (
                <CommandRow key={command.name} command={command} />
              ))}
          </ul>
        </Card>
      ))}
    </div>
  );
}
