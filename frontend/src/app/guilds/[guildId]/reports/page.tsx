"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useMemo, useState, type ReactNode } from "react";
import {
    Badge,
    Button,
    buttonClass,
    Card,
    Chip,
    Empty,
    ErrorBox,
    Spinner,
} from "@/components/ui";
import { UserLabel } from "@/components/user-label";
import { useApi } from "@/hooks/use-api";
import { API_BASE } from "@/lib/api";
import { formatDuration, formatRelative, percentChange } from "@/lib/format";
import type { EnforcementReport, VoiceReport } from "@/lib/types";

/**
 * Phase 4C ข้อ 5 — รายงาน
 *
 * ## สองรายงานที่ตอบคนละคำถาม
 *
 * - **Voice activity** ตอบว่า "คนใช้ห้อง voice แค่ไหน" — ข้อมูลจาก `VoiceSession`
 * - **Enforcement** ตอบว่า "กฎที่ตั้งไว้ได้ผลไหม" — ข้อมูลจาก event, คำเตือน,
 *   การระงับ และคำร้อง ซึ่งเป็นสิ่งที่บอทนี้มีไว้ทำ แต่เดิมอ่านได้ทีละใบเท่านั้น
 *
 * โหลดทีละรายงานตามที่เลือก ไม่ใช่ยิงทั้งสองพร้อมกัน เพราะแต่ละอันมี query
 * สิบกว่าตัวของตัวเอง คนที่เข้ามาดูกราฟการใช้ห้องไม่ควรต้องรอกรวยบังคับใช้กฎเสร็จก่อน
 *
 * ## ทำไมช่วงเวลาเป็น preset ไม่ใช่ปฏิทินเต็ม
 *
 * คำถามที่ผู้ดูแลถามจริงคือ "วันนี้เป็นยังไง" กับ "สัปดาห์นี้เป็นยังไง" ซึ่ง preset
 * ตอบได้ในคลิกเดียว ปฏิทินเต็มเพิ่มทั้งโค้ดและขั้นตอนเพื่อรองรับคำถามที่นาน ๆ ถามที
 * — backend รับ from/to อิสระอยู่แล้ว วันที่ต้องการจริง ๆ ค่อยเพิ่มปุ่มทีหลังได้
 */

const DAY_MS = 24 * 60 * 60 * 1000;

const RANGES = [
    { days: 1, label: "24 hours" },
    { days: 7, label: "7 days" },
    { days: 30, label: "30 days" },
    { days: 90, label: "90 days" },
];

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

/**
 * ระดับความเข้มของตารางรายชั่วโมง
 *
 * ไล่เฉดเดียวจากอ่อนไปเข้ม ไม่ใช่ไล่สีรุ้ง เพราะค่าที่วัดคือ "มากน้อย" ไม่ใช่
 * "คนละประเภท" — เขียนเป็นคลาสคงที่เพราะ Tailwind สร้างคลาสจากข้อความที่เห็นในไฟล์
 * ถ้าประกอบชื่อคลาสตอนรันจะไม่มีคลาสไหนถูกสร้างเลย
 */
const HEAT_LEVELS = [
    "bg-line/40",
    "bg-accent/30",
    "bg-accent/50",
    "bg-accent/70",
    "bg-accent/90",
    "bg-accent-strong",
];

function Stat({ label, value, hint }: { label: string; value: string; hint?: ReactNode }) {
    return (
        <div className="rounded-lg border border-line bg-canvas p-4">
            <p className="text-xs text-muted">{label}</p>
            <p className="mt-1.5 text-xl font-semibold tabular-nums">{value}</p>
            {hint && <p className="mt-1 text-xs text-faint">{hint}</p>}
        </div>
    );
}

/** ค่าเทียบกับช่วงก่อนหน้าที่ยาวเท่ากัน */
function Delta({ value, previous, label }: { value: number; previous: number; label: string }) {
    const change = percentChange(value, previous);

    if (change === null) return <>nothing in {label} to compare with</>;
    if (change === 0) return <>same as {label}</>;

    return (
        <>
            {change > 0 ? "+" : "−"}
            {Math.abs(change)}% vs {label}
        </>
    );
}

function Bar({ ratio, tone }: { ratio: number; tone?: "danger" }) {
    return (
        <span className="h-2 min-w-16 flex-1 overflow-hidden rounded-full bg-line">
            <span
                className={`block h-full rounded-full ${tone === "danger" ? "bg-danger" : "bg-accent"}`}
                style={{ width: `${Math.max(0, Math.min(100, ratio * 100))}%` }}
            />
        </span>
    );
}

export default function ReportsPage() {
    const { guildId } = useParams<{ guildId: string }>();
    const [days, setDays] = useState(7);
    const [view, setView] = useState<"activity" | "enforcement">("activity");

    /**
     * ตรึงช่วงเวลาไว้กับ `days` ไม่ใช่คำนวณใหม่ทุก render
     *
     * ถ้าเรียก `Date.now()` ตอน render ตรง ๆ ค่า `from`/`to` จะเปลี่ยนทุกครั้งที่
     * component render แล้ว `useApi` จะเห็น path ใหม่ทุกครั้งและยิงซ้ำไม่รู้จบ
     */
    const range = useMemo(() => {
        const to = new Date();
        const from = new Date(to.getTime() - days * DAY_MS);

        return { from: from.toISOString(), to: to.toISOString() };
    }, [days]);

    const query = `from=${encodeURIComponent(range.from)}&to=${encodeURIComponent(range.to)}`;

    const activity = useApi<VoiceReport>(
        view === "activity" ? `/api/guilds/${guildId}/reports/voice?${query}` : null,
    );
    const enforcement = useApi<EnforcementReport>(
        view === "enforcement" ? `/api/guilds/${guildId}/reports/enforcement?${query}` : null,
    );

    const [downloading, setDownloading] = useState(false);
    const [downloadError, setDownloadError] = useState<string | null>(null);

    /**
     * อายุข้อมูลของรายงานที่กำลังดูอยู่
     *
     * สองรายงานอ่านคนละตารางซึ่งมี retention แยกกันโดยเจตนา ปุ่มช่วงเวลาที่เกิน
     * อายุข้อมูลจึงต้องเปลี่ยนตามรายงานที่เลือก ไม่ใช่ค่าเดียวตายตัว
     */
    const retentionDays =
        view === "activity"
            ? activity.data?.range.sessionRetentionDays
            : enforcement.data?.range.eventRetentionDays;

    /**
     * โหลด CSV ผ่าน fetch แล้วค่อยสร้างลิงก์ ไม่ใช่ `<a href>` ตรง ๆ
     *
     * Dashboard กับ API อยู่คนละ origin การพาเบราว์เซอร์ไปที่ URL ของ API ตรง ๆ
     * ฝากความสำเร็จไว้กับ SameSite ของ cookie ทั้งหมด ส่วน `fetch` ส่ง cookie ได้
     * ด้วย `credentials: "include"` เหมือนคำขออื่นทุกตัวในแอป และยังอ่าน error
     * กลับมาแสดงให้ผู้ใช้เห็นได้ ต่างจากการ navigate ที่ผู้ใช้จะเจอหน้า JSON เปล่า ๆ
     */
    const download = () => {
        setDownloading(true);
        setDownloadError(null);

        fetch(`${API_BASE}/api/guilds/${guildId}/reports/voice.csv?${query}`, {
            credentials: "include",
        })
            .then(async (response) => {
                if (!response.ok) throw new Error(`Export failed (${response.status})`);

                const blob = await response.blob();
                const url = URL.createObjectURL(blob);
                const link = document.createElement("a");

                link.href = url;
                link.download = `voice-sessions-${range.from.slice(0, 10)}.csv`;
                link.click();

                // ปล่อย blob ทิ้งทันที ไม่งั้นมันค้างใน memory จนกว่าจะปิดแท็บ
                URL.revokeObjectURL(url);
            })
            .catch((caught: unknown) => {
                setDownloadError(caught instanceof Error ? caught.message : "Export failed");
            })
            .finally(() => setDownloading(false));
    };

    const error = activity.error ?? enforcement.error;

    return (
        <div className="space-y-6">
            <div className="flex flex-wrap items-center justify-between gap-4">
                <div className="flex flex-wrap gap-2">
                    <Chip active={view === "activity"} onClick={() => setView("activity")}>
                        Voice activity
                    </Chip>
                    <Chip active={view === "enforcement"} onClick={() => setView("enforcement")}>
                        Enforcement
                    </Chip>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                    {RANGES.map((option) => (
                        <Chip
                            key={option.days}
                            active={option.days === days}
                            onClick={() => setDays(option.days)}
                        >
                            {option.label}
                            {/*
                                ดาวบอกว่าช่วงนี้ยาวเกินอายุข้อมูล — ไม่ปิดปุ่มทิ้ง เพราะข้อมูล
                                เท่าที่เหลือก็ยังดูได้ แค่ต้องรู้ว่ามันไม่ครบ
                            */}
                            {retentionDays !== undefined && option.days > retentionDays && (
                                <span className="ml-1 text-warning">*</span>
                            )}
                        </Chip>
                    ))}

                    {view === "activity" && (
                        <Button size="sm" variant="secondary" onClick={download} loading={downloading}>
                            Export CSV
                        </Button>
                    )}
                </div>
            </div>

            {retentionDays !== undefined && days > retentionDays && (
                <ErrorBox
                    message={`This range is longer than the ${retentionDays} days of history this server keeps`}
                    hint="The oldest days look emptier than they were because those rows have already been deleted, not because nobody was there."
                />
            )}

            {downloadError && <ErrorBox message={downloadError} />}
            {error && <ErrorBox message={error.message} />}

            {view === "activity" ? (
                activity.data ? (
                    <ActivityReport data={activity.data} days={days} guildId={guildId} />
                ) : (
                    !activity.error && <Spinner />
                )
            ) : enforcement.data ? (
                <EnforcementView data={enforcement.data} guildId={guildId} />
            ) : (
                !enforcement.error && <Spinner />
            )}
        </div>
    );
}

/* ── Voice activity ─────────────────────────────────────────────────────── */

function ActivityReport({
    data,
    days,
    guildId,
}: {
    data: VoiceReport;
    days: number;
    guildId: string;
}) {
    const peakDay = Math.max(1, ...data.byDay.map((bucket) => bucket.seconds));
    const previousLabel = days === 1 ? "the day before" : `the previous ${days} days`;

    return (
        <>
            <Card
                title="Voice activity"
                description={`Days are cut at midnight in ${data.range.timezone} — the server's timezone, not your browser's`}
            >
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <Stat
                        label="Sessions"
                        value={data.totals.sessions.toLocaleString()}
                        hint={
                            <Delta
                                value={data.totals.sessions}
                                previous={data.previous.sessions}
                                label={previousLabel}
                            />
                        }
                    />
                    <Stat
                        label="Unique members"
                        value={data.totals.uniqueUsers.toLocaleString()}
                        hint={
                            <Delta
                                value={data.totals.uniqueUsers}
                                previous={data.previous.uniqueUsers}
                                label={previousLabel}
                            />
                        }
                    />
                    <Stat
                        label="Total time"
                        value={formatDuration(data.totals.totalSeconds)}
                        hint={
                            <Delta
                                value={data.totals.totalSeconds}
                                previous={data.previous.totalSeconds}
                                label={previousLabel}
                            />
                        }
                    />
                    <Stat
                        label="Average session"
                        value={formatDuration(data.totals.averageSeconds)}
                        hint={
                            <Delta
                                value={data.totals.averageSeconds}
                                previous={data.previous.averageSeconds}
                                label={previousLabel}
                            />
                        }
                    />
                </div>

                {data.totals.openSessions > 0 && (
                    <p className="mt-4 text-xs text-muted">
                        {data.totals.openSessions} session
                        {data.totals.openSessions === 1 ? " is" : "s are"} still open — those members
                        are in a voice channel right now, so their time is not counted yet.
                    </p>
                )}
            </Card>

            <HourHeatmap data={data} guildId={guildId} />

            <Card title="By day" description="Total time spent in voice channels">
                {data.byDay.length === 0 ? (
                    <Empty>No sessions in this range</Empty>
                ) : (
                    <ul className="space-y-2">
                        {data.byDay.map((bucket) => (
                            <li key={bucket.day} className="flex items-center gap-3 text-sm">
                                <span className="w-24 shrink-0 font-mono text-xs tabular-nums text-muted">
                                    {bucket.day}
                                </span>

                                <Bar ratio={bucket.seconds / peakDay} />

                                <span className="w-24 shrink-0 text-right font-mono text-xs tabular-nums">
                                    {formatDuration(bucket.seconds)}
                                </span>

                                <span className="w-20 shrink-0 text-right text-xs text-muted">
                                    {bucket.sessions} joins
                                </span>
                            </li>
                        ))}
                    </ul>
                )}

                <p className="mt-4 border-t border-dashed border-line pt-3 text-xs text-muted">
                    Sessions are kept for {data.range.sessionRetentionDays} days. Anything older has
                    already been deleted, so a longer range shows a partial picture rather than a
                    quiet one.
                </p>
            </Card>

            <div className="grid gap-6 lg:grid-cols-2">
                <Card title="Most active members" description="Ranked by total time">
                    {data.topUsers.length === 0 ? (
                        <Empty>Nothing to rank yet</Empty>
                    ) : (
                        <ul className="divide-y divide-line">
                            {data.topUsers.map((row, index) => (
                                <li key={row.userId} className="flex items-center gap-3 py-2.5 text-sm">
                                    <span className="w-5 shrink-0 text-right font-mono text-xs tabular-nums text-faint">
                                        {index + 1}
                                    </span>
                                    <span className="min-w-0 flex-1 truncate">
                                        <UserLabel user={row.user} fallbackId={row.userId} />
                                    </span>
                                    <Badge tone="neutral">{row.sessions} joins</Badge>
                                    <span className="w-20 shrink-0 text-right font-mono text-xs tabular-nums">
                                        {formatDuration(row.seconds)}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                </Card>

                <Card title="Busiest channels" description="Ranked by total time">
                    {data.topChannels.length === 0 ? (
                        <Empty>Nothing to rank yet</Empty>
                    ) : (
                        <ul className="divide-y divide-line">
                            {data.topChannels.map((row, index) => (
                                <li
                                    key={row.channelId}
                                    className="flex items-center gap-3 py-2.5 text-sm"
                                >
                                    <span className="w-5 shrink-0 text-right font-mono text-xs tabular-nums text-faint">
                                        {index + 1}
                                    </span>
                                    <span className="min-w-0 flex-1 truncate">
                                        🔊 {row.channelName ?? row.channelId}
                                    </span>
                                    <Badge tone="neutral">{row.sessions} joins</Badge>
                                    <span className="w-20 shrink-0 text-right font-mono text-xs tabular-nums">
                                        {formatDuration(row.seconds)}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                </Card>
            </div>

            <p className="text-xs text-muted">
                Reports are built from join and leave times only. No conversation audio is recorded
                or stored, and sessions older than the retention set in Voice Ops are deleted
                automatically.
            </p>
        </>
    );
}

/**
 * ตารางความหนาแน่นรายชั่วโมง
 *
 * ## นับ "การเข้าห้อง" ไม่ใช่ "เวลาที่อยู่ในห้อง"
 *
 * แถวหนึ่งของ session มีเวลาเข้าเวลาเดียว การกระจายเวลาของ session ยาว ๆ ไป
 * ตามชั่วโมงที่คาบเกี่ยวต้องคำนวณต่อแถวซึ่งแพงกว่ามาก และตอบคำถามที่ผู้ดูแลถาม
 * จริงไม่ต่างกัน — เขาอยากรู้ว่าช่วงไหนคนเข้าเยอะเพื่อเอาไปตั้ง Scheduled Rule
 * ซึ่งกฎนับ "การออก" ที่มาคู่กับการเข้า ไม่ได้นับนาทีที่อยู่ในห้อง
 */
function HourHeatmap({ data, guildId }: { data: VoiceReport; guildId: string }) {
    const byKey = new Map(data.byHour.map((row) => [`${row.weekday}-${row.hour}`, row]));
    const peak = Math.max(1, ...data.byHour.map((row) => row.sessions));

    /** ชั่วโมงที่คนเข้าเยอะสุดของทั้งสัปดาห์ — ใช้ตั้งชื่อช่วงที่เสนอให้ตั้งกฎ */
    const busiestHour = data.byHour.reduce<{ hour: number; sessions: number } | null>(
        (best, row) => (best === null || row.sessions > best.sessions ? row : best),
        null,
    );

    return (
        <Card
            title="When people join voice"
            description={`Hour of day by weekday, in ${data.range.timezone}`}
        >
            {data.byHour.length === 0 ? (
                <Empty>No sessions in this range</Empty>
            ) : (
                <>
                    <div className="overflow-x-auto">
                        <div className="flex min-w-md gap-3">
                            <div className="grid shrink-0 grid-rows-7 gap-1">
                                {WEEKDAYS.map((day) => (
                                    <span
                                        key={day}
                                        className="flex h-5 items-center font-mono text-[11px] text-muted"
                                    >
                                        {day}
                                    </span>
                                ))}
                            </div>

                            <div className="min-w-0 flex-1">
                                <div className="grid grid-cols-24 gap-1">
                                    {WEEKDAYS.map((day, index) =>
                                        Array.from({ length: 24 }, (_, hour) => {
                                            const bucket = byKey.get(`${index + 1}-${hour}`);
                                            const sessions = bucket?.sessions ?? 0;
                                            const level =
                                                sessions === 0
                                                    ? 0
                                                    : Math.max(
                                                          1,
                                                          Math.ceil((sessions / peak) * 5),
                                                      );

                                            return (
                                                <span
                                                    key={`${day}-${hour}`}
                                                    title={`${day} ${String(hour).padStart(2, "0")}:00 — ${sessions} joins`}
                                                    className={`h-5 rounded-sm ${HEAT_LEVELS[level]}`}
                                                />
                                            );
                                        }),
                                    )}
                                </div>

                                <div className="mt-2 grid grid-cols-8 gap-1 font-mono text-[11px] text-faint">
                                    {[0, 3, 6, 9, 12, 15, 18, 21].map((hour) => (
                                        <span key={hour}>{String(hour).padStart(2, "0")}</span>
                                    ))}
                                </div>
                            </div>
                        </div>
                    </div>

                    <div className="mt-4 flex flex-wrap items-center justify-between gap-4">
                        <p className="max-w-prose text-sm text-muted">
                            {busiestHour && (
                                <>
                                    The busiest hour is{" "}
                                    <span className="font-medium text-ink">
                                        {String(busiestHour.hour).padStart(2, "0")}:00
                                    </span>
                                    . A rule tuned for a quiet afternoon will be far too tight then —
                                    a scheduled rule can cover that window on its own.
                                </>
                            )}
                        </p>

                        <div className="flex items-center gap-2 text-[11px] text-faint">
                            quiet
                            <span className="flex gap-1">
                                {HEAT_LEVELS.map((level) => (
                                    <span key={level} className={`h-3 w-4 rounded-sm ${level}`} />
                                ))}
                            </span>
                            busy
                        </div>
                    </div>

                    <div className="mt-4">
                        <Link
                            href={`/guilds/${guildId}/channels/schedules`}
                            className={buttonClass({ size: "sm", variant: "secondary" })}
                        >
                            Set a scheduled rule
                        </Link>
                    </div>
                </>
            )}
        </Card>
    );
}

/* ── Enforcement ────────────────────────────────────────────────────────── */

/** ป้ายของเหตุผลที่ event ถูกตัดออก — ค่าดิบเป็น SCREAMING_SNAKE ของ enum ใน DB */
const IGNORE_LABELS: Record<string, string> = {
    DUPLICATE_EVENT: "Duplicate event",
    GRACE_PERIOD_REJOIN: "Rejoined in time (legacy)",
    MODERATOR_MOVE: "A moderator moved them",
    MODERATOR_DISCONNECT: "A moderator disconnected them",
    EXEMPT_MEMBER: "Exempt member",
    RULE_DISABLED: "Rule disabled",
    MOVE_NOT_COUNTED: "Move not counted by the rule",
    SYSTEM_MOVE: "Moved by the bot",
};

const DELIVERY_LABELS: Record<string, string> = {
    DIRECT_MESSAGE: "Direct message",
    NOTIFICATION_CHANNEL: "Notification channel",
    NOT_DELIVERED: "Not delivered",
};

/** ขั้นของกรวย — แต่ละขั้นบอกสัดส่วนที่ "รอด" มาจากขั้นก่อนหน้า ไม่ใช่ของยอดรวม */
function FunnelStep({
    label,
    count,
    ratio,
    note,
    tone,
}: {
    label: string;
    count: number;
    ratio: number | null;
    note?: ReactNode;
    tone?: "danger";
}) {
    return (
        <li>
            <div className="flex flex-wrap items-center gap-4">
                <span className="w-44 shrink-0 font-medium">{label}</span>
                {ratio === null ? (
                    <span className="flex-1 text-sm text-faint">
                        the baseline — every leave the rules actually looked at
                    </span>
                ) : (
                    <Bar ratio={ratio} tone={tone} />
                )}
                <span
                    className={`w-20 shrink-0 text-right font-mono text-xl font-semibold tabular-nums ${
                        tone === "danger" ? "text-danger" : ""
                    }`}
                >
                    {count.toLocaleString()}
                </span>
            </div>
            {note && (
                <p
                    className={`mt-1.5 mb-3 pl-44 text-xs ${tone === "danger" ? "text-danger" : "text-muted"}`}
                >
                    {note}
                </p>
            )}
        </li>
    );
}

function EnforcementView({ data, guildId }: { data: EnforcementReport; guildId: string }) {
    const { funnel } = data;
    const share = (value: number, of: number) => (of === 0 ? 0 : value / of);
    const percent = (value: number, of: number) =>
        of === 0 ? "—" : `${Math.round((value / of) * 100)}%`;

    const notDelivered =
        data.warningDelivery.find((row) => row.delivery === "NOT_DELIVERED")?.count ?? 0;
    const deliveryPeak = Math.max(1, ...data.warningDelivery.map((row) => row.count));
    const ignoredPeak = Math.max(1, ...data.ignoredLeaves.byReason.map((row) => row.count));
    const ruleDisabled =
        data.ignoredLeaves.byReason.find((row) => row.reason === "RULE_DISABLED")?.count ?? 0;

    /** ห้องที่คำร้องถูกอนุมัติมากที่สุด — สัญญาณตรงที่สุดว่ากฎห้องนั้นแน่นเกินไป */
    const worstChannel = data.byChannel.reduce<(typeof data.byChannel)[number] | null>(
        (worst, row) =>
            row.appealsApproved > 0 && (worst === null || row.appealsApproved > worst.appealsApproved)
                ? row
                : worst,
        null,
    );

    return (
        <>
            <Card
                title="From leave to appeal"
                description="Each bar is the share that carried over from the step above it, not a share of the total"
            >
                <ul>
                    <FunnelStep
                        label="Leaves counted"
                        count={funnel.countedLeaves}
                        ratio={null}
                        note={`${percent(funnel.warnings, funnel.countedLeaves)} crossed the threshold and got a warning`}
                    />
                    <FunnelStep
                        label="Warnings sent"
                        count={funnel.warnings}
                        ratio={share(funnel.warnings, funnel.countedLeaves)}
                        note={`${percent(funnel.suspensions, funnel.warnings)} kept leaving after the warning and were suspended`}
                    />
                    <FunnelStep
                        label="Suspensions"
                        count={funnel.suspensions}
                        ratio={share(funnel.suspensions, funnel.warnings)}
                        note={`${percent(funnel.appeals, funnel.suspensions)} asked to be let out early`}
                    />
                    <FunnelStep
                        label="Appeals filed"
                        count={funnel.appeals}
                        ratio={share(funnel.appeals, funnel.suspensions)}
                        note={
                            funnel.appeals === 0
                                ? "Nobody appealed in this range"
                                : `${percent(funnel.appealsApproved, funnel.appeals)} of them were approved`
                        }
                        tone={
                            funnel.appeals > 0 && funnel.appealsApproved / funnel.appeals > 0.5
                                ? "danger"
                                : undefined
                        }
                    />
                    <FunnelStep
                        label="Appeals approved"
                        count={funnel.appealsApproved}
                        ratio={share(funnel.appealsApproved, funnel.appeals)}
                        tone={
                            funnel.appeals > 0 && funnel.appealsApproved / funnel.appeals > 0.5
                                ? "danger"
                                : undefined
                        }
                    />
                </ul>

                {funnel.appeals > 0 && funnel.appealsApproved / funnel.appeals > 0.5 && (
                    <div className="mt-5 rounded-r-lg border-l-[3px] border-accent-strong bg-canvas p-4 text-sm">
                        <p>
                            <span className="font-semibold">
                                You overturned your own rule more often than not.
                            </span>{" "}
                            <span className="text-muted">
                                {worstChannel
                                    ? `Most of those approvals came from 🔊 ${worstChannel.channelName ?? worstChannel.channelId}, which allows ${worstChannel.rule?.allowedLeaveCount ?? "?"} leaves and produced ${worstChannel.suspensions} of the ${funnel.suspensions} suspensions. Raising its allowance is the single change that moves this page most.`
                                    : "Look at which channel the appeals came from before loosening every rule at once."}
                            </span>
                        </p>
                        {worstChannel && (
                            <div className="mt-3">
                                <Link
                                    href={`/guilds/${guildId}/channels`}
                                    className={buttonClass({ size: "sm", variant: "secondary" })}
                                >
                                    Open the rule
                                </Link>
                            </div>
                        )}
                    </div>
                )}

                {funnel.appealsPending > 0 && (
                    <p className="mt-4 text-xs text-muted">
                        {funnel.appealsPending} appeal{funnel.appealsPending === 1 ? "" : "s"} in this
                        range {funnel.appealsPending === 1 ? "is" : "are"} still undecided, so the
                        approval rate above can only go up.
                    </p>
                )}
            </Card>

            <Card
                title="Warnings that never reached the member"
                description="A member with closed DMs is suspended without ever being told why"
            >
                {funnel.warnings === 0 ? (
                    <Empty>No warnings were sent in this range</Empty>
                ) : (
                    <div className="flex flex-wrap gap-6">
                        <div className="w-52 shrink-0 rounded-lg border border-line bg-canvas p-4">
                            <p className="text-xs text-muted">Not delivered</p>
                            <p
                                className={`mt-1.5 text-2xl font-semibold tabular-nums ${notDelivered > 0 ? "text-danger" : ""}`}
                            >
                                {notDelivered}
                            </p>
                            <p className="mt-1 text-xs text-faint">
                                {percent(notDelivered, funnel.warnings)} of {funnel.warnings} warnings
                            </p>
                        </div>

                        <ul className="min-w-64 flex-1 space-y-3">
                            {data.warningDelivery.map((row) => (
                                <li key={row.delivery} className="flex items-center gap-3 text-sm">
                                    <span
                                        className={`w-48 shrink-0 ${row.delivery === "NOT_DELIVERED" ? "text-danger" : ""}`}
                                    >
                                        {DELIVERY_LABELS[row.delivery] ?? row.delivery}
                                    </span>
                                    <Bar
                                        ratio={row.count / deliveryPeak}
                                        tone={row.delivery === "NOT_DELIVERED" ? "danger" : undefined}
                                    />
                                    <span className="w-12 shrink-0 text-right font-mono text-xs tabular-nums">
                                        {row.count}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    </div>
                )}

                {notDelivered > 0 && (
                    <p className="mt-4 text-xs text-muted">
                        A closed DM is the end of the road unless a notification channel is set.
                        Setting one in Settings gives every warning a second route.
                    </p>
                )}
            </Card>

            <Card
                title="Per channel"
                description="The rule each channel runs, next to what that rule actually did"
            >
                {data.byChannel.length === 0 ? (
                    <Empty>No rules and no events in this range</Empty>
                ) : (
                    <div className="overflow-x-auto">
                        <table className="w-full min-w-md text-sm">
                            <thead>
                                <tr className="border-b border-line text-left text-xs tracking-wide text-faint uppercase">
                                    <th className="pb-2 font-semibold">Channel</th>
                                    <th className="pb-2 font-semibold">Rule</th>
                                    <th className="pb-2 text-right font-semibold">Warnings</th>
                                    <th className="pb-2 text-right font-semibold">Suspensions</th>
                                    <th className="pb-2 text-right font-semibold">Appeals</th>
                                    <th className="pb-2 text-right font-semibold">Approved</th>
                                    <th className="pb-2" />
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-line">
                                {data.byChannel.map((row) => (
                                    <tr key={row.channelId}>
                                        <td className="py-2.5 pr-4 font-medium whitespace-nowrap">
                                            🔊 {row.channelName ?? row.channelId}
                                        </td>
                                        <td className="py-2.5 pr-4 font-mono text-xs whitespace-nowrap text-muted">
                                            {row.rule === null
                                                ? "no rule set"
                                                : row.rule.enabled
                                                  ? `${row.rule.allowedLeaveCount} / ${formatDuration(row.rule.windowSeconds)} → ${formatDuration(row.rule.cooldownSeconds)}`
                                                  : "rule disabled"}
                                        </td>
                                        <td className="py-2.5 text-right font-mono tabular-nums">
                                            {row.warnings}
                                        </td>
                                        <td className="py-2.5 text-right font-mono tabular-nums">
                                            {row.suspensions}
                                        </td>
                                        <td className="py-2.5 text-right font-mono tabular-nums">
                                            {row.appeals}
                                        </td>
                                        <td className="py-2.5 pl-3 text-right whitespace-nowrap">
                                            {row.appeals === 0 ? (
                                                <span className="font-mono text-faint">—</span>
                                            ) : (
                                                <Badge
                                                    tone={
                                                        row.appealsApproved / row.appeals > 0.5
                                                            ? "danger"
                                                            : "neutral"
                                                    }
                                                >
                                                    {row.appealsApproved} of {row.appeals}
                                                </Badge>
                                            )}
                                        </td>
                                        <td className="py-2.5 pl-3 text-right">
                                            <Link
                                                href={`/guilds/${guildId}/channels`}
                                                className={buttonClass({
                                                    size: "sm",
                                                    variant: "ghost",
                                                })}
                                            >
                                                Edit rule
                                            </Link>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </Card>

            <div className="grid gap-6 lg:grid-cols-2">
                <Card
                    title="Suspended more than once"
                    description="Repeat cases carry a longer cooldown each time"
                >
                    {data.repeatOffenders.length === 0 ? (
                        <Empty>Everyone suspended in this range was a one-off</Empty>
                    ) : (
                        <ul className="divide-y divide-line">
                            {data.repeatOffenders.map((row) => (
                                <li key={row.userId} className="flex items-center gap-3 py-2.5 text-sm">
                                    <span className="min-w-0 flex-1 truncate">
                                        <UserLabel user={row.user} fallbackId={row.userId} />
                                    </span>
                                    <Badge tone={row.maxEscalationLevel > 2 ? "danger" : "warning"}>
                                        level {row.maxEscalationLevel}
                                    </Badge>
                                    <span className="w-16 shrink-0 text-right font-mono text-xs tabular-nums">
                                        {row.suspensions} locks
                                    </span>
                                    <span className="w-24 shrink-0 text-right text-xs text-faint">
                                        {formatRelative(row.lastLockedAt)}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}
                </Card>

                <Card
                    title="Why leaves were not counted"
                    description={`${data.ignoredLeaves.total.toLocaleString()} leaves were seen but excluded before the rule ran`}
                >
                    {data.ignoredLeaves.byReason.length === 0 ? (
                        <Empty>Every leave in this range was counted</Empty>
                    ) : (
                        <ul className="space-y-3">
                            {data.ignoredLeaves.byReason.map((row) => (
                                <li key={row.reason} className="flex items-center gap-3 text-sm">
                                    <span
                                        className={`w-52 shrink-0 ${row.reason === "RULE_DISABLED" ? "text-warning" : ""}`}
                                    >
                                        {IGNORE_LABELS[row.reason] ?? row.reason}
                                    </span>
                                    <Bar ratio={row.count / ignoredPeak} />
                                    <span className="w-12 shrink-0 text-right font-mono text-xs tabular-nums">
                                        {row.count}
                                    </span>
                                </li>
                            ))}
                        </ul>
                    )}

                    {ruleDisabled > 0 && (
                        <p className="mt-4 text-xs text-warning">
                            {ruleDisabled} leaves fell through because a rule was switched off. If that
                            was not deliberate, the rule for that channel is doing nothing at all.
                        </p>
                    )}
                </Card>
            </div>

            <Card
                title="Did the bot do what it said"
                description="Suspending is only half of it — the release has to land too"
            >
                <div className="grid gap-4 sm:grid-cols-3">
                    <Stat
                        label="Releases that failed"
                        value={String(data.reliability.failedReleases)}
                        hint={`of ${data.reliability.resolved} that finished`}
                    />
                    <Stat
                        label="Retries used"
                        value={String(data.reliability.retryAttempts)}
                        hint={`${data.reliability.cooldownsNeedingRetry} needed a second attempt`}
                    />
                    <Stat
                        label="Median release delay"
                        value={
                            data.reliability.medianReleaseDelaySeconds === null
                                ? "—"
                                : `${data.reliability.medianReleaseDelaySeconds}s`
                        }
                        hint="after the cooldown expired"
                    />
                </div>
            </Card>

            <p className="text-xs text-muted">
                Every number is counted at the moment the event happened, not when it was closed.
                Voice events are kept for {data.range.eventRetentionDays} days.
            </p>
        </>
    );
}
