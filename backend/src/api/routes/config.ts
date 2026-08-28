import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { prisma } from '../../database/prisma.js';
import { AuditAction, recordAudit } from '../../modules/audit/audit-service.js';
import {
    getGuildSettings,
    upsertGuildSettings,
} from '../../modules/settings/guild-settings-service.js';
import { parse, snowflakeRegex } from '../lib/validate.js';
import { requireGuildAccess } from '../plugins/auth.js';

/**
 * Export / Import การตั้งค่าของ server
 *
 * ## ทำไมต้องมี
 *
 * ทุกอย่างที่ผู้ดูแลตั้งไว้ — กฎรายห้อง ตารางเวลา รายชื่อยกเว้น — อยู่ในฐานข้อมูล
 * เดียวที่ไม่มีทางสำรองด้วยตัวเองจากหน้าเว็บ ถ้าตั้งผิดแล้วอยากย้อนกลับ หรืออยาก
 * ย้ายค่าที่ปรับมานานไป server ใหม่ ทางเดียวคือนั่งกรอกใหม่ทีละห้อง
 *
 * ## สิ่งที่ **ไม่อยู่** ในไฟล์ export โดยเจตนา
 *
 * - `aiApiKeyCipher` และทุก field ของ credential — AC-AI-06 ห้าม ciphertext ออก API
 *   ทุกกรณี และไฟล์ที่ผู้ดูแลดาวน์โหลดไปเก็บในเครื่อง เป็นที่ที่ควบคุมไม่ได้ที่สุด
 * - ประวัติทั้งหมด (event, cooldown, audit, appeal) — เป็นข้อมูลของสมาชิก ไม่ใช่
 *   การตั้งค่า และมี retention ของตัวเองตาม §11 การให้ดาวน์โหลดออกไปเก็บถาวร
 *   ทำให้ retention ที่ระบบบังคับอยู่ไม่มีความหมาย
 *
 * ## Import เป็นการ merge ไม่ใช่ replace
 *
 * ไม่มี endpoint ไหนในไฟล์นี้ลบของที่มีอยู่ — กฎที่มี `channelId` ตรงกันถูกทับ
 * ที่เหลือถูกเพิ่ม การ replace ต้องลบกฎที่ไม่มีในไฟล์ทิ้ง ซึ่งแปลว่าไฟล์เก่าหนึ่งไฟล์
 * ลบงานทั้งเดือนได้ด้วยการกดผิดครั้งเดียว ผู้ดูแลที่อยากได้ผลแบบ replace ยังลบ
 * ของที่ไม่ต้องการเองได้จากหน้าที่มันอยู่ ซึ่งเห็นว่ากำลังลบอะไร
 */

const guildParams = z.object({ guildId: z.string().regex(snowflakeRegex) });

/** ขึ้นเลขเมื่อรูปร่างของไฟล์เปลี่ยนจนของเก่าอ่านไม่ได้ */
const CONFIG_VERSION = 1;

/**
 * ค่าที่ยกไปด้วยได้
 *
 * ไม่รวม channel id ใด ๆ โดยเจตนา — `notificationChannelId`, `modLogChannelId`,
 * `tempVoiceHubChannelId` ชี้ไปที่ห้องของ server เดิม ซึ่งไม่มีอยู่ใน server ใหม่
 * การยกไปด้วยจะได้ค่าที่ชี้ไปที่ห้องที่ไม่มีจริง แล้วฟีเจอร์เงียบโดยไม่มี error
 */
const portableSettings = z.object({
    timezone: z.string().min(1).max(64),
    warningEnabled: z.boolean(),
    dmNotificationsEnabled: z.boolean(),
    leaveEventRetentionDays: z.number().int().min(1).max(365),
    sessionTrackingEnabled: z.boolean(),
    sessionRetentionDays: z.number().int().min(1).max(365),
    tempVoiceNameTemplate: z.string().min(1).max(90),
    tempVoiceUserLimit: z.number().int().min(0).max(99),
    afkAutoMoveEnabled: z.boolean(),
    afkTimeoutSeconds: z.number().int().min(60).max(21_600),
});

const ruleShape = z.object({
    channelId: z.string().regex(snowflakeRegex),
    windowSeconds: z.number().int().min(10).max(86_400),
    allowedLeaveCount: z.number().int().min(0).max(100),
    cooldownSeconds: z.number().int().min(10).max(86_400),
    countChannelMoves: z.boolean(),
    enabled: z.boolean(),
    progressiveEnabled: z.boolean(),
    progressiveSteps: z.array(z.number().int().min(10).max(86_400)).max(10),
    escalationResetSeconds: z.number().int().min(60).max(2_592_000),
});

const scheduleShape = z.object({
    channelId: z.string().regex(snowflakeRegex),
    dayOfWeek: z.number().int().min(0).max(6),
    startMinute: z.number().int().min(0).max(1_439),
    endMinute: z.number().int().min(0).max(1_439),
    windowSeconds: z.number().int().min(10).max(86_400).nullable(),
    allowedLeaveCount: z.number().int().min(0).max(100).nullable(),
    cooldownSeconds: z.number().int().min(10).max(86_400).nullable(),
    enabled: z.boolean(),
    priority: z.number().int().min(0).max(1_000),
    note: z.string().max(200).nullable(),
});

const exemptionShape = z.object({
    kind: z.enum(['USER', 'ROLE']),
    targetId: z.string().regex(snowflakeRegex),
    note: z.string().max(200).nullable(),
});

/**
 * `guildId` ในไฟล์เป็นข้อมูลประกอบเท่านั้น **ไม่ถูกใช้เลือกเป้าหมาย**
 *
 * FR-AUTH-02 — เป้าหมายมาจาก URL ที่ผ่าน `requireGuildAccess` แล้วเสมอ ถ้าอ่าน
 * จากไฟล์ ใครก็แก้ไฟล์ให้ชี้ไป server อื่นแล้วเขียนทับค่าของ server นั้นได้
 */
const importBody = z.object({
    version: z.number().int(),
    guildId: z.string().optional(),
    settings: portableSettings.partial().optional(),
    rules: z.array(ruleShape).max(500).optional(),
    schedules: z.array(scheduleShape).max(500).optional(),
    exemptions: z.array(exemptionShape).max(500).optional(),
});

export const configRoutes: FastifyPluginAsync = async (app) => {
    app.get('/api/guilds/:guildId/config/export', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const { guildId } = params;

        const [settings, rules, schedules, exemptions] = await Promise.all([
            getGuildSettings(guildId),
            prisma.voiceRule.findMany({ where: { guildId }, orderBy: { channelId: 'asc' } }),
            prisma.scheduledRule.findMany({
                where: { guildId },
                orderBy: [{ channelId: 'asc' }, { dayOfWeek: 'asc' }, { startMinute: 'asc' }],
            }),
            prisma.guildExemption.findMany({ where: { guildId }, orderBy: { targetId: 'asc' } }),
        ]);

        void recordAudit({
            guildId,
            actorUserId: user.discordUserId,
            action: AuditAction.ConfigExported,
            result: 'SUCCESS',
            detail: `rules=${rules.length} schedules=${schedules.length} exemptions=${exemptions.length}`,
        });

        return reply.send({
            version: CONFIG_VERSION,
            exportedAt: new Date().toISOString(),
            guildId,
            /**
             * ผ่าน schema เดียวกับตอน import
             *
             * ทำให้ไฟล์ที่ export ออกไปนำเข้ากลับได้เสมอโดยไม่ต้องเดา และถ้ามีใคร
             * เพิ่ม field ลงฝั่งหนึ่งโดยลืมอีกฝั่ง `parse()` จะตัดทิ้งให้เห็นทันที
             */
            settings: portableSettings.parse(settings),
            rules: rules.map((rule) => ruleShape.parse(rule)),
            schedules: schedules.map((schedule) => scheduleShape.parse(schedule)),
            exemptions: exemptions.map((exemption) => exemptionShape.parse(exemption)),
        });
    });

    app.post('/api/guilds/:guildId/config/import', async (request, reply) => {
        const params = parse(guildParams, request.params, reply);
        if (!params) return reply;

        const user = await requireGuildAccess(request, reply, params.guildId);
        if (!user) return reply;

        const body = parse(importBody, request.body, reply);
        if (!body) return reply;

        if (body.version !== CONFIG_VERSION) {
            return reply.code(400).send({
                error: 'unsupported_version',
                message: `ไฟล์นี้เป็นเวอร์ชัน ${body.version} แต่ระบบอ่านได้เฉพาะเวอร์ชัน ${CONFIG_VERSION}`,
            });
        }

        const { guildId } = params;
        const applied = { settings: false, rules: 0, schedules: 0, exemptions: 0 };

        if (body.settings) {
            await upsertGuildSettings(guildId, body.settings);
            applied.settings = true;
        }

        for (const rule of body.rules ?? []) {
            const { channelId, ...values } = rule;

            /**
             * `version` เพิ่มขึ้นทุกครั้งที่ทับของเดิม
             *
             * AC-AI-02 ใช้เลขนี้อ้างว่าการระงับครั้งหนึ่งตัดสินด้วยกฎรุ่นไหน การนำเข้า
             * ที่เปลี่ยนค่ากฎโดยไม่ขยับเวอร์ชัน จะทำให้คำอธิบายย้อนหลังอ้างเวอร์ชัน
             * เดิมทั้งที่เนื้อกฎเปลี่ยนไปแล้ว
             */
            await prisma.voiceRule.upsert({
                where: { guildId_channelId: { guildId, channelId } },
                create: { guildId, channelId, ...values },
                update: { ...values, version: { increment: 1 } },
            });

            applied.rules += 1;
        }

        for (const schedule of body.schedules ?? []) {
            /**
             * ตารางเวลาไม่มี unique key ทางธุรกิจ จึงเช็คซ้ำเอง
             *
             * ห้อง + วัน + ช่วงเวลา ที่ตรงกันเป๊ะถือว่าเป็นแถวเดียวกัน การนำเข้าไฟล์
             * เดิมซ้ำสองครั้งจึงไม่ได้ตารางซ้อนกันสองชุด
             */
            const duplicate = await prisma.scheduledRule.findFirst({
                where: {
                    guildId,
                    channelId: schedule.channelId,
                    dayOfWeek: schedule.dayOfWeek,
                    startMinute: schedule.startMinute,
                    endMinute: schedule.endMinute,
                },
                select: { id: true },
            });

            if (duplicate) {
                await prisma.scheduledRule.update({ where: { id: duplicate.id }, data: schedule });
            } else {
                await prisma.scheduledRule.create({
                    data: { ...schedule, guildId, createdBy: user.discordUserId },
                });
            }

            applied.schedules += 1;
        }

        for (const exemption of body.exemptions ?? []) {
            await prisma.guildExemption.upsert({
                where: {
                    guildId_kind_targetId: {
                        guildId,
                        kind: exemption.kind,
                        targetId: exemption.targetId,
                    },
                },
                create: { ...exemption, guildId, createdBy: user.discordUserId },
                update: { note: exemption.note },
            });

            applied.exemptions += 1;
        }

        await recordAudit({
            guildId,
            actorUserId: user.discordUserId,
            action: AuditAction.ConfigImported,
            result: 'SUCCESS',
            detail:
                `settings=${String(applied.settings)} rules=${applied.rules} ` +
                `schedules=${applied.schedules} exemptions=${applied.exemptions}`,
        });

        return reply.send({ applied });
    });
};
