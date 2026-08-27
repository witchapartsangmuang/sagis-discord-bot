"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { Badge, Empty, ErrorBox, Spinner } from "@/components/ui";
import { useApi } from "@/hooks/use-api";
import { SessionMenu } from "@/components/session-menu";
import { guildIconUrl } from "@/lib/api";
import type { ManageableGuild, SessionUser } from "@/lib/types";

/**
 * การ์ดของ server หนึ่งอัน
 *
 * เป็น `<Link>` ทั้งใบ ไม่ใช่การ์ดที่มีลิงก์อยู่ข้างใน เพื่อให้กดตรงไหนก็ได้
 * และ keyboard โฟกัสได้ครั้งเดียวต่อ server ไม่ใช่หลายจุดในใบเดียว
 *
 * ใช้ token ชุดเดียวกับ `Card` (`border-line` + `bg-surface`) แทนการเรียก
 * component นั้น เพราะ `Card` เป็น `<section>` ที่มีโครง header ของตัวเอง
 * ซึ่งสวมเป็นลิงก์ไม่ได้
 */
function GuildCard({ guild }: { guild: ManageableGuild }) {
    const icon = guildIconUrl(guild.id, guild.icon);

    return (
        <Link
            href={`/guilds/${guild.id}`}
            className="flex items-center gap-3 rounded-xl border border-line bg-surface p-5 transition hover:border-accent hover:bg-line/30"
        >
            {icon ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={icon} alt="" className="size-11 shrink-0 rounded-full" />
            ) : (
                <span className="flex size-11 shrink-0 items-center justify-center rounded-full bg-line text-sm font-semibold">
                    {guild.name.slice(0, 2)}
                </span>
            )}

            {/* `min-w-0` + `truncate` กันชื่อ server ยาวดันการ์ดให้เบี้ยว */}
            <span className="min-w-0 flex-1">
                <span className="block truncate font-medium">{guild.name}</span>

                {/* แสดงป้ายเดียวตามลำดับสิทธิ์สูงสุดที่มี */}
                <span className="mt-1 block">
                    {guild.isOwner ? (
                        <Badge tone="info">Owner</Badge>
                    ) : guild.isAdministrator ? (
                        <Badge tone="warning">Admin</Badge>
                    ) : guild.isManager ? (
                        <Badge>Manager</Badge>
                    ) : null}
                </span>
            </span>
        </Link>
    );
}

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
            <main className="mx-auto w-full max-w-screen-2xl p-6">
                <ErrorBox
                    message="Backend is not configured for Discord OAuth2"
                    hint="Set DISCORD_CLIENT_ID, DISCORD_CLIENT_SECRET and SESSION_SECRET in backend/.env, then restart the API"
                />
            </main>
        );
    }

    if (session.loading || (session.data && guilds.loading)) return <Spinner />;

    if (session.error) {
        return (
            <main className="mx-auto w-full max-w-screen-2xl p-6">
                <ErrorBox
                    message={session.error.message}
                    hint="Check that the API is running at NEXT_PUBLIC_API_BASE_URL and allows CORS for this origin"
                />
            </main>
        );
    }

    const user = session.data;
    if (!user) return null;

    const rows = guilds.data?.guilds ?? [];

    return (
        <main className="mx-auto w-full max-w-screen-2xl p-6">
            <header className="mb-8 flex items-center justify-between gap-4">
                <div>
                    <h1 className="text-xl font-semibold">Select a server</h1>
                    <p className="mt-1 text-sm text-muted">
                        Only servers where you have Manage Server and the bot is installed
                    </p>
                </div>
                <SessionMenu user={user} />
            </header>

            {guilds.error && <ErrorBox message={guilds.error.message} />}

            {!guilds.error && rows.length === 0 && (
                <Empty>
                    No manageable servers found — invite the bot to your server and make sure you
                    have Manage Server
                </Empty>
            )}

            {rows.length > 0 && (
                <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                    {rows.map((guild) => (
                        <li key={guild.id}>
                            <GuildCard guild={guild} />
                        </li>
                    ))}
                </ul>
            )}
        </main>
    );
}
