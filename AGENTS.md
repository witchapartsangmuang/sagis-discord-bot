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

`.env` ที่ root เป็นสารบัญรวมของตัวแปรทุกตัวในโปรเจกต์ **ไม่มี process ไหนอ่านมันจริง** — backend อ่าน `backend/.env`, frontend อ่าน `frontend/.env.local` ไฟล์ที่ root มีหน้าที่เป็นจุดเดียวที่เห็นภาพรวมได้ครบ

ไฟล์ที่ต้องซิงก์กันเสมอ:

| ไฟล์ | บทบาท |
|---|---|
| `.env` | สารบัญรวม มีค่าจริง ไม่เข้า git |
| `.env.example` | สารบัญรวม ค่าว่าง เข้า git |
| `backend/.env` | ค่าจริงที่ backend อ่าน ไม่เข้า git |
| `backend/.env.example` | ต้นแบบของ backend เข้า git |
| `backend/src/shared/env.ts` | zod schema — ตัวแปรใหม่ของ backend ต้องประกาศที่นี่ด้วย |

ห้ามใส่ค่า secret จริงลงไฟล์ `.env.example` ใด ๆ (NFR-02)

## ข้อจำกัดโครงสร้าง

ห้ามสร้าง `packages/contracts/`, `packages/ui/`, `infrastructure/` หรือใช้ workspace ใด ๆ — `backend/` และ `frontend/` install dependency แยกกัน backend เป็นเจ้าของ API contract

## หมายเหตุทางเทคนิค

- `backend/` เป็น ESM + `NodeNext` — import ไฟล์ภายในโปรเจกต์ต้องลงท้าย `.js`
- ใช้ `bun` เป็น package manager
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
