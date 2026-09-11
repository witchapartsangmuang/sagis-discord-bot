import { z } from 'zod';

/**
 * NFR-AI-07 — schema ต้องมีเวอร์ชัน เพื่อให้ audit ย้อนหลังได้ว่าคำตอบเก่า
 * ถูกตรวจด้วยกฎรุ่นไหน และเขียน regression test เทียบรุ่นได้
 *
 * ขึ้นเวอร์ชันทุกครั้งที่แก้รูปร่างของ output ไม่ใช่แค่ตอนแก้ field
 */
export const ASK_SCHEMA_VERSION = 'ask.v2';

/**
 * AC-AI-05 — ตรวจด้วย zod อีกชั้นหลังได้ผลลัพธ์
 *
 * ไม่พึ่ง `strict: true` ของ Responses API เพียงลำพัง เพราะนั่นเป็นการบังคับ
 * ที่ฝั่งผู้ให้บริการ ซึ่งเราเปลี่ยนผู้ให้บริการได้ (ตอนนี้ยิงผ่าน Groq)
 * และ provider ที่ implement เองอาจหลวมกว่าที่ประกาศ
 */
export const askAnswerSchema = z.object({
    /** คำตอบที่แสดงให้ผู้ใช้ — ห้ามมี chain-of-thought */
    answer: z.string().min(1).max(1500),
    /**
     * id ของ record ที่ใช้เป็นหลักฐาน (AC-AI-02)
     *
     * ต้องตรวจต่อว่า id พวกนี้มีอยู่จริงในชุดที่ป้อนไป — schema ที่ถูกต้อง
     * ไม่ได้รับประกันว่า id ไม่ได้ถูกแต่งขึ้น
     */
    citedRecordIds: z.array(z.string().max(64)).max(20),
    /** false = ข้อมูลไม่พอจะตอบ ต้องแสดงตามนั้นไม่ใช่กลบด้วยคำตอบมั่ว (FR-AI-11) */
    confident: z.boolean(),
    limitations: z.string().max(500),
    /**
     * โมเดลบอกเองว่าคำถามนี้ต้องการข้อมูลภายนอกที่ตัวเองไม่มี
     *
     * แยกการ "ตัดสินใจว่าต้องค้นไหม" ออกมาเป็นผลลัพธ์ที่ตรวจได้ แทนที่จะเดา
     * จาก keyword ฝั่งเรา — heuristic แบบนั้นพลาดกับคำถามที่ไม่ได้เขียนตามคาด
     * และเราเคยเจอผลของการเดาแบบนั้นมาแล้วในเรื่อง grace period
     */
    needsWeb: z.boolean(),
    /** คำค้นที่โมเดลอยากใช้ — ว่างเมื่อ needsWeb=false */
    webQuery: z.string().max(200),
});

export type AskAnswer = z.infer<typeof askAnswerSchema>;

/**
 * JSON Schema ที่ส่งให้ Responses API — ต้องตรงกับ zod ข้างบน
 *
 * เขียนซ้ำสองที่โดยเจตนา แทนที่จะ generate จาก zod เพราะรูปแบบที่ API รับ
 * มีข้อจำกัดของตัวเอง (`additionalProperties: false` และทุก field ต้องอยู่ใน
 * `required` เมื่อ `strict: true`) การ generate อัตโนมัติจะพาไปเจอกรณีที่
 * แปลงไม่ตรงแล้ว debug ยากกว่าการดูสองไฟล์เทียบกัน
 */
export const askJsonSchema = {
    type: 'object',
    additionalProperties: false,
    required: [
        'answer',
        'citedRecordIds',
        'confident',
        'limitations',
        'needsWeb',
        'webQuery',
    ],
    properties: {
        answer: { type: 'string' },
        citedRecordIds: { type: 'array', items: { type: 'string' } },
        confident: { type: 'boolean' },
        limitations: { type: 'string' },
        needsWeb: { type: 'boolean' },
        webQuery: { type: 'string' },
    },
} as const;
