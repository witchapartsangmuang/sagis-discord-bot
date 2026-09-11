import { timingSafeEqual } from 'node:crypto';
import Fastify from 'fastify';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import { z } from 'zod';
import { env } from '../../shared/env.js';
import { logger } from '../../shared/logger.js';
import { getGuildSettings } from '../settings/guild-settings-service.js';
import {
    effectiveMaxDurationSeconds,
    musicLimits,
    resolveMusicAvailability,
    verifyMusicBinaries,
} from './config.js';
import {
    clearPending,
    currentChannelId,
    enqueueFromDashboard,
    moveTrack,
    pause,
    removeTrack,
    resume,
    seek,
    setLoop,
    setVolume,
    shuffleUpcoming,
    skip,
    snapshot,
    stop,
} from './player.js';
import { AlertKind, raiseAlert } from '../monitoring/alert-service.js';
import { MAX_VOLUME_PERCENT, resolveInput } from './resolver.js';

const log = logger.child({ component: 'music-control' });

/**
 * ประตูที่ Dashboard ใช้สั่งงานคิวเพลง — เปิดอยู่ใน process ของ **bot** เท่านั้น
 *
 * ## ทำไมต้องมีเซิร์ฟเวอร์อีกตัว
 *
 * คิวและ `VoiceConnection` มีอยู่จริงเฉพาะใน process นี้ (เหตุผลเต็มอยู่ที่
 * `MUSIC_CONTROL_PORT` ใน `shared/env.ts`) API เป็นคนละ process จึงสั่งงานมัน
 * ตรง ๆ ไม่ได้ ต้องฝากผ่านช่องทางนี้
 *
 * ## สิ่งที่ที่นี่ **ไม่ทำ** และห้ามทำ
 *
 * ที่นี่ไม่ตรวจว่าใครเป็นใครและมีสิทธิ์ใน guild ไหน มันเชื่อทุกคำขอที่มี token
 * ถูกต้อง การตรวจสิทธิ์เป็นหน้าที่ของ `requireGuildAccess` ที่ฝั่ง API ตาม
 * FR-AUTH-02 ซึ่งถาม Discord ใหม่ทุกครั้ง การย้ายด่านนั้นมาไว้ที่นี่ด้วยจะแปลว่า
 * มีสองที่ที่ตัดสินสิทธิ์ แล้ววันหนึ่งมันจะไม่ตรงกันโดยไม่มีใครรู้ว่าที่ไหนถูก
 *
 * เพราะที่นี่ไม่มีด่านสิทธิ์ มันจึงต้อง bind `127.0.0.1` เท่านั้นและต้องมี token
 * — เขียนไว้ตรงนี้เพราะเป็นเงื่อนไขที่ทำให้ย่อหน้าข้างบนยังเป็นจริงอยู่
 */
const CONTROL_HOST = '127.0.0.1';

const guildParams = z.object({ guildId: z.string().regex(/^\d{17,20}$/) });
const trackParams = guildParams.extend({ trackId: z.string().uuid() });

const enqueueBody = z.object({
    /** รับได้ทั้งลิงก์และคำค้น เหมือนช่อง song ของ /play */
    query: z.string().min(1).max(500),
    /** ผู้ดูแลที่กดจากหน้าเว็บ — บันทึกไว้เพื่อให้คิวบอกได้ว่าใครสั่ง */
    requestedByUserId: z.string().regex(/^\d{17,20}$/),
});

const moveBody = z.object({ toIndex: z.number().int().min(0).max(500) });
const loopBody = z.object({ mode: z.enum(['OFF', 'TRACK', 'QUEUE']) });
const volumeBody = z.object({ percent: z.number().int().min(0).max(MAX_VOLUME_PERCENT) });
const seekBody = z.object({ positionSeconds: z.number().int().min(0).max(86_400) });

/**
 * เทียบ token แบบไม่รั่วเวลา
 *
 * `===` ของสตริงหยุดเทียบทันทีที่เจอตัวอักษรต่างกัน เวลาที่ใช้จึงบอกใบ้ได้ว่า
 * เดาถูกไปกี่ตัว การเทียบทั้งก้อนเสมอปิดช่องนั้น ส่วนความยาวที่ไม่เท่ากันต้อง
 * ตัดทิ้งก่อน เพราะ `timingSafeEqual` โยน error เมื่อขนาดสองฝั่งต่างกัน
 */
function tokenMatches(candidate: string, expected: string): boolean {
    const a = Buffer.from(candidate);
    const b = Buffer.from(expected);

    if (a.length !== b.length) return false;

    return timingSafeEqual(a, b);
}

export type ControlServerHandle = { stop: () => Promise<void> };

/**
 * เปิดเซิร์ฟเวอร์ควบคุม — คืน `null` เมื่อยังไม่ได้ตั้ง token
 *
 * ไม่ทำให้ bot boot ล้ม ด้วยหลักเดียวกับ `verifyMusicBinaries()` คือฟีเจอร์เสริม
 * ที่ตั้งค่าไม่ครบต้องไม่ทำให้ rule engine ไม่ทำงาน (NFR-01) ผลของการขาด token
 * คือหน้าจัดการคิวใช้ไม่ได้ ส่วน `/play` ใน Discord ยังทำงานเหมือนเดิมทุกอย่าง
 */
export async function startMusicControlServer(): Promise<ControlServerHandle | null> {
    const token = env.MUSIC_CONTROL_TOKEN;

    if (!token) {
        log.warn('ยังไม่ได้ตั้ง MUSIC_CONTROL_TOKEN — หน้าจัดการคิวบน Dashboard จะใช้ไม่ได้');
        return null;
    }

    /**
     * ตรวจ binary ครั้งเดียวตอนเปิด ไม่ตรวจซ้ำทุกครั้งที่หน้าเว็บถามสถานะ
     *
     * หน้าจัดการคิว poll สถานะเป็นระยะ การ `accessSync()` ทุกรอบจะกลายเป็นการ
     * แตะ filesystem ถี่ ๆ เพื่อตอบคำถามที่คำตอบไม่เปลี่ยนจนกว่าจะ restart อยู่ดี
     */
    const binaryProblems = verifyMusicBinaries();

    /**
     * cast จำเป็นด้วยเหตุผลเดียวกับที่ `api/app.ts` ต้อง cast — type ของ pino
     * กับของ Fastify ต่างกันที่ `msgPrefix` แม้ object เดียวกันจะใช้ได้จริง
     * eslint มองว่า cast นี้เกิน แต่ถอดออกแล้ว `tsc` ไม่ผ่าน
     */
    const app: FastifyInstance = Fastify({
        // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-assertion
        loggerInstance: log as FastifyBaseLogger,
    });

    app.addHook('onRequest', async (request, reply) => {
        const header = request.headers.authorization ?? '';
        const presented = header.startsWith('Bearer ') ? header.slice(7) : '';

        if (!tokenMatches(presented, token)) {
            await reply.code(401).send({ error: 'unauthorized' });
        }
    });

    /** สถานะทั้งก้อนที่หน้าเว็บต้องใช้ — คำขอเดียว ไม่ต้องยิงหลายรอบ */
    app.get('/internal/music/:guildId/state', async (request, reply) => {
        const params = guildParams.parse(request.params);
        const settings = await getGuildSettings(params.guildId);

        return reply.send({
            availability: resolveMusicAvailability(settings),
            binaryProblems,
            limits: {
                ...musicLimits(),
                maxDurationSeconds: effectiveMaxDurationSeconds(settings),
            },
            player: snapshot(params.guildId),
        });
    });

    /**
     * เติมเพลงเข้าคิวจากหน้าเว็บ
     *
     * ตรวจ availability ซ้ำที่นี่ ทั้งที่หน้าเว็บก็เห็นสถานะอยู่แล้ว เพราะสิ่งที่
     * หน้าเว็บเห็นคือค่าจากตอนที่มัน poll ครั้งล่าสุด ระหว่างนั้นผู้ดูแลอีกคนอาจ
     * เพิ่งปิดฟีเจอร์เพลงไป การเชื่อหน้าจอเท่ากับเชื่อข้อมูลที่เก่ากว่าความจริง
     */
    app.post('/internal/music/:guildId/tracks', async (request, reply) => {
        const params = guildParams.parse(request.params);
        const body = enqueueBody.parse(request.body);

        const settings = await getGuildSettings(params.guildId);
        const availability = resolveMusicAvailability(settings);

        if (!availability.available) {
            return reply.send({ ok: false, reason: availability.blockers.join(' · ') });
        }

        /**
         * ตรวจว่า bot อยู่ในห้องไหม **ก่อน** เรียก yt-dlp
         *
         * `enqueueFromDashboard()` ตรวจให้อยู่แล้ว แต่ถ้าปล่อยให้ไปตกด่านนั้น
         * เราจะเสียเวลาอ่าน metadata ราวสิบวินาทีทิ้งไปทุกครั้ง แล้วผู้ใช้ก็นั่ง
         * รอปุ่มค้างเพื่อจะได้คำตอบที่รู้ตั้งแต่วินาทีแรกว่าเป็นอะไร
         */
        if (!currentChannelId(params.guildId)) {
            return reply.send({
                ok: false,
                reason: 'bot ไม่ได้อยู่ในห้อง voice — ให้คนในห้องเริ่มด้วย /play ก่อน แล้วค่อยเติมจากหน้านี้',
            });
        }

        const resolved = await resolveInput({
            input: body.query,
            maxDurationSeconds: effectiveMaxDurationSeconds(settings),
        });

        if (!resolved.ok) return reply.send({ ok: false, reason: resolved.reason });

        const result = enqueueFromDashboard(
            params.guildId,
            {
                ...resolved.track,
                requestedByUserId: body.requestedByUserId,
                fromDashboard: true,
            },
            musicLimits().maxQueueSize,
        );

        return reply.send(result);
    });

    app.post('/internal/music/:guildId/skip', async (request, reply) => {
        const params = guildParams.parse(request.params);

        return reply.send(skip(params.guildId));
    });

    app.post('/internal/music/:guildId/stop', async (request, reply) => {
        const params = guildParams.parse(request.params);

        return reply.send(stop(params.guildId));
    });

    app.delete('/internal/music/:guildId/tracks/:trackId', async (request, reply) => {
        const params = trackParams.parse(request.params);

        return reply.send(removeTrack(params.guildId, params.trackId));
    });

    app.post('/internal/music/:guildId/tracks/:trackId/move', async (request, reply) => {
        const params = trackParams.parse(request.params);
        const body = moveBody.parse(request.body);

        return reply.send(moveTrack(params.guildId, params.trackId, body.toIndex));
    });

    /** ล้างเฉพาะคิวที่รออยู่ เพลงปัจจุบันเล่นต่อ — ต่างจาก `stop` ที่ตัดกลางคัน */
    app.delete('/internal/music/:guildId/tracks', async (request, reply) => {
        const params = guildParams.parse(request.params);

        return reply.send(clearPending(params.guildId));
    });

    /**
     * กลุ่มคำสั่งควบคุมการเล่น — ทุกตัวทำงานกับ player ที่มีอยู่แล้วเท่านั้น
     *
     * ไม่มีตัวไหนพา bot เข้าห้องได้ ด้วยเหตุผลเดียวกับที่อธิบายไว้ที่หัวกลุ่ม
     * "ทางเข้าของ Dashboard" ใน `player.ts` — หน้าเว็บไม่มีบริบทของห้องที่ผู้สั่งอยู่
     */
    app.post('/internal/music/:guildId/pause', async (request, reply) => {
        const params = guildParams.parse(request.params);

        return reply.send(pause(params.guildId));
    });

    app.post('/internal/music/:guildId/resume', async (request, reply) => {
        const params = guildParams.parse(request.params);

        return reply.send(resume(params.guildId));
    });

    app.post('/internal/music/:guildId/loop', async (request, reply) => {
        const params = guildParams.parse(request.params);
        const body = loopBody.parse(request.body);

        return reply.send(setLoop(params.guildId, body.mode));
    });

    app.post('/internal/music/:guildId/shuffle', async (request, reply) => {
        const params = guildParams.parse(request.params);

        return reply.send(shuffleUpcoming(params.guildId));
    });

    app.post('/internal/music/:guildId/volume', async (request, reply) => {
        const params = guildParams.parse(request.params);
        const body = volumeBody.parse(request.body);

        return reply.send(setVolume(params.guildId, body.percent));
    });

    app.post('/internal/music/:guildId/seek', async (request, reply) => {
        const params = guildParams.parse(request.params);
        const body = seekBody.parse(request.body);

        return reply.send(seek(params.guildId, body.positionSeconds));
    });

    /**
     * zod ที่ throw ออกมาจาก handler = ค่าที่ API ส่งมาผิดรูป ไม่ใช่ bot พัง
     *
     * ตอบ 400 แทน 500 เพื่อให้ log ฝั่ง bot ไม่เต็มไปด้วย error ที่อ่านแล้วเข้าใจ
     * ว่าตัวเองมีปัญหา ทั้งที่ต้นเหตุอยู่ที่ผู้เรียก
     */
    app.setErrorHandler(async (error, _request, reply) => {
        if (error instanceof z.ZodError) {
            return reply.code(400).send({ error: 'invalid_input', issues: error.issues });
        }

        log.error({ err: error }, 'music control request failed');

        return reply.code(500).send({ error: 'internal_error' });
    });

    /**
     * เปิด port ไม่ได้ต้องไม่ทำให้ bot ตาย
     *
     * ช่องนี้เป็นของหน้าจัดการคิวบน Dashboard เท่านั้น — `/play` ใน Discord
     * และระบบบังคับใช้กฎ voice ไม่ได้พึ่งมันเลย ถ้าปล่อยให้ throw ขึ้นไป
     * `startBot()` จะล้มทั้งตัวและ **การบังคับใช้กฎหยุดทำงาน** เพราะฟีเจอร์เสริม
     * ตัวเดียว ซึ่งเป็นความผิดพลาดแบบเดียวกับการทำให้ `OPENAI_API_KEY` เป็น required
     *
     * เคสที่เจอจริง: รัน bot ซ้อนสองตัว ตัวที่สองตายด้วย EADDRINUSE ทั้งที่
     * gateway, rule engine และ job runner ขึ้นครบแล้ว
     */
    try {
        await app.listen({ host: CONTROL_HOST, port: env.MUSIC_CONTROL_PORT });
    } catch (error) {
        const message = error instanceof Error ? error.message : String(error);

        log.error(
            { err: error, host: CONTROL_HOST, port: env.MUSIC_CONTROL_PORT },
            'music control server failed to listen — dashboard queue page disabled, bot continues',
        );

        await raiseAlert({
            kind: AlertKind.MusicControlUnavailable,
            severity: 'WARNING',
            message:
                `เปิดช่องสั่งงานคิวเพลงที่ port ${env.MUSIC_CONTROL_PORT} ไม่ได้ — ` +
                'หน้าจัดการคิวบน Dashboard ใช้ไม่ได้ แต่ /play และระบบ voice guard ทำงานปกติ',
            detail: message,
        });

        await app.close().catch(() => undefined);
        return null;
    }

    log.info({ host: CONTROL_HOST, port: env.MUSIC_CONTROL_PORT }, 'music control server listening');

    return { stop: () => app.close() };
}
