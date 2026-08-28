import { z } from 'zod';

/**
 * ไม่มี `dotenv` โดยเจตนา — backend รันด้วย Bun ซึ่งโหลด `.env` จาก cwd
 * ให้เองก่อน module แรกจะถูก evaluate (ครอบคลุม `bunx prisma` ด้วย)
 *
 * แปลว่าต้องรัน script จากโฟลเดอร์ `backend/` เสมอ ซึ่ง `bun run` ทำให้อยู่แล้ว
 */

/**
 * `z.coerce.boolean()` แปลง "false" เป็น true เพราะเป็น non-empty string
 * จึงต้องรับเฉพาะ "true"/"false" แล้ว transform เอง
 */
const booleanFromEnv = (defaultValue: boolean) =>
    z
        .enum(['true', 'false'])
        .default(defaultValue ? 'true' : 'false')
        .transform((value) => value === 'true');

const envSchema = z.object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    LOG_LEVEL: z
        .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
        .default('info'),

    HOST: z.string().min(1).default('0.0.0.0'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3001),

    DATABASE_URL: z.string().min(1),
    /** ใช้เฉพาะ prisma migrate — Neon pooler ไม่รองรับ DDL บางอย่าง */
    DIRECT_URL: z.string().min(1).optional(),

    /** ไม่บังคับที่ระดับ env เพราะ API ไม่ต้องใช้ — `src/bot.ts` ตรวจเองตอน boot */
    DISCORD_BOT_TOKEN: z.string().min(1).optional(),

    /**
     * ตั้งไว้ตอน dev เพื่อลง slash command แบบ guild-scoped ซึ่งเห็นผลทันที
     * ปล่อยว่างจะลงเป็น global command ที่ Discord ใช้เวลากระจายนานกว่า
     */
    DEV_GUILD_ID: z.string().min(1).optional(),

    // ── Voice Guard defaults (BR-02) ใช้เมื่อ channel ยังไม่มี VoiceRule ใน DB
    VOICE_GUARD_DEFAULT_ENABLED: booleanFromEnv(true),
    VOICE_GUARD_DEFAULT_WINDOW_SECONDS: z.coerce.number().int().positive().default(600),
    VOICE_GUARD_DEFAULT_ALLOWED_LEAVE_COUNT: z.coerce.number().int().min(0).default(3),
    VOICE_GUARD_DEFAULT_COOLDOWN_SECONDS: z.coerce.number().int().positive().default(600),
    VOICE_GUARD_DEFAULT_COUNT_CHANNEL_MOVES: booleanFromEnv(true),

    // ── Phase 4B: Progressive Cooldown (ปิดโดยค่าเริ่มต้นเพื่อคง BR-02 ไว้)
    VOICE_GUARD_PROGRESSIVE_ENABLED: booleanFromEnv(false),
    /** step เป็นวินาที คั่นด้วย comma — step สุดท้ายเป็นเพดาน */
    VOICE_GUARD_PROGRESSIVE_STEPS: z
        .string()
        .default('300,600,1800')
        .transform((value) =>
            value
                .split(',')
                .map((part) => Number(part.trim()))
                .filter((step) => Number.isInteger(step) && step > 0),
        ),
    VOICE_GUARD_ESCALATION_RESET_SECONDS: z.coerce.number().int().positive().default(86_400),

    // ── Phase 2: reliability และความยุติธรรม
    /**
     * ถ้าตั้งไว้จะใช้ BullMQ เป็น persistent job queue แทน in-process scheduler (DEC-06)
     *
     * บังคับให้มี scheme เพราะค่าอย่าง `redis` เฉย ๆ ioredis จะตีความเป็น hostname
     * แล้วต่อไม่ติดแบบ asynchronous — จับไม่ได้ตอน startup และทำให้ auto unlock
     * หยุดทำงานเงียบ ๆ ทั้งที่ระบบดูเหมือนปกติ ยอมให้ boot ล้มดังกว่า
     */
    REDIS_URL: z
        .string()
        .min(1)
        .refine((value) => /^rediss?:\/\//.test(value), {
            message: 'ต้องเป็น URL เต็มรูปแบบ เช่น redis://localhost:6379 หรือ rediss://…',
        })
        .optional(),
    COOLDOWN_SWEEP_INTERVAL_SECONDS: z.coerce.number().int().min(1).default(15),
    /** Discord ส่ง event ซ้ำได้ — event เดิมภายในช่วงนี้ถูกทิ้ง */
    DUPLICATE_EVENT_WINDOW_MS: z.coerce.number().int().min(0).default(1500),
    /** ไม่นับเมื่อ moderator หรือ bot เป็นผู้ย้าย/ตัดสมาชิกออก */
    IGNORE_MODERATOR_MOVES: booleanFromEnv(true),
    LOCK_MAX_ATTEMPTS: z.coerce.number().int().min(1).default(3),
    UNLOCK_MAX_ATTEMPTS: z.coerce.number().int().min(1).default(5),
    /** หน่วงแบบ exponential: base * 2^(attempt-1) */
    RETRY_BASE_DELAY_SECONDS: z.coerce.number().int().min(1).default(5),
    /** เตือนเมื่อออกครบ allowedLeaveCount คือก่อนถึงเกณฑ์ระงับ 1 ครั้ง */
    PROGRESSIVE_WARNING_ENABLED: booleanFromEnv(true),

    // ── Phase 3: Discord OAuth2 และ session
    DISCORD_CLIENT_ID: z.string().min(1).optional(),
    DISCORD_CLIENT_SECRET: z.string().min(1).optional(),
    /**
     * ไม่มี `.default()` โดยเจตนา — ค่าเริ่มต้นถูกคำนวณจาก `PORT` ที่ `withDerivedUrls()`
     *
     * เขียน `http://localhost:3001/...` ตายตัวไว้ที่นี่ไม่ได้ เพราะ `3001` คือ default
     * ของ `PORT` ตัวที่อยู่ห่างกันหลายสิบบรรทัด วันที่ใครตั้ง `PORT=8080` ตอน deploy
     * ค่านี้จะยังชี้ 3001 เงียบ ๆ แล้ว OAuth callback พังโดยไม่มีอะไรบอกว่าเพราะอะไร
     */
    DISCORD_OAUTH_REDIRECT_URI: z.string().min(1).optional(),
    /** ใช้เซ็น session cookie — ต้องยาวพอและห้ามใช้ค่าเดียวกับ production */
    SESSION_SECRET: z.string().min(32).optional(),
    SESSION_TTL_SECONDS: z.coerce.number().int().positive().default(604_800),
    /** origin ของ Dashboard ใช้ทั้ง CORS และปลายทางหลัง login สำเร็จ */
    DASHBOARD_ORIGIN: z.string().min(1).default('http://localhost:3000'),

    // ── Phase 5: AI Assistant
    //
    // ทุกตัวในกลุ่มนี้เป็น backend-only ห้ามมีคู่ที่เป็น NEXT_PUBLIC_* เด็ดขาด
    // FR-AI-01 และ AC-AI-06 ห้าม key ปรากฏใน browser bundle, network response,
    // client log, audit log หรือ prompt — แม้แต่ชื่อ model ก็ต้องให้ frontend
    // ถามผ่าน API ไม่ใช่อ่านจาก env ของตัวเอง (NFR-AI-06)

    /** FR-AI-14 — flag ระดับระบบ ปิดไว้เป็นค่าเริ่มต้น */
    AI_ENABLED: booleanFromEnv(false),

    /**
     * NFR-AI-01 / AC-AI-06 — กุญแจที่ใช้เข้ารหัส API key ของแต่ละ guild ก่อนลง DB
     *
     * ต้องเป็น hex 64 ตัว (32 ไบต์) สร้างด้วย `openssl rand -hex 32`
     * ไม่มีค่าเริ่มต้นโดยเจตนา — default ที่เดาได้เท่ากับไม่ได้เข้ารหัส
     *
     * เป็น optional เพราะ FR-AI-05 กำหนดว่า rule engine ต้องทำงานได้แม้ AI
     * ยังไม่ได้ตั้งค่า ถ้าไม่ตั้งตัวนี้ AI จะถูกปิดทั้งระบบ แต่ bot ยัง boot ได้
     */
    SECRET_ENCRYPTION_KEY: z
        .string()
        .regex(/^[0-9a-fA-F]{64}$/, {
            message: 'ต้องเป็น hex 64 ตัว (32 ไบต์) — สร้างด้วย openssl rand -hex 32',
        })
        .optional(),

    OPENAI_BASE_URL: z
        .string()
        .min(1)
        .refine((value) => value.startsWith('https://'), {
            message: 'ต้องเป็น https:// เพื่อไม่ส่ง API key ผ่าน plaintext',
        })
        .optional(),

    /**
     * NFR-AI-06 / DEC-AI-06 — เพดานรายชื่อ model ระดับระบบ **ไม่บังคับ**
     *
     * ว่าง = อนุญาตทุก model ที่ผู้ให้บริการเสนอมา ถ้าใส่ = จำกัดให้เหลือเฉพาะ
     * ที่ระบุ ใช้เมื่อเจ้าของระบบต้องการ vet ตามผล cost/latency/quality test
     *
     * เดิมบังคับให้ต้องตั้ง แต่พังทันทีที่เปลี่ยนผู้ให้บริการ เพราะรายชื่อที่เขียน
     * ไว้เป็นของเจ้าเดิมทั้งชุด รายชื่อจริงจึงถามจากผู้ให้บริการทุกครั้งแทน
     * (ดู `listProviderModels`) แล้ว catalog นี้ทำหน้าที่เป็นตัวกรองทับอีกชั้น
     *
     * สิทธิ์เลือก model ยังแคบลงสามชั้นเหมือนเดิม: ผู้ให้บริการเสนอ → ผู้ดูแล guild
     * ติ๊กเลือก → ผู้ใช้ใน Discord เลือกได้เฉพาะที่ติ๊กไว้
     */
    AI_MODEL_CATALOG: z
        .string()
        .min(1)
        .optional()
        .transform((value) =>
            value === undefined
                ? []
                : value
                        .split(',')
                        .map((entry) => entry.trim())
                        .filter((entry) => entry.length > 0),
        ),

    /**
     * API key ของ Tavily — ว่าง = ปิดโหมดค้นเว็บทั้งระบบ
     *
     * ดึงผลค้นหาเองแทนที่จะใช้ model ที่ค้นได้ในตัว (`groq/compound-mini`) เพราะ
     * ตัวนั้นคุมจำนวนผลและความยาวเนื้อหาไม่ได้ ทำให้ชน `413` บน free tier
     * และใช้ `json_schema` ไม่ได้ ดูเหตุผลเต็มที่ `ai/services/tavily-client.ts`
     *
     * เป็นค่าระดับระบบ ไม่ใช่ระดับ guild เพราะการส่งคำถามออกไปยัง search provider
     * เป็นการเพิ่มปลายทางของข้อมูล ซึ่ง §11 กำหนดให้เจ้าของระบบเป็นผู้ตัดสินใจ
     */
    TAVILY_API_KEY: z.string().min(1).optional(),

    /**
     * เพดานการค้นเว็บต่อวันของทั้งระบบ — กันโควตา Tavily หมดกลางเดือน
     *
     * free tier ของ Tavily ให้ 1,000 request/เดือน แต่ `AI_RATE_LIMIT_PER_GUILD_DAILY`
     * ตั้งไว้ที่ระดับหลักร้อยต่อวันต่อ guild ถ้าไม่มีเพดานแยก โควตาเดือนจะหมด
     * ในสัปดาห์แรก ค่าเริ่มต้น 30/วัน = ~900/เดือน ซึ่งพอดีใต้เพดานฟรี
     */
    AI_WEB_SEARCH_DAILY_LIMIT: z.coerce.number().int().min(0).default(30),

    // NFR-AI-02 — timeout และ retry ที่มีเพดาน ห้าม retry ไม่สิ้นสุด
    OPENAI_TIMEOUT_MS: z.coerce.number().int().min(1_000).max(120_000).default(30_000),
    OPENAI_MAX_RETRIES: z.coerce.number().int().min(0).max(5).default(2),

    // NFR-AI-03 — เพดาน output, งบ และ rate limit
    AI_MAX_OUTPUT_TOKENS: z.coerce.number().int().min(64).max(32_000).default(1_500),
    /**
     * งบเป็น USD — **`0` หมายถึงห้ามใช้ ไม่ใช่ไม่จำกัด**
     *
     * ตั้ง 0 เป็นค่าเริ่มต้นเพื่อให้ระบบ fail closed: ต่อให้ใส่ key แล้ว
     * ก็ยังเรียก AI ไม่ได้จนกว่าจะตั้งงบอย่างตั้งใจ (DEC-AI-05 ยัง Pending)
     */
    AI_DAILY_BUDGET_USD: z.coerce.number().min(0).default(0),
    AI_MONTHLY_BUDGET_USD: z.coerce.number().min(0).default(0),
    /** `0` = ห้ามใช้ เช่นเดียวกับงบ */
    AI_RATE_LIMIT_PER_USER_HOURLY: z.coerce.number().int().min(0).default(20),
    AI_RATE_LIMIT_PER_GUILD_DAILY: z.coerce.number().int().min(0).default(200),

    /** §11 Privacy — retention ของ AI log ต้องแยกจาก voice event */
    AI_LOG_RETENTION_DAYS: z.coerce.number().int().min(1).max(365).default(30),

    /**
     * สรุปประจำวันด้วย AI — ปิดไว้เป็นค่าเริ่มต้นเช่นเดียวกับสวิตช์ AI ตัวอื่น
     *
     * เปิดที่นี่ยังไม่พอ แต่ละ server ต้องเลือกช่อง mod-log ของตัวเองด้วย
     * (`GuildSettings.modLogChannelId`) — ไม่มีช่อง = ไม่มีที่ให้โพสต์ = ไม่ทำงาน
     * การผูกกับช่องที่ผู้ดูแลตั้งเองทำให้ไม่มีทางที่ข้อความสรุปจะไปโผล่ในห้อง
     * ที่ไม่มีใครขอ เพียงเพราะเจ้าของระบบเปิดสวิตช์ใหญ่
     */
    AI_DAILY_SUMMARY_ENABLED: booleanFromEnv(false),
    /**
     * ชั่วโมงที่จะโพสต์ ตาม `GuildSettings.timezone` ของแต่ละ server
     *
     * ตัวจับเวลาเดินทุกชั่วโมงแล้วเทียบกับค่านี้ ไม่ได้ตั้งเวลาแบบ cron เพราะ
     * แต่ละ server มี timezone ของตัวเอง — เวลา 9 โมงของ server ไทยกับ server
     * อื่นไม่ใช่นาทีเดียวกัน การเทียบเป็นราย guild จึงต้องเกิดในรอบที่เดินอยู่แล้ว
     */
    AI_DAILY_SUMMARY_HOUR: z.coerce.number().int().min(0).max(23).default(9),

    // ── Phase 7: Music (เล่นเสียงจาก YouTube)
    //
    // แยกสวิตช์ออกจาก rule engine ทั้งหมดโดยเจตนา — NFR-01 กำหนดว่า bot ต้องอยู่ยาว
    // และการบังคับใช้กฎห้ามล้มเพราะฟีเจอร์อื่น กลุ่มนี้จึงปิดไว้เป็นค่าเริ่มต้น
    // และปิดกลับได้ทันทีด้วยตัวแปรเดียวโดยไม่ต้อง deploy

    /** flag ระดับระบบ ปิดไว้เป็นค่าเริ่มต้นเช่นเดียวกับ AI_ENABLED */
    MUSIC_ENABLED: booleanFromEnv(false),

    /**
     * พาธเต็มของ binary ทั้งสองตัว — **ไม่พึ่ง `PATH`** โดยเจตนา
     *
     * `PATH` ของ process ที่ถูก spawn จาก IDE, service manager หรือ shell ที่ยัง
     * ไม่ได้ restart หลังลง binary มักไม่ตรงกับที่คนตั้งค่าเห็นในเทอร์มินัลของตัวเอง
     * ปัญหาแบบนั้นโผล่ตอน runtime เป็น ENOENT ที่หาสาเหตุยาก การบังคับให้ระบุพาธ
     * ทำให้ผิดตั้งแต่ตอน boot ซึ่งอ่านออกกว่ามาก
     *
     * ของ winget พาธของ ffmpeg มีเลข build ปนอยู่และเปลี่ยนทุกครั้งที่อัปเดต
     * จึงต้องกลับมาแก้ค่านี้หลังอัปเดต binary — เป็นราคาที่ยอมจ่ายแลกกับความชัดเจน
     */
    MUSIC_YTDLP_PATH: z.string().min(1).optional(),
    MUSIC_FFMPEG_PATH: z.string().min(1).optional(),

    /**
     * JS runtime ที่ yt-dlp ใช้แก้โจทย์ JavaScript ของ YouTube — รูปแบบ `RUNTIME[:PATH]`
     *
     * ## ทำไมขาดตัวนี้แล้วเล่นไม่ได้เลย
     *
     * YouTube เซ็นลายเซ็นของ URL สื่อด้วยฟังก์ชัน JS ที่ต้องรันจริงเพื่อถอด (`n`/`nsig`
     * challenge) ถ้า yt-dlp หา runtime ไม่ได้ มันยัง **อ่าน metadata ได้ตามปกติ** แต่
     * URL ที่ได้จะไม่มีลายเซ็นที่ใช้ได้ ตอนโหลดจริงจึงตาย `HTTP 403 Forbidden` — อาการ
     * คือ bot เข้าห้องแล้วเงียบ ไม่มี error ให้เห็นในฝั่งผู้ใช้ นี่คือเหตุผลที่ตัวนี้ต้อง
     * เป็น blocker ระดับระบบเหมือนอีกสองพาธ ไม่ใช่ของ optional ที่ปล่อยว่างได้
     *
     * ค่าที่ใช้ได้ เช่น `deno:C:\...\deno.exe` — `deno` เป็น runtime เดียวที่ yt-dlp
     * เปิดใช้เป็นค่าเริ่มต้น และมาพร้อม `winget install yt-dlp.yt-dlp` อยู่แล้ว
     * ระบุพาธเต็มด้วยเหตุผลเดียวกับ `MUSIC_YTDLP_PATH` คือไม่พึ่ง `PATH`
     */
    MUSIC_YTDLP_JS_RUNTIME: z.string().min(1).optional(),

    /**
     * เพดานความยาวต่อเพลง — กัน stream ที่ไม่มีวันจบ
     *
     * live stream และวิดีโอยาวหลายชั่วโมงทำให้ ffmpeg ค้างกินทรัพยากรของ process
     * เดียวกับ rule engine ไปเรื่อย ๆ ค่านี้จึงเป็นด่านที่ตรวจ **ก่อน** จะ spawn
     */
    MUSIC_MAX_DURATION_SECONDS: z.coerce.number().int().min(30).max(21_600).default(600),
    MUSIC_MAX_QUEUE_SIZE: z.coerce.number().int().min(1).max(500).default(50),

    /**
     * ออกจากห้องเองเมื่อไม่มีอะไรเล่นหรือไม่มีคนฟัง
     *
     * ค้างอยู่ในห้องเปล่าไม่ได้แค่เปลืองแบนด์วิดท์ — มันทำให้ bot โผล่ในรายชื่อ
     * ผู้ร่วมห้องตลอดเวลา ซึ่งกวนสายตาผู้ใช้และดูเหมือนระบบค้าง
     */
    MUSIC_IDLE_DISCONNECT_SECONDS: z.coerce.number().int().min(10).max(3_600).default(120),

    /**
     * ── สะพานระหว่าง API กับ bot สำหรับหน้าจัดการคิว
     *
     * ## ทำไมต้องมีสะพาน ทั้งที่ทุกอย่างอยู่ใน codebase เดียวกัน
     *
     * `queue.ts` เก็บคิวไว้ใน memory และ `player.ts` ถือ `VoiceConnection` ไว้
     * ทั้งสองอย่างมีอยู่จริงเฉพาะใน process ของ bot เท่านั้น ส่วน API เป็นคนละ
     * process (`src/server.ts` กับ `src/bot.ts` ถูก spawn แยกกัน) การ import
     * โมดูลเดียวกันจึงได้ Map คนละก้อนที่ว่างเปล่าเสมอ — หน้าเว็บที่อ่านจาก API
     * ตรง ๆ จะเห็นคิวว่างตลอดไม่ว่า bot กำลังเล่นอะไรอยู่
     *
     * ## ทำไมเป็น HTTP ไม่ใช่ Redis
     *
     * `REDIS_URL` เป็นของไม่บังคับตาม DEC-06 ถ้าผูกหน้าจัดการคิวไว้กับ Redis
     * ฟีเจอร์นี้จะใช้ไม่ได้เลยบนการติดตั้งแบบ instance เดียวซึ่งเป็นค่าเริ่มต้น
     * ส่วน HTTP ใช้ Fastify ที่มีอยู่แล้วและไม่เพิ่ม dependency ใด ๆ
     */

    /** port ที่ bot เปิดรอรับคำสั่งจาก API — bind `127.0.0.1` เท่านั้น ไม่ออกสู่ network */
    MUSIC_CONTROL_PORT: z.coerce.number().int().min(1).max(65535).default(3002),

    /**
     * ปลายทางที่ API ใช้ยิงหา bot
     *
     * แยกจาก `MUSIC_CONTROL_PORT` เพราะสองค่านี้เป็นของคนละฝั่ง — วันที่แยก bot
     * ไปคนละเครื่องกับ API ค่านี้จะเปลี่ยนเป็น host จริง ส่วน port ที่ bot bind
     * ยังเป็นค่าเดิม การรวมเป็นตัวเดียวจะทำให้แยกสองกรณีนั้นไม่ออก
     *
     * ไม่มี `.default()` เหมือนกัน — ค่าเริ่มต้นคำนวณจาก `MUSIC_CONTROL_PORT` ที่
     * `withDerivedUrls()` เพื่อไม่ให้สองค่าที่ต้องตรงกันอยู่คนละที่แล้วเพี้ยนแยกกัน
     */
    MUSIC_CONTROL_URL: z.string().url().optional(),

    /**
     * ความลับที่ทั้งสองฝั่งต้องมีตรงกัน — ว่าง = ปิดหน้าจัดการคิวบน Dashboard
     *
     * ## ทำไมต้องมี ทั้งที่ bind แค่ 127.0.0.1
     *
     * `127.0.0.1` กัน network ภายนอกได้ แต่ไม่กัน process อื่นบนเครื่องเดียวกัน
     * ซึ่งบนเครื่อง deploy ที่ใช้ร่วมกันหมายถึงผู้ใช้คนอื่นในเครื่องนั้นสั่งหยุด
     * เพลงของทุก guild ได้โดยไม่ต้อง login ท้ายที่สุดนี่เป็นด่านที่ถูกกว่าการ
     * มานั่งพิสูจน์ว่าเครื่องปลายทางไม่มีใครอื่นอยู่
     *
     * **ขาดค่านี้แล้ว `/play` ใน Discord ยังทำงานปกติ** — มันเป็นสวิตช์ของสะพาน
     * ไม่ใช่ของฟีเจอร์เพลง จึงไม่อยู่ใน `systemMusicBlockers()`
     */
    MUSIC_CONTROL_TOKEN: z.string().min(16).optional(),
});

type RawEnv = z.infer<typeof envSchema>;

/** ตัวแปรที่ schema ปล่อยเป็น optional ไว้ แต่หลังคำนวณแล้วมีค่าแน่นอน */
export type Env = Omit<RawEnv, 'DISCORD_OAUTH_REDIRECT_URI' | 'MUSIC_CONTROL_URL'> & {
    DISCORD_OAUTH_REDIRECT_URI: string;
    MUSIC_CONTROL_URL: string;
};

/**
 * เติมค่าเริ่มต้นของ URL ที่ต้องอ้าง port ของตัวแปรอื่น
 *
 * ## ทำไมไม่ใช้ `.default()` ของ zod
 *
 * `.default()` ในนิยาม field เห็นได้แค่ค่าของตัวเอง อ้าง `PORT` หรือ
 * `MUSIC_CONTROL_PORT` ที่อยู่ใน object เดียวกันไม่ได้ ทางเดียวคือเขียนเลข port
 * ซ้ำลงไปในสตริง ซึ่งทำให้เกิดค่าเดียวกันอยู่สองที่ในไฟล์เดียว แล้วเพี้ยนแยกกัน
 * ในวันที่มีคนแก้ที่เดียว — เป็นความล้มเหลวชนิดที่ไม่มี error ให้เห็น จะรู้ตอน
 * OAuth callback ไม่กลับมาหรือ Dashboard ต่อ bot ไม่ติดตอน deploy แล้ว
 *
 * ตั้งค่า env ทั้งสองตัวเองได้ตามปกติ ฟังก์ชันนี้ทำงานเฉพาะเมื่อไม่ได้ตั้ง
 */
function withDerivedUrls(raw: RawEnv): Env {
    return {
        ...raw,
        DISCORD_OAUTH_REDIRECT_URI:
            raw.DISCORD_OAUTH_REDIRECT_URI ??
            `http://localhost:${raw.PORT}/api/auth/discord/callback`,
        MUSIC_CONTROL_URL: raw.MUSIC_CONTROL_URL ?? `http://127.0.0.1:${raw.MUSIC_CONTROL_PORT}`,
    };
}

/**
 * ตัดตัวแปรที่มีอยู่แต่ค่าว่างออกก่อน parse
 *
 * `.env` ที่เขียนว่า `DEV_GUILD_ID=` ทำให้ Bun ใส่ค่าเป็น `''` ไม่ใช่ undefined
 * ซึ่ง `.optional()` ไม่ยอมรับ (มันอนุญาตแค่ undefined) และ `.default()` ก็ไม่ทำงาน
 * ผลคือไฟล์ env ที่เว้นค่าไว้ตามปกติจะทำให้ boot ล้มทั้งหมด
 *
 * แก้ที่จุดเดียวตรงนี้ดีกว่าไปใส่ preprocess ทีละ field ทั้ง 25 ตัว
 */
function withoutEmptyValues(source: NodeJS.ProcessEnv): Record<string, string> {
    const result: Record<string, string> = {};

    for (const [key, value] of Object.entries(source)) {
        if (value !== undefined && value !== '') result[key] = value;
    }

    return result;
}

function loadEnv(): Env {
    const parsed = envSchema.safeParse(withoutEmptyValues(process.env));

    if (!parsed.success) {
        const details = parsed.error.issues
            .map((issue) => `    - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
            .join('\n');

        throw new Error(`Invalid environment variables:\n${details}`);
    }

    return withDerivedUrls(parsed.data);
}

export const env = loadEnv();

export const isProduction = env.NODE_ENV === 'production';
export const isDevelopment = env.NODE_ENV === 'development';

/**
 * OAuth2 ถูกบังคับเฉพาะตอนที่ route auth ถูกเรียกใช้ ไม่ใช่ตอน boot
 * เพื่อให้ bot รันได้แม้ยังไม่ได้ตั้งค่า Dashboard
 */
export function requireOAuthConfig(): {
    clientId: string;
    clientSecret: string;
    redirectUri: string;
    sessionSecret: string;
} {
    const missing: string[] = [];
    if (!env.DISCORD_CLIENT_ID) missing.push('DISCORD_CLIENT_ID');
    if (!env.DISCORD_CLIENT_SECRET) missing.push('DISCORD_CLIENT_SECRET');
    if (!env.SESSION_SECRET) missing.push('SESSION_SECRET');

    if (missing.length > 0) {
        throw new Error(`Discord OAuth2 ยังตั้งค่าไม่ครบ ขาด: ${missing.join(', ')}`);
    }

    return {
        clientId: env.DISCORD_CLIENT_ID as string,
        clientSecret: env.DISCORD_CLIENT_SECRET as string,
        redirectUri: env.DISCORD_OAUTH_REDIRECT_URI,
        sessionSecret: env.SESSION_SECRET as string,
    };
}

export const isOAuthConfigured = Boolean(
    env.DISCORD_CLIENT_ID && env.DISCORD_CLIENT_SECRET && env.SESSION_SECRET,
);

/**
 * เหตุผลที่ AI ใช้งานไม่ได้ ณ ระดับระบบ
 *
 * คืนเป็นรายการเหตุผลไม่ใช่ boolean เพื่อให้ Dashboard บอกผู้ดูแลได้ว่าต้องตั้งอะไรต่อ
 * แทนที่จะขึ้นแค่ว่า "AI ใช้ไม่ได้" แล้วปล่อยให้ไปเดาเอง
 */
export function systemAiBlockers(): string[] {
    const blockers: string[] = [];

    if (!env.AI_ENABLED) blockers.push('AI_ENABLED ยังเป็น false');
    // ไม่มีกุญแจเข้ารหัส = เก็บ API key ของ guild อย่างปลอดภัยไม่ได้ จึงห้ามเปิด AI
    if (!env.SECRET_ENCRYPTION_KEY) blockers.push('ยังไม่ได้ตั้ง SECRET_ENCRYPTION_KEY');
    if (env.AI_DAILY_BUDGET_USD <= 0) blockers.push('AI_DAILY_BUDGET_USD ยังเป็น 0');
    if (env.AI_MONTHLY_BUDGET_USD <= 0) blockers.push('AI_MONTHLY_BUDGET_USD ยังเป็น 0');
    if (env.AI_RATE_LIMIT_PER_USER_HOURLY <= 0) blockers.push('AI_RATE_LIMIT_PER_USER_HOURLY เป็น 0');
    if (env.AI_RATE_LIMIT_PER_GUILD_DAILY <= 0) blockers.push('AI_RATE_LIMIT_PER_GUILD_DAILY เป็น 0');

    return blockers;
}

/** true เมื่อระบบพร้อมเรียก AI — ยังต้องเช็ค flag ระดับ guild อีกชั้น */
export const isAiConfigured = (): boolean => systemAiBlockers().length === 0;

/**
 * เหตุผลที่เล่นเพลงไม่ได้ ณ ระดับระบบ
 *
 * รูปแบบเดียวกับ `systemAiBlockers()` เพื่อให้ Dashboard และคำสั่งใน Discord
 * บอกได้ว่าติดอะไร แทนที่จะขึ้นว่า "ใช้ไม่ได้" เฉย ๆ
 *
 * ตรวจแค่ว่ามีการ "ระบุพาธ" ไม่ได้ตรวจว่าไฟล์นั้นมีจริง เพราะการแตะ filesystem
 * ในฟังก์ชันที่ถูกเรียกทุกครั้งที่มีคนสั่งเพลงไม่คุ้ม — ความมีจริงของไฟล์ถูกตรวจ
 * ตอน boot ที่ `verifyMusicBinaries()` ครั้งเดียว
 */
/**
 * เหตุผลที่ **หน้าจัดการคิวบน Dashboard** ใช้ไม่ได้ ณ ระดับระบบ
 *
 * แยกจาก `systemMusicBlockers()` โดยเจตนา — สองอย่างนี้ปิดคนละสิ่ง ถ้ารวมกัน
 * การลืมตั้ง `MUSIC_CONTROL_TOKEN` จะทำให้ `/play` ใน Discord ตายไปด้วยทั้งที่
 * ไม่เกี่ยวข้องกันเลย ผลรวมของทั้งสองชุดคือเงื่อนไขของหน้าเว็บ ส่วนคำสั่งใน
 * Discord ใช้แค่ชุดแรก
 */
export function musicControlBlockers(): string[] {
    if (!env.MUSIC_CONTROL_TOKEN) {
        return ['ยังไม่ได้ตั้ง MUSIC_CONTROL_TOKEN — หน้าจัดการคิวสั่งงาน bot ไม่ได้'];
    }

    return [];
}

export function systemMusicBlockers(): string[] {
    const blockers: string[] = [];

    if (!env.MUSIC_ENABLED) blockers.push('MUSIC_ENABLED ยังเป็น false');
    if (!env.MUSIC_YTDLP_PATH) blockers.push('ยังไม่ได้ตั้ง MUSIC_YTDLP_PATH');
    if (!env.MUSIC_FFMPEG_PATH) blockers.push('ยังไม่ได้ตั้ง MUSIC_FFMPEG_PATH');
    if (!env.MUSIC_YTDLP_JS_RUNTIME) blockers.push('ยังไม่ได้ตั้ง MUSIC_YTDLP_JS_RUNTIME');

    return blockers;
}

/** true เมื่อระบบพร้อมเล่นเพลง — ยังต้องเช็ค flag ระดับ guild อีกชั้น */
export const isMusicConfigured = (): boolean => systemMusicBlockers().length === 0;
