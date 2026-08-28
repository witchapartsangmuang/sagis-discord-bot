import { Prisma } from '@prisma/client';
import { prisma } from '../../database/prisma.js';
import { getGuildSettings } from '../settings/guild-settings-service.js';

/**
 * Phase 4C ข้อ 5 — รายงานรายวัน รายสัปดาห์ และ export CSV
 *
 * ## ทำไมช่วงเวลาเป็น parameter ไม่ใช่ "วัน" กับ "สัปดาห์" แยกฟังก์ชัน
 *
 * รายงานรายวันกับรายสัปดาห์ต่างกันแค่ช่วงที่ถาม การเขียนสองฟังก์ชันที่ query
 * เหมือนกันเป๊ะจะแตกออกจากกันวันที่มีคนแก้ตัวหนึ่ง ที่นี่จึงรับช่วงเวลามาตรง ๆ
 * แล้วให้ฝั่งเรียกเป็นคนบอกว่าอยากได้ช่วงไหน
 *
 * ## ทำไมนับเฉพาะ session ที่ปิดแล้ว
 *
 * `durationSeconds` ถูกเขียนตอนปิดแถว การรวมยอดของแถวที่ยังเปิดอยู่จะได้ 0
 * ซึ่งทำให้ค่าเฉลี่ยเพี้ยนลงทุกครั้งที่มีคนอยู่ในห้องขณะดูรายงาน จำนวนแถวที่ยัง
 * เปิดอยู่จึงถูกรายงานแยกเป็น `openSessions` แทนที่จะถูกกลืนเข้าไปในยอดรวม
 */

export type ReportRange = { from: Date; to: Date };

export type DayBucket = { day: string; sessions: number; seconds: number };
export type UserBucket = { userId: string; sessions: number; seconds: number };
export type ChannelBucket = { channelId: string; sessions: number; seconds: number };
/** `weekday` 1 = จันทร์ ถึง 7 = อาทิตย์ ตาม ISO — `hour` 0-23 ตาม timezone ของ guild */
export type HourBucket = { weekday: number; hour: number; sessions: number; seconds: number };

export type PeriodTotals = {
    sessions: number;
    uniqueUsers: number;
    totalSeconds: number;
    averageSeconds: number;
};

export type VoiceReport = {
    range: {
        from: string;
        to: string;
        timezone: string;
        /**
         * อายุข้อมูลที่ตั้งไว้ — หน้าเว็บใช้บอกว่าช่วงที่เลือกเลยขอบเขตที่เก็บไว้แล้ว
         *
         * ถ้าไม่บอก กราฟของช่วงยาวจะดูเหมือน "ไม่มีคนใช้ห้อง" ทั้งที่ความจริงคือ
         * แถวถูก retention job ลบไปแล้ว ซึ่งเป็นคนละข้อสรุปกันคนละเรื่อง
         */
        sessionRetentionDays: number;
    };
    totals: PeriodTotals & {
        /** แถวที่ยังไม่ปิด = คนที่ยังอยู่ในห้องตอนนี้ ไม่ถูกรวมในยอดข้างบน */
        openSessions: number;
    };
    /** ช่วงก่อนหน้าที่ยาวเท่ากัน — ตัวเลขเดี่ยว ๆ บอกไม่ได้ว่ามากหรือน้อย */
    previous: PeriodTotals;
    byDay: DayBucket[];
    byHour: HourBucket[];
    topUsers: UserBucket[];
    topChannels: ChannelBucket[];
};

/** จำนวนอันดับที่ส่งกลับ — พอให้เห็นภาพโดยไม่ต้องเลื่อนหน้าจอทั้งวัน */
const TOP_LIMIT = 10;

export async function buildVoiceReport(input: {
    guildId: string;
    range: ReportRange;
}): Promise<VoiceReport> {
    const { guildId } = input;
    const { from, to } = input.range;
    const settings = await getGuildSettings(guildId);

    /**
     * ช่วงก่อนหน้าที่ยาวเท่ากันเป๊ะ ไม่ใช่ "สัปดาห์ที่แล้ว" ตามปฏิทิน
     *
     * ผู้ดูแลเลือกช่วงเองได้อิสระ การเทียบกับหน่วยปฏิทินจึงตอบไม่ได้ว่าเทียบกับอะไร
     * เมื่อเขาเลือก 3 วันครึ่ง — ช่วงยาวเท่ากันเทียบได้เสมอไม่ว่าเลือกอะไรมา
     */
    const previousFrom = new Date(from.getTime() - (to.getTime() - from.getTime()));

    const closed = { guildId, joinedAt: { gte: from, lt: to }, leftAt: { not: null } } as const;

    const [aggregate, uniqueUsers, openSessions, users, channels, byDay, byHour, previous] =
      await Promise.all([
        prisma.voiceSession.aggregate({
            where: closed,
            _count: { _all: true },
            _sum: { durationSeconds: true },
        }),
        prisma.voiceSession.findMany({
            where: closed,
            select: { userId: true },
            distinct: ['userId'],
        }),
        prisma.voiceSession.count({
            where: { guildId, joinedAt: { gte: from, lt: to }, leftAt: null },
        }),
        prisma.voiceSession.groupBy({
            by: ['userId'],
            where: closed,
            _count: { _all: true },
            _sum: { durationSeconds: true },
            orderBy: { _sum: { durationSeconds: 'desc' } },
            take: TOP_LIMIT,
        }),
        prisma.voiceSession.groupBy({
            by: ['channelId'],
            where: closed,
            _count: { _all: true },
            _sum: { durationSeconds: true },
            orderBy: { _sum: { durationSeconds: 'desc' } },
            take: TOP_LIMIT,
        }),
        groupByDay(guildId, from, to, settings.timezone),
        groupByHour(guildId, from, to, settings.timezone),
        periodTotals(guildId, previousFrom, from),
    ]);

    const sessions = aggregate._count._all;
    const totalSeconds = aggregate._sum.durationSeconds ?? 0;

    return {
        range: {
            from: from.toISOString(),
            to: to.toISOString(),
            timezone: settings.timezone,
            sessionRetentionDays: settings.sessionRetentionDays,
        },
        totals: {
            sessions,
            uniqueUsers: uniqueUsers.length,
            totalSeconds,
            averageSeconds: sessions > 0 ? Math.round(totalSeconds / sessions) : 0,
            openSessions,
        },
        previous,
        byDay,
        byHour,
        topUsers: users.map((row) => ({
            userId: row.userId,
            sessions: row._count._all,
            seconds: row._sum.durationSeconds ?? 0,
        })),
        topChannels: channels.map((row) => ({
            channelId: row.channelId,
            sessions: row._count._all,
            seconds: row._sum.durationSeconds ?? 0,
        })),
    };
}

/**
 * แบ่งเป็นวันตาม timezone ของ guild
 *
 * ## ทำไมต้องเป็น raw SQL
 *
 * `groupBy` ของ Prisma จัดกลุ่มตามค่าของคอลัมน์เท่านั้น ตัดให้เหลือระดับวันไม่ได้
 * ทางเลือกคือดึงทุกแถวมาแล้วจัดกลุ่มใน JS ซึ่งแปลว่าโหลดข้อมูลทั้งเดือนเข้ามาใน
 * memory เพื่อจะได้ตัวเลขสามสิบตัว
 *
 * ## ทำไม timezone สำคัญ
 *
 * "รายงานประจำวัน" ของ server ไทยต้องตัดวันตอนเที่ยงคืนเวลาไทย ไม่ใช่ UTC —
 * ไม่งั้นกิจกรรมช่วงหัวค่ำถึงเที่ยงคืนจะถูกนับเป็นของวันถัดไป ซึ่งอ่านแล้วขัดกับ
 * สิ่งที่ผู้ดูแลเห็นในห้องจริง ๆ
 */
async function groupByDay(
    guildId: string,
    from: Date,
    to: Date,
    timezone: string,
): Promise<DayBucket[]> {
    const rows = await prisma.$queryRaw<{ day: string; sessions: number; seconds: number }[]>(
        Prisma.sql`
            SELECT to_char("joinedAt" AT TIME ZONE ${timezone}, 'YYYY-MM-DD') AS day,
                   COUNT(*)::int AS sessions,
                   COALESCE(SUM("durationSeconds"), 0)::int AS seconds
            FROM "VoiceSession"
            WHERE "guildId" = ${guildId}
              AND "joinedAt" >= ${from}
              AND "joinedAt" < ${to}
              AND "leftAt" IS NOT NULL
            GROUP BY 1
            ORDER BY 1
        `,
    );

    return rows;
}

/**
 * ยอดรวมของช่วงหนึ่ง — ใช้ทั้งช่วงที่ถามและช่วงก่อนหน้าที่เอาไว้เทียบ
 *
 * แยกออกมาเพราะสองช่วงต้องคิดด้วยกติกาเดียวกันเป๊ะ (เฉพาะ session ที่ปิดแล้ว)
 * ถ้าเขียนซ้ำสองที่ วันที่มีคนแก้กติกาข้างหนึ่ง ตัวเลขเทียบจะผิดโดยไม่มีใครเห็น
 */
async function periodTotals(guildId: string, from: Date, to: Date): Promise<PeriodTotals> {
    const closed = { guildId, joinedAt: { gte: from, lt: to }, leftAt: { not: null } } as const;

    const [aggregate, uniqueUsers] = await Promise.all([
        prisma.voiceSession.aggregate({
            where: closed,
            _count: { _all: true },
            _sum: { durationSeconds: true },
        }),
        prisma.voiceSession.findMany({ where: closed, select: { userId: true }, distinct: ['userId'] }),
    ]);

    const sessions = aggregate._count._all;
    const totalSeconds = aggregate._sum.durationSeconds ?? 0;

    return {
        sessions,
        uniqueUsers: uniqueUsers.length,
        totalSeconds,
        averageSeconds: sessions > 0 ? Math.round(totalSeconds / sessions) : 0,
    };
}

/**
 * แบ่งเป็นช่องชั่วโมง x วันในสัปดาห์
 *
 * ## นับ "การเข้าห้อง" ไม่ใช่ "เวลาที่อยู่ในห้อง"
 *
 * แถวหนึ่งของ `VoiceSession` มีเวลาเข้าเวลาเดียว การกระจายเวลาของ session ยาว
 * ๆ ไปตามชั่วโมงที่มันคาบเกี่ยวต้องใช้ `generate_series` ต่อแถว ซึ่งแพงกว่ามาก
 * และตอบคำถามที่ผู้ดูแลถามจริงไม่ต่างกันนัก — เขาอยากรู้ว่า "ช่วงไหนคนเข้าเยอะ"
 * เพื่อเอาไปตั้ง Scheduled Rule ซึ่งจำนวนการเข้าตอบตรงกว่าเวลารวมด้วยซ้ำ
 * เพราะกฎนับ "การออก" ที่มาคู่กับการเข้า ไม่ได้นับนาทีที่อยู่ในห้อง
 *
 * `seconds` ยังส่งกลับไปด้วยสำหรับ tooltip แต่หน้าเว็บลงสีตาม `sessions`
 */
async function groupByHour(
    guildId: string,
    from: Date,
    to: Date,
    timezone: string,
): Promise<HourBucket[]> {
    return prisma.$queryRaw<HourBucket[]>(
        Prisma.sql`
            SELECT EXTRACT(ISODOW FROM "joinedAt" AT TIME ZONE ${timezone})::int AS weekday,
                   EXTRACT(HOUR  FROM "joinedAt" AT TIME ZONE ${timezone})::int AS hour,
                   COUNT(*)::int AS sessions,
                   COALESCE(SUM("durationSeconds"), 0)::int AS seconds
            FROM "VoiceSession"
            WHERE "guildId" = ${guildId}
              AND "joinedAt" >= ${from}
              AND "joinedAt" < ${to}
              AND "leftAt" IS NOT NULL
            GROUP BY 1, 2
            ORDER BY 1, 2
        `,
    );
}

export type ExportRow = {
    userId: string;
    channelId: string;
    joinedAt: Date;
    leftAt: Date | null;
    durationSeconds: number | null;
};

/**
 * แถวดิบสำหรับ export
 *
 * มีเพดานเสมอ เพราะ CSV ที่ไม่จำกัดขนาดคือคำขอที่ทำให้ API ดึงข้อมูลทั้งตาราง
 * เข้า memory ได้ด้วยคำขอเดียว ฝั่งเรียกเป็นคนบอกเพดานเพื่อให้ค่าไปโผล่ในที่ที่
 * ผู้ดูแลเห็นได้ ไม่ใช่ซ่อนอยู่ในไฟล์นี้
 */
export function listSessionsForExport(input: {
    guildId: string;
    range: ReportRange;
    limit: number;
}): Promise<ExportRow[]> {
    return prisma.voiceSession.findMany({
        where: {
            guildId: input.guildId,
            joinedAt: { gte: input.range.from, lt: input.range.to },
        },
        select: {
            userId: true,
            channelId: true,
            joinedAt: true,
            leftAt: true,
            durationSeconds: true,
        },
        orderBy: { joinedAt: 'asc' },
        take: input.limit,
    });
}

/**
 * แปลงเป็น CSV
 *
 * ## ทำไมต้องมี escape เอง ไม่ใช่แค่ join ด้วยจุลภาค
 *
 * ชื่อผู้ใช้และชื่อห้องมีจุลภาค เครื่องหมายคำพูด และขึ้นบรรทัดใหม่ได้ ค่าที่ไม่ถูก
 * escape จะทำให้คอลัมน์เลื่อนทั้งไฟล์โดยที่โปรแกรมตารางไม่บอกว่าผิด
 *
 * นำหน้าค่าที่ขึ้นต้นด้วย `=`, `+`, `-`, `@` ด้วย `'` เพราะ Excel อ่านค่าพวกนั้น
 * เป็นสูตร — ชื่อ Discord ตั้งให้ขึ้นต้นด้วยอักษรพวกนี้ได้ และนั่นคือช่องทาง
 * CSV injection ที่รู้จักกันดี
 */
export function toCsv(headers: string[], rows: (string | number | null)[][]): string {
    const lines = [headers.map(escapeCell).join(',')];

    for (const row of rows) {
        lines.push(row.map(escapeCell).join(','));
    }

    // CRLF ตาม RFC 4180 — Excel บน Windows อ่าน LF ล้วนเป็นบรรทัดเดียวได้
    return lines.join('\r\n');
}

function escapeCell(value: string | number | null): string {
    if (value === null) return '';

    const text = String(value);
    const guarded = /^[=+\-@]/.test(text) ? `'${text}` : text;

    return /[",\r\n]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}
