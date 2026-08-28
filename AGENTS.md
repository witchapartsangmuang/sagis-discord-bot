# กฎของโปรเจกต์ — SAGIS-DISCORD-BOT

## อ่านก่อนเริ่มงาน

- `PROJECT_STRUCTURE.md` — โครงสร้างโปรเจกต์ทั้งหมดและข้อจำกัดที่ห้ามละเมิด
- `DISCORD_VOICE_GUARD_INITIAL_REQUIREMENTS(1).md` — requirements ต้นฉบับ เป็นแหล่งความจริงของ business rule

## กฎบังคับ 1 — โครงสร้างโปรเจกต์

**ทุกครั้งที่แก้โครงสร้างโปรเจกต์ ต้องอัปเดต `PROJECT_STRUCTURE.md` ในคอมมิตเดียวกัน**

นับว่าเป็นการแก้โครงสร้างเมื่อ: เพิ่ม/ลบ/เปลี่ยนชื่อโฟลเดอร์, เพิ่ม/ลบไฟล์ที่มีบทบาทถาวร (entry point, config, module หลัก), เพิ่ม/ลบ script ใน `package.json`, เปลี่ยน entry point หรือ port, เพิ่ม dependency ที่มาพร้อมโฟลเดอร์ใหม่

ต้องอัปเดต Directory Tree, ตารางที่เกี่ยวข้อง และเพิ่มบรรทัดใน "ประวัติการเปลี่ยนแปลง" ท้ายไฟล์ — รายละเอียดเกณฑ์ทั้งหมดอยู่ในหัวข้อ "กฎการดูแลเอกสารนี้" ของ `PROJECT_STRUCTURE.md`

## กฎบังคับ 2 — Environment Variables

**ทุกครั้งที่เพิ่ม ลบ หรือเปลี่ยนชื่อตัวแปร env ที่ไฟล์ใดก็ตาม ต้องอัปเดต `.env` และ `.env.example` ที่ root ด้วย**

`.env` ที่ root **ไม่มี process ไหนอ่านมันจริง** — backend อ่าน `backend/.env`, frontend อ่าน `frontend/.env` ไฟล์ที่ root มีหน้าที่ให้เห็นภาพรวมของทุก subproject ในที่เดียว

ไฟล์ที่ต้องซิงก์กันเสมอ:

| ไฟล์ | บทบาท |
|---|---|
| `.env` | ภาพรวมทุก subproject มีค่าจริง ไม่เข้า git |
| `.env.example` | ภาพรวมทุก subproject ค่าว่าง เข้า git |
| `backend/.env` | ค่าจริงที่ backend อ่าน — Bun โหลดให้เอง ไม่เข้า git |
| `backend/.env.example` | ต้นแบบของ backend เข้า git (คัดลอกเป็น `.env`) |
| `backend/src/shared/env.ts` | zod schema — ตัวแปรใหม่ของ backend ต้องประกาศที่นี่ด้วย |
| `PROJECT_STRUCTURE.md` | ตาราง Environment Variables — **รายการเต็มของตัวแปรทุกตัว** |

### ไฟล์ `.env` เก็บเฉพาะตัวแปรที่ต้องตั้งเอง

**ห้ามเขียนตัวแปรที่ค่าตรงกับ `.default()` ใน schema ลงไฟล์ `.env` ใด ๆ** ไฟล์ `.env` เก็บได้แค่สองแบบ:

1. ตัวแปรที่ไม่มี default — ไม่ตั้งแล้วระบบใช้ไม่ได้ (`DATABASE_URL`, secret, พาธของ binary)
2. ตัวแปรที่มี default แต่ต้องตั้งทับ — เช่น `MUSIC_ENABLED=true`, `AI_DAILY_BUDGET_USD=1`

เหตุผล: ค่าที่เขียนซ้ำกับ default กลายเป็นค่าที่ต้องซิงก์มือกับ schema วันที่มีคนแก้
`.default()` ให้ดีขึ้น ไฟล์ `.env` จะเงียบ ๆ ทับค่าใหม่ด้วยค่าเก่าโดยไม่มีใครเห็นว่ามีอะไรเปลี่ยน

**รายการเต็มของตัวแปรทุกตัวอยู่ในตาราง Environment Variables ของ `PROJECT_STRUCTURE.md`** —
เพิ่มตัวแปรใหม่ต้องเพิ่มแถวที่นั่นเสมอ ไม่ว่าจะเขียนลงไฟล์ `.env` หรือไม่ เพราะนั่นเป็นที่เดียว
ที่ยังบอกได้ว่ามีปุ่มอะไรให้หมุน ส่วนเหตุผลของแต่ละตัวอยู่ในคอมเมนต์ของ `env.ts`

ห้ามใส่ค่า secret จริงลงไฟล์ `.env.example` ใด ๆ (NFR-02)

## กฎบังคับ 3 — Database Migration

**ห้ามรัน `prisma migrate dev` กับฐานข้อมูลของโปรเจกต์นี้** — มันจะขอ reset และลบข้อมูลทั้งหมด

DB ถูกสร้างด้วย `prisma db push` มาก่อนแล้วค่อย baseline ทีหลัง Prisma จึงต้องใช้
shadow database เพื่อ replay migration ซึ่ง Neon ไม่ได้เปิดให้สร้างเอง

เวลาแก้ `schema.prisma` ให้ทำตามนี้:

1. เขียน `migration.sql` ด้วยมือแบบ **idempotent** (`ADD COLUMN IF NOT EXISTS`, `CREATE TABLE IF NOT EXISTS`)
2. `bunx prisma db execute --file <path> --schema prisma/schema.prisma`
3. `bunx prisma migrate resolve --applied <ชื่อ migration>`
4. `bun run db:generate` (หยุด bot/api ก่อน ไม่งั้นติด EPERM ที่ query engine)
5. `bunx prisma migrate status` เพื่อยืนยัน

`0_init` เป็น baseline ที่แทน schema ทั้งก้อน — patch ที่ตามมาต้อง idempotent เสมอ
เพราะบน DB เปล่า baseline จะรันก่อนแล้ว patch จะรันทับ

รายละเอียดอยู่ในหัวข้อ "Migration" ของ `PROJECT_STRUCTURE.md`

## ข้อจำกัดโครงสร้าง

ห้ามสร้าง `packages/contracts/`, `packages/ui/`, `infrastructure/` หรือใช้ workspace ใด ๆ — `backend/` และ `frontend/` install dependency แยกกัน backend เป็นเจ้าของ API contract

## หมายเหตุทางเทคนิค

- `backend/` เป็น ESM + `NodeNext` — import ไฟล์ภายในโปรเจกต์ต้องลงท้าย `.js`
- ใช้ `bun` เป็นทั้ง package manager และ runtime — **เครื่องนี้ไม่มี Node.js ติดตั้ง**
- **ห้ามใส่ `tsx`, `ts-node` หรือเครื่องมือที่ spawn `node` กลับเข้ามา** — ตัว CLI พวกนี้ส่ง flag ของ Node (`--import file:///…`) ให้ `process.execPath` ซึ่งคือ `bun.exe` แล้วล้มด้วย `preload not found` ถ้าต้องรัน TypeScript ให้ใช้ `bun` ตรง ๆ
- env ของ backend มาจาก `backend/.env` ที่ Bun โหลดให้เอง จึงต้องรัน script จากโฟลเดอร์ `backend/` เสมอ
- `frontend/AGENTS.md` ถูก generate ทับโดย `next dev` ห้ามแก้เอง

## กฎเฉพาะโดเมนที่ห้ามละเมิด

มาจาก business rule และ acceptance criteria ของ requirements doc

- **ห้ามใช้ kick หรือ disconnect แทนการตั้ง `Connect = Deny`** (BR-03, FR-BOT-06)
- **ตรรกะ bit ของ Connect ต้องอยู่ที่ `backend/src/shared/permission-bits.ts` ที่เดียว** — bot ใช้ gateway, API ใช้ REST แต่ต้องเรียกฟังก์ชันคำนวณตัวเดียวกัน ไม่เขียนซ้ำ
- **ตอน unlock ห้ามตั้ง `Connect = Allow` ให้คนที่เดิมเป็น `INHERIT`** (AC-07)
- **ทุก endpoint ที่รับ `guildId` ต้องผ่าน `requireGuildAccess`** ห้ามเชื่อค่าจาก client (FR-AUTH-02)
- **AI ต้องไม่มีอำนาจ lock, unlock, kick, ban หรือแก้ rule เอง** และต้องล้มได้โดยไม่กระทบ rule engine (AC-AI-01, AC-AI-03)
- **เขียนแถว cooldown ลง DB ก่อนแก้ Discord permission เสมอ** เพื่อให้ reconcile หลัง restart ทำงานได้ (AC-05)
- **Audit service ต้องไม่ throw ออกไปข้างนอก** ความล้มเหลวของ log ต้องไม่ทำให้การบังคับใช้กฎล้ม
