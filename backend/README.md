# Backend — SAGIS-DISCORD-BOT

Bun + TypeScript backend สำหรับ SAGIS-DISCORD-BOT ประกอบด้วย **สอง entry point แยกกัน** แต่ใช้ codebase เดียวกัน ตามข้อกำหนดในหัวข้อ 7 ของ requirements doc

| Entry point | ไฟล์ | หน้าที่ |
|---|---|---|
| API | `src/server.ts` | REST API สำหรับ Dashboard |
| Bot | `src/bot.ts` | Long-running Discord Gateway process (NFR-01) |

## เริ่มต้นใช้งาน

ต้องมี **Bun >= 1.1** — ไม่ต้องติดตั้ง Node.js เพราะทั้ง dev, production และ CLI
ของ Prisma รันบน Bun ทั้งหมด (ดู [Runtime](#runtime))

```bash
bun i                                                # postinstall รัน prisma generate ให้อัตโนมัติ
cp .env.example .env.local     # แล้วเติม DATABASE_URL, DIRECT_URL, DISCORD_BOT_TOKEN
bunx prisma migrate deploy     # สร้างตารางบน PostgreSQL (DB เปล่า)

bun run dev                    # API (http://localhost:3001) + Bot พร้อมกัน

# หรือแยก terminal ถ้าอยากอ่าน log ทีละตัว
bun run dev:server     # เฉพาะ API
bun run dev:bot            # เฉพาะ Bot
```

ตรวจว่า API ขึ้นแล้ว:

```bash
curl http://localhost:3001/health
```

## Scripts

| Script | ทำอะไร |
|---|---|
| `dev` | รัน API + Bot พร้อมกันใน terminal เดียว (prefix `api` / `bot`) |
| `dev:server` | รันเฉพาะ API พร้อม watch mode |
| `dev:bot` | รันเฉพาะ Bot พร้อม watch mode |
| `build` | Compile TypeScript ไปที่ `dist/` |
| `start` / `start:bot` | รัน build output |
| `typecheck` | ตรวจ type อย่างเดียว ไม่ emit |
| `lint` | ESLint (type-aware) |
| `db:generate` | `prisma generate` |
| `db:migrate` | `prisma migrate dev` — **ห้ามใช้กับ DB นี้** ดูขั้นตอนใน `../PROJECT_STRUCTURE.md` |
| `db:deploy` | `prisma migrate deploy` — ใช้ตอน production |
| `db:studio` | เปิด Prisma Studio |

## Runtime

backend รันบน **Bun** ทั้ง dev และ production ไม่ต้องมี Node.js บนเครื่อง

`dev` / `dev:bot` ใช้ `bun --watch` รัน TypeScript ตรง ๆ ส่วน `start` / `start:bot`
รัน output ที่ `tsc` compile ไว้ — `build` ยังใช้ `tsc` อยู่เพื่อให้ยังได้ type check
เต็มรูปแบบตอน build ไม่ใช่แค่ strip type ทิ้ง

**ห้ามใช้ `tsx`** — CLI ของมัน spawn process ลูกด้วย `process.execPath` แล้วส่ง
`--import file:///…/loader.mjs` เข้าไป ซึ่งเป็น flag ของ Node เมื่อ `process.execPath`
เป็น `bun.exe` Bun จะตีความ `--import` เป็น preload แล้วล้มด้วย
`error: preload not found "file:///…"` ทั้งที่ไฟล์อยู่ครบ

env มาจาก `.env.local` ที่ Bun โหลดจาก cwd ให้เองก่อน module แรกถูก evaluate
ครอบคลุม `bunx prisma` ด้วย จึงไม่ต้องใช้ `dotenv` และไม่ต้องมี `.env` แยกให้ Prisma
แต่แปลว่า**ต้องรัน script จากโฟลเดอร์ `backend/` เสมอ** ซึ่ง `bun run` ทำให้อยู่แล้ว

## โครงสร้าง

ดูโครงสร้างเต็มและกฎการดูแลที่ `../PROJECT_STRUCTURE.md`

## สถานะปัจจุบัน — Phase 1–4B เสร็จ

**Phase 1 — Core Voice Guard**

- แยกเหตุการณ์ JOIN / LEAVE / MOVE / STATE_CHANGE — mute/unmute ไม่ถูกนับ (BR-01)
- นับ leave แบบ sliding window แยกตาม `guildId + channelId + userId`
- ยกเว้น bot, exempt user และ exempt role (FR-BOT-07)
- Rule engine แบบ deterministic ตามสูตร `recentLeaveCount > allowedLeaveCount` (BR-02)
- เก็บสถานะ Connect เดิมเป็น `ALLOW` / `DENY` / `INHERIT` ก่อน lock (AC-07)
- ตั้ง `Connect = Deny` เมื่อเกินเกณฑ์ ไม่ใช้ kick หรือ disconnect (BR-03, FR-BOT-06)
- ปลดอัตโนมัติและคืน permission เดิมเมื่อครบ cooldown (AC-04)
- Audit Log ของ lock, unlock และ error (FR-AUD-01)

**Phase 2 — Reliability และความยุติธรรม**

- กัน duplicate event จาก gateway resume ด้วย transition tuple + sessionId
- Grace period — กลับเข้าห้องเดิมทันเวลาถือว่าเน็ตหลุด ไม่นับเป็นการออก
- ไม่นับเมื่อ moderator ย้ายหรือตัดสมาชิกออก (อ่านจาก Discord audit log)
- Retry แบบ exponential backoff ทั้ง lock และ unlock พร้อมเพดานจำนวนครั้ง
- Reconciliation ตอน boot — ปิดแถวที่ channel หาย, ปลดที่หมดอายุ, ตั้ง Deny กลับที่ override หายไป
- Progressive warning ก่อนถึงเกณฑ์ 1 ครั้ง (DM หรือ notification channel)
- SystemAlert เมื่อ bot ขาด permission, gateway หลุด, unlock ล้มเหลว
- BullMQ เมื่อตั้ง `REDIS_URL` และ fallback เป็น in-process scheduler เมื่อไม่ตั้ง (DEC-06)
- Retention job ลบ leave event เกินอายุ (DEC-05)

**Phase 3 — API และ Dashboard**

- Discord OAuth2 login (scope `identify` เท่านั้น) + session แบบ opaque id
- ตรวจสิทธิ์ Manage Guild จาก Discord ด้วย bot token ทุก request (FR-AUTH-01/02)
- Rule CRUD พร้อม version และ Rule Change History
- Exempt user/role management
- Active cooldown list + evidence + manual unlock พร้อมเหตุผลบังคับกรอก (AC-06)
- Audit log พร้อมตัวกรองและ cursor pagination
- Stats, alert list และ configuration export

**Phase 4A — Member Self-service**

- Slash command `/status`, `/voice-rules`, `/my-voice-history`, `/appeal` — ตอบแบบ ephemeral ทุกคำสั่ง
- ทุกคำสั่งใช้ `interaction.user.id` เป็นเป้าหมายเสมอ ไม่มีคำสั่งใดรับ user คนอื่นเป็น option
- DM แจ้งตอนถูกระงับและตอนถูกปลด (DEC-04)

**Phase 4B — Moderator Operations**

- Slash command `/voice-status`, `/voice-unlock`, `/appeals`, `/appeal-review`
- Appeal review — การยื่นคำร้องไม่ปลดล็อกเอง ต้องมีผู้ดูแลอนุมัติ
- Scheduled Rules ทับค่ากฎตามวันและเวลา รองรับช่วงข้ามคืน
- Progressive Cooldown ไล่ขั้นพร้อมเพดานและ reset policy

**Phase 5 — เตรียมโครงไว้แล้ว ยังไม่เรียก OpenAI**

- env 13 ตัวแบบ **fail closed** — `AI_ENABLED=false`, งบเป็น `0` (= ห้ามใช้ ไม่ใช่ไม่จำกัด),
    `OPENAI_MODEL` ไม่มี default เพราะ DEC-AI-06 ต้องเลือกจากผลทดสอบเอง
- `OPENAI_API_KEY` เป็น optional โดยเจตนา — FR-AI-05 กำหนดว่า rule engine ต้องทำงานได้
    แม้ AI ล่มหรือยังไม่ตั้งค่า ถ้าตั้งเป็น required แล้วลืมใส่ bot จะ boot ไม่ขึ้นทั้งตัว
- flag 2 ชั้นตาม FR-AI-14 — ระดับระบบ (`AI_ENABLED`) และระดับ server (`aiEnabled`)
- `AIRequestLog` + `AIFeedback` พร้อม retention แยกจาก voice event (หัวข้อ 11)
- `GET /ai/usage` บอกว่าเหลือต้องตั้งอะไร แทนที่จะขึ้นแค่ว่า AI ใช้ไม่ได้

**ห้ามมี env ของ AI ที่เป็น `NEXT_PUBLIC_*`** — FR-AI-01 และ AC-AI-06 ห้าม key
ปรากฏใน browser bundle, network response, client log, audit log หรือ prompt
แม้แต่ชื่อ model ก็ต้องให้ frontend ถามผ่าน API (NFR-AI-06)

ยังไม่มี: temporary channel, queue, AFK handling, รายงาน CSV (Phase 4C),
endpoint ที่เรียก OpenAI จริง (Phase 5), Analytics (Phase 6)

**Decision ที่ยังบล็อก Phase 5:** DEC-AI-01 ถึง DEC-AI-07 ยัง Pending ทั้งหมด
ตัวที่ต้องตัดสินก่อนเขียนโค้ดคือ DEC-AI-05 (งบต่อเดือน) และ DEC-AI-06 (model หลัก/สำรอง)

## API Endpoints

| Method | Path | หน้าที่ |
|---|---|---|
| `GET` | `/health`, `/ready` | liveness / readiness (readiness เช็ค DB) |
| `GET` | `/api/auth/discord/login` | redirect ไป Discord |
| `GET` | `/api/auth/discord/callback` | **Redirect URI ที่ต้องลงทะเบียนใน Discord Portal** |
| `POST` | `/api/auth/logout` | เพิกถอน session |
| `GET` | `/api/auth/me` | ข้อมูลผู้ใช้ที่ login |
| `GET` | `/api/guilds` | server ที่ผู้ใช้จัดการได้และ bot อยู่ |
| `GET` | `/api/guilds/:guildId/channels` | voice channel + กฎ + permission health |
| `GET` | `/api/guilds/:guildId/roles` | role list สำหรับเลือก exemption |
| `GET` | `/api/guilds/:guildId/text-channels` | text channel สำหรับเลือก notification / AI prompt channel |
| `GET`/`PATCH` | `/api/guilds/:guildId/settings` | ตั้งค่าระดับ server |
| `GET` | `/api/guilds/:guildId/rules` | กฎทั้งหมด |
| `PUT` | `/api/guilds/:guildId/rules/:channelId` | แก้กฎ (bump version + history) |
| `GET` | `/api/guilds/:guildId/rules/history` | Rule Change History |
| `GET`/`POST` | `/api/guilds/:guildId/exemptions` | รายการยกเว้น |
| `DELETE` | `/api/guilds/:guildId/exemptions/:id` | ลบรายการยกเว้น |
| `GET` | `/api/guilds/:guildId/cooldowns` | รายการตามสถานะ + เวลาคงเหลือ |
| `GET` | `/api/guilds/:guildId/cooldowns/:id/evidence` | leave event ที่ใช้ตัดสิน |
| `POST` | `/api/guilds/:guildId/cooldowns/:id/release` | manual unlock (ต้องมีเหตุผล) |
| `GET`/`POST` | `/api/guilds/:guildId/appeals` | คำร้องขอปลดระงับ / พิจารณา |
| `POST` | `/api/guilds/:guildId/appeals/:id/review` | อนุมัติหรือปฏิเสธคำร้อง (AC-06) |
| `GET`/`POST` | `/api/guilds/:guildId/schedules` | Scheduled Rules ตามวันเวลา |
| `DELETE` | `/api/guilds/:guildId/schedules/:id` | ลบช่วงเวลา |
| `GET` | `/api/guilds/:guildId/audit` | audit log + ตัวกรอง |
| `GET` | `/api/guilds/:guildId/audit/actions` | action ที่มีจริง สำหรับ dropdown |
| `GET` | `/api/guilds/:guildId/stats` | ตัวเลขสรุป |
| `GET` | `/api/guilds/:guildId/alerts` | SystemAlert |
| `GET` | `/api/guilds/:guildId/export` | ส่งออกการตั้งค่าเป็น JSON |
| `GET` | `/api/guilds/:guildId/ai/usage` | สถานะความพร้อมของ AI + ยอดใช้งบ/token |

## ทดสอบตาม Acceptance Criteria

ตั้งค่าใน `.env.local` ให้ทดสอบเร็วขึ้นก่อน แล้วรีสตาร์ต bot:

```bash
VOICE_GUARD_DEFAULT_WINDOW_SECONDS=120
VOICE_GUARD_DEFAULT_COOLDOWN_SECONDS=60
COOLDOWN_SWEEP_INTERVAL_SECONDS=5
```

| AC | วิธีทดสอบ | ผลที่ต้องได้ |
|---|---|---|
| AC-01 | เข้า–ออกห้องเดิม 4 ครั้งใน window | ครั้งที่ 4 เกิด override `Connect = Deny` และกดเข้าไม่ได้เลย |
| AC-02 | ออก 3 ครั้ง | ไม่มี override เกิดขึ้น |
| AC-03 | ออกห้อง A 2 ครั้ง ห้อง B 2 ครั้ง | ไม่ถูก lock เพราะนับแยกห้อง |
| AC-04 | รอครบ cooldown | override ถูกคืนค่าเดิมและเข้าได้ |
| AC-05 | Ctrl+C ระหว่างถูก lock แล้วรัน `bun run dev:bot` ใหม่ | ปลดให้เมื่อครบกำหนด |
| AC-07 | ก่อน lock ไม่มี override เลย (INHERIT) | หลัง unlock ต้องไม่มี override ค้าง ไม่ใช่กลายเป็น Allow |

ดูสถานะจริงใน DB ด้วย `bun run db:studio` ที่ตาราง `VoiceLeaveEvent`, `VoiceCooldown`, `AuditLog`

**บัญชีที่ใช้ทดสอบต้องไม่มี `Administrator` และต้องไม่ใช่เจ้าของ server** — ทั้งสองกลุ่มข้าม
channel permission override ได้เสมอตาม BR-04 ระบบจะสร้าง cooldown และตั้ง Deny ให้ถูกต้อง
แต่ Discord จะไม่บังคับใช้ ทำให้ดูเหมือนระบบพัง

ถ้าอยากได้บัญชีที่เข้า Dashboard ได้และยังถูกบล็อกได้ ให้ role นั้นมีแค่ **Manage Server**
ไม่ใช่ Administrator

**`LEAVE_GRACE_MAX_FORGIVEN=1`** หมายถึงยกให้ครั้งแรกที่กลับเข้าห้องทันภายใน grace period
การนับจึงเริ่มจากครั้งที่สอง ตั้งเป็น `0` ถ้าต้องการพฤติกรรมตรงตาม BR-02 เป๊ะ

## ตั้งค่า Discord Developer Portal

**Bot tab**

- คัดลอก token ใส่ `DISCORD_BOT_TOKEN`
- ไม่ต้องเปิด privileged intent ใด ๆ

**OAuth2 tab** — สำหรับ Dashboard login

- คัดลอก Client ID / Client Secret ใส่ `DISCORD_CLIENT_ID` / `DISCORD_CLIENT_SECRET`
- เพิ่ม Redirect ให้ตรงกับ `DISCORD_OAUTH_REDIRECT_URI` แบบตัวอักษรต่อตัวอักษร:

```text
http://localhost:3001/api/auth/discord/callback
```

Redirect ชี้มาที่ **backend** ไม่ใช่ frontend เพราะ backend เป็นที่เดียวที่ถือ client secret
ตอน deploy จริงต้องเพิ่ม redirect ของ production เข้าไปอีกรายการ

## Permission ที่ Bot ต้องมี

ตามหัวข้อ 9 ของ requirements doc:

- `View Channel`
- `Manage Roles` — จำเป็นสำหรับแก้ Channel Permission Override
- `View Audit Log` — ไม่บังคับ แต่ถ้าไม่มีจะแยกไม่ได้ว่า moderator เป็นผู้ย้ายสมาชิก
- Gateway Intent: `Guilds`, `Guild Voice States` (ไม่ต้องใช้ privileged intent)

ระบบเช็ค permission ก่อน lock ทุกครั้ง ถ้าขาดจะบันทึก `PERMISSION_CHECK_FAILED` ลง Audit Log แทนการล้มเงียบ

**ข้อจำกัดที่แก้ไม่ได้:** สมาชิกที่มีสิทธิ์ Discord `Administrator` ข้าม Channel Permission Override ได้เสมอ (BR-04) จึงไม่สามารถถูกบล็อกด้วยวิธีนี้

## หมายเหตุ

- โปรเจกต์เป็น **ESM** (`"type": "module"`) + `moduleResolution: NodeNext` — import ไฟล์ในโปรเจกต์ต้องลงท้าย `.js` เช่น `import { env } from './shared/env.js'` แม้ไฟล์จริงจะเป็น `.ts`
- `verbatimModuleSyntax` เปิดอยู่ — import ที่เป็น type ล้วนต้องใช้ `import type`
