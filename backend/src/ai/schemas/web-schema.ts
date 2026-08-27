import { z } from 'zod';

/** NFR-AI-07 — ขึ้นเวอร์ชันทุกครั้งที่แก้รูปร่างของ output */
export const WEB_SCHEMA_VERSION = 'web.v1';

/**
 * AC-AI-05 — ตรวจด้วย zod หลังได้ผลลัพธ์
 *
 * แยก `citedWebIds` กับ `citedRecordIds` ออกจากกันโดยเจตนา ไม่รวมเป็น array เดียว
 * เพราะสองอย่างนี้ **ตรวจย้อนได้ต่างระดับกัน**: record id ชี้ไปที่แถวในฐานข้อมูล
 * ของเราเอง ส่วน web id ชี้ไปหน้าเว็บที่เราไม่ได้ควบคุมและเปลี่ยนได้ตลอด
 * การรวมกันจะทำให้ผู้ดูแลแยกไม่ออกว่าประโยคไหนยืนอยู่บนหลักฐานระดับไหน
 */
export const webAnswerSchema = z.object({
    answer: z.string().min(1).max(1500),
    /** id ของหลักฐานจากเว็บที่ใช้ เช่น `w1`, `w3` */
    citedWebIds: z.array(z.string().max(8)).max(10),
    /** id ของแถวในฐานข้อมูลที่ใช้ — ว่างได้ถ้าคำถามไม่เกี่ยวกับ server นี้ */
    citedRecordIds: z.array(z.string().max(64)).max(20),
    confident: z.boolean(),
    limitations: z.string().max(500),
});

export type WebAnswer = z.infer<typeof webAnswerSchema>;

export const webJsonSchema = {
    type: 'object',
    additionalProperties: false,
    required: ['answer', 'citedWebIds', 'citedRecordIds', 'confident', 'limitations'],
    properties: {
        answer: { type: 'string' },
        citedWebIds: { type: 'array', items: { type: 'string' } },
        citedRecordIds: { type: 'array', items: { type: 'string' } },
        confident: { type: 'boolean' },
        limitations: { type: 'string' },
    },
} as const;
