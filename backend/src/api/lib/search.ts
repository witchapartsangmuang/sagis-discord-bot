/**
 * ตัวช่วยสร้างเงื่อนไขค้นหาแบบข้อความเดียวข้ามหลาย field
 *
 * ## ทำไมต้องแยก enum ออกจาก string
 *
 * Prisma ใช้ `contains` กับคอลัมน์ที่เป็น enum ไม่ได้ (Postgres เทียบ enum แบบ
 * ค่าเต็มเท่านั้น) ถ้าโยน `contains` ใส่ `status` หรือ `result` จะได้ error ตอน
 * runtime ไม่ใช่ตอน compile — จึงต้องแปลงเป็น `in` ด้วยค่าที่ตรงกับคำค้นเอง
 *
 * ## ทำไม insensitive
 *
 * ผู้ดูแลพิมพ์ `gemini` ไม่ใช่ `GEMINI` แต่ค่าที่เก็บมีทั้งตัวเล็กและใหญ่ปนกัน
 * (`provider` เป็นตัวเล็ก, `status` เป็นตัวใหญ่) การไม่สนตัวพิมพ์จึงเป็นค่าเริ่มต้น
 * ที่ตรงกับความคาดหวังมากกว่า
 */

export type StringMatch = Record<string, { contains: string; mode: 'insensitive' }>;

/** เงื่อนไข `contains` ของแต่ละ field ที่เป็นข้อความ */
export function containsAny(fields: string[], term: string): StringMatch[] {
    return fields.map((field) => ({ [field]: { contains: term, mode: 'insensitive' as const } }));
}

/**
 * เงื่อนไข `in` สำหรับคอลัมน์ enum
 *
 * คืน `null` เมื่อไม่มีค่าไหนตรงเลย เพื่อให้ผู้เรียกข้ามเงื่อนไขนี้ไป ไม่ใช่ใส่
 * `in: []` ซึ่งจะกลายเป็นเงื่อนไขที่เป็นเท็จตลอดและตัดผลลัพธ์ทิ้งทั้งหมด
 */
export function enumMatch<T extends string>(
    field: string,
    values: readonly T[],
    term: string,
): Record<string, { in: T[] }> | null {
    const needle = term.toUpperCase();
    const matched = values.filter((value) => value.includes(needle));

    return matched.length > 0 ? { [field]: { in: matched } } : null;
}

/** ตัดคำค้นที่เป็นช่องว่างล้วนออก เพื่อไม่ให้กลายเป็นเงื่อนไขที่ตรงทุกแถว */
export function normalizeTerm(term: string | undefined): string | null {
    const trimmed = term?.trim() ?? '';
    return trimmed.length > 0 ? trimmed : null;
}
