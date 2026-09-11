# Deploy บน Render.com

## อ่านก่อน — ข้อจำกัดที่ตัดสินใจแทนคุณไม่ได้

### 1. ฟีเจอร์เพลงมีโอกาสสูงที่จะใช้ไม่ได้บน Render

YouTube บล็อก IP ของ data center อย่างจริงจัง yt-dlp ที่รันจาก Render
มักเจอ `Sign in to confirm you're not a bot` ทั้งที่ตัวเดียวกันรันที่บ้านได้ปกติ

โค้ดปัจจุบันใน `resolver.ts` **ไม่ส่ง `--cookies` และไม่รองรับ proxy** จึงยังไม่มี
ทางแก้ในตัว ถ้าเพลงเป็นเรื่องจำเป็น ทางเลือกคือ

| ทางเลือก | สิ่งที่ต้องทำ |
|---|---|
| รัน bot ที่บ้าน/VPS ที่มี IP บ้าน | ไม่ต้องแก้โค้ด — ได้ผลแน่นอนที่สุด |
| ใส่ cookies ของบัญชี YouTube | ต้องแก้ `resolver.ts` ให้รับ `--cookies` + เก็บไฟล์เป็น secret |
| ต่อผ่าน residential proxy | ต้องแก้ `resolver.ts` ให้รับ `--proxy` + จ่ายค่า proxy |

ส่วน **voice guard, API และ Dashboard ไม่ได้พึ่ง yt-dlp เลย** ทำงานได้เต็มที่บน Render

### 2. ห้ามใช้ free plan

Render พัก free web service หลังไม่มีคำขอ 15 นาที — bot จะหลุดจาก Discord
และกฎ voice หยุดบังคับใช้ ต้องใช้ `starter` ขึ้นไป (ประมาณ $7/เดือนต่อ service)
รวมสองตัวประมาณ **$14/เดือน**

### 3. RAM 512 MB ของ starter ค่อนข้างตึง

API + bot + ffmpeg อยู่ container เดียวกัน ถ้าเปิดเพลงหลาย guild พร้อมกัน
มีโอกาสโดน OOM ถ้าเจอให้ขยับเป็น standard

### 4. Discord voice ใช้ UDP ขาออก

ผมยังไม่ได้ทดสอบจริงบน Render ว่าเสียงส่งออกได้ไหม ถ้าจะพึ่งฟีเจอร์เพลงจริงจัง
ควรทดสอบด้วย service ตัวเดียวก่อนตัดสินใจ

---

## สิ่งที่ต้องติดตั้งเพิ่มบน Render

Render native runtime ติดตั้ง apt package ไม่ได้ และไม่มี bun ให้ **จึงต้องใช้ Docker**
ซึ่ง `backend/Dockerfile` จัดการให้หมดแล้ว ไม่ต้องติดตั้งอะไรด้วยมือ

| ของที่ต้องมี | ใครติดตั้ง | หมายเหตุ |
|---|---|---|
| `bun` | base image `oven/bun:1-debian` | runtime หลักของโปรเจกต์ |
| `ffmpeg` | `apt-get install` ใน Dockerfile | encode เป็น Ogg/Opus ให้ @discordjs/voice |
| `yt-dlp` | ดาวน์โหลด binary รุ่นล่าสุด | **ห้ามใช้ `apt install yt-dlp`** รุ่นใน Debian ไม่รู้จัก `--js-runtimes` |
| `deno` | ดาวน์โหลด binary รุ่นล่าสุด | yt-dlp เรียกใช้แก้ nsig challenge ของ YouTube |
| `openssl` | `apt-get install` | query engine ของ Prisma ต้องใช้ |
| Postgres | Neon ที่มีอยู่แล้ว | ไม่ต้องสร้างใหม่บน Render |
| Redis | `render.yaml` สร้างให้ | ไม่บังคับ ระบบมีตัวจับเวลาสำรองในตัว |

ไม่ต้องลง native addon ของ opus หรือ sodium — โปรเจกต์ใช้ `libsodium-wrappers`
(WASM) และให้ ffmpeg encode opus เอง จึงไม่ต้องมี build toolchain ใน image

---

## โครงสร้างที่ deploy ออกมา

```
เบราว์เซอร์
    |
    v
sagis-web (Docker, Next.js)            <- โดเมนเดียวที่ผู้ใช้เห็น
    |  rewrites /api/* -> API_PROXY_TARGET
    v
sagis-backend (Docker)
    ├── API   :$PORT       Fastify
    └── bot   :3002        music control (loopback เท่านั้น)
    |
    ├──> Neon Postgres
    └──> sagis-redis
```

### ทำไมต้อง proxy ไม่ให้ Dashboard ยิง API ข้ามโดเมนตรง ๆ

cookie ของ session เป็น `SameSite=Lax` (`backend/src/api/routes/auth.ts:25`)
ซึ่งเบราว์เซอร์ **ไม่ส่งไปกับคำขอข้ามไซต์**

`onrender.com` อยู่ใน Public Suffix List แปลว่า `sagis-web.onrender.com` กับ
`sagis-backend.onrender.com` นับเป็น **คนละไซต์** ถ้ายิงข้ามกันตรง ๆ อาการจะเป็น
login ผ่าน แล้วทุกหน้าตอบ 401 โดยไม่มี error อะไรให้เห็น

การให้ Next.js proxy ทำให้เบราว์เซอร์เห็นโดเมนเดียว cookie จึงเป็น same-site
โดยไม่ต้องลดเป็น `SameSite=None` และไม่ต้องพึ่ง CORS

> ถ้าใช้ custom domain แบบ `app.example.com` + `api.example.com` ทั้งคู่อยู่ใต้
> `example.com` เดียวกัน จะนับเป็นไซต์เดียวกัน — กรณีนั้นไม่ต้อง proxy ก็ได้

### ทำไม API กับ bot อยู่ service เดียวกัน

`control-server.ts:54` bind ที่ `127.0.0.1` ตายตัว และ `MUSIC_CONTROL_URL`
ตั้งต้นเป็น `http://127.0.0.1:3002` สองฝั่งคุยกันผ่าน loopback

ถ้าแยกเป็นคนละ service บน Render จะเป็นคนละ container และ loopback ใช้ไม่ได้ —
ต้องแก้ให้ bind `0.0.0.0` แล้วย้าย bot ไปเป็น Private Service (มีค่าใช้จ่ายเพิ่ม)
การรวมไว้ด้วยกันจึงไม่ต้องแก้โค้ดและถูกกว่า

แลกกับข้อเสีย: deploy ทีเดียว bot หลุดจาก Discord ชั่วครู่พร้อม API

---

## ขั้นตอน

### 1. เตรียม Neon

ใช้ฐานข้อมูลเดิมได้เลย เตรียมสองค่า

- `DATABASE_URL` — ตัว pooler (ที่มี `-pooler` ในชื่อ host)
- `DIRECT_URL` — ตัวตรง ไม่มี `-pooler` ใช้ตอน migrate

เปิด Neon Console -> Settings -> IP Allow ให้รับจากทุกที่ หรือใส่ static outbound IP
ของ Render (ดูได้ที่หน้า service -> Connect)

### 2. สร้าง service จาก Blueprint

Render Dashboard -> **New** -> **Blueprint** -> เลือก repo นี้

Render จะอ่าน `render.yaml` แล้วถามค่าที่ตั้ง `sync: false` ให้กรอก

รอบแรกกรอกเท่าที่รู้ก่อน แล้วปล่อยให้ deploy ล้มได้ — ยังไม่รู้ URL ของ Dashboard

### 3. กรอก env ที่เหลือเมื่อรู้ URL แล้ว

เมื่อ Render สร้าง service เสร็จจะได้ URL มา สมมติเป็น

- Dashboard: `https://sagis-web.onrender.com`
- Backend: `https://sagis-backend.onrender.com`

ตั้งค่าต่อ

**ที่ sagis-backend**

```
DASHBOARD_ORIGIN            = https://sagis-web.onrender.com
DISCORD_OAUTH_REDIRECT_URI  = https://sagis-web.onrender.com/api/auth/discord/callback
```

> `DISCORD_OAUTH_REDIRECT_URI` ชี้ไปที่โดเมนของ **Dashboard** ไม่ใช่ backend
> เพราะคำขอวิ่งผ่าน proxy — ถ้าใส่โดเมน backend cookie จะไปตกอยู่ผิดโดเมน

**ที่ sagis-web**

```
API_PROXY_TARGET = https://sagis-backend.onrender.com
```

### 4. ลงทะเบียน Redirect URI ใน Discord

Discord Developer Portal -> แอปของคุณ -> OAuth2 -> Redirects -> Add

```
https://sagis-web.onrender.com/api/auth/discord/callback
```

ต้องตรงเป๊ะทุกตัวอักษร รวม `https` และไม่มี `/` ปิดท้าย

### 5. Deploy ใหม่ทั้งสอง service

Manual Deploy -> Clear build cache & deploy

### 6. ตรวจว่าขึ้นจริง

```
curl https://sagis-backend.onrender.com/health
curl https://sagis-backend.onrender.com/ready
```

`/ready` ต้องตอบ ok จึงแปลว่าต่อ Postgres ได้

ดู log ของ sagis-backend ต้องเห็นครบ

```
discord gateway ready
guild registry synchronized
registered global commands   count: 25
job runner started
```

ถ้าเห็น `music control server failed to listen` แปลว่าช่องสั่งงานคิวเพลงเปิดไม่ได้
แต่ bot ยังทำงานปกติ — `/play` ใน Discord ใช้ได้ เฉพาะหน้าจัดการคิวบน Dashboard ที่ใช้ไม่ได้

### 7. ทดสอบ login

เปิด `https://sagis-web.onrender.com` -> Login with Discord

ถ้าเข้าได้แล้วหน้า Dashboard ขึ้นรายชื่อ guild แปลว่า cookie ข้ามได้ถูกต้อง
ถ้าเข้าได้แต่ทุกหน้าว่างหรือ 401 ให้กลับไปตรวจข้อ 3 กับ 4

---

## Migration

`render.yaml` ตั้ง `preDeployCommand: bunx prisma migrate deploy` ไว้แล้ว
migration จะรันก่อนสลับไป version ใหม่ทุกครั้ง

**ห้ามเปลี่ยนเป็น `prisma migrate dev`** — มันจะขอ reset ฐานข้อมูล (กฎบังคับ 3 ใน `AGENTS.md`)

ถ้า `preDeployCommand` ใช้ไม่ได้กับ plan ที่เลือก ให้รันเองจาก Render Shell

```
bunx prisma migrate deploy
```

---

## เรื่องความปลอดภัยที่ต้องทำก่อน deploy

ค่าเหล่านี้เคยอยู่ในไฟล์ `.env` บนเครื่องและเคยผ่านแชท **ควรหมุนใหม่ทั้งหมดก่อนขึ้นจริง**

- Discord bot token — Developer Portal -> Bot -> Reset Token
- Discord client secret — OAuth2 -> Reset Secret
- รหัสผ่าน Neon
- `TAVILY_API_KEY`
- `MUSIC_CONTROL_TOKEN`

`SECRET_ENCRYPTION_KEY` **ห้ามหมุน** ถ้าเคยเก็บ API key ของ AI ไว้ใน DB แล้ว
เพราะจะถอดรหัสของเดิมไม่ออก ถ้ายังไม่เคยเก็บ ให้ปล่อย Render สุ่มให้ได้เลย

`.dockerignore` ทั้งสองตัวกัน `.env` ไม่ให้หลุดเข้า image แล้ว (NFR-02)

---

## ปัญหาที่เจอบ่อย

| อาการ | สาเหตุ |
|---|---|
| login ผ่านแต่ทุกหน้า 401 | `API_PROXY_TARGET` ไม่ได้ตั้ง หรือ redirect URI ชี้ไปโดเมน backend |
| `invalid_state` ตอน callback | redirect URI ใน Discord Portal ไม่ตรงกับ env เป๊ะ |
| bot ขึ้นแต่ไม่ตอบคำสั่ง | คำสั่งเป็น global ใช้เวลาแพร่ถึง 1 ชั่วโมงหลังลงทะเบียนครั้งแรก |
| `Sign in to confirm you're not a bot` | YouTube บล็อก IP ของ Render — ดูข้อจำกัดข้อ 1 |
| bot ตายแล้วเกิดใหม่วนไป | อ่าน log ให้ครบ มักเป็น env ที่ขาดแล้ว zod ล้มตอน boot |
| `prisma` หา query engine ไม่เจอ | build cache เก่า — Clear build cache & deploy |
