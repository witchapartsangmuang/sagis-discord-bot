import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { resolveChannelNames, resolveUserDisplays } from '../../modules/discord/display-names.js';
import { buildEnforcementReport } from '../../modules/reporting/enforcement-service.js';
import {
    buildVoiceReport,
    listSessionsForExport,
    toCsv,
    type ReportRange,
} from '../../modules/reporting/report-service.js';
import { parse, snowflakeRegex } from '../lib/validate.js';
import { requireGuildAccess } from '../plugins/auth.js';

/**
 * Phase 4C ข้อ 5 — รายงานการใช้ห้อง voice และ export CSV
 *
 * ## ทำไมช่วงเวลามาจาก query string ไม่ใช่ปุ่ม "วัน/สัปดาห์" ฝั่ง backend
 *
 * หน้าเว็บรู้ว่าผู้ดูแลกำลังดูช่วงไหนอยู่แล้ว การให้ backend มีคำว่า "สัปดาห์นี้"
 * ของตัวเองแปลว่ามีสองที่ที่ตัดสินว่าสัปดาห์เริ่มวันไหน แล้ววันหนึ่งมันจะไม่ตรงกัน
 * ที่นี่รับแค่ from/to แล้วตอบตามนั้น ส่วน timezone ของการตัดวันมาจาก
 * `GuildSettings.timezone` ซึ่งเป็นค่าของ server ไม่ใช่ของเบราว์เซอร์ที่เปิดดู
 */

const guildParams = z.object({ guildId: z.string().regex(snowflakeRegex) });

/** เพดานของ CSV — ป้องกันไม่ให้คำขอเดียวลากทั้งตารางเข้า memory */
const EXPORT_LIMIT = 20_000;

/** ช่วงที่ยาวกว่านี้ทำให้ query กวาดข้อมูลหลายเดือนเพื่อตอบกราฟที่อ่านไม่ออกอยู่ดี */
const MAX_RANGE_DAYS = 180;

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * BOM ที่นำหน้าไฟล์ CSV
 *
 * เขียนด้วย `fromCharCode` แทนอักขระจริง เพราะ U+FEFF มองไม่เห็นในโค้ด — คนที่มา
 * แก้ทีหลังจะไม่รู้ว่ามีอะไรอยู่ตรงนั้นและลบทิ้งโดยไม่รู้ตัว (eslint ก็ห้ามไว้ด้วย)
 */
const BOM = String.fromCharCode(0xfeff);

const rangeQuery = z.object({
    /** ISO date หรือ datetime — ไม่ระบุ = 7 วันล่าสุด */
    from: z.string().datetime({ offset: true }).optional(),
    to: z.string().datetime({ offset: true }).optional(),
});

type RangeInput = z.infer<typeof rangeQuery>;

function resolveRange(query: RangeInput): ReportRange | { error: string } {
    const to = query.to ? new Date(query.to) : new Date();
    const from = query.from ? new Date(query.from) : new Date(to.getTime() - 7 * DAY_MS);

    if (Number.isNaN(from.getTime()) || Number.isNaN(to.getTime())) {
        return { error: 'ช่วงเวลาที่ส่งมาอ่านไม่ได้' };
    }

    if (from >= to) return { error: 'from ต้องมาก่อน to' };

    if (to.getTime() - from.getTime() > MAX_RANGE_DAYS * DAY_MS) {
        return { error: `ช่วงเวลายาวได้ไม่เกิน ${MAX_RANGE_DAYS} วัน` };
    }

    return { from, to };
}

export const reportRoutes: FastifyPluginAsync = async (app) => {
    app.get('/api/guilds/:guildId/reports/voice', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        // FR-AUTH-02 — guildId มาจาก URL ที่ client ควบคุมได้ทั้งหมด
        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const query = parse(rangeQuery, request.query, reply);
        if (!query) return reply;

        const range = resolveRange(query);
        if ('error' in range) {
            return reply.code(400).send({ error: 'invalid_range', message: range.error });
        }

        const report = await buildVoiceReport({ guildId: params.guildId, range });

        /**
         * เติมชื่อคนและชื่อห้องที่นี่ ไม่ปล่อยให้หน้าเว็บไปถามเอง
         *
         * รูปแบบเดียวกับหน้า Suspended, Appeals และ Music — Dashboard ไม่มีสิทธิ์
         * เรียก Discord REST เอง และ backend ก็ cache ผลไว้อยู่แล้ว
         */
        const [displays, channelNames] = await Promise.all([
            resolveUserDisplays(
                params.guildId,
                report.topUsers.map((row) => row.userId),
            ),
            resolveChannelNames(params.guildId),
        ]);

        return reply.send({
            ...report,
            topUsers: report.topUsers.map((row) => ({
                ...row,
                user: displays.get(row.userId) ?? null,
            })),
            topChannels: report.topChannels.map((row) => ({
                ...row,
                channelName: channelNames.get(row.channelId) ?? null,
            })),
        });
    });

    /**
     * รายงานผลของการบังคับใช้กฎ
     *
     * แยก endpoint จาก `/reports/voice` ไม่ใช่เพิ่ม field เข้าไปในตัวเดิม เพราะ
     * สองรายงานตอบคนละคำถามและถูกเปิดดูคนละจังหวะ — การรวมเป็นก้อนเดียวแปลว่า
     * คนที่เปิดดูกราฟการใช้ห้องต้องรอ query ของกรวยบังคับใช้กฎเสร็จก่อนทุกครั้ง
     */
    app.get('/api/guilds/:guildId/reports/enforcement', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        // FR-AUTH-02 — guildId มาจาก URL ที่ client ควบคุมได้ทั้งหมด
        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const query = parse(rangeQuery, request.query, reply);
        if (!query) return reply;

        const range = resolveRange(query);
        if ('error' in range) {
            return reply.code(400).send({ error: 'invalid_range', message: range.error });
        }

        const report = await buildEnforcementReport({ guildId: params.guildId, range });

        const [displays, channelNames] = await Promise.all([
            resolveUserDisplays(
                params.guildId,
                report.repeatOffenders.map((row) => row.userId),
            ),
            resolveChannelNames(params.guildId),
        ]);

        return reply.send({
            ...report,
            byChannel: report.byChannel.map((row) => ({
                ...row,
                channelName: channelNames.get(row.channelId) ?? null,
            })),
            repeatOffenders: report.repeatOffenders.map((row) => ({
                ...row,
                user: displays.get(row.userId) ?? null,
            })),
        });
    });

    /**
     * Export CSV
     *
     * ตอบเป็นไฟล์ตรง ๆ ไม่ใช่ JSON ที่หน้าเว็บต้องแปลงเอง เพราะการประกอบ CSV
     * ต้อง escape ให้ถูก (ดู `toCsv()`) การทำที่เดียวแปลว่ามีที่เดียวที่ต้องทำถูก
     */
    app.get('/api/guilds/:guildId/reports/voice.csv', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const query = parse(rangeQuery, request.query, reply);
        if (!query) return reply;

        const range = resolveRange(query);
        if ('error' in range) {
            return reply.code(400).send({ error: 'invalid_range', message: range.error });
        }

        const rows = await listSessionsForExport({
            guildId: params.guildId,
            range,
            limit: EXPORT_LIMIT,
        });

        const [displays, channelNames] = await Promise.all([
            resolveUserDisplays(
                params.guildId,
                rows.map((row) => row.userId),
            ),
            resolveChannelNames(params.guildId),
        ]);

        const csv = toCsv(
            ['userId', 'userName', 'channelId', 'channelName', 'joinedAt', 'leftAt', 'durationSeconds'],
            rows.map((row) => [
                row.userId,
                displays.get(row.userId)?.displayName ?? '',
                row.channelId,
                channelNames.get(row.channelId) ?? '',
                row.joinedAt.toISOString(),
                row.leftAt?.toISOString() ?? '',
                row.durationSeconds,
            ]),
        );

        const stamp = range.from.toISOString().slice(0, 10);

        return reply
            .header('content-type', 'text/csv; charset=utf-8')
            .header('content-disposition', `attachment; filename="voice-sessions-${stamp}.csv"`)
            /**
             * BOM นำหน้าเพื่อให้ Excel อ่านภาษาไทยออก
             *
             * ถ้าไม่มี Excel บน Windows จะเดา encoding เป็น ANSI แล้วชื่อห้องภาษาไทย
             * กลายเป็นอักขระเสีย ซึ่งเป็นสิ่งแรกที่ผู้ดูแลจะเห็นตอนเปิดไฟล์
             */
            .send(`${BOM}${csv}`);
    });
};
