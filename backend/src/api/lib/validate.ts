import type { FastifyReply } from 'fastify';
import type { z } from 'zod';

/**
 * NFR-05 — validate input ทุกจุดที่รับข้อมูลจากภายนอก
 *
 * คืน `null` และตอบ 400 ให้เรียบร้อยเมื่อไม่ผ่าน เพื่อให้ handler เขียนสั้น ๆ ว่า
 * `const body = parse(schema, request.body, reply); if (!body) return;`
 */
export function parse<T extends z.ZodType>(
    schema: T,
    input: unknown,
    reply: FastifyReply,
): z.infer<T> | null {
    const result = schema.safeParse(input);

    if (!result.success) {
        void reply.code(400).send({
            error: 'invalid_input',
            message: 'ข้อมูลที่ส่งมาไม่ถูกต้อง',
            issues: result.error.issues.map((issue) => ({
                path: issue.path.join('.'),
                message: issue.message,
            })),
        });
        return null;
    }

    return result.data;
}

/** Discord snowflake — ตัวเลข 17–20 หลัก */
export const snowflakeRegex = /^\d{17,20}$/;
