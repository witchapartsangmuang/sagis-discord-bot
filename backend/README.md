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
cp .env.example .env           # แล้วเติม DATABASE_URL, DIRECT_URL, DISCORD_BOT_TOKEN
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

env มาจาก `.env` ที่ Bun โหลดจาก cwd ให้เองก่อน module แรกถูก evaluate
ครอบคลุม `bunx prisma` ด้วย จึงไม่ต้องใช้ `dotenv` และไม่ต้องมี `.env` แยกให้ Prisma
แต่แปลว่า**ต้องรัน script จากโฟลเดอร์ `backend/` เสมอ** ซึ่ง `bun run` ทำให้อยู่แล้ว

## โครงสร้าง

ดูโครงสร้างเต็มและกฎการดูแลที่ `../PROJECT_STRUCTURE.md`

## สถานะปัจจุบัน

**Phase 1 — Core Voice Guard**

- แยกเหตุการณ์ JOIN / LEAVE / MOVE / STATE_CHANGE — mute/unmute ไม่ถูกนับ (BR-01)
- นับแบบ sliding window แยกตาม `guildId + channelId + userId`
- ยกเว้น bot, exempt user และ exempt role (FR-BOT-07)
- Rule engine แบบ deterministic ตามสูตร `recentLeaveCount > allowedLeaveCount` (BR-02)
- เก็บสถานะ Connect เดิมเป็น `ALLOW` / `DENY` / `INHERIT` ก่อน lock (AC-07)
- ตั้ง `Connect = Deny` เมื่อเกินเกณฑ์ ไม่ใช้ kick หรือ disconnect (BR-03, FR-BOT-06)
- ปลดอัตโนมัติและคืน permission เดิมเมื่อครบ cooldown (AC-04)
- Audit Log ของ lock, unlock และ error (FR-AUD-01)

**Phase 2 — Reliability และความยุติธรรม**

- กัน duplicate event จาก gateway resume ด้วย transition tuple + sessionId
- ไม่นับเมื่อ moderator ย้าย/ตัดสมาชิกออก หรือเมื่อ bot เป็นผู้ย้ายเอง
- Retry แบบ exponential backoff ทั้ง lock และ unlock พร้อมเพดานจำนวนครั้ง
- Reconciliation ตอน boot — ปิดแถวที่ channel หาย, ปลดที่หมดอายุ, ตั้ง Deny กลับที่ override หายไป
- Progressive warning ก่อนถึงเกณฑ์ 1 ครั้ง (DM หรือ notification channel)
- SystemAlert เมื่อ bot ขาด permission, gateway หลุด, unlock ล้มเหลว
- BullMQ เมื่อตั้ง `REDIS_URL` และ fallback เป็น in-process scheduler เมื่อไม่ตั้ง (DEC-06)
- Retention job ลบข้อมูลเกินอายุ (DEC-05)

**ไม่มีช่วงผ่อนผัน (grace period) แล้ว** — เคยยกให้เมื่อกลับเข้าห้องภายในไม่กี่วินาที
แต่ระบบแยก "เน็ตหลุด" ออกจาก "กดออกเอง" ไม่ได้จริง ทั้งสองกรณีส่งสัญญาณเหมือนกันเป๊ะ
การยกให้จึงกลายเป็นช่องหลบกฎ ตอนนี้ทุกครั้งที่ออกถูกตัดสินทันที

**Phase 3 — API และ Dashboard**

- Discord OAuth2 login (scope `identify` เท่านั้น) + session แบบ opaque id
- ตรวจสิทธิ์ Manage Guild จาก Discord ด้วย bot token ทุก request (FR-AUTH-01/02)
- Rule CRUD พร้อม version และ Rule Change History
- Exempt user/role management · Active cooldown + evidence + manual unlock (AC-06)
- Audit log พร้อมตัวกรองและ cursor pagination · Stats · Alert · Config export/import

**Phase 4A — Member Self-service**

- Slash command `/status`, `/voice-rules`, `/my-voice-history`, `/appeal` — ephemeral ทุกคำสั่ง
- ทุกคำสั่งใช้ `interaction.user.id` เป็นเป้าหมายเสมอ ไม่มีคำสั่งใดรับ user คนอื่นเป็น option
- DM แจ้งตอนถูกระงับและตอนถูกปลด (DEC-04)

**Phase 4B — Moderator Operations**

- Slash command `/voice-status`, `/voice-unlock`, `/appeals`, `/appeal-review`
- Appeal review — การยื่นคำร้องไม่ปลดล็อกเอง ต้องมีผู้ดูแลอนุมัติ
- Scheduled Rules ทับค่ากฎตามวันและเวลา รองรับช่วงข้ามคืน
- Progressive Cooldown ไล่ขั้นพร้อมเพดานและ reset policy

**Phase 4C — Voice Operations**

- Temporary voice channel (`TempVoiceChannel`) — bot เป็นเจ้าของจึงรู้แน่ว่าลบได้เมื่อว่าง
- Voice session tracking (`VoiceSession`) — **ไม่บันทึกเสียงสนทนา** retention แยกของตัวเอง
- รายงานการใช้ห้องและการบังคับใช้กฎ พร้อม export CSV

**Phase 5 — AI Assistant (read-only)**

- Slash command `/ai` และ `/why` · endpoint `usage`, `models`, `prompts`, `credentials`
- API key เก็บ **ต่อ guild** เป็น ciphertext ในฐานข้อมูล ไม่ใช่ตัวแปร env
  (`SECRET_ENCRYPTION_KEY` เป็นกุญแจถอด — เปลี่ยนแล้ว key ของทุก guild ถอดไม่ออก)
- flag 2 ชั้นตาม FR-AI-14 — ระดับระบบ (`AI_ENABLED`) และระดับ server (`aiEnabled`)
- งบและ rate limit ตรวจ **ก่อน** เรียกโมเดล · `AIRequestLog` + `AIFeedback` retention แยก
- Structured output ผ่าน zod อีกชั้น และตรวจว่า id ที่อ้างมีจริง (AC-AI-02, AC-AI-05)
- ข้อมูลสมาชิกส่งออกเป็น hash โมเดลไม่เห็น snowflake จริง (§11)

**`/ai` ตอบได้ 3 แบบ** — prompt แยกสองชั้น: ข้อเท็จจริงของ server ต้องมาจาก facts
และต้องอ้าง id ส่วนความรู้ทั่วไปตอบจากตัวโมเดลได้ และต้องบอกให้ชัดว่าประโยคไหนอยู่ชั้นไหน
โมเดลเป็นคนตัดสินเองว่าต้องค้นเว็บไหม (`needsWeb` ใน schema) ไม่ใช่เดาจาก keyword
ฝั่งเรา · `web:true` = บังคับค้น ข้ามการตัดสินใจนั้นไป

**Phase 7 — Music**

- เล่นเสียงจาก YouTube ผ่าน `yt-dlp` + `ffmpeg` · คิวอยู่ใน memory ของ process bot
- Dashboard คุมคิวผ่าน `MUSIC_CONTROL_TOKEN` เพราะ API เป็นคนละ process กับ bot

**ยังไม่มี:** Phase 6 (Analytics ขั้นสูง, rule recommendation ที่ต้อง human confirm),
Phase 7 ของ requirements (multi-server commercial platform) และ **ชุดทดสอบอัตโนมัติ**

**ห้ามมี env ของ AI ที่เป็น `NEXT_PUBLIC_*`** — FR-AI-01 และ AC-AI-06 ห้าม key
ปรากฏใน browser bundle, network response, client log, audit log หรือ prompt
แม้แต่ชื่อ model ก็ต้องให้ frontend ถามผ่าน API (NFR-AI-06)

## Slash Commands

25 คำสั่ง ลงทะเบียนจาก `src/bot/commands/index.ts` — ทุกคำสั่งตอบแบบ ephemeral
ยกเว้นคำสั่งเพลงที่ต้องให้คนในห้องเห็นร่วมกัน

**สมาชิก** (`member-commands.ts`) — ใช้ `interaction.user.id` เป็นเป้าหมายเสมอ
ไม่มีคำสั่งใดรับ user คนอื่นเป็น option จึงไม่มีทางดูข้อมูลของคนอื่น

| คำสั่ง | ทำอะไร |
|---|---|
| `/status` | จำนวนครั้งที่ออกและสถานะการระงับของตัวเอง |
| `/voice-rules` | กฎที่ใช้กับห้อง รวมช่วงเวลาพิเศษที่ทับอยู่ |
| `/my-voice-history` | ประวัติเข้า–ออกของตัวเอง พร้อมเหตุผลที่บางครั้งไม่ถูกนับ |
| `/appeal` | ยื่นคำร้องขอปลดระงับ — **ไม่ปลดล็อกเอง** ต้องมีผู้ดูแลอนุมัติ |

**ผู้ดูแล** (`moderator-commands.ts`) — ประกาศ `setDefaultMemberPermissions(ManageGuild)`
เพื่อซ่อนจากสมาชิก และเช็คสิทธิ์ใน handler อีกชั้น เพราะค่า default นั้นผู้ดูแล server
ปรับทับได้จากหน้า Integrations การซ่อนปุ่มไม่ใช่การควบคุมสิทธิ์

| คำสั่ง | ทำอะไร |
|---|---|
| `/voice-status` | สถานะของสมาชิกคนใดคนหนึ่งในห้องที่ระบุ |
| `/voice-unlock` | ปลดระงับก่อนกำหนด — บังคับกรอกเหตุผล ลง Audit Log |
| `/appeals` | รายการคำร้องตามสถานะ |
| `/appeal-review` | อนุมัติหรือปฏิเสธคำร้อง (AC-06) |

**AI** (`ai-commands.ts`)

| คำสั่ง | ทำอะไร |
|---|---|
| `/ai` | ถามอิสระ — option `model` (autocomplete ตามที่ guild อนุญาต) และ `web` (บังคับค้นเว็บ) |
| `/why` | อธิบายว่าทำไมถูกระงับ โดยอ้าง event id และ rule version จริง (FR-AI-07, AC-AI-02) |

**เพลง** (`music-commands.ts`) — Phase 7

| คำสั่ง | ทำอะไร |
|---|---|
| `/play` | เพิ่มเพลงเข้าคิวและเริ่มเล่น |
| `/queue`, `/nowplaying` | ดูคิวและเพลงที่กำลังเล่น |
| `/skip`, `/pause`, `/resume`, `/stop` | ควบคุมการเล่น |
| `/loop`, `/shuffle`, `/seek`, `/volume` | ปรับการเล่น |
| `/remove`, `/move`, `/clear` | จัดการคิว |

**ปฏิบัติการ**

| คำสั่ง | ทำอะไร |
|---|---|
| `/diagnostics` | ตรวจสถานะระบบจากใน Discord — permission, gateway, job runner |

`GET /api/commands` คืนรายการเดียวกันให้ Dashboard ใช้แสดง

## API Endpoints

| Method | Path | หน้าที่ |
|---|---|---|
| `GET` | `/health`, `/ready` | liveness / readiness (readiness เช็ค DB) |
| `GET` | `/api/commands` | รายการ slash command ที่ลงทะเบียนไว้ |
| `GET` | `/api/ai/providers` | ผู้ให้บริการ AI ที่ระบบรองรับ (ไม่ผูก guild) |
| `GET` | `/api/auth/discord/login` | redirect ไป Discord |
| `GET` | `/api/auth/discord/callback` | **Redirect URI ที่ต้องลงทะเบียนใน Discord Portal** |
| `POST` | `/api/auth/logout` | เพิกถอน session |
| `GET` | `/api/auth/me` | ข้อมูลผู้ใช้ที่ login |
| `GET` | `/api/guilds` | server ที่ผู้ใช้จัดการได้และ bot อยู่ |
| `GET` | `/api/guilds/:guildId/channels` | voice channel + กฎ + permission health |
| `GET` | `/api/guilds/:guildId/voice-channels` | voice channel ล้วน สำหรับ dropdown |
| `GET` | `/api/guilds/:guildId/text-channels` | text channel สำหรับเลือก notification / mod-log / AI |
| `GET` | `/api/guilds/:guildId/roles` | role list สำหรับเลือก exemption |
| `GET`/`PATCH` | `/api/guilds/:guildId/settings` | ตั้งค่าระดับ server |
| `GET` | `/api/guilds/:guildId/rules` | กฎทั้งหมด |
| `PUT` | `/api/guilds/:guildId/rules/:channelId` | แก้กฎ (bump version + history) |
| `GET` | `/api/guilds/:guildId/rules/history` | Rule Change History |
| `GET`/`POST` | `/api/guilds/:guildId/schedules` | Scheduled Rules ตามวันเวลา |
| `DELETE` | `/api/guilds/:guildId/schedules/:id` | ลบช่วงเวลา |
| `GET`/`POST` | `/api/guilds/:guildId/exemptions` | รายการยกเว้น |
| `DELETE` | `/api/guilds/:guildId/exemptions/:id` | ลบรายการยกเว้น |
| `GET` | `/api/guilds/:guildId/cooldowns` | รายการตามสถานะ + เวลาคงเหลือ |
| `GET` | `/api/guilds/:guildId/cooldowns/:id/evidence` | เหตุการณ์ที่ใช้ตัดสิน (รวมแถวที่ไม่ถูกนับ) |
| `POST` | `/api/guilds/:guildId/cooldowns/:id/release` | manual unlock (ต้องมีเหตุผล) |
| `GET` | `/api/guilds/:guildId/appeals` | คำร้องขอปลดระงับ |
| `POST` | `/api/guilds/:guildId/appeals/:id/review` | อนุมัติหรือปฏิเสธคำร้อง (AC-06) |
| `GET` | `/api/guilds/:guildId/audit` | audit log + ตัวกรอง |
| `GET` | `/api/guilds/:guildId/audit/actions` | action ที่มีจริง สำหรับ dropdown |
| `GET` | `/api/guilds/:guildId/stats` | ตัวเลขสรุป |
| `GET` | `/api/guilds/:guildId/alerts` | SystemAlert |
| `POST` | `/api/guilds/:guildId/alerts/:id/resolve` | ปิด alert ที่จัดการแล้ว |
| `GET` | `/api/guilds/:guildId/reports/voice` | รายงานการใช้ห้องเสียง (Phase 4C) |
| `GET` | `/api/guilds/:guildId/reports/voice.csv` | รายงานเดียวกันเป็น CSV |
| `GET` | `/api/guilds/:guildId/reports/enforcement` | รายงานการบังคับใช้กฎ |
| `GET` | `/api/guilds/:guildId/export` | ส่งออกการตั้งค่าเป็น JSON (รุ่นเดิม) |
| `GET` | `/api/guilds/:guildId/config/export` | ส่งออก config ทั้งชุด |
| `POST` | `/api/guilds/:guildId/config/import` | นำ config กลับเข้าระบบ |
| `GET` | `/api/guilds/:guildId/ai/usage` | สถานะความพร้อมของ AI + ยอดใช้งบ/token |
| `GET` | `/api/guilds/:guildId/ai/models` | model ที่ guild นี้เลือกใช้ได้ |
| `GET` | `/api/guilds/:guildId/ai/prompts` | prompt/schema version ที่ใช้อยู่ (NFR-AI-07) |
| `PUT`/`DELETE` | `/api/guilds/:guildId/ai/credentials` | ตั้ง/ลบ API key ของ guild (เก็บเป็น ciphertext) |
| `GET` | `/api/guilds/:guildId/music/state` | สถานะคิวเพลง (Phase 7) |
| `POST`/`DELETE` | `/api/guilds/:guildId/music/tracks` | เพิ่มเพลง / ล้างคิว |
| `DELETE` | `/api/guilds/:guildId/music/tracks/:id` | ลบเพลงออกจากคิว |
| `POST` | `/api/guilds/:guildId/music/tracks/:id/move` | ย้ายลำดับในคิว |
| `POST` | `/api/guilds/:guildId/music/pause` | หยุดชั่วคราว |
| `POST` | `/api/guilds/:guildId/music/resume` | เล่นต่อ |
| `POST` | `/api/guilds/:guildId/music/skip` | ข้ามเพลง |
| `POST` | `/api/guilds/:guildId/music/stop` | หยุดและล้างคิว |
| `POST` | `/api/guilds/:guildId/music/seek` | เลื่อนตำแหน่งเล่น |
| `POST` | `/api/guilds/:guildId/music/volume` | ปรับระดับเสียง |
| `POST` | `/api/guilds/:guildId/music/loop` | วนซ้ำ |
| `POST` | `/api/guilds/:guildId/music/shuffle` | สลับลำดับคิว |

## ทดสอบตาม Acceptance Criteria

ตั้งค่าใน `.env` ให้ทดสอบเร็วขึ้นก่อน แล้วรีสตาร์ต bot:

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

ดูสถานะจริงใน DB ด้วย `bun run db:studio` ที่ตาราง `VoiceActivityEvent`, `VoiceCooldown`, `AuditLog`

**บัญชีที่ใช้ทดสอบต้องไม่มี `Administrator` และต้องไม่ใช่เจ้าของ server** — ทั้งสองกลุ่มข้าม
channel permission override ได้เสมอตาม BR-04 ระบบจะสร้าง cooldown และตั้ง Deny ให้ถูกต้อง
แต่ Discord จะไม่บังคับใช้ ทำให้ดูเหมือนระบบพัง

ถ้าอยากได้บัญชีที่เข้า Dashboard ได้และยังถูกบล็อกได้ ให้ role นั้นมีแค่ **Manage Server**
ไม่ใช่ Administrator

**ไม่มีช่วงผ่อนผันแล้ว** — ทุกครั้งที่ออกจากห้องถูกตัดสินทันที การกลับเข้ามาเร็ว
ไม่ทำให้ครั้งนั้นถูกยกเว้นอีกต่อไป เพราะระบบแยกเน็ตหลุดจากการกดออกเองไม่ได้จริง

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
