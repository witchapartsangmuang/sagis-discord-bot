const WEEKDAY_INDEX: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
};

export type LocalClock = {
    dayOfWeek: number;
    minuteOfDay: number;
};

/**
 * แปลงเวลา UTC เป็นวันและนาทีตาม timezone ของ guild
 *
 * NFR-04 กำหนดให้เก็บเวลาเป็น UTC แล้วแปลงตอนแสดง — Scheduled Rule ก็เช่นกัน
 * ผู้ดูแลตั้ง "ทุกศุกร์ 22:00–02:00" ตามเวลาที่ตัวเองเห็น ระบบจึงต้องแปลงกลับ
 * ตอนเทียบ ไม่ใช่เอา UTC มาเทียบตรง ๆ
 *
 * ใช้ `Intl` ของ Node ที่มี full ICU มาให้แล้ว จึงไม่ต้องพึ่ง library timezone
 */
export function localDayAndMinute(date: Date, timeZone: string): LocalClock {
    const options: Intl.DateTimeFormatOptions = {
        weekday: 'short',
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
    };

    let parts: Intl.DateTimeFormatPart[];
    try {
        parts = new Intl.DateTimeFormat('en-US', { ...options, timeZone }).formatToParts(date);
    } catch {
        // timezone ที่ผู้ดูแลกรอกผิดต้องไม่ทำให้การบังคับใช้กฎล้ม — ถอยไปใช้ UTC
        parts = new Intl.DateTimeFormat('en-US', { ...options, timeZone: 'UTC' }).formatToParts(date);
    }

    const pick = (type: Intl.DateTimeFormatPartTypes): string =>
        parts.find((part) => part.type === type)?.value ?? '';

    const dayOfWeek = WEEKDAY_INDEX[pick('weekday')] ?? 0;
    const minuteOfDay = Number(pick('hour') || 0) * 60 + Number(pick('minute') || 0);

    return { dayOfWeek, minuteOfDay };
}

export function formatMinuteOfDay(minuteOfDay: number): string {
    const hour = Math.floor(minuteOfDay / 60) % 24;
    const minute = minuteOfDay % 60;
    return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

export const DAY_NAMES_TH = ['อาทิตย์', 'จันทร์', 'อังคาร', 'พุธ', 'พฤหัสบดี', 'ศุกร์', 'เสาร์'];
