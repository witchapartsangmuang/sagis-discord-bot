import { ActionRowBuilder, ButtonBuilder, ButtonStyle } from 'discord.js';
import { prisma } from '../../database/prisma.js';
import { logger } from '../../shared/logger.js';

const log = logger.child({ component: 'ai-feedback' });

/**
 * FR-AI-13 — ผู้ใช้บอกได้ว่าคำตอบมีประโยชน์หรือไม่
 *
 * ## ทำไมเป็นปุ่ม ไม่ใช่คำสั่งแยก
 *
 * feedback ที่ต้องพิมพ์คำสั่งใหม่พร้อม id ของคำตอบ จะไม่มีใครส่งเลย ปุ่มที่ติดมา
 * กับคำตอบเป็นทางเดียวที่ต้นทุนของการให้ feedback ต่ำพอจะได้ข้อมูลจริง
 *
 * ## customId เก็บอะไร
 *
 * `ai-feedback:<up|down>:<requestLogId>` — Discord ให้พื้นที่ 100 ตัวอักษร และ
 * cuid ยาว 25 ตัว จึงพอสบาย ๆ ที่สำคัญคือ **ไม่เก็บ userId ใน customId**
 * เพราะปุ่มบนข้อความ ephemeral มีแค่เจ้าของที่เห็น และเราอ่าน `interaction.user.id`
 * ของคนที่กดได้อยู่แล้ว — ค่าที่มาจาก customId เป็นค่าที่ client ส่งกลับมา
 * จึงไม่ควรใช้ตัดสินว่าใครเป็นใคร
 */

const PREFIX = 'ai-feedback';

export function buildFeedbackRow(requestLogId: string): ActionRowBuilder<ButtonBuilder> {
    return new ActionRowBuilder<ButtonBuilder>().addComponents(
        new ButtonBuilder()
            .setCustomId(`${PREFIX}:up:${requestLogId}`)
            .setLabel('มีประโยชน์')
            .setEmoji('👍')
            .setStyle(ButtonStyle.Secondary),
        new ButtonBuilder()
            .setCustomId(`${PREFIX}:down:${requestLogId}`)
            .setLabel('ไม่ถูกต้อง')
            .setEmoji('👎')
            .setStyle(ButtonStyle.Secondary),
    );
}

export type ParsedFeedback = { helpful: boolean; requestLogId: string };

/** คืน `null` เมื่อ customId ไม่ใช่ของฟีเจอร์นี้ หรือรูปแบบไม่ตรง */
export function parseFeedbackCustomId(customId: string): ParsedFeedback | null {
    const [prefix, verdict, requestLogId] = customId.split(':');

    if (prefix !== PREFIX || !requestLogId) return null;
    if (verdict !== 'up' && verdict !== 'down') return null;

    return { helpful: verdict === 'up', requestLogId };
}

export type FeedbackOutcome = 'RECORDED' | 'UPDATED' | 'NOT_FOUND' | 'FAILED';

/**
 * บันทึก feedback หนึ่งครั้งต่อคนต่อคำตอบ
 *
 * ## ทำไมกดซ้ำแล้วทับของเดิม ไม่ใช่เพิ่มแถวใหม่
 *
 * คนกดผิดปุ่มแล้วกดแก้เป็นเรื่องปกติ ถ้าเก็บทุกครั้งที่กด ยอด "มีประโยชน์"
 * กับ "ไม่ถูกต้อง" จะนับคนเดียวกันหลายรอบ แล้วตัวเลขที่เอาไปใช้ตัดสินคุณภาพ
 * ของ prompt ก็เชื่อไม่ได้
 *
 * ## ทำไมต้องเช็คว่า requestLogId มีจริงและเป็นของ guild นี้
 *
 * customId เดินทางผ่าน client ผู้ใช้แก้ค่าที่ส่งกลับมาได้ ถ้าไม่ตรวจ ใครก็เขียน
 * แถว feedback ที่อ้าง log ของ server อื่นได้ — ซึ่งเป็นการเขียนข้ามขอบเขต guild
 * แบบเดียวกับที่ AC-AI-04 ห้ามไว้ในฝั่งอ่าน
 */
export async function recordFeedback(input: {
    requestLogId: string;
    guildId: string;
    actorUserId: string;
    helpful: boolean;
}): Promise<FeedbackOutcome> {
    try {
        const request = await prisma.aIRequestLog.findFirst({
            where: { id: input.requestLogId, guildId: input.guildId },
            select: { id: true },
        });

        if (!request) return 'NOT_FOUND';

        const existing = await prisma.aIFeedback.findFirst({
            where: {
                requestId: input.requestLogId,
                actorUserId: input.actorUserId,
            },
            select: { id: true, helpful: true },
        });

        if (existing) {
            if (existing.helpful === input.helpful) return 'RECORDED';

            await prisma.aIFeedback.update({
                where: { id: existing.id },
                data: { helpful: input.helpful },
            });

            return 'UPDATED';
        }

        await prisma.aIFeedback.create({
            data: {
                requestId: input.requestLogId,
                guildId: input.guildId,
                actorUserId: input.actorUserId,
                helpful: input.helpful,
            },
        });

        return 'RECORDED';
    } catch (error) {
        // AC-AI-01 — ความล้มเหลวของงานรอบข้างต้องไม่โผล่ออกไปเป็น error ของระบบ
        log.error({ err: error, requestLogId: input.requestLogId }, 'failed to record AI feedback');
        return 'FAILED';
    }
}

/** จำนวน 👍/👎 ต่อคำขอ — ใช้แสดงในหน้า Prompt History */
export async function countFeedback(requestIds: string[]): Promise<
    Map<string, { helpful: number; unhelpful: number }>
> {
    const counts = new Map<string, { helpful: number; unhelpful: number }>();
    if (requestIds.length === 0) return counts;

    try {
        const rows = await prisma.aIFeedback.groupBy({
            by: ['requestId', 'helpful'],
            where: { requestId: { in: requestIds } },
            _count: { _all: true },
        });

        for (const row of rows) {
            const current = counts.get(row.requestId) ?? { helpful: 0, unhelpful: 0 };

            if (row.helpful) current.helpful += row._count._all;
            else current.unhelpful += row._count._all;

            counts.set(row.requestId, current);
        }
    } catch (error) {
        log.warn({ err: error }, 'failed to count AI feedback');
    }

    return counts;
}
