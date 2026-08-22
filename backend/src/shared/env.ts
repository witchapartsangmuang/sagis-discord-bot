import 'dotenv/config';
import { z } from 'zod';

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
  /** ถ้าตั้งไว้จะใช้ BullMQ เป็น persistent job queue แทน in-process scheduler (DEC-06) */
  REDIS_URL: z.string().min(1).optional(),
  COOLDOWN_SWEEP_INTERVAL_SECONDS: z.coerce.number().int().min(1).default(15),
  /** กลับเข้าห้องเดิมภายในเวลานี้ = ถือว่าหลุดเน็ต ไม่นับเป็นการออก */
  LEAVE_GRACE_PERIOD_SECONDS: z.coerce.number().int().min(0).default(10),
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
  DISCORD_OAUTH_REDIRECT_URI: z
    .string()
    .min(1)
    .default('http://localhost:3001/api/auth/discord/callback'),
  /** ใช้เซ็น session cookie — ต้องยาวพอและห้ามใช้ค่าเดียวกับ production */
  SESSION_SECRET: z.string().min(32).optional(),
  SESSION_TTL_SECONDS: z.coerce.number().int().positive().default(604_800),
  /** origin ของ Dashboard ใช้ทั้ง CORS และปลายทางหลัง login สำเร็จ */
  DASHBOARD_ORIGIN: z.string().min(1).default('http://localhost:3000'),
});

export type Env = z.infer<typeof envSchema>;

function loadEnv(): Env {
  const parsed = envSchema.safeParse(process.env);

  if (!parsed.success) {
    const details = parsed.error.issues
      .map((issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`)
      .join('\n');

    throw new Error(`Invalid environment variables:\n${details}`);
  }

  return parsed.data;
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
