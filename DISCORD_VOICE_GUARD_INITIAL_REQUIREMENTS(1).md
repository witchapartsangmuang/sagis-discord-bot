# SAGIS-DISCORD-BOT — Initial Requirements

| รายการ | รายละเอียด |
|---|---|
| Document Type | Initial Software Requirements |
| Version | 0.3 Draft — Capability Roadmap |
| Date | 2026-08-10 |
| Status | สำหรับทบทวนและยืนยัน Requirement ก่อนพัฒนา |

## 1. วัตถุประสงค์

พัฒนาระบบสำหรับ Discord ที่ตรวจจับสมาชิกซึ่งเข้า–ออก Voice Channel บ่อยเกินกติกา และระงับสิทธิ์ไม่ให้สมาชิกคนนั้นกลับเข้าห้องเดิมเป็นการชั่วคราว โดยระบบต้องปฏิเสธการเข้าห้องตั้งแต่ต้น ไม่ใช่ปล่อยให้สมาชิกเข้าห้องแล้วจึงเตะออก

ระบบประกอบด้วย Discord Bot/Backend สำหรับบังคับใช้กฎ และ Web Dashboard สำหรับให้ผู้ดูแลตั้งค่า ตรวจสอบสถานะ และจัดการการระงับสิทธิ์

## 2. ขอบเขตระบบเบื้องต้น

### 2.1 อยู่ในขอบเขต

- ตรวจจับเหตุการณ์เข้า ออก และย้าย Voice Channel
- นับจำนวนครั้งที่สมาชิกออกจากแต่ละ Voice Channel ภายในช่วงเวลาที่กำหนด
- ระงับสิทธิ์ `Connect` ของสมาชิกเฉพาะ Voice Channel ที่เกิดเหตุ
- ปลดการระงับอัตโนมัติเมื่อครบเวลา
- เก็บสถานะ Cooldown ให้คงอยู่แม้ Bot รีสตาร์ต
- ให้ผู้ดูแลตั้งค่ากฎแยกตาม Discord Server และ Voice Channel
- แสดงสมาชิกที่กำลังถูกระงับ พร้อมเวลาเริ่มและเวลาสิ้นสุด
- ให้ผู้ดูแลปลดระงับก่อนกำหนดได้
- บันทึก Audit Log ของเหตุการณ์และการดำเนินการสำคัญ
- Login หน้า Dashboard ด้วย Discord OAuth2
- ตรวจสอบสิทธิ์ผู้ดูแลจาก Backend
- เตรียมสถาปัตยกรรมให้เพิ่ม AI Assistant ผ่าน OpenAI API ได้โดยไม่กระทบระบบบังคับใช้กฎหลัก

### 2.2 ยังไม่อยู่ในขอบเขตระยะแรก

- ระบบชำระเงินหรือ Subscription
- Public App Directory
- Mobile Application
- ระบบลงโทษประเภท Ban, Kick หรือ Timeout ทั้ง Server
- การให้ AI สั่ง Lock, Unlock, Kick, Ban หรือแก้ Permission โดยอัตโนมัติ
- การส่งเสียงสนทนาใน Voice Channel ไปถอดเสียงหรือวิเคราะห์
- การรองรับแพลตฟอร์มอื่นนอกจาก Discord

## 3. กฎธุรกิจหลัก

### BR-01 การนับเหตุการณ์

ระบบนับเหตุการณ์เมื่อสมาชิกออกจาก Voice Channel หรือย้ายออกจาก Voice Channel เดิม โดยนับแยกตามชุดข้อมูลต่อไปนี้:

- Discord Server (`guildId`)
- Voice Channel (`channelId`)
- สมาชิก (`userId`)

การปิดเสียง เปิดเสียง หรือเปลี่ยนสถานะกล้องโดยยังอยู่ใน Channel เดิมต้องไม่นับเป็นการออก

### BR-02 เกณฑ์เริ่มระงับ

ค่าเริ่มต้นของระบบ:

- ช่วงเวลาที่ใช้ตรวจสอบ: 10 นาทีล่าสุด
- จำนวนครั้งที่อนุญาตให้ออก: 3 ครั้ง
- เริ่มระงับเมื่อออกครั้งที่ 4 ภายใน 10 นาที
- ระยะเวลาระงับ: 10 นาที

สูตรเงื่อนไข:

```text
recentLeaveCount > allowedLeaveCount
```

ค่าทั้งสามต้องแก้ไขได้จาก Dashboard ในอนาคต โดยค่าเริ่มต้นคือ `10 นาที / 3 ครั้ง / 10 นาที`

### BR-03 วิธีระงับ

เมื่อสมาชิกเข้าเงื่อนไข ระบบต้องตั้ง Permission Override ของสมาชิกใน Voice Channel นั้นเป็น:

```text
Connect = Deny
```

ผลลัพธ์ที่ต้องการคือ สมาชิกไม่สามารถเข้าห้องได้ตั้งแต่ต้น ระบบต้องไม่ใช้วิธีปล่อยให้เข้าห้องแล้วจึง Disconnect หรือ Kick

### BR-04 ขอบเขตการระงับ

- ระงับเฉพาะสมาชิกและ Channel ที่เกิดเหตุ
- สมาชิกยังสามารถใช้ Text Channel และ Voice Channel อื่นได้ เว้นแต่ Channel อื่นมีกฎและเกิดเหตุแยกต่างหาก
- ผู้ดูแลและ Bot สามารถกำหนดเป็นกลุ่มยกเว้นได้
- สมาชิกที่มีสิทธิ์ Discord `Administrator` อาจข้าม Channel Permission Override ได้ จึงต้องแสดงข้อจำกัดนี้แก่ผู้ดูแล

### BR-05 เวลาปลดระงับ

ระบบเริ่มนับ Cooldown 10 นาทีจากเวลาที่สมาชิกออกครั้งล่าสุดซึ่งทำให้เข้าเงื่อนไขระงับ และบันทึก `expiresAt` ลงฐานข้อมูล

เมื่อครบเวลา ระบบต้องคืน Permission ของสมาชิกกลับเป็นสถานะเดิมก่อนถูกระงับ เช่น `ALLOW`, `DENY` หรือ `INHERIT` ไม่ควรตั้ง `Connect = Allow` โดยอัตโนมัติทุกกรณี เพราะอาจทำให้ข้าม Permission เดิมของ Role หรือ Category

### BR-06 การเริ่มนับรอบใหม่

หลังปลดระงับสำเร็จ ประวัติที่หมดอายุจากช่วงเวลาตรวจสอบต้องไม่ถูกนำมาทำให้สมาชิกถูกระงับทันทีในรอบใหม่

## 4. Functional Requirements

### 4.1 Discord Bot และ Voice Tracking

| ID | Requirement | Priority |
|---|---|---:|
| FR-BOT-01 | Bot ต้องเชื่อมต่อ Discord Gateway และรับ `Voice State Update` | Must |
| FR-BOT-02 | ระบบต้องแยกเหตุการณ์ Join, Leave, Move และ State Change | Must |
| FR-BOT-03 | ระบบต้องบันทึกเวลาออกของสมาชิกตาม Server/Channel/User | Must |
| FR-BOT-04 | ระบบต้องค้นหาและนับเหตุการณ์ภายใน Rolling Time Window | Must |
| FR-BOT-05 | เมื่อเกินเกณฑ์ ระบบต้องตั้ง `Connect = Deny` ก่อนการเข้าครั้งถัดไป | Must |
| FR-BOT-06 | ระบบต้องไม่ Disconnect หรือ Kick สมาชิกเพื่อใช้แทนการห้ามเข้า | Must |
| FR-BOT-07 | Bot และบัญชีที่กำหนดยกเว้นต้องไม่ถูกนับหรือระงับ | Must |
| FR-BOT-08 | ระบบต้องรองรับหลาย Discord Server และหลาย Voice Channel | Must |

### 4.2 Cooldown และการคืน Permission

| ID | Requirement | Priority |
|---|---|---:|
| FR-CD-01 | บันทึกเวลาเริ่มและเวลาสิ้นสุด Cooldown ในฐานข้อมูล | Must |
| FR-CD-02 | ปลด Permission Override อัตโนมัติเมื่อครบกำหนด | Must |
| FR-CD-03 | คืนค่า Permission เดิมก่อนถูกระงับอย่างถูกต้อง | Must |
| FR-CD-04 | เมื่อ Bot รีสตาร์ต ต้องตรวจและดำเนินการ Cooldown ที่ยังค้างอยู่ต่อ | Must |
| FR-CD-05 | งานปลดล็อกซ้ำต้องไม่ทำให้ข้อมูลหรือ Permission เสียหาย (idempotent) | Must |
| FR-CD-06 | หากปลดล็อกไม่สำเร็จ ต้องบันทึกข้อผิดพลาดและลองใหม่ตามนโยบาย | Should |

### 4.3 Web Dashboard

| ID | Requirement | Priority |
|---|---|---:|
| FR-WEB-01 | ผู้ใช้ Login ด้วย Discord OAuth2 | Must |
| FR-WEB-02 | แสดงเฉพาะ Server ที่ผู้ใช้มีสิทธิ์บริหารและ Bot ถูกติดตั้ง | Must |
| FR-WEB-03 | แสดงรายการ Voice Channel และสถานะเปิด/ปิดกฎ | Must |
| FR-WEB-04 | ตั้งค่า Time Window, Allowed Leave Count และ Cooldown ได้ | Must |
| FR-WEB-05 | แสดงสมาชิกที่ถูกระงับและเวลาคงเหลือ | Must |
| FR-WEB-06 | ผู้ดูแลปลดระงับก่อนกำหนดได้ | Must |
| FR-WEB-07 | แสดง Audit Log พร้อมตัวกรองพื้นฐาน | Should |
| FR-WEB-08 | แสดงคำเตือนเมื่อ Bot ไม่มี Permission ที่จำเป็น | Should |

### 4.4 Authorization และ Audit

| ID | Requirement | Priority |
|---|---|---:|
| FR-AUTH-01 | Backend ต้องตรวจสิทธิ์ `Manage Guild` หรือ `Administrator` จาก Discord ทุกครั้งที่ทำรายการสำคัญ | Must |
| FR-AUTH-02 | ห้ามเชื่อ `guildId`, Role หรือ Permission ที่ Frontend ส่งมาโดยไม่ตรวจซ้ำ | Must |
| FR-AUD-01 | บันทึกเหตุการณ์ Lock, Auto Unlock, Manual Unlock, Rule Change และ Error | Must |
| FR-AUD-02 | Audit Log ต้องระบุผู้กระทำ เวลา Server Channel สมาชิก และผลลัพธ์ | Must |

### 4.5 AI Assistant ผ่าน OpenAI API

AI เป็นส่วนเสริมที่เปิดหรือปิดได้ และต้องไม่เป็น Dependency ของ Bot, Rule Engine, Cooldown หรือ Permission Restoration

| ID | Requirement | Priority |
|---|---|---:|
| FR-AI-01 | Backend ต้องเป็นผู้เรียก OpenAI API; Frontend และ Discord Client ต้องไม่เห็น API Key | Must |
| FR-AI-02 | ใช้ OpenAI Responses API ผ่าน Official Node.js SDK สำหรับ AI Feature ใหม่ | Must |
| FR-AI-03 | AI ต้องวิเคราะห์เฉพาะข้อมูลที่ผู้ใช้มีสิทธิ์เข้าถึงใน Discord Server นั้น | Must |
| FR-AI-04 | AI ต้องไม่เป็นผู้ตัดสินหรือดำเนินการ Lock, Unlock, Kick, Ban หรือแก้ Permission โดยอัตโนมัติ | Must |
| FR-AI-05 | การบังคับใช้กฎต้องมาจาก Deterministic Rule Engine เท่านั้น แม้ OpenAI API ล่มหรือหมดโควตา | Must |
| FR-AI-06 | รองรับการสรุป Audit Log และสถิติการเข้า–ออกตามช่วงเวลาที่ผู้ดูแลเลือก | Should |
| FR-AI-07 | รองรับการอธิบายเหตุผลที่สมาชิกถูกระงับ โดยอ้างอิง Event ID และ Rule Version จริง | Should |
| FR-AI-08 | รองรับการค้นหาหรือถามข้อมูลด้วยภาษาธรรมชาติ เช่น “วันนี้ห้องใดมีเหตุการณ์ผิดปกติมากที่สุด” | Should |
| FR-AI-09 | รองรับการเสนอ Rule Configuration แต่ผู้ดูแลต้องตรวจและกดยืนยันก่อนบันทึก | Should |
| FR-AI-10 | AI Response ที่นำไปใช้กับ UI หรือ Workflow ต้องคืนค่าแบบ Structured Output ตาม Schema ที่ Backend ตรวจสอบได้ | Must |
| FR-AI-11 | หากคำตอบไม่มีหลักฐานเพียงพอ AI ต้องระบุว่าไม่ทราบ ห้ามสร้าง Event, User, Channel หรือสาเหตุขึ้นเอง | Must |
| FR-AI-12 | ระบบต้องบันทึก AI Request Metadata, Prompt Version, Model, Latency, Token Usage, ผลลัพธ์ และ Error โดยไม่บันทึก Secret | Must |
| FR-AI-13 | ผู้ดูแลต้องสามารถส่ง Feedback ว่าคำตอบมีประโยชน์หรือไม่ถูกต้องได้ | Could |
| FR-AI-14 | ต้องมี Feature Flag ปิด AI ได้ทั้งระดับระบบและระดับ Discord Server | Must |

#### กรณีใช้งาน AI ที่อนุญาตในระยะแรก

1. **Incident explanation** — อธิบาย Timeline ว่าถูกบล็อกเพราะเหตุการณ์ใด โดยใช้ข้อมูลจริงจากฐานข้อมูล
2. **Daily/weekly summary** — สรุปจำนวน Leave, Lock, Unlock, Error และ Channel ที่ควรตรวจสอบ
3. **Anomaly insight** — ชี้รูปแบบที่น่าสนใจเพื่อให้ผู้ดูแลตรวจต่อ แต่ไม่กล่าวหาว่าสมาชิกมีเจตนาร้าย
4. **Rule recommendation** — เสนอค่า Time Window, Allowed Leave Count หรือ Cooldown พร้อมเหตุผล โดยไม่แก้ค่าจริงเอง
5. **Admin assistant** — ตอบคำถามเกี่ยวกับสถานะระบบ คู่มือ และข้อมูลที่ผู้ใช้มีสิทธิ์เห็น

#### ข้อห้ามของ AI

- ห้าม AI สร้างหรือเปลี่ยนบทลงโทษโดยไม่มีการยืนยันจากผู้ดูแล
- ห้ามใช้ AI แทนเงื่อนไข `recentLeaveCount > allowedLeaveCount`
- ห้ามให้ AI เข้าถึงข้อมูลข้าม Server หรือข้ามสิทธิ์ของผู้ใช้
- ห้ามส่ง Bot Token, OAuth Secret, OpenAI API Key, Session Token หรือ Environment Variables เข้า Prompt
- ห้ามส่งข้อความหรือข้อมูลส่วนบุคคลที่ไม่จำเป็นต่อคำถาม
- ห้ามแสดง Chain-of-Thought; ให้แสดงเฉพาะคำอธิบายสั้น หลักฐาน และข้อจำกัดของคำตอบ

## 5. หน้าจอขั้นต่ำ

1. Login with Discord
2. Server List
3. Server Overview
4. Voice Channel Rules
5. Active Cooldowns / Blocked Members
6. Audit Logs
7. AI Assistant / Ask Your Server (เปิดเมื่อเปิด Feature Flag)
8. AI Insights & Usage สำหรับผู้ดูแล

## 6. ข้อมูลหลักเบื้องต้น

### VoiceRule

```ts
type VoiceRule = {
    id: string;
    guildId: string;
    channelId: string;
    windowSeconds: number;             // default 600
    allowedLeaveCount: number;     // default 3
    cooldownSeconds: number;         // default 600
    countChannelMoves: boolean;
    enabled: boolean;
};
```

### VoiceLeaveEvent

```ts
type VoiceLeaveEvent = {
    id: string;
    guildId: string;
    channelId: string;
    userId: string;
    leftAt: Date;
};
```

### VoiceCooldown

```ts
type VoiceCooldown = {
    id: string;
    guildId: string;
    channelId: string;
    userId: string;
    lockedAt: Date;
    expiresAt: Date;
    status: "ACTIVE" | "EXPIRED" | "MANUALLY_RELEASED" | "FAILED";
    originalConnectState: "ALLOW" | "DENY" | "INHERIT";
};
```

### AuditLog

```ts
type AuditLog = {
    id: string;
    guildId: string;
    channelId?: string;
    targetUserId?: string;
    actorUserId?: string;
    action: string;
    result: "SUCCESS" | "FAILED";
    detail?: string;
    createdAt: Date;
};
```

### AIRequestLog

```ts
type AIRequestLog = {
    id: string;
    guildId: string;
    requestedByUserId: string;
    feature: "EXPLAIN_LOCK" | "SUMMARIZE" | "ASK_DATA" | "RECOMMEND_RULE";
    promptVersion: string;
    model: string;
    status: "SUCCESS" | "FAILED" | "BLOCKED";
    inputTokenCount?: number;
    outputTokenCount?: number;
    latencyMs?: number;
    sourceRecordIds: string[];
    errorCode?: string;
    createdAt: Date;
};
```

ไม่ควรเก็บ Prompt/Response ฉบับเต็มโดยค่าเริ่มต้น หากต้องเก็บเพื่อ Debug ต้องมี Retention, Redaction และสิทธิ์เข้าถึงแยกต่างหาก

## 7. Technology และ Project Constraints

### Technology ที่เลือกเบื้องต้น

| ส่วน | Technology |
|---|---|
| Backend/API | Node.js + TypeScript |
| Discord Bot | Node.js + TypeScript + discord.js |
| Frontend | Next.js + TypeScript |
| Database | PostgreSQL |
| ORM | Prisma |
| Authentication | Discord OAuth2 |
| Background jobs | Redis + BullMQ หรือกลไก Persistent Job ที่เทียบเท่า |
| AI | OpenAI API + Official OpenAI Node.js SDK |

### ข้อกำหนดโครงสร้างโปรเจกต์

- แยก `backend/` และ `frontend/`
- Bot และ API อยู่ใน Backend เดียวกัน แต่มี Entry Point แยกกัน
- ใช้ npm แยกในแต่ละโปรเจกต์
- ไม่ใช้ `packages/contracts/`
- ไม่ใช้ `packages/ui/`
- ไม่ใช้ `infrastructure/`
- ไม่ใช้ `pnpm-workspace.yaml`
- Type ของ Frontend และ Backend แยกกัน โดยให้ Backend เป็นเจ้าของ API Contract
- สามารถสร้าง Type ฝั่ง Frontend จาก OpenAPI ในอนาคตเพื่อลดความคลาดเคลื่อน

โครงสร้างระดับสูง:

```text
discord-voice-guard/
├─ backend/
│    ├─ src/
│    │    ├─ api/
│    │    ├─ bot/
│    │    ├─ modules/
│    │    ├─ jobs/
│    │    ├─ ai/
│    │    │    ├─ openai-client.ts
│    │    │    ├─ prompts/
│    │    │    ├─ schemas/
│    │    │    ├─ services/
│    │    │    └─ safety/
│    │    ├─ database/
│    │    ├─ shared/
│    │    ├─ server.ts
│    │    └─ bot.ts
│    └─ package.json
├─ frontend/
│    ├─ src/
│    │    ├─ app/
│    │    ├─ components/
│    │    ├─ features/
│    │    ├─ services/
│    │    └─ types/
│    └─ package.json
└─ README.md
```

## 8. Database และ Prisma Constraints

- ควรใช้ Foreign Key Constraint สำหรับฐานข้อมูลใหม่ หากไม่มีเหตุผลที่ต้องหลีกเลี่ยง
- หากฐานข้อมูลไม่สามารถสร้าง Foreign Key ได้ สามารถใช้ Prisma `relationMode = "prisma"` และประกาศ `@relation` เพื่อ Query Relation ได้
- เมื่อใช้ `relationMode = "prisma"` ต้องสร้าง Index ของ Relation Field เอง
- ระบบต้องจัดการ Orphan Data เพราะฐานข้อมูลจะไม่บังคับ Referential Integrity
- หากไม่มี Relation ใน Prisma Schema ต้อง Query แยกแล้วรวมใน Service หรือใช้ Parameterized `$queryRaw`
- Query ที่นับ Leave Event ควรมี Composite Index อย่างน้อยที่ `(guildId, channelId, userId, leftAt)`

## 9. Discord Permissions และ Intents

Bot ต้องมี Permission และการตั้งค่าที่เพียงพอสำหรับ:

- View Channel
- แก้ไข Channel Permission Override (`Manage Roles` ตามข้อกำหนด Discord)
- Guild Voice States Intent

ระบบต้องตรวจสอบ Permission ก่อนเปิดใช้กฎกับ Channel และแจ้งผู้ดูแลหาก Bot ไม่สามารถตั้งหรือลบ Permission Override ได้

## 10. Non-Functional Requirements

| ID | Requirement |
|---|---|
| NFR-01 | Bot ต้องทำงานเป็น Long-running Process ไม่ใช่ Serverless Function ที่ไม่รองรับ Discord Gateway |
| NFR-02 | Token, OAuth Secret และ Database URL ต้องเก็บใน Environment Variables และห้าม Commit ลง Git |
| NFR-03 | การ Lock/Unlock ต้องรองรับการ Retry และไม่ทำงานซ้ำอย่างเป็นอันตราย |
| NFR-04 | เวลาในฐานข้อมูลควรเก็บเป็น UTC และแปลงตาม Timezone ที่หน้าเว็บ |
| NFR-05 | API ต้อง Validate Input และป้องกันผู้ใช้เข้าถึง Server ที่ไม่มีสิทธิ์ |
| NFR-06 | ระบบต้องมี Structured Logging สำหรับติดตามปัญหา |
| NFR-07 | การค้นหาเหตุการณ์ย้อนหลังต้องมี Index และรองรับปริมาณข้อมูลที่เพิ่มขึ้น |
| NFR-AI-01 | OpenAI API Key ต้องอยู่ใน Backend Environment Variable หรือ Secret Manager เท่านั้น |
| NFR-AI-02 | ต้องกำหนด Timeout, Retry แบบ Exponential Backoff และจัดการ Rate Limit โดยไม่ Retry ไม่สิ้นสุด |
| NFR-AI-03 | ต้องมี Daily/Monthly Budget, Request Limit ต่อผู้ใช้/Server และ Maximum Output Tokens |
| NFR-AI-04 | ต้อง Cache เฉพาะคำตอบที่ปลอดภัยและมี Scope ตรงกัน โดย Key ต้องรวม `guildId` และสิทธิ์ที่เกี่ยวข้อง |
| NFR-AI-05 | AI Failure ต้องแสดงข้อความที่เข้าใจง่าย และห้ามกระทบ Bot หรือ Rule Engine |
| NFR-AI-06 | Model Name ต้องตั้งค่าจาก Backend Configuration โดยไม่ Hardcode ไว้ใน Frontend |
| NFR-AI-07 | Prompt Template และ Output Schema ต้องมี Version เพื่อให้ Audit และ Regression Test ได้ |
| NFR-AI-08 | ก่อนส่งข้อมูลต้องทำ Data Minimization และ Redaction ตามนโยบายความเป็นส่วนตัว |
| NFR-AI-09 | ต้องทดสอบ Prompt Injection, Cross-guild Data Leakage, Hallucination และ Malformed Structured Output |

## 11. AI Architecture และ Data Flow

```mermaid
flowchart TD
        UI["Next.js Dashboard"] --> API["Backend API"]
        API --> AUTH["Authorization + Guild Scope"]
        AUTH --> DATA["Query trusted data"]
        DATA --> SAFE["Redaction + Prompt Builder"]
        SAFE --> OAI["OpenAI Responses API"]
        OAI --> VALIDATE["Schema Validation"]
        VALIDATE --> UI
        VALIDATE --> LOG["AI Audit + Usage Log"]
```

หลักการสำคัญ:

- Backend ต้อง Query ข้อมูลที่เชื่อถือได้ก่อน แล้วส่งเฉพาะข้อมูลที่จำเป็นให้โมเดล
- Model ไม่ควรได้รับ Database Credential หรือสิทธิ์ Query ฐานข้อมูลโดยตรง
- หากภายหลังใช้ Tool/Function Calling ทุก Tool ต้องตรวจ Authorization ซ้ำและเริ่มเป็น Read-only
- ข้อมูลจากผู้ใช้และ Discord ต้องถือเป็น Untrusted Input และห้ามนำไปต่อ System Instruction โดยไม่มีการแยกขอบเขต
- ผลลัพธ์แบบ JSON ต้องผ่าน Schema Validation ก่อนส่งให้ UI หรือใช้ใน Workflow
- การ Apply Rule Recommendation ต้องเป็นคำสั่ง API คนละรายการและต้องมี Explicit Human Confirmation

### AI API Endpoint เบื้องต้น

```text
POST /api/guilds/:guildId/ai/explain-lock
POST /api/guilds/:guildId/ai/summarize
POST /api/guilds/:guildId/ai/ask
POST /api/guilds/:guildId/ai/recommend-rule
GET    /api/guilds/:guildId/ai/usage
POST /api/guilds/:guildId/ai/feedback
```

ทุก Endpoint ต้องตรวจ Session, Discord Permission, Guild Scope, Feature Flag, Rate Limit และ Input Schema ก่อนเรียก OpenAI API

### Privacy และ Retention

- ต้องแจ้งผู้ดูแลอย่างชัดเจนว่าฟีเจอร์ใดส่งข้อมูลไปยัง OpenAI API
- ค่าเริ่มต้นให้ส่งเฉพาะ Metadata เช่น Event time, Channel ID/label ที่จำเป็น, Count, Rule และ Status
- ควรใช้ Internal/Hashed Identifier แทน Username หรือข้อมูลระบุตัวบุคคลเมื่อไม่จำเป็น
- ต้องกำหนด Retention ของ AI Audit Log และ Feedback แยกจาก Voice Event
- ต้องทบทวน OpenAI Data Controls และนโยบายองค์กรก่อนเปิด Production
- ต้องมีวิธีลบข้อมูล AI Log ตาม Retention Policy หรือคำขอที่ได้รับอนุมัติ

## 12. Acceptance Criteria ระดับระบบ

### AC-01 บล็อกก่อนเข้าห้อง

กำหนดกฎ `10 นาที / อนุญาต 3 ครั้ง / Cooldown 10 นาที` เมื่อสมาชิกออกครั้งที่ 4 ภายใน 10 นาที ระบบต้องตั้ง `Connect = Deny` และการกดเข้าครั้งถัดไปต้องถูก Discord ปฏิเสธ โดยสมาชิกต้องไม่เข้าห้องได้แม้ชั่วขณะ

### AC-02 ไม่บล็อกก่อนถึงเกณฑ์

เมื่อสมาชิกออกไม่เกิน 3 ครั้งภายใน 10 นาที ระบบต้องไม่แก้ Permission Override ของสมาชิก

### AC-03 แยก Channel

การออกจาก Channel A ต้องไม่ถูกรวมกับประวัติของ Channel B เว้นแต่ Requirement รุ่นต่อไปกำหนดกฎระดับ Server

### AC-04 ปลดอัตโนมัติ

เมื่อครบ `expiresAt` ระบบต้องคืน Permission เดิม และสมาชิกสามารถเข้าได้หาก Permission เดิมอนุญาต

### AC-05 รอดจากการ Restart

หาก Bot รีสตาร์ตระหว่าง Cooldown หลังกลับมาทำงานระบบต้องอ่านสถานะจากฐานข้อมูลและปลดระงับเมื่อครบกำหนด

### AC-06 Manual Unlock

ผู้ดูแลที่มีสิทธิ์ต้องสามารถปลดระงับจาก Dashboard และระบบต้องบันทึกผู้กระทำใน Audit Log

### AC-07 ไม่คืนสิทธิ์เกินเดิม

ถ้าก่อน Lock สมาชิกมีสถานะ `INHERIT` เมื่อ Unlock ต้องกลับเป็น `INHERIT` ไม่ใช่ `ALLOW`

### AC-AI-01 AI ไม่กระทบระบบหลัก

เมื่อ OpenAI API Timeout, Rate Limited หรือคืน Error ระบบนับเหตุการณ์ Lock และ Unlock ต้องยังทำงานครบถ้วน และหน้าเว็บต้องแจ้งว่า AI ใช้งานไม่ได้ชั่วคราว

### AC-AI-02 อธิบายจากหลักฐานจริง

คำสั่ง Explain Lock ต้องแสดง Rule Version, Leave Event ที่เกี่ยวข้อง และเวลาที่เกิดจากข้อมูลจริง หากหา Record ไม่พบต้องตอบว่าไม่มีหลักฐานเพียงพอ

### AC-AI-03 ไม่แก้กฎโดยอัตโนมัติ

เมื่อ AI แนะนำค่า Rule ใหม่ ค่าในฐานข้อมูลต้องไม่เปลี่ยนจนกว่าผู้ดูแลที่มีสิทธิ์จะกดยืนยันผ่าน API สำหรับ Rule Update

### AC-AI-04 ป้องกันข้อมูลข้าม Server

ผู้ดูแล Server A ต้องไม่สามารถใช้ Prompt, URL Parameter หรือ Tool Call เพื่อให้ AI เปิดเผยข้อมูลของ Server B

### AC-AI-05 Structured Output

หาก AI คืนข้อมูลไม่ตรง Schema ระบบต้อง Reject ผลลัพธ์ บันทึก Error และห้ามนำข้อมูลนั้นไปแสดงเป็นข้อมูลยืนยันหรือใช้ใน Workflow

### AC-AI-06 Secret isolation

OpenAI API Key ต้องไม่ปรากฏใน Browser Bundle, Network Response, Client Log, Audit Log หรือ Prompt

## 13. ประเด็นที่ต้องตัดสินใจก่อนพัฒนา

| Decision ID | คำถาม | ค่าแนะนำเบื้องต้น | สถานะ |
|---|---|---|---|
| DEC-01 | การย้ายจาก Channel A ไป B ให้นับเป็นการออกจาก A หรือไม่ | นับเป็น Leave ของ A | Pending confirmation |
| DEC-02 | กฎตั้งระดับ Channel เท่านั้น หรือมี Default ระดับ Server | มี Server Default และ Channel Override ในระยะถัดไป | Pending |
| DEC-03 | Role ใดได้รับการยกเว้น | Bot + รายการ Exempt Roles ที่ผู้ดูแลเลือก | Pending |
| DEC-04 | แจ้งสมาชิกที่ถูกระงับทางใด | DM หากส่งได้ และแสดงข้อความเวลาเข้าได้อีกครั้ง | Pending |
| DEC-05 | เก็บ Voice Leave Event นานเท่าใด | 30–90 วัน แล้วลบตาม Retention Policy | Pending |
| DEC-06 | ใช้ Redis/BullMQ ตั้งแต่ MVP หรือใช้ DB Scheduler ก่อน | Redis/BullMQ หาก Deploy รองรับ | Pending |
| DEC-07 | เมื่อ Bot แก้ Permission ไม่สำเร็จ ต้องแจ้งใครและ Retry กี่ครั้ง | Retry แบบ Backoff และแจ้งใน Dashboard | Pending |
| DEC-AI-01 | AI Feature แรกที่ต้องพัฒนา | Explain Lock + Daily Summary | Pending |
| DEC-AI-02 | ผู้ใช้ Role ใดใช้ AI ได้ | Server Admin/Moderator ที่ได้รับสิทธิ์ | Pending |
| DEC-AI-03 | ข้อมูลใดอนุญาตให้ส่ง OpenAI API | Event/Rule/Audit Metadata ที่ผ่าน Redaction | Pending |
| DEC-AI-04 | เก็บ Prompt และ Response เต็มหรือไม่ | ไม่เก็บโดยค่าเริ่มต้น | Pending |
| DEC-AI-05 | กำหนดงบ AI ต่อเดือนและ Limit ต่อ Server เท่าใด | กำหนดก่อน Production | Pending |
| DEC-AI-06 | Model หลักและ Model สำรอง | เลือกจาก Cost/Latency/Quality Test ก่อนพัฒนา | Pending |
| DEC-AI-07 | ต้องเปิด Moderation กับ Input/Output ใด | เปิดกับข้อความ Free-text จากผู้ใช้และ Output ที่แสดงสู่ผู้ใช้ | Pending |

## 14. ลำดับการพัฒนาความสามารถของ Bot

หลักการจัดลำดับคือทำให้ระบบ Voice Guard หลักถูกต้องและกู้คืนสถานะได้ก่อน จากนั้นจึงเพิ่มเครื่องมือสำหรับผู้ดูแล ความสะดวกของสมาชิก ความสามารถบริหาร Voice Channel และ AI ตามลำดับ โดย Phase ถัดไปเริ่มได้เมื่อ Gate ของ Phase ก่อนหน้าผ่านแล้ว

### Phase 0 — Requirement และ Discord Sandbox

**เป้าหมาย:** ล็อกกติกาและเตรียมพื้นที่ทดสอบที่ไม่กระทบ Server จริง

1. ยืนยัน Decision `DEC-01` ถึง `DEC-07`
2. สร้าง Discord Development Server และ Voice Channel สำหรับทดสอบ
3. แยก Development Bot Token ออกจาก Production Bot Token
4. กำหนด Role สำหรับ Admin, Moderator, Member, Exempt Member และ Bot
5. ยืนยัน Permission และ Intent ที่ Bot ต้องใช้
6. กำหนด Retention, Notification Channel และรูปแบบ Audit Log ขั้นต่ำ

**Gate ก่อนเริ่ม Phase 1:**

- Decision หลักไม่มีข้อที่ทำให้ผู้พัฒนาต้องเดากติกา
- Bot เชื่อมต่อ Development Server และรับ Voice State Update ได้
- ไม่มี Secret อยู่ใน Source Code หรือ Git

### Phase 1 — Core Voice Guard MVP

**เป้าหมาย:** ตรวจจับและห้ามเข้าห้องได้ถูกต้องโดยไม่พึ่ง Dashboard หรือ AI

ลำดับการพัฒนา:

1. แยกเหตุการณ์ Join, Leave, Move และ State Change
2. นับ Leave Event แบบ Sliding Window แยกตาม `guildId + channelId + userId`
3. เพิ่ม Exempt Bot, Exempt User และ Exempt Role
4. ใช้ Deterministic Rule Engine ตรวจเงื่อนไข `recentLeaveCount > allowedLeaveCount`
5. เก็บ Permission เดิมเป็น `ALLOW`, `DENY` หรือ `INHERIT`
6. ตั้ง `Connect = Deny` เมื่อออกเกินเกณฑ์
7. ปลดอัตโนมัติและคืน Permission เดิมเมื่อครบ Cooldown
8. บันทึก Lock, Unlock และ Error ลง Audit Log

**Gate ก่อนเริ่ม Phase 2:**

- ผ่าน `AC-01` ถึง `AC-04` และ `AC-07`
- ออกครั้งที่ 1–3 ไม่ถูกบล็อก และครั้งที่ 4 ถูกบล็อกตามกฎเริ่มต้น
- ผู้ใช้และ Channel อื่นไม่ได้รับผลกระทบ
- ระบบไม่ใช้ Kick หรือ Disconnect แทนการตั้ง Permission

### Phase 2 — Reliability, Recovery และความยุติธรรม

**เป้าหมาย:** ป้องกันสถานะหาย ลด False Positive และทำให้ระบบปลอดภัยเมื่อเกิดความผิดพลาด

ลำดับการพัฒนา:

1. เก็บ Cooldown และ `expiresAt` ใน PostgreSQL
2. เพิ่ม Persistent Background Job สำหรับ Auto Unlock
3. เพิ่ม Reconciliation เมื่อ Bot เริ่มต้นใหม่
4. ทำ Lock/Unlock ให้ Idempotent และมี Retry แบบจำกัด
5. ป้องกัน Duplicate Voice Event
6. เพิ่ม Grace Period และ Network Reconnect Tolerance
7. แยกเหตุการณ์ที่ Moderator หรือ Bot เป็นผู้ย้ายสมาชิก
8. เพิ่ม Progressive Warning ก่อนถึงเกณฑ์
9. เพิ่ม Monitoring เมื่อ Bot ขาด Permission, Gateway หลุด หรือ Unlock ล้มเหลว

**Gate ก่อนเริ่ม Phase 3:**

- ผ่าน `AC-05`
- Restart Bot ระหว่าง Cooldown แล้วสถานะไม่หาย
- Job ทำซ้ำแล้วไม่ทำให้ Permission ผิดเพี้ยน
- เหตุการณ์ซ้ำหรือการเชื่อมต่อใหม่ตาม Grace Period ไม่ทำให้ถูกลงโทษผิด
- Lock/Unlock ที่ล้มเหลวมี Error, Retry และ Audit Evidence

### Phase 3 — Backend API และ Admin Dashboard

**เป้าหมาย:** ให้ผู้ดูแลตั้งค่า ตรวจสอบ และแก้สถานการณ์ได้โดยไม่ต้องใช้คำสั่งทางเทคนิค

ลำดับการพัฒนา:

1. Discord OAuth2 Login และ Session Management
2. Server List และตรวจสิทธิ์จาก Backend
3. Voice Channel List และ Bot Permission Health
4. Rule Configuration แยกตาม Channel
5. Exempt Role/User Management
6. Active Cooldowns และเวลาคงเหลือ
7. Manual Unlock พร้อมเหตุผล
8. Audit Log พร้อมตัวกรอง
9. Rule Change History และ Configuration Export
10. Dashboard Statistics ขั้นพื้นฐาน

**Gate ก่อนเริ่ม Phase 4:**

- ผ่าน `AC-06`
- ผู้ดูแลเห็นและแก้ไขได้เฉพาะ Server ที่ตนมีสิทธิ์
- Frontend ปลอม `guildId`, Role หรือ Permission เพื่อข้ามสิทธิ์ไม่ได้
- เปลี่ยน Rule แล้ว Bot ใช้ค่าใหม่ได้ และ Refresh หน้าแล้วข้อมูลไม่หาย
- Manual Unlock คืน Permission เดิมและสร้าง Audit Log ครบถ้วน

### Phase 4 — Member Experience และ Voice Operations

**เป้าหมาย:** ลดความสับสนของสมาชิกและเพิ่มความสามารถบริหาร Voice Channel

พัฒนาเป็นชุดย่อยตามลำดับต่อไปนี้:

#### Phase 4A — Member Self-service

1. `/status` ดูจำนวนครั้งและ Cooldown ของตนเอง
2. `/voice-rules` ดูกฎของ Channel
3. `/my-voice-history` ดูประวัติของตนเองเท่านั้น
4. `/appeal` ยื่นคำร้องพร้อมเหตุผล
5. DM หรือ Notification เมื่อเตือน, Lock และ Unlock

#### Phase 4B — Moderator Operations

1. `/voice-status` ตรวจสถานะสมาชิก
2. `/voice-unlock` ปลดพร้อมเหตุผลและ Audit Log
3. ระบบ Appeal Review สำหรับ Moderator
4. Scheduled Rules ตามวันและเวลา
5. Progressive Cooldown เช่น 5, 10 และ 30 นาที โดยมีเพดานและ Reset Policy

#### Phase 4C — Voice Channel Management

1. Temporary Voice Channel
2. Queue หรือ Waiting Room
3. AFK Handling และ Auto Move ตามกฎที่ผู้ดูแลกำหนด
4. Voice Session Tracking โดยไม่บันทึกเสียงสนทนา
5. รายงานรายวัน รายสัปดาห์ และ Export CSV

**Gate ก่อนเริ่ม Phase 5:**

- สมาชิกเห็นเฉพาะข้อมูลของตนเอง
- คำสั่ง Moderator ทุกคำสั่งตรวจสิทธิ์และมี Audit Log
- Appeal ไม่ปลดล็อกอัตโนมัติโดยไม่มีผู้ดูแลอนุมัติ
- Temporary Room และ Queue ไม่กระทบ Core Voice Guard
- ระบบแจ้งชัดเจนว่าเก็บข้อมูลอะไรและเก็บนานเท่าใด

### Phase 5 — AI Foundation แบบ Read-only

**เป้าหมาย:** เพิ่ม AI ที่ช่วยอธิบายและสรุปข้อมูล โดยไม่มีอำนาจเปลี่ยนกฎหรือลงโทษสมาชิก

ลำดับการพัฒนา:

1. ยืนยัน Decision `DEC-AI-01` ถึง `DEC-AI-07`
2. เพิ่ม Backend AI Module, Secret Management และ Feature Flag
3. เพิ่ม Authorization และ Guild Scope ก่อนเรียก AI ทุกครั้ง
4. เพิ่ม Data Minimization, Redaction และ Retention
5. เพิ่ม Structured Output และ Schema Validation
6. เพิ่ม AI Request Log, Prompt/Schema Version, Rate Limit และ Budget Limit
7. ทำ Explain Lock จาก Event ID และ Rule Version จริง
8. ทำ Daily/Weekly Summary แบบ Read-only
9. เพิ่ม Feedback สำหรับคำตอบ AI

**Gate ก่อนเริ่ม Phase 6:**

- ผ่าน `AC-AI-01` ถึง `AC-AI-06`
- OpenAI API ล่มแล้ว Core Bot, Lock และ Unlock ยังทำงานปกติ
- AI เปิดเผยข้อมูลข้าม Server ไม่ได้
- ผลลัพธ์ผิด Schema ถูก Reject
- AI ไม่มี Bot Token และไม่มี Tool สำหรับ Lock, Unlock, Kick หรือ Ban

### Phase 6 — AI Assistant และ Analytics ขั้นสูง

**เป้าหมาย:** ช่วยผู้ดูแลค้นหา วิเคราะห์ และตัดสินใจจากข้อมูลจริง

ลำดับการพัฒนา:

1. ถามข้อมูล Server ด้วยภาษาธรรมชาติแบบ Read-only
2. Anomaly Insight เพื่อชี้เหตุการณ์ที่ควรตรวจต่อโดยไม่กล่าวหาสมาชิก
3. Appeal Summary และการจัดหมวดคำร้องเพื่อให้ Moderator พิจารณา
4. Rule Recommendation พร้อมเหตุผลและหลักฐาน
5. Human Confirmation ผ่าน API แยกก่อน Apply Rule
6. AI Message Assistant สำหรับร่างข้อความเตือนและคำตอบ Appeal
7. Evaluation Dataset, Accuracy Review, Cost Review และ Prompt Regression Test

**Gate ก่อนพิจารณา Phase 7:**

- คำตอบอ้างอิง Source Record ได้และระบุเมื่อหลักฐานไม่เพียงพอ
- Recommendation ไม่เปลี่ยน Rule จนกว่าผู้ดูแลกดยืนยัน
- Prompt Injection ไม่ทำให้ AI ข้าม Guild Scope หรือ Authorization
- Accuracy, Cost และประโยชน์จริงผ่านเกณฑ์ที่เจ้าของระบบอนุมัติ

### Phase 7 — Multi-server Commercial Platform (ทางเลือกในอนาคต)

Phase นี้ไม่ใช่ส่วนของ MVP และเริ่มเมื่อระบบสำหรับ Server แรกมีความเสถียรแล้ว:

1. Multi-server Management และ Onboarding Wizard
2. Team Admin และสิทธิ์แยกตามหน้าที่
3. Free/Pro Plan และ Usage Limit
4. Subscription, Billing และ Invoice
5. Custom Branding และ Notification Template
6. Webhook และ External API
7. Configuration Version History และ Import/Export
8. Data Deletion เมื่อ Server ถอน Bot

### สรุปลำดับความสำคัญ

| ลำดับ | Phase | ผลลัพธ์หลัก | ระดับความสำคัญ |
|---:|---|---|---|
| 0 | Requirement + Sandbox | กติกาชัดและมีพื้นที่ทดสอบ | ต้องทำก่อน |
| 1 | Core Voice Guard MVP | ตรวจจับ บล็อก และปลดได้ | สูงสุด |
| 2 | Reliability + Recovery | Restart แล้วสถานะไม่หาย ลด False Positive | สูงสุด |
| 3 | API + Dashboard | ผู้ดูแลตั้งค่าและจัดการได้ | สูง |
| 4 | Member + Voice Operations | Self-service, Appeal, Queue, Temporary Room | กลาง |
| 5 | AI Foundation | Explain และ Summary แบบ Read-only | หลัง Core เสถียร |
| 6 | AI Assistant | Query, Insight และ Recommendation | หลัง AI Foundation ผ่าน |
| 7 | Commercial Platform | รองรับหลาย Server และ Subscription | ทางเลือกอนาคต |

## 15. ขั้นตอนถัดไป

1. ยืนยัน Decision ที่ยัง Pending
2. สรุป User Roles และหน้าจอ MVP
3. ออกแบบ Database Schema และ API Contract
4. กำหนด Error Handling และ Permission Restoration Algorithm
5. จัดทำ Test Cases สำหรับ Bot, API และ Dashboard
6. ยืนยัน `DEC-AI-01` ถึง `DEC-AI-07`
7. กำหนด AI Evaluation Cases และ Cost Budget
8. จึงเริ่มสร้าง Project Skeleton และพัฒนา Core MVP ก่อน AI

## 16. เอกสารอ้างอิง OpenAI

- [Migrate to the Responses API](https://developers.openai.com/api/docs/guides/migrate-to-responses)
- [Safety best practices](https://developers.openai.com/api/docs/guides/safety-best-practices)
- [Moderation](https://developers.openai.com/api/docs/guides/moderation)
- [Data controls in the OpenAI platform](https://developers.openai.com/api/docs/guides/your-data)
- [Rate limits](https://developers.openai.com/api/docs/guides/rate-limits)

---

เอกสารนี้เป็น Requirement เบื้องต้นสำหรับตกลงขอบเขต ยังไม่ถือเป็น Final Specification จนกว่าจะยืนยัน Decision และ Acceptance Criteria ร่วมกันครบถ้วน
