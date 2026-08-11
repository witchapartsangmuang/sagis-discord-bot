"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Badge, Card, Empty, ErrorBox, Spinner } from "@/components/ui";
import { useApi } from "@/hooks/use-api";
import { guildIconUrl, logout } from "@/lib/api";
import type { ManageableGuild, SessionUser } from "@/lib/types";

export default function HomePage() {
  const router = useRouter();
  const session = useApi<SessionUser>("/api/auth/me");
  const guilds = useApi<{ guilds: ManageableGuild[] }>(
    session.data ? "/api/guilds" : null,
  );

  // 401 = ยังไม่ได้ login, 503 = backend ยังไม่ได้ตั้งค่า OAuth
  useEffect(() => {
    if (session.error?.status === 401) router.replace("/login");
  }, [session.error, router]);

  if (session.error?.status === 503) {
    return (
      <main className="mx-auto w-full max-w-2xl p-6">
        <ErrorBox
          message="Backend ยังไม่ได้ตั้งค่า Discord OAuth2"
          hint="ตั้ง DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET และ SESSION_SECRET ใน backend/.env แล้วรีสตาร์ต API"
        />
      </main>
    );
  }

  if (session.loading || (session.data && guilds.loading)) return <Spinner />;

  if (session.error) {
    return (
      <main className="mx-auto w-full max-w-2xl p-6">
        <ErrorBox
          message={session.error.message}
          hint="ตรวจว่า API รันอยู่ที่ NEXT_PUBLIC_API_BASE_URL และเปิด CORS ให้ origin นี้"
        />
      </main>
    );
  }

  const user = session.data;
  if (!user) return null;

  return (
    <main className="mx-auto w-full max-w-3xl p-6">
      <header className="mb-8 flex items-center justify-between gap-4">
        <div>
          <h1 className="text-xl font-semibold">เลือก Server</h1>
          <p className="mt-1 text-sm text-black/60 dark:text-white/60">
            แสดงเฉพาะ server ที่คุณมีสิทธิ์ Manage Server และมี bot ติดตั้งอยู่
          </p>
        </div>
        <div className="flex items-center gap-3 text-sm">
          <span className="text-black/60 dark:text-white/60">
            {user.globalName ?? user.username}
          </span>
          <button
            onClick={() => {
              void logout().then(() => router.replace("/login"));
            }}
            className="rounded-lg border border-black/15 px-3 py-1.5 font-medium transition hover:bg-black/5 dark:border-white/20 dark:hover:bg-white/10"
          >
            ออกจากระบบ
          </button>
        </div>
      </header>

      <Card>
        {guilds.error && <ErrorBox message={guilds.error.message} />}

        {guilds.data?.guilds.length === 0 && (
          <Empty>
            ไม่พบ server ที่คุณจัดการได้ — เชิญ bot เข้า server และตรวจว่าคุณมีสิทธิ์ Manage Server
          </Empty>
        )}

        <ul className="divide-y divide-black/10 dark:divide-white/10">
          {guilds.data?.guilds.map((guild) => {
            const icon = guildIconUrl(guild.id, guild.icon);

            return (
              <li key={guild.id}>
                <Link
                  href={`/guilds/${guild.id}`}
                  className="flex items-center gap-3 py-3 transition hover:opacity-70"
                >
                  {icon ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img src={icon} alt="" className="size-9 rounded-full" />
                  ) : (
                    <span className="flex size-9 items-center justify-center rounded-full bg-black/10 text-xs font-semibold dark:bg-white/10">
                      {guild.name.slice(0, 2)}
                    </span>
                  )}
                  <span className="flex-1 font-medium">{guild.name}</span>
                  {guild.isOwner && <Badge tone="info">เจ้าของ</Badge>}
                  {!guild.isOwner && guild.isAdministrator && <Badge>Admin</Badge>}
                </Link>
              </li>
            );
          })}
        </ul>
      </Card>
    </main>
  );
}
