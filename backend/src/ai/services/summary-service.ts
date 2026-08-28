import { ChannelType } from 'discord.js';
import type { Client, Guild } from 'discord.js';
import { prisma } from '../../database/prisma.js';
import { getGuildSettings } from '../../modules/settings/guild-settings-service.js';
import { env } from '../../shared/env.js';
import { logger } from '../../shared/logger.js';
import { startOfDayIn, hourIn } from '../../shared/time.js';
import { guildProvider, requireGuildAiConfig, resolveAiAvailability } from '../config.js';
import { buildGuildFacts } from '../prompts/ask-prompt.js';
import {
    SUMMARY_INSTRUCTION,
    SUMMARY_PROMPT_VERSION,
    buildSummaryInput,
} from '../prompts/summary-prompt.js';
import { ASK_SCHEMA_VERSION, askAnswerSchema, askJsonSchema } from '../schemas/ask-schema.js';
import { recordAiRequest } from './request-log.js';
import { callStructured } from './responses-client.js';

const log = logger.child({ component: 'ai-summary' });

/** ชื่อ feature ที่คอมเมนต์ของ `AIRequestLog` ระบุไว้ตั้งแต่ต้น */
const FEATURE = 'SUMMARIZE';

/**
 * actor ของงานที่ไม่มีคนกด
 *
 * `AIRequestLog.actorUserId` เป็น NOT NULL เพราะทุกคำขอที่ผ่านมามีคนสั่ง ค่านี้
 * ทำให้แยกออกได้ทันทีว่าแถวไหนเกิดจากตัวจับเวลา ไม่ใช่จากผู้ใช้คนไหน — สำคัญตอน
 * ไล่ดูว่าโควตาถูกใช้ไปกับอะไร
 */
const SYSTEM_ACTOR = 'system:daily-summary';

/**
 * FR-AI ระยะที่ 5 ข้อ 8 — Daily Summary แบบ read-only
 *
 * ## ทำไมไม่มีตารางใหม่มาจำว่าส่งไปหรือยัง
 *
 * `AIRequestLog` บันทึกทุกคำขอพร้อม `feature` และ `createdAt` อยู่แล้ว การถามว่า
 * "วันนี้ guild นี้มีแถว SUMMARIZE ที่สำเร็จแล้วหรือยัง" ตอบได้จากตารางนั้นตรง ๆ
 * ด้วย index ที่มีอยู่ (`guildId, createdAt`) การเพิ่มตารางสถานะอีกใบแปลว่ามีสอง
 * แหล่งความจริงที่ต้องตรงกัน แล้ววันหนึ่งมันจะไม่ตรง
 *
 * ผลพลอยได้: การกันส่งซ้ำอยู่รอด restart โดยไม่ต้องทำอะไรเพิ่มเลย
 */
export async function runDailySummaries(client: Client): Promise<void> {
    if (!env.AI_DAILY_SUMMARY_ENABLED) return;

    for (const guild of client.guilds.cache.values()) {
        try {
            await summariseGuild(guild);
        } catch (error) {
            // guild หนึ่งล้มต้องไม่หยุด guild ที่เหลือ
            log.warn({ err: error, guildId: guild.id }, 'daily summary failed');
        }
    }
}

async function summariseGuild(guild: Guild): Promise<void> {
    const settings = await getGuildSettings(guild.id);

    /**
     * ไม่มีช่อง mod-log = ไม่ทำอะไรเลย
     *
     * เป็นการ opt-in ของแต่ละ server โดยไม่ต้องมี flag เพิ่ม — ช่องที่ผู้ดูแล
     * ตั้งเองคือการบอกว่า "ยินดีให้ bot โพสต์ที่นี่" ส่วน `notificationChannelId`
     * จงใจไม่นับ เพราะช่องนั้นมีไว้แจ้งว่าระบบมีปัญหา ไม่ใช่บันทึกประจำวัน
     */
    if (!settings.modLogChannelId) return;

    if (!resolveAiAvailability(settings).available) return;

    // โพสต์วันละครั้ง ตามเวลาท้องถิ่นของ server นั้น
    if (hourIn(new Date(), settings.timezone) !== env.AI_DAILY_SUMMARY_HOUR) return;

    const dayStart = startOfDayIn(new Date(), settings.timezone);

    const alreadySent = await prisma.aIRequestLog.count({
        where: {
            guildId: guild.id,
            feature: FEATURE,
            status: 'SUCCESS',
            createdAt: { gte: dayStart },
        },
    });

    if (alreadySent > 0) return;

    const channel = guild.channels.cache.get(settings.modLogChannelId);

    if (channel?.type !== ChannelType.GuildText) {
        log.warn({ guildId: guild.id }, 'ช่อง mod-log ที่ตั้งไว้ไม่ใช่ text channel — ข้ามสรุปวันนี้');
        return;
    }

    const channelNames = new Map<string, string>();
    const roleNames = new Map<string, string>();

    for (const [id, entry] of guild.channels.cache) channelNames.set(id, entry.name);
    for (const [id, role] of guild.roles.cache) roleNames.set(id, role.name);

    const bundle = await buildGuildFacts({
        guildId: guild.id,
        timezone: settings.timezone,
        channelNames,
        roleNames,
        now: new Date(),
    });

    let config;
    try {
        config = await requireGuildAiConfig(settings, null);
    } catch (error) {
        log.warn({ err: error, guildId: guild.id }, 'ตั้งค่า AI ไม่ครบ ข้ามสรุปวันนี้');
        return;
    }

    const logBase = {
        guildId: guild.id,
        actorUserId: SYSTEM_ACTOR,
        feature: FEATURE,
        promptVersion: SUMMARY_PROMPT_VERSION,
        schemaVersion: ASK_SCHEMA_VERSION,
        provider: guildProvider(settings).id,
        model: config.model,
    };

    const startedAt = Date.now();
    const result = await callStructured({
        apiKey: config.apiKey,
        baseUrl: config.baseUrl,
        apiStyle: config.apiStyle,
        model: config.model,
        timeoutMs: config.timeoutMs,
        maxRetries: config.maxRetries,
        maxOutputTokens: config.maxOutputTokens,
        instruction: SUMMARY_INSTRUCTION,
        input: buildSummaryInput(bundle.facts),
        schemaName: 'daily_summary',
        schema: askJsonSchema,
    });
    const latencyMs = Date.now() - startedAt;

    if (!result.ok) {
        await recordAiRequest({
            ...logBase,
            status: result.kind,
            latencyMs,
            errorCode: result.message.slice(0, 200),
        });

        return;
    }

    let parsed;
    try {
        parsed = askAnswerSchema.safeParse(JSON.parse(result.raw));
    } catch {
        parsed = { success: false as const, error: undefined };
    }

    if (!parsed.success) {
        await recordAiRequest({
            ...logBase,
            status: 'SCHEMA_REJECTED',
            latencyMs,
            inputTokens: result.inputTokens,
            outputTokens: result.outputTokens,
            errorCode: 'schema',
        });

        // AC-AI-05 — ผิด schema ต้องไม่ถูกโพสต์ให้ใครอ่าน
        return;
    }

    const cited = parsed.data.citedRecordIds.filter((id) => bundle.knownIds.has(id));

    let answer = parsed.data.answer;
    for (const [hashed, userId] of bundle.memberMap) {
        answer = answer.replaceAll(hashed, `<@${userId}>`);
    }

    const lines = [
        `📊 **สรุปประจำวัน** — ${new Date().toLocaleDateString('th-TH', { timeZone: settings.timezone })}`,
        '',
        answer,
    ];

    if (!parsed.data.confident) {
        lines.push('', '⚠️ ข้อมูลของวันนี้ไม่พอจะสรุปได้ครบ');
    }

    if (parsed.data.limitations) {
        lines.push(`-# ข้อจำกัด: ${parsed.data.limitations}`);
    }

    lines.push(`-# ${config.model} · อ้างอิง ${cited.length} รายการ · AI ไม่มีอำนาจแก้กฎหรือลงโทษใคร`);

    /**
     * เขียน log **ก่อน** ส่งข้อความ
     *
     * ถ้าส่งก่อนแล้ว process ตายระหว่างเขียน log รอบถัดไปจะไม่เห็นว่าเคยส่งแล้ว
     * แล้วโพสต์ซ้ำ ส่วนลำดับนี้ผิดพลาดได้ทางเดียวคือ "log ว่าส่งแล้วแต่ส่งไม่ออก"
     * ซึ่งแปลว่าวันนั้นไม่มีสรุป — เงียบไปหนึ่งวันดีกว่าสแปมห้องของผู้ดูแล
     */
    await recordAiRequest({
        ...logBase,
        status: 'SUCCESS',
        latencyMs,
        inputTokens: result.inputTokens,
        outputTokens: result.outputTokens,
        sourceRecordIds: cited,
    });

    try {
        await channel.send({ content: lines.join('\n').slice(0, 1_900) });
        log.info({ guildId: guild.id, channelId: channel.id }, 'daily summary posted');
    } catch (error) {
        log.warn({ err: error, guildId: guild.id }, 'ส่งสรุปประจำวันไม่สำเร็จ');
    }
}
