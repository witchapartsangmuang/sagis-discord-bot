"use client";

import { useParams } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import {
  Badge,
  Button,
  Card,
  Empty,
  ErrorBox,
  Field,
  inputClass,
  Spinner,
} from "@/components/ui";
import { UserLabel } from "@/components/user-label";
import { useApi } from "@/hooks/use-api";
import { ApiError, apiFetch } from "@/lib/api";
import { formatClock, formatDuration, formatRelative } from "@/lib/format";
import type { MusicLoopMode, MusicPlayerStatus, MusicState, MusicTrack } from "@/lib/types";

/**
 * Phase 7 — หน้าจัดการคิวเพลง
 *
 * ## ทำไมต้อง poll ไม่ใช่โหลดครั้งเดียว
 *
 * คิวเดินเองตลอดเวลา เพลงจบแล้วเพลงถัดไปขึ้นมาโดยไม่มีใครกดอะไรบนหน้านี้ และ
 * คนในห้อง Discord ก็สั่ง `/play` เข้ามาเติมได้ตลอด หน้าที่ไม่รีเฟรชเองจะแสดง
 * คิวที่ผู้ดูแลกดสั่งจากข้อมูลเก่า ซึ่งอันตรายกว่าไม่แสดงเลย
 *
 * ## ทำไมไม่ใช้ WebSocket
 *
 * ข้อมูลก้อนเล็กและช้าไม่กี่วินาทีก็ไม่มีใครเดือดร้อน ส่วน WebSocket ต้องมี
 * สะพานอีกชั้นข้าม 3 process (bot → API → browser) ซึ่งเป็นงานที่ใหญ่กว่าผลที่ได้
 */

/** ถี่พอให้คิวไม่ค้างจนกดผิดตัว แต่ไม่ถี่จนยิง Discord REST ซ้ำเพื่อแปลงชื่อ */
const POLL_INTERVAL_MS = 5_000;

const STATUS_LABEL: Record<MusicPlayerStatus, { text: string; tone: "success" | "warning" | "neutral" | "info" }> = {
  PLAYING: { text: "Playing", tone: "success" },
  PAUSED: { text: "Paused", tone: "warning" },
  BUFFERING: { text: "Buffering", tone: "info" },
  IDLE: { text: "Idle", tone: "neutral" },
  DISCONNECTED: { text: "Not in a voice channel", tone: "neutral" },
};

const LOOP_OPTIONS: { value: MusicLoopMode; label: string }[] = [
  { value: "OFF", label: "No repeat" },
  { value: "TRACK", label: "Repeat this track" },
  { value: "QUEUE", label: "Repeat the queue" },
];

/*
  ปุ่มสำเร็จรูปแทนแถบเลื่อน — แถบเลื่อนยิง request ทุกครั้งที่ลาก ซึ่งแต่ละครั้งคือ
  การเข้ารหัสเสียงใหม่ทั้งเพลงที่ฝั่ง bot สามค่านี้ครอบคลุมสิ่งที่คนปรับจริง
*/
const VOLUME_PRESETS = [50, 100, 150];

/**
 * ตัวนับวินาทีตัวเดียวของหน้านี้
 *
 * เหตุผลเดียวกับหน้า Suspended — timer ก้อนเดียวที่ทุกส่วนอ่านร่วมกัน ทำให้
 * จำนวน timer ไม่โตตามจำนวนแถว หยุดเดินเมื่อไม่มีเพลงเล่นอยู่เพราะไม่มีอะไรขยับ
 */
function useClock(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());

  /**
   * ไม่ตั้งค่าเริ่มต้นซ้ำตอน effect ทำงาน ปล่อยให้ tick แรกจัดการ
   *
   * `setNow()` ตรง ๆ ใน effect คือการสั่ง render ซ้อนทันทีที่ effect จบ ซึ่ง
   * แลกมาด้วยความสดของค่าไม่เกินหนึ่งวินาที — เท่ากับรอบ tick อยู่แล้ว
   */
  useEffect(() => {
    if (!active) return;

    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [active]);

  return now;
}

type Action = {
  run: (path: string, init: RequestInit) => void;
  busy: boolean;
  error: string | null;
  clearError: () => void;
};

/**
 * ทุกปุ่มบนหน้านี้เดินผ่านตัวเดียวกัน
 *
 * `busy` ตัวเดียวสำหรับทั้งหน้า ไม่ใช่แยกต่อปุ่ม เพราะทุกคำสั่งแก้สถานะก้อน
 * เดียวกัน การปล่อยให้กด "ลบเพลงที่ 3" ระหว่างที่ "ล้างคิว" ยังไม่จบ มีแต่จะ
 * ส่งคำสั่งที่อ้างคิวซึ่งกำลังจะไม่มีอยู่แล้ว
 */
function useAction(onDone: () => void): Action {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = useCallback(
    (path: string, init: RequestInit) => {
      setBusy(true);
      setError(null);

      apiFetch(path, init)
        .catch((caught: unknown) => {
          setError(caught instanceof ApiError ? caught.message : "Request failed");
        })
        .finally(() => {
          setBusy(false);
          onDone();
        });
    },
    [onDone],
  );

  return { run, busy, error, clearError: () => setError(null) };
}

function Blockers({ title, items, tone }: { title: string; items: string[]; tone: "warning" | "danger" }) {
  const styles =
    tone === "danger"
      ? "border-danger/30 bg-danger/10 text-danger"
      : "border-warning/30 bg-warning/10 text-warning";

  return (
    <div className={`rounded-lg border p-4 text-sm ${styles}`}>
      <p className="font-medium">{title}</p>
      <ul className="mt-2 list-inside list-disc space-y-0.5 text-xs">
        {items.map((item) => (
          <li key={item}>{item}</li>
        ))}
      </ul>
    </div>
  );
}

/**
 * แถบความคืบหน้าของเพลงปัจจุบัน
 *
 * `playbackDurationMs` เป็นค่า ณ ตอนที่ poll ครั้งล่าสุด ถ้าวาดจากค่านั้นตรง ๆ
 * แถบจะกระตุกทีละ 5 วินาทีตามรอบ poll จึงบวกเวลาที่ผ่านไปตั้งแต่ตอนได้ข้อมูล
 * เข้าไปเองระหว่างรอบ แล้วให้ค่าจริงจากรอบถัดไปมาแก้ให้ตรงอีกที
 */
function Progress({
  track,
  playbackDurationMs,
  now,
  live,
}: {
  track: MusicTrack;
  playbackDurationMs: number;
  now: number;
  live: boolean;
}) {
  /**
   * เวลาที่ค่าชุดนี้มาถึง — จับตอน mount ผ่าน lazy initializer
   *
   * ผู้เรียกให้ `key` ที่เปลี่ยนทุกรอบ poll คอมโพเนนต์นี้จึง mount ใหม่พร้อม
   * ค่าใหม่เสมอ เป็นวิธีที่ React แนะนำสำหรับ "รีเซ็ต state เมื่อ input เปลี่ยน"
   * และเลี่ยงการเรียก `Date.now()` ตอน render ของคอมโพเนนต์แม่ ซึ่งทำให้ผล
   * ของการ render ไม่คงที่
   */
  const [fetchedAt] = useState(() => Date.now());

  const drift = live ? Math.max(0, now - fetchedAt) : 0;
  const elapsed = Math.min(
    track.durationSeconds,
    (playbackDurationMs + drift) / 1000,
  );
  const percent = track.durationSeconds > 0 ? (elapsed / track.durationSeconds) * 100 : 0;

  return (
    <div className="mt-3">
      <div className="h-1.5 overflow-hidden rounded-full bg-line">
        <div
          className="h-full rounded-full bg-accent transition-[width] duration-1000 ease-linear"
          style={{ width: `${Math.min(100, percent)}%` }}
        />
      </div>
      <p className="mt-1 font-mono text-xs tabular-nums text-muted">
        {formatClock(elapsed)} / {formatClock(track.durationSeconds)}
      </p>
    </div>
  );
}

function TrackTitle({ track }: { track: MusicTrack }) {
  return (
    <a
      href={track.webpageUrl}
      target="_blank"
      rel="noopener noreferrer"
      className="font-medium underline-offset-2 hover:underline"
    >
      {track.title}
    </a>
  );
}

function Requester({ track }: { track: MusicTrack }) {
  return (
    <span className="inline-flex items-center gap-2">
      <UserLabel user={track.requestedBy} fallbackId={track.requestedByUserId} />
      {/* บอกที่มาเพราะคนในห้องเห็นแค่คำสั่งใน Discord ไม่เห็นว่ามีคนเติมจากเว็บ */}
      {track.fromDashboard && <Badge tone="info">from dashboard</Badge>}
    </span>
  );
}

export default function MusicQueuePage() {
  const { guildId } = useParams<{ guildId: string }>();
  const state = useApi<MusicState>(`/api/guilds/${guildId}/music/state`);

  const [url, setUrl] = useState("");

  const { data, error, reload } = state;
  const action = useAction(reload);

  useEffect(() => {
    const timer = setInterval(() => reload(), POLL_INTERVAL_MS);
    return () => clearInterval(timer);
  }, [reload]);

  const player = data?.player ?? null;
  const playing = player?.status === "PLAYING";
  const now = useClock(playing);

  if (error) return <ErrorBox message={error.message} />;
  if (!data) return <Spinner />;

  const { botReachable, unreachableReason, availability, binaryProblems, limits } = data;
  const queue = player?.queue ?? [];
  const connected = player?.connected ?? false;

  const post = (path: string) => action.run(path, { method: "POST" });
  const postJson = (path: string, body: unknown) =>
    action.run(path, { method: "POST", body: JSON.stringify(body) });
  const move = (trackId: string, toIndex: number) =>
    action.run(`/api/guilds/${guildId}/music/tracks/${trackId}/move`, {
      method: "POST",
      body: JSON.stringify({ toIndex }),
    });

  const addTrack = () => {
    const trimmed = url.trim();
    if (!trimmed) return;

    action.run(`/api/guilds/${guildId}/music/tracks`, {
      method: "POST",
      body: JSON.stringify({ query: trimmed }),
    });
    setUrl("");
  };

  return (
    <div className="space-y-6">
      {/* เรียงจาก "แก้ที่ไหน" ที่กว้างที่สุดลงมา — ติดที่ process ก่อน แล้วค่อยที่ค่ากำหนด */}
      {!botReachable && (
        <Blockers
          title="Cannot reach the bot process — the queue lives in its memory"
          items={[unreachableReason ?? "Unknown reason"]}
          tone="danger"
        />
      )}

      {availability && !availability.available && (
        <Blockers
          title={
            availability.systemLevel
              ? "Music is off at the system level — fix it in backend/.env"
              : "Music is not enabled for this server"
          }
          items={availability.blockers}
          tone="warning"
        />
      )}

      {binaryProblems && binaryProblems.length > 0 && (
        <Blockers
          title="The bot found problems with yt-dlp / ffmpeg at boot"
          items={binaryProblems}
          tone="warning"
        />
      )}

      {action.error && <ErrorBox message={action.error} />}

      <Card
        title="Now playing"
        description={
          player?.channelId
            ? `Voice channel 🔊 ${player.channelName ?? player.channelId}`
            : "The bot joins when somebody runs /play from inside a voice channel"
        }
        actions={
          player && (
            <div className="flex flex-wrap items-center gap-2">
              <Badge tone={STATUS_LABEL[player.status].tone}>
                {STATUS_LABEL[player.status].text}
              </Badge>

              <Button
                size="sm"
                variant="secondary"
                disabled={action.busy || !player.current}
                onClick={() =>
                  post(
                    `/api/guilds/${guildId}/music/${player.status === "PAUSED" ? "resume" : "pause"}`,
                  )
                }
              >
                {player.status === "PAUSED" ? "Resume" : "Pause"}
              </Button>

              <Button
                size="sm"
                variant="secondary"
                disabled={action.busy || !player.current}
                onClick={() => post(`/api/guilds/${guildId}/music/skip`)}
              >
                Skip
              </Button>

              <Button
                size="sm"
                variant="danger"
                disabled={action.busy || !connected}
                onClick={() => post(`/api/guilds/${guildId}/music/stop`)}
              >
                Stop &amp; leave
              </Button>
            </div>
          )
        }
      >
        {player?.current ? (
          <div>
            <TrackTitle track={player.current} />
            {player.current.uploader && (
              <p className="mt-0.5 text-xs text-muted">{player.current.uploader}</p>
            )}

            {/*
              `key` เปลี่ยนทุกรอบ poll เพื่อให้ Progress จับเวลาใหม่
              — `playbackDurationMs` ขยับทุกครั้งที่ bot ตอบกลับระหว่างเล่นอยู่
            */}
            <Progress
              key={`${player.current.id}:${player.playbackDurationMs}`}
              track={player.current}
              playbackDurationMs={player.playbackDurationMs}
              now={now}
              live={playing}
            />

            <div className="mt-2 text-xs text-muted">
              <Requester track={player.current} />
            </div>
          </div>
        ) : (
          <Empty>
            {connected
              ? `Nothing playing — the bot leaves after ${formatDuration(limits?.idleDisconnectSeconds ?? 0)} of silence`
              : "The bot is not in a voice channel on this server"}
          </Empty>
        )}
        {/*
          แถวควบคุมอยู่นอกเงื่อนไข "มีเพลงเล่นอยู่" เพราะ loop กับ volume เป็นค่าของ
          player ไม่ใช่ของเพลง ตั้งไว้ตอนคิวว่างแล้วมีผลกับเพลงถัดไปได้เลย
        */}
        {connected && (
          <div className="mt-4 flex flex-wrap items-end gap-4 border-t border-line pt-4">
            <div className="w-44">
              <Field label="Repeat">
                <select
                  value={player?.loopMode ?? "OFF"}
                  disabled={action.busy}
                  onChange={(event) =>
                    postJson(`/api/guilds/${guildId}/music/loop`, { mode: event.target.value })
                  }
                  className={inputClass}
                >
                  {LOOP_OPTIONS.map((option) => (
                    <option key={option.value} value={option.value}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>

            <div>
              <span className="text-sm font-medium">
                Volume{" "}
                <span className="font-mono tabular-nums text-muted">
                  {player?.volumePercent ?? 100}%
                </span>
              </span>
              <div className="mt-1 flex items-center gap-1">
                {VOLUME_PRESETS.map((preset) => (
                  <Button
                    key={preset}
                    variant="secondary"
                    disabled={action.busy || player?.volumePercent === preset}
                    onClick={() =>
                      postJson(`/api/guilds/${guildId}/music/volume`, { percent: preset })
                    }
                  >
                    {preset}%
                  </Button>
                ))}
              </div>
            </div>

            <Button
              variant="secondary"
              disabled={action.busy || queue.length < 2}
              onClick={() => post(`/api/guilds/${guildId}/music/shuffle`)}
            >
              Shuffle queue
            </Button>
          </div>
        )}

        {/*
          บอกผลข้างเคียงไว้ตรงนี้เพราะเป็นสิ่งที่ผู้ใช้จะได้ยินทันทีที่กด และไม่มีทาง
          เดาได้เองว่าทำไมเพลงถึงสะดุด — เหตุผลทางเทคนิคอยู่ที่ volumeArgs() ใน resolver
        */}
        {connected && player?.current && (
          <p className="mt-2 text-xs text-muted">
            Changing the volume restarts the current track from where it is, so you will hear one
            short gap.
          </p>
        )}
      </Card>

      <Card
        title="Add to the queue"
        description={
          connected
            ? `YouTube link or search words · up to ${formatClock(limits?.maxDurationSeconds ?? 0)} per track`
            : "Available once the bot is in a voice channel"
        }
      >
        <div className="flex flex-wrap items-end gap-3">
          <div className="min-w-64 flex-1">
            <Field
              label="YouTube link or search"
              hint="Paste a link, or type words and the bot picks the top result"
            >
              <input
                value={url}
                onChange={(event) => setUrl(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") addTrack();
                }}
                placeholder="https://www.youtube.com/watch?v=… or: lofi hip hop"
                disabled={!connected || action.busy}
                className={inputClass}
              />
            </Field>
          </div>

          <Button onClick={addTrack} disabled={!connected || action.busy || url.trim() === ""}>
            {action.busy ? "Working…" : "Add"}
          </Button>
        </div>

        {!connected && (
          <p className="mt-3 text-xs text-muted">
            The web page has no way of knowing which room you are in, so it never makes the bot
            join one. Ask somebody in the voice channel to run{" "}
            <code className="rounded bg-line px-1 py-0.5 font-mono text-[11px]">/play</code> first.
          </p>
        )}
      </Card>

      <Card
        title={`Queue (${queue.length}${limits ? ` / ${limits.maxQueueSize}` : ""})`}
        description="Reordering and removing never touches the track that is playing"
        actions={
          queue.length > 0 && (
            <Button
              size="sm"
              variant="secondary"
              disabled={action.busy}
              onClick={() =>
                action.run(`/api/guilds/${guildId}/music/tracks`, { method: "DELETE" })
              }
            >
              Clear queue
            </Button>
          )
        }
      >
        {queue.length === 0 ? (
          <Empty>Nothing queued</Empty>
        ) : (
          <ul className="divide-y divide-line">
            {queue.map((track, index) => (
              <li key={track.id} className="flex flex-wrap items-center gap-3 py-3 text-sm">
                <span className="w-6 shrink-0 text-right font-mono tabular-nums text-faint">
                  {index + 1}
                </span>

                <div className="min-w-48 flex-1">
                  <TrackTitle track={track} />
                  <p className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-muted">
                    <span className="font-mono tabular-nums">
                      {formatClock(track.durationSeconds)}
                    </span>
                    <span aria-hidden>·</span>
                    <Requester track={track} />
                    <span aria-hidden>·</span>
                    <span>queued {formatRelative(track.queuedAt)}</span>
                  </p>
                </div>

                <div className="flex shrink-0 gap-1">
                  {/*
                    "Play next" แยกจากปุ่มลูกศรขึ้น เพราะคิวยาว ๆ การเลื่อนทีละช่อง
                    ไปถึงหัวคิวคือการกดสิบกว่าครั้งที่ยิง request ทุกครั้ง
                  */}
                  <Button
                    size="sm"
                    variant="ghost"
                    disabled={action.busy || index === 0}
                    onClick={() => move(track.id, 0)}
                  >
                    Play next
                  </Button>

                  <Button
                    size="sm"
                    variant="ghost"
                    icon
                    ariaLabel="Move up one place"
                    disabled={action.busy || index === 0}
                    onClick={() => move(track.id, index - 1)}
                  >
                    ↑
                  </Button>

                  <Button
                    size="sm"
                    variant="ghost"
                    icon
                    ariaLabel="Move down one place"
                    disabled={action.busy || index === queue.length - 1}
                    onClick={() => move(track.id, index + 1)}
                  >
                    ↓
                  </Button>

                  <Button
                    size="sm"
                    variant="danger-ghost"
                    disabled={action.busy}
                    onClick={() =>
                      action.run(`/api/guilds/${guildId}/music/tracks/${track.id}`, {
                        method: "DELETE",
                      })
                    }
                  >
                    Remove
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
