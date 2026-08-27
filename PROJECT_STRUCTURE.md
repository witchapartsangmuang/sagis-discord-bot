# Project Structure — SAGIS-DISCORD-BOT

เอกสารนี้คือ **แหล่งอ้างอิงหลักของโครงสร้างโปรเจกต์** ใช้ดูว่าไฟล์อะไรอยู่ที่ไหนและทำหน้าที่อะไร

---

## กฎการดูแลเอกสารนี้

> **ทุกครั้งที่โครงสร้างโปรเจกต์เปลี่ยน ต้องกลับมาอัปเดตไฟล์นี้ในคอมมิตเดียวกัน**

นับว่าเป็น "โครงสร้างเปลี่ยน" เมื่อเกิดเหตุการณ์ใดก็ตามต่อไปนี้:

| เหตุการณ์ | ต้องอัปเดตส่วนไหน |
|---|---|
| เพิ่ม / ลบ / เปลี่ยนชื่อ **โฟลเดอร์** | Directory Tree + ตารางของ subproject นั้น |
| เพิ่ม / ลบ / เปลี่ยนชื่อ **ไฟล์ที่มีบทบาทถาวร** (entry point, config, module หลัก) | Directory Tree + ตารางที่เกี่ยวข้อง |
| เพิ่ม / ลบ **subproject** ระดับ root | Directory Tree + Root + Scripts |
| เพิ่ม / ลบ **script** ใน `package.json` ใด ๆ | ตาราง Scripts |
| เปลี่ยน **entry point** หรือ **port** | ตาราง Entry Points |
| เพิ่ม dependency ที่มาพร้อมโฟลเดอร์ใหม่ (เช่น `prisma/`) | Directory Tree + ตารางที่เกี่ยวข้อง |
| เพิ่ม / ลบ / เปลี่ยนชื่อ **ตัวแปร env** | ตาราง Environment Variables + ไฟล์ `.env` ทุกตัวที่เกี่ยวข้อง |

**ไม่ต้อง** อัปเดตเมื่อ: แก้ logic ภายในไฟล์เดิม, เพิ่มไฟล์ชั่วคราว, เพิ่ม route/component ย่อยที่อยู่ในโฟลเดอร์ที่เอกสารอธิบายไว้แล้ว, เปลี่ยนแค่ *ค่า* ของ env ที่มีอยู่แล้ว

เมื่ออัปเดตเสร็จ ให้เพิ่มบรรทัดใหม่ในตาราง [ประวัติการเปลี่ยนแปลง](#ประวัติการเปลี่ยนแปลง) ท้ายไฟล์ด้วย

---

## ภาพรวม

ระบบแบ่งเป็น 2 subproject ที่ **install แยกกัน ไม่ใช้ workspace** ตามข้อกำหนดหัวข้อ 7 ของ requirements doc

| Subproject | Stack | หน้าที่ |
|---|---|---|
| `backend/` | Bun + TypeScript + Fastify | REST API สำหรับ Dashboard และ Discord Bot (คนละ entry point แต่ codebase เดียวกัน) |
| `frontend/` | Next.js + TypeScript + Tailwind | Web Dashboard สำหรับผู้ดูแล |

`package.json` ที่ root ทำหน้าที่เป็น **script runner เท่านั้น** ไม่ได้เป็น workspace root และไม่ hoist dependency

---

## Directory Tree

```text
sagis-discord-bot/
├─ .gitignore
├─ .env                                                        # สารบัญรวม env ทุก subproject — ไม่เข้า git, ไม่มี process ไหนอ่าน
├─ .env.example                                        # สารบัญรวมแบบค่าว่าง — เข้า git
├─ package.json                                        # root script runner (concurrently)
├─ PROJECT_STRUCTURE.md                        # ← ไฟล์นี้
├─ AGENTS.md                                             # กฎสำหรับ AI agent
├─ CLAUDE.md                                             # ชี้ไปที่ AGENTS.md
├─ DISCORD_VOICE_GUARD_INITIAL_REQUIREMENTS(1).md
│
├─ backend/
│    ├─ .env.local                                     # ไม่เข้า git — คัดลอกจาก .env.example, Bun โหลดให้เอง
│    ├─ .env.example
│    ├─ .gitignore
│    ├─ README.md
│    ├─ eslint.config.mjs
│    ├─ package.json
│    ├─ bun.lockb
│    ├─ tsconfig.json
│    ├─ prisma/
│    │    ├─ schema.prisma                         # data model ตามหัวข้อ 6 ของ requirements
│    │    └─ migrations/                             # incremental database migrations
│    └─ src/
│         ├─ server.ts                                 # entry point: API
│         ├─ bot.ts                                        # entry point: Discord Bot
│         ├─ api/
│         │    ├─ app.ts                                 # ประกอบ Fastify instance + cors + cookie + routes
│         │    ├─ lib/
│         │    │    └─ validate.ts                 # zod parse helper (NFR-05)
│         │    │    └─ search.ts        # เงื่อนไขค้นหาข้ามหลาย field (แยก enum จาก string)
│         │    ├─ plugins/
│         │    │    └─ auth.ts                         # requireUser / requireGuildAccess (FR-AUTH-01/02)
│         │    └─ routes/
│         │         ├─ health.ts                     # GET /health, /ready
│         │         ├─ auth.ts                         # OAuth2 login, callback, logout, me
│         │         ├─ guilds.ts                     # guilds, channels, roles, settings, stats, alerts, export
│         │         ├─ rules.ts                        # rule CRUD + change history
│         │         ├─ exemptions.ts             # exempt user/role
│         │         ├─ cooldowns.ts                # active list, evidence, manual release
│         │         ├─ audit.ts                        # audit log + ตัวกรอง
│         │         ├─ appeals.ts                    # คำร้องขอปลดระงับ + review (Phase 4B)
│         │         ├─ schedules.ts                # Scheduled Rules ตามวันเวลา (Phase 4B)
│         │         └─ ai.ts                             # GET /ai/usage + PUT/DELETE /ai/credentials (Phase 5)
│         ├─ bot/
│         │    ├─ index.ts                             # Gateway bootstrap + intents + gateway monitoring
│         │    ├─ commands/
│         │    │    ├─ index.ts                        # registry + ลงทะเบียน slash command
│         │    │    ├─ types.ts
│         │    │    ├─ helpers.ts                    # guard moderator + format กฎ
│         │    │    ├─ member-commands.ts    # /status /voice-rules /my-voice-history /appeal
│         │    │    ├─ moderator-commands.ts # /voice-status /voice-unlock /appeals /appeal-review
│         │    │    ├─ ai-commands.ts         # /ai ถามข้อมูล server (FR-AI-08) + autocomplete เลือก model
│         │    │    └─ music-commands.ts    # /play /skip /stop /queue (Phase 7)
│         │    └─ events/
│         │         ├─ voice-state-update.ts
│         │         ├─ interaction-create.ts
│         │         └─ guild-lifecycle.ts    # join/update/leave + registry sync
│         ├─ modules/
│         │    ├─ voice-guard/
│         │    │    ├─ voice-event.ts            # แยก JOIN/LEAVE/MOVE/STATE_CHANGE (BR-01)
│         │    │    ├─ event-dedupe.ts         # กัน event ซ้ำจาก gateway resume
│         │    │    ├─ pending-evaluation.ts # grace period / network reconnect tolerance
│         │    │    ├─ moderator-action.ts # ตรวจว่า moderator เป็นผู้ย้าย/ตัดออก
│         │    │    ├─ rule-service.ts         # ค่ากฎ + upsert + change history (BR-02)
│         │    │    ├─ schedule-service.ts # เลือกช่วงเวลาที่ทับค่ากฎ (Phase 4B)
│         │    │    ├─ escalation.ts             # progressive cooldown + เพดาน (Phase 4B)
│         │    │    ├─ exemption-service.ts # bot/user/role ที่ยกเว้น (FR-BOT-07)
│         │    │    ├─ leave-tracker.ts        # บันทึกและนับ sliding window
│         │    │    ├─ permission-service.ts # Connect override ฝั่ง gateway (BR-03, AC-07)
│         │    │    ├─ channel-resolver.ts # หา voice channel จาก cache/fetch
│         │    │    ├─ cooldown-service.ts # lock / release + retry backoff (BR-05)
│         │    │    ├─ manual-unlock.ts        # ปลดจาก Dashboard ผ่าน REST (AC-06)
│         │    │    ├─ reconciliation.ts     # ปรับสถานะจริงให้ตรง DB ตอน boot (AC-05)
│         │    │    ├─ warning-service.ts    # progressive warning ก่อนถึงเกณฑ์
│         │    │    └─ voice-guard.ts            # rule engine orchestrator
│         │    ├─ audit/
│         │    │    └─ audit-service.ts        # FR-AUD-01, FR-AUD-02
│         │    ├─ auth/
│         │    │    ├─ oauth-service.ts        # Discord OAuth2 flow (scope: identify)
│         │    │    ├─ session-service.ts    # session opaque id + HMAC
│         │    │    └─ authorization-service.ts # ตรวจ Manage Guild จาก Discord ทุกครั้ง
│         │    ├─ discord/
│         │    │    ├─ discord-rest.ts         # Discord REST client + permission calculation
│         │    │    ├─ display-names.ts        # แปลง snowflake เป็นชื่อ user/channel พร้อม cache
│         │    │    └─ guild-registry-service.ts # BotGuild persistence + lifecycle sync
│         │    ├─ appeals/
│         │    │    └─ appeal-service.ts     # ยื่น/พิจารณาคำร้อง (Phase 4A/4B)
│         │    ├─ notifications/
│         │    │    └─ member-notifier.ts    # DM ตอน lock/unlock (Phase 4A)
│         │    ├─ monitoring/
│         │    │    └─ alert-service.ts        # SystemAlert + แจ้งเข้า Discord channel
│         │    ├─ music/                                 # Phase 7 — เล่นเสียงจาก YouTube
│         │    │    ├─ config.ts                        # availability + สิทธิ์ + เพดาน + ตรวจ binary ตอน boot
│         │    │    ├─ resolver.ts                    # yt-dlp metadata + ท่อ yt-dlp→ffmpeg→Ogg/Opus
│         │    │    ├─ queue.ts                         # คิวต่อ guild เก็บใน memory ไม่ลง DB
│         │    │    └─ player.ts                        # ที่เดียวที่ถือ VoiceConnection + เดินคิว
│         │    └─ settings/
│         │         └─ guild-settings-service.ts
│         ├─ jobs/
│         │    ├─ index.ts                             # เลือก runner ตาม REDIS_URL (DEC-06)
│         │    ├─ sweep.ts                             # ตรรกะปลด cooldown ที่ครบกำหนด
│         │    ├─ cooldown-scheduler.ts    # in-process runner
│         │    ├─ cooldown-queue.ts            # BullMQ runner
│         │    └─ retention-job.ts             # ลบข้อมูลเกินอายุ (DEC-05)
│         ├─ database/
│         │    └─ prisma.ts                            # Prisma client instance
│         ├─ ai/                                             # AI Assistant — แยกจาก enforcement path
│         │    ├─ config.ts                         # ประตู fail-closed + requireAiConfig (FR-AI-14)
│         │    ├─ services/
│         │    │    ├─ usage-service.ts     # รวมยอด token/งบจาก AIRequestLog (NFR-AI-03)
│         │    │    ├─ responses-client.ts # เรียก Responses API ผ่าน official SDK + ตัด reasoning
│         │    │    ├─ ask-service.ts            # ด่านสิทธิ์/โควตา → pre-fetch → validate → log
│         │    │    └─ tavily-client.ts        # ดึงผลค้นหาเอง + ตัดความยาวให้พอดีงบ token
│         │    ├─ provider-registry.ts  # ทะเบียนผู้ให้บริการ: base URL + apiStyle + รูปแบบ key
│         │    ├─ prompts/
│         │    │    ├─ ask-prompt.ts            # system instruction + pre-fetch facts + redaction (§11)
│         │    │    └─ web-prompt.ts            # instruction โหมดเว็บ + payload สองแหล่งที่แยกป้าย
│         │    ├─ schemas/
│         │    │    ├─ ask-schema.ts            # zod + JSON schema ของ structured output (AC-AI-05)
│         │    │    └─ web-schema.ts            # schema โหมดเว็บ แยก citedWebIds กับ citedRecordIds
│         │    └─ safety/                             # (ว่าง) รอ moderation ตาม DEC-AI-07
│         └─ shared/
│                ├─ env.ts                                 # env validation ด้วย zod
│                ├─ crypto.ts                            # AES-256-GCM สำหรับ secret ที่ต้องเก็บลง DB (AC-AI-06)
│                ├─ logger.ts                            # pino logger กลาง
│                ├─ permission-bits.ts         # ตรรกะ bit ของ Connect (pure, ใช้ร่วม 2 ทาง)
│                ├─ time.ts                             # แปลง UTC เป็นวัน/นาทีตาม timezone ของ guild
│                └─ shutdown.ts                        # graceful shutdown ใช้ร่วมทั้ง 2 process
│
└─ frontend/
     ├─ .gitignore
     ├─ .env.local                                     # ไม่เข้า git
     ├─ .env.example
     ├─ AGENTS.md                                        # generated by next dev
     ├─ CLAUDE.md
     ├─ README.md
     ├─ bun.lockb
     ├─ eslint.config.mjs
     ├─ next.config.ts
     ├─ next-env.d.ts
     ├─ package.json
     ├─ postcss.config.mjs
     ├─ tsconfig.json
     ├─ public/                                            # static assets
     └─ src/
            ├─ app/                                            # Next.js App Router
            │    ├─ layout.tsx
            │    ├─ page.tsx                             # เลือก server
            │    ├─ globals.css
            │    ├─ favicon.ico
            │    ├─ login/page.tsx
            │    └─ guilds/[guildId]/
            │         ├─ layout.tsx                    # sidebar shell (จัดกลุ่ม + หน้าย่อย) + badge นับ appeal
            │         ├─ page.tsx                        # ภาพรวม + stats + alert (ปิด alert ได้)
            │         ├─ channels/
            │         │    ├─ page.tsx                 # ห้องและกฎ + ประวัติการแก้กฎ (FR-WEB-03/04, Phase 3 item 9)
            │         │    └─ schedules/page.tsx    # Scheduled Rules ตามวันเวลา (Phase 4B)
            │         ├─ cooldowns/page.tsx    # ถูกระงับ + manual unlock + หลักฐาน (FR-WEB-05/06)
            │         ├─ appeals/page.tsx        # พิจารณาคำร้อง (Phase 4B)
            │         ├─ exemptions/page.tsx
            │         ├─ audit/page.tsx            # FR-WEB-07
            │         ├─ ai/page.tsx                 # ตั้งค่า AI + usage/budget (Phase 5)
            │         ├─ ai/prompts/page.tsx  # ประวัติการใช้ /ai (DEC-AI-04 opt-in)
            │         └─ settings/page.tsx
            ├─ components/
            │    ├─ ui.tsx                                 # Card, Button, Badge, Field, Toggle ฯลฯ
            │    ├─ channel-select.tsx         # dropdown เลือก text channel (ใช้ทั้ง settings และ ai)
            │    ├─ user-label.tsx       # แสดงผู้ใช้เป็น "ชื่อ (id)" ใช้ร่วม 3 หน้า
            │    ├─ filter-bar.tsx       # ค้นหา + ช่วงวันที่ ซิงก์กับ query string (ใช้ร่วม 2 หน้า)
            │    └─ session-menu.tsx             # ชื่อผู้ใช้ + ปุ่มออกจากระบบ (อยู่ทุกหน้า)
            ├─ hooks/
            │    └─ use-api.ts                         # fetch hook พร้อม credentials
            └─ lib/
                 ├─ api.ts                                 # API client
                 ├─ types.ts                             # type ของ API response (แยกจาก backend)
                 └─ format.ts
```

โฟลเดอร์ที่ยังว่างมี `.gitkeep` ไว้ เพื่อล็อกโครงสร้างตาม requirements doc ตั้งแต่ต้น

---

## Root

| ไฟล์ | หน้าที่ |
|---|---|
| `package.json` | รวม script สำหรับรัน backend + frontend พร้อมกัน ผ่าน `concurrently` |
| `.gitignore` | กัน `node_modules` และ `.env` ของ root — แต่ละ subproject มี `.gitignore` ของตัวเอง |
| `.env` / `.env.example` | สารบัญรวม env ทุก subproject — ดู [Environment Variables](#environment-variables) |
| `PROJECT_STRUCTURE.md` | เอกสารนี้ |
| `AGENTS.md` / `CLAUDE.md` | กฎที่ AI agent ต้องอ่านทุกครั้งก่อนแก้โปรเจกต์ |
| `DISCORD_VOICE_GUARD_INITIAL_REQUIREMENTS(1).md` | Requirements doc ต้นฉบับ v0.3 Draft |

---

## Environment Variables

### ไฟล์ไหนถูกอ่านจริง

`.env` ที่ root เป็น **สารบัญรวม ไม่มี process ไหนอ่านเป็นแหล่งค่าของตัวเอง** — มีไว้ให้เห็นภาพรวมตัวแปรทั้งโปรเจกต์ในที่เดียว

**แต่ Bun โหลดมันจริงตอนรัน script ที่ root** — `bun run dev` ที่ root มี cwd เป็น root
Bun จึงโหลด `.env` เข้า `process.env` แล้ว **ส่งต่อเป็น environment ให้ลูกทุกตัวที่
`concurrently` spawn** รวมถึง `next dev` ด้วย ตัวแปรที่ชื่อชนกันข้าม subproject จะรั่วข้ามกัน
ที่นี่ — `PORT=3001` ของ API เคยทำให้ `next dev` ไปยึด 3001 แล้ว API เด้ง `EADDRINUSE`
และ `concurrently -k` ก็ฆ่า bot ตามไปด้วย จึงต้องปักพอร์ตของ frontend ด้วย `-p 3000`
ที่ script ตรง ๆ ไม่พึ่ง `PORT` ที่ inherit มา

| ไฟล์ | ใครอ่าน | เข้า git |
|---|---|:---:|
| `.env` | สารบัญรวม มีค่าจริง — ไม่มีใครอ่านเป็นแหล่งค่าของตัวเอง แต่ Bun โหลดตอนรัน script ที่ root แล้วส่งต่อให้ลูก | ไม่ |
| `.env.example` | ไม่มีใครอ่าน — สารบัญรวม ค่าว่าง | ใช่ |
| `backend/.env.local` | Bun โหลดจาก cwd ให้เอง แล้ว `backend/src/shared/env.ts` validate ด้วย zod | ไม่ |
| `backend/.env.example` | ต้นแบบของ backend | ใช่ |
| `frontend/.env.local` | Next.js (ยังไม่ได้สร้าง) | ไม่ |

**เพิ่มตัวแปรใหม่ต้องแก้ 4 ที่:** `.env`, `.env.example`, `backend/.env.local` + `backend/.env.example`, และประกาศใน zod schema ที่ `backend/src/shared/env.ts`

Bun โหลดไฟล์ env ตาม **cwd ของ process** ไม่ใช่ตำแหน่งของไฟล์ entry — script ของ backend
จึงต้องรันจากโฟลเดอร์ `backend/` เสมอ ซึ่ง `bun run` และ script ที่ root (`cd backend && …`)
ทำให้อยู่แล้ว ผลพลอยได้คือ `bunx prisma` เห็น `DATABASE_URL` ด้วยโดยไม่ต้องมี `.env` แยก

### ตัวแปรทั้งหมด

Backend — schema จริงอยู่ที่ `backend/src/shared/env.ts`

| ตัวแปร | ค่าเริ่มต้น | หน้าที่ |
|---|---|---|
| `NODE_ENV` | `development` | เปิด pretty log และ Prisma warn log |
| `LOG_LEVEL` | `info` | ระดับ pino |
| `HOST` | `0.0.0.0` | API bind address |
| `PORT` | `3001` | API port |
| `DATABASE_URL` | — (บังคับ) | PostgreSQL ตอน runtime |
| `DIRECT_URL` | — (ไม่บังคับ) | ใช้เฉพาะ `prisma migrate` |
| `DISCORD_BOT_TOKEN` | — | ไม่บังคับที่ระดับ env แต่ `src/bot.ts` ตรวจเองตอน boot |
| `VOICE_GUARD_DEFAULT_ENABLED` | `true` | เปิดกฎเมื่อ channel ยังไม่มี `VoiceRule` |
| `VOICE_GUARD_DEFAULT_WINDOW_SECONDS` | `600` | BR-02 |
| `VOICE_GUARD_DEFAULT_ALLOWED_LEAVE_COUNT` | `3` | BR-02 |
| `VOICE_GUARD_DEFAULT_COOLDOWN_SECONDS` | `600` | BR-02 |
| `VOICE_GUARD_DEFAULT_COUNT_CHANNEL_MOVES` | `true` | DEC-01 |

Phase 2 — reliability

| ตัวแปร | ค่าเริ่มต้น | หน้าที่ |
|---|---|---|
| `REDIS_URL` | ว่าง | ใส่ค่า = ใช้ BullMQ, ปล่อยว่าง = in-process scheduler (DEC-06) |
| `COOLDOWN_SWEEP_INTERVAL_SECONDS` | `15` | ความถี่ที่ scheduler กวาด cooldown ที่ครบกำหนด |
| `LEAVE_GRACE_PERIOD_SECONDS` | `10` | กลับเข้าห้องเดิมภายในเวลานี้ = ไม่นับ ตั้ง `0` เพื่อตัดสินทันที |
| `DUPLICATE_EVENT_WINDOW_MS` | `1500` | หน้าต่างกัน event ซ้ำจาก gateway resume |
| `IGNORE_MODERATOR_MOVES` | `true` | ไม่นับเมื่อ moderator ย้าย/ตัดสมาชิกออก |
| `LOCK_MAX_ATTEMPTS` | `3` | จำนวนครั้งที่ลองตั้ง Deny |
| `UNLOCK_MAX_ATTEMPTS` | `5` | จำนวนครั้งที่ลองคืน permission ก่อนยอมแพ้ + alert |
| `RETRY_BASE_DELAY_SECONDS` | `5` | ฐานของ exponential backoff |
| `PROGRESSIVE_WARNING_ENABLED` | `true` | เตือนสมาชิกก่อนถึงเกณฑ์ |

Phase 3 — Dashboard และ OAuth2

| ตัวแปร | ค่าเริ่มต้น | หน้าที่ |
|---|---|---|
| `DISCORD_CLIENT_ID` | — | จาก Discord Developer Portal > OAuth2 |
| `DISCORD_CLIENT_SECRET` | — | เก็บที่ backend เท่านั้น ห้ามส่งไป frontend |
| `DISCORD_OAUTH_REDIRECT_URI` | `http://localhost:3001/api/auth/discord/callback` | ต้องลงทะเบียนค่าเดียวกันใน Discord Portal |
| `SESSION_SECRET` | — | ยาว ≥32 ตัว ใช้เซ็น session cookie |
| `SESSION_TTL_SECONDS` | `604800` | อายุ session (7 วัน) |
| `DASHBOARD_ORIGIN` | `http://localhost:3000` | ใช้ทั้ง CORS allowlist และปลายทางหลัง login |

Phase 5 — AI Assistant (**backend เท่านั้น ห้ามมีคู่ `NEXT_PUBLIC_*`**)

FR-AI-01 และ AC-AI-06 ห้าม API key ปรากฏใน browser bundle, network response,
client log, audit log หรือ prompt — แม้แต่ชื่อ model ก็ต้องให้ frontend ถามผ่าน API
ไม่ใช่อ่านจาก env ของตัวเอง (NFR-AI-06)

**OpenAI API key ไม่ได้อยู่ใน env** — แต่ละ guild ตั้งของตัวเองผ่าน Dashboard แล้วเก็บเป็น
ciphertext (AES-256-GCM) ที่คอลัมน์ `GuildSettings.aiApiKeyCipher` ไม่มี fallback ไป key
ของระบบ เพื่อให้ค่าใช้จ่ายตกที่เจ้าของ server นั้นจริง env จึงเหลือหน้าที่แค่ถือกุญแจ
เข้ารหัสและ catalog ของ model ที่อนุญาต

สิทธิ์เลือก model แคบลงสามชั้น: รายชื่อที่ผู้ให้บริการเสนอ (กรองด้วย `AI_MODEL_CATALOG` เมื่อตั้งไว้) →
`GuildSettings.aiAllowedModels` (ผู้ดูแล server ติ๊กเลือก) → ผู้ใช้ใน Discord เลือกได้เฉพาะ
ที่ผู้ดูแลติ๊กไว้ ชั้นล่างกว้างกว่าชั้นบนไม่ได้ และ `effectiveModels()` กรองซ้ำตอนอ่าน
เพื่อให้การถอด model ออกจาก catalog มีผลทันทีกับ guild ที่เคยติ๊กไว้

| ตัวแปร | ค่าเริ่มต้น | หน้าที่ |
|---|---|---|
| `AI_ENABLED` | `false` | flag ระดับระบบ (FR-AI-14) |
| `SECRET_ENCRYPTION_KEY` | ว่าง | hex 64 ตัว (`openssl rand -hex 32`) ใช้เข้ารหัส API key ของแต่ละ guild ก่อนลง DB — **เปลี่ยนค่าแล้ว key ที่บันทึกไว้ถอดไม่ออก** |
| `OPENAI_BASE_URL` | ว่าง | **override แบบบังคับ ปกติเว้นว่าง** — ปลายทางปกติมาจากผู้ให้บริการที่แต่ละ guild เลือกในหน้า AI |
| `OPENAI_BASE_URL` | ว่าง | เผื่อ proxy/Azure บังคับ `https://` |
| `AI_MODEL_CATALOG` | ว่าง | **เพดานที่ไม่บังคับ** — ว่าง = อนุญาตทุก model ที่ผู้ให้บริการเสนอ รายชื่อจริงถามสดผ่าน `GET /ai/models` (DEC-AI-06) |
| `TAVILY_API_KEY` | ว่าง | search API ของโหมด `/ai web:true` — ว่าง = ปิดโหมดค้นเว็บ (free tier 1,000 request/เดือน) |
| `AI_WEB_SEARCH_DAILY_LIMIT` | `30` | เพดานค้นเว็บต่อวันของ **ทั้งระบบ** กันโควตา Tavily หมดกลางเดือน |
| `OPENAI_TIMEOUT_MS` | `30000` | NFR-AI-02 |
| `OPENAI_MAX_RETRIES` | `2` | NFR-AI-02 — ห้าม retry ไม่สิ้นสุด |
| `AI_MAX_OUTPUT_TOKENS` | `1500` | NFR-AI-03 |
| `AI_DAILY_BUDGET_USD` | `0` | **`0` = ห้ามใช้ ไม่ใช่ไม่จำกัด** (DEC-AI-05) |
| `AI_MONTHLY_BUDGET_USD` | `0` | เช่นเดียวกับงบรายวัน |
| `AI_RATE_LIMIT_PER_USER_HOURLY` | `20` | NFR-AI-03 |
| `AI_RATE_LIMIT_PER_GUILD_DAILY` | `200` | NFR-AI-03 |
| `AI_LOG_RETENTION_DAYS` | `30` | หัวข้อ 11 — แยกจาก retention ของ voice event |
| `MUSIC_ENABLED` | `false` | flag ระดับระบบของฟีเจอร์เพลง — ยังต้องเปิด `musicEnabled` ระดับ guild อีกชั้น |
| `MUSIC_YTDLP_PATH` | — | พาธเต็มของ `yt-dlp.exe` — **ไม่พึ่ง `PATH`** โดยเจตนา |
| `MUSIC_FFMPEG_PATH` | — | พาธเต็มของ `ffmpeg.exe` — พาธของ winget มีเลข build ปนอยู่ ต้องแก้ค่านี้ทุกครั้งที่อัปเดต binary |
| `MUSIC_MAX_DURATION_SECONDS` | `600` | เพดานความยาวต่อเพลง ตรวจ**ก่อน** spawn ffmpeg |
| `MUSIC_MAX_QUEUE_SIZE` | `50` | เพดานจำนวนเพลงในคิวต่อ guild |
| `MUSIC_IDLE_DISCONNECT_SECONDS` | `120` | ออกจากห้องเองเมื่อคิวหมด |

Frontend

| ตัวแปร | ค่าเริ่มต้น | หน้าที่ |
|---|---|---|
| `NEXT_PUBLIC_API_BASE_URL` | `http://localhost:3001` | Base URL ของ backend API |

Root — ไม่มีตัวแปรของตัวเอง

---

## backend/

### Entry Points

Bot และ API อยู่ใน codebase เดียวกันแต่แยก process ตามข้อกำหนดหัวข้อ 7

| Entry point | ไฟล์ | Port | หมายเหตุ |
|---|---|---|---|
| API | `src/server.ts` | 3001 | REST API สำหรับ Dashboard — มาจาก `PORT` |
| Bot | `src/bot.ts` | — | Long-running Gateway process ตาม NFR-01 |
| Dashboard | `frontend/` (`next dev`) | 3000 | ปักด้วย `-p 3000` ที่ script ไม่ใช่ `PORT` — ดู [Environment Variables](#environment-variables) |

### Runtime

backend รันบน **Bun** ทั้ง dev และ production — **เครื่องพัฒนาไม่ต้องมี Node.js**

`dev:server` / `dev:bot` ใช้ `bun --watch` รัน TypeScript ตรง ๆ ส่วน `dev` เอาสองตัวนี้
มารวมใน terminal เดียวด้วย `concurrently` ส่วน `build` ยังใช้ `tsc` อยู่เพื่อให้ยังได้
type check เต็มรูปแบบ ไม่ใช่แค่ strip type ทิ้ง แล้ว `start` / `start:bot` รัน output
ใน `dist/` ด้วย `bun`

**port ไม่ได้มาจาก argv** — ไม่มีที่ไหนใน `src/` อ่าน `process.argv` เลย API ฟังตาม
`env.HOST`/`env.PORT` ทางเดียว และ Bot ไม่ได้เปิด port ใด ๆ การใส่ flag อย่าง `-p 3001`
ต่อท้าย script จึงไม่มีผล ต้องแก้ที่ไฟล์ env แทน

**ห้ามใส่ `tsx` หรือ `ts-node` กลับเข้ามา** — CLI ของเครื่องมือกลุ่มนี้ spawn process ลูก
ด้วย `process.execPath` แล้วส่ง flag ของ Node (`--import file:///…/loader.mjs`) ตามไปด้วย
เมื่อไม่มี Node บนเครื่อง `process.execPath` คือ `bun.exe` ซึ่งตีความ `--import` เป็น preload
แล้วล้มด้วย `error: preload not found "file:///…"` ทั้งที่ไฟล์อยู่ครบ ถ้าต้องรัน TypeScript
ให้เรียก `bun` ตรง ๆ

### โฟลเดอร์

| โฟลเดอร์ | หน้าที่ | สถานะ |
|---|---|---|
| `src/api/` | HTTP layer — Fastify instance, routes, plugins | Phase 3 เสร็จ |
| `src/api/plugins/` | Auth guard ที่ทุก endpoint ต้องผ่าน | |
| `src/bot/` | Discord Gateway client + event handler + gateway monitoring | Phase 1–2 เสร็จ |
| `src/modules/voice-guard/` | Rule engine หลัก — นับ leave, ตัดสิน, lock/unlock, reconcile | Phase 1–2 เสร็จ |
| `src/modules/auth/` | OAuth2, session และการตรวจสิทธิ์จาก Discord | Phase 3 เสร็จ |
| `src/modules/discord/` | Discord REST client สำหรับ API process ที่ไม่มี gateway | Phase 3 เสร็จ |
| `src/modules/audit/` | Audit Log — เขียนแบบไม่ throw ออกไปกระทบ enforcement | ใช้งานได้ |
| `src/modules/monitoring/` | SystemAlert + แจ้งผู้ดูแลเข้า Discord channel | Phase 2 เสร็จ |
| `src/modules/music/` | เล่นเสียงจาก YouTube ในห้อง voice | Phase 7 |
| `src/modules/settings/` | ตั้งค่าระดับ guild | Phase 2 เสร็จ |
| `src/jobs/` | Background job — auto unlock, retention | in-process หรือ BullMQ |
| `src/database/` | Prisma client + query helper | มี client แล้ว |
| `src/ai/` | AI Assistant — **ต้องแยกจาก enforcement path** ไม่ให้กระทบการบังคับใช้กฎ | มีชั้นตั้งค่า/คุมงบแล้ว ยังไม่เรียก OpenAI |
| `src/shared/` | ของกลางที่ทั้ง API และ Bot ใช้ร่วมกัน | env, logger, shutdown, permission-bits |

### สองทางที่แก้ Discord permission ได้

Bot กับ API เป็นคนละ process จึงมีสองเส้นทางที่ต้องแก้ permission override

| ทาง | ใช้เมื่อ | ไฟล์ |
|---|---|---|
| discord.js gateway cache | bot ระงับและปลดอัตโนมัติ | `voice-guard/permission-service.ts` |
| Discord REST | Dashboard สั่งปลดก่อนกำหนด | `voice-guard/manual-unlock.ts` + `discord/discord-rest.ts` |

ทั้งสองทางเรียก `shared/permission-bits.ts` ตัวเดียวกันในการคำนวณ bit เพื่อให้
ความหมายของ AC-07 (คืนเป็น `INHERIT` ไม่ใช่ `ALLOW`) อยู่ที่เดียว ห้ามเขียนตรรกะ bit
ซ้ำในที่อื่น

### Data model

`prisma/schema.prisma` ตามหัวข้อ 6 ของ requirements doc

| Model | หน้าที่ |
|---|---|
| `VoiceRule` | กฎต่อ channel — window, allowed count, cooldown, enabled, version |
| `VoiceLeaveEvent` | ประวัติการออก + `ignoredAt`/`ignoredReason` สำหรับ event ที่ไม่นับ |
| `VoiceCooldown` | สถานะการระงับ + `originalConnectState` + retry state |
| `AuditLog` | Lock, Unlock, Rule change, Error |
| `GuildExemption` | รายชื่อ user/role ที่ยกเว้น |
| `GuildSettings` | notification channel, **AI prompt channel**, timezone, retention, สวิตช์การเตือน |
| `VoiceWarning` | ประวัติการเตือนก่อนถึงเกณฑ์ |
| `SystemAlert` | ปัญหาที่ผู้ดูแลต้องรู้ — permission หาย, gateway หลุด, unlock ล้มเหลว |
| `AdminSession` | session ของ Dashboard — **ไม่เก็บ token ของผู้ใช้** |
| `RuleChangeHistory` | before/after ของทุกการแก้กฎ |
| `AIRequestLog` | metadata ของทุกการเรียก AI — **ไม่เก็บ prompt/response** (FR-AI-12, DEC-AI-04) |
| `AIFeedback` | ผู้ดูแลบอกว่าคำตอบมีประโยชน์หรือผิด (FR-AI-13) |
| `BotGuild` | registry ของ Server ที่ Bot ติดตั้งอยู่ พร้อมสถานะและเวลา sync |

`VoiceCooldown.activeKey` เป็น unique nullable — บังคับว่ามี cooldown `ACTIVE` ได้ครั้งละ 1 ต่อ `guildId + channelId + userId` โดยไม่ต้องใช้ partial index

### Migration

`0_init` คือ baseline ที่แทน schema ทั้งก้อน ส่วนไฟล์ที่ตามมาเป็น patch เพิ่มเติม

**ห้ามรัน `prisma migrate dev` กับ DB ชุดนี้** — มันจะขอ reset และลบข้อมูลทั้งหมด
สาเหตุคือ DB ถูกสร้างด้วย `prisma db push` มาก่อน แล้วค่อย baseline ทีหลัง
Prisma จึงต้องใช้ shadow database เพื่อ replay migration ซึ่ง Neon ไม่ได้เปิดให้สร้างเอง

ขั้นตอนเวลาแก้ schema:

```bash
# 1. แก้ prisma/schema.prisma

# 2. เขียน migration ด้วยมือแบบ idempotent (ADD COLUMN IF NOT EXISTS, CREATE TABLE IF NOT EXISTS)
#        ที่ prisma/migrations/<timestamp>_<ชื่อ>/migration.sql

# 3. apply แล้วบันทึกว่า applied โดยไม่ให้ Prisma แตะข้อมูล
bunx prisma db execute --file prisma/migrations/<ชื่อ>/migration.sql --schema prisma/schema.prisma
bunx prisma migrate resolve --applied <ชื่อ>

# 4. regenerate client (หยุด bot/api ก่อน ไม่งั้นติด EPERM ที่ query engine)
bun run db:generate

# 5. ยืนยัน
bunx prisma migrate status
```

**ทุก migration ต้อง idempotent** เพราะ baseline สร้างทุกอย่างอยู่แล้ว การ deploy
บน DB เปล่าจะรัน baseline ก่อนแล้วรัน patch ตามหลัง ถ้า patch ไม่ idempotent จะพัง

### Config

| ไฟล์ | หมายเหตุ |
|---|---|
| `tsconfig.json` | ESM + `moduleResolution: NodeNext` + `verbatimModuleSyntax` |
| `eslint.config.mjs` | flat config พร้อม type-aware rules |
| `.env.example` | ต้นแบบของ `.env.local` — เพิ่ม env ใหม่ต้องเพิ่มที่นี่และที่ `src/shared/env.ts` ด้วย |
| `prisma/schema.prisma` | แก้แล้วต้องทำตามขั้นตอนใน [Migration](#migration) — **ห้ามรัน `prisma migrate dev`** |

**ข้อควรระวัง:** โปรเจกต์เป็น ESM — import ไฟล์ภายในโปรเจกต์ต้องลงท้าย `.js` เช่น `import { env } from './shared/env.js'` แม้ไฟล์จริงจะเป็น `.ts`

---

## frontend/

| โฟลเดอร์ | หน้าที่ |
|---|---|
| `src/app/` | Next.js App Router — page, layout |
| `src/components/` | UI primitive ที่ใช้ซ้ำ |
| `src/hooks/` | fetch hook |
| `src/lib/` | API client, type ของ response, formatter |
| `public/` | Static asset |

requirements doc วางแผนให้มี `src/features/` และ `src/services/` เพิ่มในอนาคต — ตอนนี้ยังไม่จำเป็นเพราะแต่ละหน้าเรียก API ตรงผ่าน `lib/api.ts`

**ทุกหน้าเป็น client component โดยเจตนา** เพราะ session อยู่ใน httpOnly cookie ของ browser
ถ้า fetch จากฝั่ง server ของ Next cookie จะไม่ถูกส่งต่อไปให้ backend

`AGENTS.md` ของ frontend ถูกเขียนทับโดย `next dev` อัตโนมัติ ไม่ต้องแก้เอง

---

## Scripts

### Root — รันพร้อมกัน

| Script | ทำอะไร |
|---|---|
| `bun run dev` | รัน api + bot + web พร้อมกัน แยกสีแยก prefix |
| `bun run dev:api` / `dev:bot` / `dev:web` | รันแยกทีละตัว |
| `bun run build` | build backend แล้วต่อด้วย frontend |
| `bun run start` | รัน production build ทั้ง 3 process |
| `bun run lint` | lint ทั้งสอง subproject |
| `bun run typecheck` | typecheck backend |
| `bun run install:all` | ลง dependency ของทั้งสอง subproject |

### backend/

| Script | ทำอะไร |
|---|---|
| `dev` | รัน API + Bot พร้อมกันใน terminal เดียวผ่าน `concurrently` (prefix `api` / `bot`) |
| `dev:server` / `dev:bot` | รันแยกทีละ process พร้อม watch mode ด้วย `bun --watch` |
| `build` | compile TypeScript ไปที่ `dist/` ด้วย `tsc` |
| `start` / `start:bot` | รัน build output ด้วย `bun` |
| `typecheck` | `tsc --noEmit` |
| `lint` | ESLint |
| `db:generate` | `prisma generate` — รันอัตโนมัติผ่าน postinstall ด้วย |
| `db:migrate` | `prisma migrate dev` — **ใช้กับ DB นี้ไม่ได้** ดู [Migration](#migration) |
| `db:deploy` | `prisma migrate deploy` — ใช้ตอน production |
| `db:studio` | เปิด Prisma Studio ดูข้อมูล |

### frontend/

| Script | ทำอะไร |
|---|---|
| `dev` / `build` / `start` | Next.js ปกติ |
| `lint` | ESLint |

---

## ข้อจำกัดโครงสร้างที่ห้ามละเมิด

มาจากหัวข้อ 7 ของ requirements doc — ถ้าจะเปลี่ยนต้องแก้ requirements doc ก่อน

- แยก `backend/` และ `frontend/` เท่านั้น
- Bot และ API อยู่ backend เดียวกัน แต่ **แยก entry point**
- แต่ละ subproject install dependency แยกกัน
- **ห้าม** สร้าง `packages/contracts/`
- **ห้าม** สร้าง `packages/ui/`
- **ห้าม** สร้าง `infrastructure/`
- **ห้าม** ใช้ `pnpm-workspace.yaml` หรือ workspace ใด ๆ
- Type ของ frontend และ backend แยกกัน โดย **backend เป็นเจ้าของ API contract**

---

## สิ่งที่ยังไม่มี

รายการนี้จะทยอยหายไปเมื่อพัฒนาเพิ่ม — เมื่อเพิ่มแล้วต้องอัปเดต Directory Tree ด้วย

| ยังไม่มี | จะอยู่ที่ไหน | Phase |
|---|---|---|
| Slash command `/status`, `/voice-rules`, `/my-voice-history`, `/appeal` | `backend/src/bot/commands/` | 4A |
| DM แจ้งตอน lock และ unlock (DEC-04) | `backend/src/bot/` | 4A |
| `/voice-status`, `/voice-unlock`, Appeal review | `backend/src/bot/commands/` | 4B |
| Scheduled rules ตามวันเวลา, Progressive cooldown | `backend/src/modules/voice-guard/` | 4B |
| Temporary voice channel, Queue, AFK auto move | `backend/src/modules/voice-ops/` | 4C |
| Voice session tracking + รายงาน + CSV export | `backend/src/modules/reporting/` | 4C |
| OpenAI SDK, Explain Lock, Daily summary | `backend/src/ai/` | 5 |
| NL query, Anomaly insight, Rule recommendation | `backend/src/ai/` | 6 |
| Multi-server platform, Billing (**ขัดกับหัวข้อ 2.2**) | — | 7 |
| OpenAPI spec เพื่อ generate type ให้ frontend | `backend/src/api/` | — |
| Test setup | ทั้งสอง subproject | — |

---

## ประวัติการเปลี่ยนแปลง

| วันที่ | การเปลี่ยนแปลง |
|---|---|
| 2026-08-27 | Phase 7 — เล่นเสียงจาก YouTube ในห้อง voice · เพิ่ม dependency `@discordjs/voice` + `libsodium-wrappers`, โฟลเดอร์ `modules/music/` (`config.ts`, `resolver.ts`, `queue.ts`, `player.ts`), `bot/commands/music-commands.ts` (`/play` `/skip` `/stop` `/queue`), env `MUSIC_*` 6 ตัว, คอลัมน์ `GuildSettings.musicEnabled`/`musicAllowedRoleIds`/`musicMaxDurationSeconds` และ migration `20260827050000_add_music_settings` · **ไม่ต้องมี native addon** เพราะให้ ffmpeg คาย Ogg/Opus แล้วส่ง `StreamType.OggOpus` ซึ่ง spike พิสูจน์แล้วว่ารันบน Bun ได้ (voice server เลือก `aead_aes256_gcm_rtpsize` ที่ `node:crypto` ของ Bun มีให้ครบ) · `voice-state-update.ts` ตัด event ของ bot ทิ้งก่อนเข้า rule engine เพราะ `onJoin()` เขียน `VoiceActivity` ก่อนที่ใครจะเช็ค exemption ทำให้ประวัติมีขยะปนทุกครั้งที่ bot เข้าออกห้อง |
| 2026-08-27 | backend เพิ่ม script `dev:server` และเปลี่ยน `dev` ให้รัน API + Bot พร้อมกันด้วย `concurrently` (เพิ่มเป็น devDependency ของ backend) — root `dev:api` ชี้ไป `dev:server` แทน `dev` เพื่อไม่ให้ bot ขึ้นซ้อนสองตัว |
| 2026-08-27 | `bun run dev` ที่ root ใช้งานได้อีกครั้ง — ปักพอร์ต frontend เป็น `-p 3000` ที่ `dev`/`start` ของ `frontend/package.json` หลังพบว่า Bun โหลด `.env` ที่ root (cwd) แล้วส่ง `PORT=3001` ต่อให้ `next dev` ที่ `concurrently` spawn ทำให้ Next ยึด 3001 ก่อน API แล้ว API เด้ง `EADDRINUSE` และ `-k` ก็ฆ่า bot ตามไปด้วย จน `/ai` ขึ้น "The application did not respond" · แก้คำอธิบาย root `.env` ในหัวข้อ Environment Variables ที่เคยระบุว่าไม่มี process ไหนอ่าน และเพิ่มแถว Dashboard ในตาราง Entry Points |
| 2026-08-27 | Prompt History และ Audit Log ใช้ pattern ตัวกรองเดียวกัน — เพิ่ม `components/filter-bar.tsx` (ค้นข้ามทุก field + ช่วงวันที่ default วันนี้ + ซิงก์ query string ด้วย `router.replace`) และ `api/lib/search.ts` ที่แยกการเทียบ enum ออกจาก string เพราะ Prisma ใช้ `contains` กับคอลัมน์ enum ไม่ได้ · เพิ่ม `q` ให้ `GET /audit` และ `q`/`from`/`to` ให้ `GET /ai/prompts` |
| 2026-08-27 | แสดงผู้ใช้เป็น **"ชื่อ (id)"** ทุกที่ — เพิ่ม `components/user-label.tsx` ใช้ร่วมกัน 3 หน้า, ต่อ `resolveUserDisplays` เข้า `GET /ai/prompts` และ `GET /appeals` (เดิมส่ง snowflake ดิบ) และให้หน้า Suspended เลิกใช้สำเนาในไฟล์ตัวเองที่ไม่แสดง id |
| 2026-08-27 | เมนู **Prompt History** ใต้กลุ่ม Artificial Intelligence — เพิ่ม model `AIPromptTranscript` (ตารางแยกตามที่คอมเมนต์ `AIRequestLog` กำหนด), คอลัมน์ `AIRequestLog.provider` และ `GuildSettings.aiStorePrompts` (ปิดเป็นค่าเริ่มต้นตาม DEC-AI-04), migration `20260827040000_add_prompt_history`, endpoint `GET /ai/prompts`, หน้า `ai/prompts/page.tsx` และให้ retention job ลบ transcript ตาม `aiLogRetentionDays` เดียวกัน |
| 2026-08-27 | หน้า `/guilds/[guildId]` เปลี่ยนจากแถวแท็บเป็น **sidebar** จัดกลุ่ม Operations / Configuration / System และย้ายหน้าย่อยของ Channels (Rules, Schedules) เข้ามาเป็นรายการย่อยใน sidebar จึงลบ `channels/layout.tsx` ทิ้ง · เลิกจำกัด `max-w-screen-2xl` ที่ layout นี้เพราะ sidebar กินความกว้างไปแล้ว (หน้าเลือก server ยังจำกัดอยู่) |
| 2026-08-27 | `/ai` ใช้ได้ทุกห้อง — ถอดการจำกัดด้วย `aiPromptChannelId` ทั้งด่านใน command, blocker ใน availability และ field ในหน้า AI เพราะคำตอบเป็น ephemeral คนอื่นไม่เห็นทั้งคำตอบและบรรทัด "used /ai" ข้อจำกัดจึงไม่ได้กันอะไร **คอลัมน์ยังอยู่ใน DB** (ไม่ได้ drop) แต่ไม่มีโค้ดไหนอ่านเพื่อบังคับอีกแล้ว |
| 2026-08-27 | `/ai` ค้นเว็บต่อเองเมื่อข้อมูลใน DB ตอบไม่ได้ — เพิ่มคอลัมน์ `GuildSettings.aiWebFallback` (ปิดเป็นค่าเริ่มต้น), migration `20260827030000_add_ai_web_fallback`, toggle ในหน้า AI และแยกการเรนเดอร์คำตอบโหมดเว็บเป็น `renderWebAnswer()` เพื่อใช้ซ้ำทั้งกรณีผู้ใช้เปิด `web` เองและกรณี fallback |
| 2026-08-27 | ผู้ให้บริการโมเดลเป็นค่าระดับ guild เลือกได้จากหน้าเว็บ — เพิ่ม `ai/provider-registry.ts` (base URL + `apiStyle` + รูปแบบ key), คอลัมน์ `GuildSettings.aiProvider`, migration `20260827020000_add_ai_provider`, endpoint `GET /api/ai/providers` และ `GET /ai/models` (ถามรายชื่อสดจากผู้ให้บริการ), รองรับ Chat Completions เพิ่มจาก Responses API เพราะ **Gemini ไม่มี `/responses`** และถอด `ai/provider-detect.ts` ที่ซ้ำกับ registry ออก · หน้า AI ของ Dashboard เขียนใหม่เป็น 4 ขั้นตามลำดับที่ต้องตั้งจริง |
| 2026-08-27 | ตรวจว่า API key เป็นของผู้ให้บริการเจ้าไหน — เพิ่ม `ai/provider-detect.ts`, คอลัมน์ `GuildSettings.aiApiKeyProvider`, migration `20260827010000_add_ai_key_provider` และการตรวจสองด่านตอนบันทึก key (รูปแบบ + ยิงถามปลายทางจริง) หลังพบว่า key ของ Tavily ถูกบันทึกเป็น key ของโมเดลได้ |
| 2026-08-27 | โหมดค้นเว็บเปลี่ยนไปดึงผลเอง — เพิ่ม `ai/services/tavily-client.ts`, `ai/prompts/web-prompt.ts`, `ai/schemas/web-schema.ts`, env `TAVILY_API_KEY`/`AI_WEB_SEARCH_DAILY_LIMIT` และถอด `web-search-client.ts` กับ `AI_WEB_SEARCH_MODEL` ออก เพราะ `search_settings` ของ Groq compound คุมขนาดผลค้นหาไม่ได้จึงชน `413` และไม่รองรับ `json_schema` |
| 2026-08-27 | โหมดค้นเว็บของ `/ai` — เพิ่ม `ai/services/web-search-client.ts`, `askWeb()`, env `AI_WEB_SEARCH_MODEL`, option `web` ใน `/ai` และ feature `ASK_WEB` ใน AIRequestLog โหมดนี้**ไม่ส่งข้อมูลของ guild ออกไป**และไม่มี structured output (compound ไม่รองรับ `json_schema`) |
| 2026-08-27 | slash command `/ai` (FR-AI-08) — เพิ่ม dependency `openai`, `ai/prompts/ask-prompt.ts`, `ai/schemas/ask-schema.ts`, `ai/services/{responses-client,ask-service}.ts`, `bot/commands/ai-commands.ts`, hook `autocomplete` ใน `CommandDefinition` และ branch รับ autocomplete ใน `interaction-create.ts` |
| 2026-08-27 | API key ของ AI ย้ายจาก env มาอยู่ระดับ guild — เพิ่ม `shared/crypto.ts` (AES-256-GCM), คอลัมน์ `GuildSettings.aiApiKey*`/`aiAllowedModels`/`aiDefaultModel`, migration `20260827000000_add_guild_ai_credentials`, endpoint `PUT`/`DELETE /ai/credentials`, audit action `AI_CREDENTIAL_SET`/`AI_CREDENTIAL_CLEARED` และ env `SECRET_ENCRYPTION_KEY`/`AI_MODEL_CATALOG` แทน `OPENAI_API_KEY`/`OPENAI_MODEL`/`OPENAI_FALLBACK_MODEL` |
| 2026-08-27 | Dashboard รับ Phase 4B ที่ backend ทำไว้แล้ว — เพิ่ม `appeals/page.tsx`, `channels/layout.tsx`, `channels/schedules/page.tsx`, `ai/page.tsx` (ย้าย AI ออกจาก Settings), `components/channel-select.tsx`, หลักฐานการระงับในหน้า cooldowns, ประวัติการแก้กฎในหน้า channels และ endpoint `POST /alerts/:alertId/resolve` |
| 2026-08-27 | Theme UI คุมด้วย token ใน `globals.css` (canvas/surface/line/accent/ink/muted/faint + สีสถานะ) แทนสี hardcode, ข้อความบนหน้าเว็บเป็นภาษาอังกฤษทั้งหมด และทุกหน้าใช้ `max-w-screen-2xl` |
| 2026-08-26 | backend เปลี่ยนไปรันบน Bun ทั้งหมด — ถอด `tsx` และ `dotenv`, `dev`/`start` ใช้ `bun`, ย้ายไฟล์ env ที่อ่านจริงจาก `backend/.env` เป็น `backend/.env.local` และเพิ่มหัวข้อ Runtime |
| 2026-08-26 | Phase 5 groundwork — เพิ่ม env 13 ตัวของ AI (fail-closed), `GuildSettings.ai*` 4 field, model `AIRequestLog`/`AIFeedback`, `src/ai/config.ts`, `src/ai/services/usage-service.ts`, `api/routes/ai.ts` และ retention ของ AI log |
| 2026-08-26 | เพิ่ม `GuildSettings.aiPromptChannelId` (1 channel ต่อ guild), endpoint `GET /text-channels`, `modules/discord/display-names.ts`, `components/session-menu.tsx` และ baseline migration `0_init` พร้อมขั้นตอน Migration ที่ห้ามใช้ `migrate dev` |
| 2026-08-11 | Phase 1 — เพิ่ม `backend/prisma/`, `src/modules/voice-guard/`, `src/modules/audit/`, `src/bot/events/`, `src/jobs/cooldown-scheduler.ts`, `src/database/prisma.ts` และ script `db:*` |
| 2026-08-11 | เพิ่ม `.env` / `.env.example` ที่ root เป็นสารบัญรวม env, เพิ่มหัวข้อ Environment Variables และกฎซิงก์ env |
| 2026-08-11 | Phase 2 — เพิ่ม `event-dedupe.ts`, `pending-evaluation.ts`, `moderator-action.ts`, `warning-service.ts`, `reconciliation.ts`, `modules/monitoring/`, `modules/settings/`, `jobs/{index,sweep,cooldown-queue,retention-job}.ts` และ model `GuildSettings`, `VoiceWarning`, `SystemAlert` |
| 2026-08-11 | Phase 3 — เพิ่ม `modules/auth/`, `modules/discord/`, `api/{plugins,lib}/`, route ทั้ง 7 ไฟล์, `shared/permission-bits.ts`, `voice-guard/manual-unlock.ts`, model `AdminSession`, `RuleChangeHistory` และ Dashboard UI ทั้งหมดใน `frontend/src/` |
| 2026-08-22 | เพิ่ม model `BotGuild`, guild lifecycle events, boot/periodic registry sync และ incremental migration สำหรับรองรับ Bot หลาย Server |
