/** NFR-AI-07 — ขึ้นเวอร์ชันทุกครั้งที่แก้ instruction หรือรูปร่างของ facts */
export const SUMMARY_PROMPT_VERSION = 'summary.v1';

/**
 * FR-AI ระยะที่ 5 ข้อ 8 — สรุปประจำวันแบบ read-only
 *
 * ## ทำไมใช้ facts ชุดเดียวกับ `/ai`
 *
 * `buildGuildFacts()` ให้ยอด 24 ชั่วโมง ยอด 7 วัน รายการที่ยังถูกระงับ alert
 * ที่ยังไม่ถูกปิด และคำร้องที่ค้างอยู่ — ครบตรงกับสิ่งที่ผู้ดูแลต้องเห็นตอนเช้าอยู่แล้ว
 * การสร้างชุด facts ใหม่ที่ query เกือบเหมือนกัน จะกลายเป็นสอง query ที่ต้องแก้
 * พร้อมกันทุกครั้งที่ data model เปลี่ยน โดยได้ผลลัพธ์เท่าเดิม
 *
 * ต่างกันแค่ **instruction** ซึ่งเป็นสิ่งที่ต่างกันจริง: `/ai` ตอบคำถามที่คนถาม
 * ส่วนที่นี่ไม่มีคำถาม มีแต่หน้าที่ "เล่าให้ฟังว่าเมื่อวานเป็นยังไง"
 */
export const SUMMARY_INSTRUCTION = [
    'You write a short daily operations summary for the moderators of one Discord server.',
    'Use ONLY the JSON facts supplied. Never invent an event, number, member, channel or trend that is not in them.',
    'Cover, in this order and only when the facts support it: how many locks happened, whether that is unusual compared with the 7-day figure, which channels stand out, appeals waiting for review, and unresolved system alerts.',
    'Lead with anything that needs a human decision today — pending appeals and open alerts come before statistics.',
    'Put every record id you relied on in citedRecordIds. Use ids exactly as they appear in the facts.',
    'Members are identified by opaque hashes. Never speculate about who they are or claim anybody acted with bad intent.',
    'You may say a pattern is worth checking. You must never recommend punishing a specific member.',
    'You have NO power to lock, unlock, kick, ban, or change any rule, and you must never imply that you do or that you have done so.',
    'If a quiet day is what the facts show, say so in one line. Do not pad the summary to look busy.',
    'If the facts are too thin to summarise, set confident=false and say so.',
    'Do not reveal your reasoning process.',
    'Reply in Thai.',
    'Reply with JSON only, matching the provided schema. Keep `answer` under 900 characters and formatted for a Discord message.',
].join(' ');

/**
 * ไม่มีบล็อก `<question>` เพราะไม่มีข้อความจากผู้ใช้เข้ามาเลย
 *
 * งานนี้ถูกเรียกโดยตัวจับเวลา ไม่ใช่โดยคน ช่องทาง prompt injection ที่ `/ai`
 * ต้องระวังจึงไม่มีอยู่ที่นี่ — สิ่งเดียวที่เข้าไปคือข้อเท็จจริงที่เรา query เอง
 */
export function buildSummaryInput(facts: Record<string, unknown>): string {
    return ['<facts>', JSON.stringify(facts), '</facts>'].join('\n');
}
