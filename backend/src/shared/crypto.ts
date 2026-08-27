import { createCipheriv, createDecipheriv, randomBytes, timingSafeEqual } from 'node:crypto';
import { env } from './env.js';

/**
 * เข้ารหัส secret ที่ต้องเก็บลง DB — ตอนนี้คือ OpenAI API key ของแต่ละ guild
 *
 * ## ทำไมต้องเข้ารหัส ไม่ใช่เก็บ plaintext
 *
 * AC-AI-06 ห้าม API key ปรากฏใน browser bundle, network response, client log,
 * audit log หรือ prompt แต่ไม่ได้พูดถึงฐานข้อมูล ซึ่งเป็นที่ที่รั่วง่ายที่สุด —
 * backup, read replica, log ของ query และคนที่มีสิทธิ์อ่าน DB ล้วนเห็นหมด
 * key ของ guild เป็น credential ของ **ลูกค้า** ไม่ใช่ของเรา จึงต้องเข้ารหัส
 *
 * ## ทำไม AES-256-GCM ไม่ใช่ hash
 *
 * เราต้องเอา key ตัวจริงกลับมาใช้เรียก OpenAI จึงต้องเป็นการเข้ารหัสแบบย้อนกลับได้
 * GCM ให้ทั้งความลับและ integrity — ถ้า ciphertext ถูกแก้ในฐานข้อมูล การถอดรหัส
 * จะ throw ไม่ใช่คืนขยะออกมาเงียบ ๆ
 *
 * ## รูปแบบที่เก็บ
 *
 * `v1.<iv>.<authTag>.<ciphertext>` โดยแต่ละส่วนเป็น base64url
 * ขึ้นต้นด้วยเวอร์ชันเพื่อให้เปลี่ยนอัลกอริทึมหรือหมุน key ในอนาคตได้
 * โดยยังอ่านของเก่าออก
 */

const VERSION = 'v1';
const IV_BYTES = 12;

function encryptionKey(): Buffer {
    const configured = env.SECRET_ENCRYPTION_KEY;

    if (!configured) {
        throw new Error(
            'ยังไม่ได้ตั้ง SECRET_ENCRYPTION_KEY จึงเก็บหรืออ่าน API key ของ guild ไม่ได้',
        );
    }

    return Buffer.from(configured, 'hex');
}

export function encryptSecret(plaintext: string): string {
    if (plaintext.length === 0) throw new Error('ห้ามเข้ารหัสค่าว่าง');

    const iv = randomBytes(IV_BYTES);
    const cipher = createCipheriv('aes-256-gcm', encryptionKey(), iv);
    const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);

    return [
        VERSION,
        iv.toString('base64url'),
        cipher.getAuthTag().toString('base64url'),
        ciphertext.toString('base64url'),
    ].join('.');
}

export function decryptSecret(payload: string): string {
    const [version, iv, tag, ciphertext] = payload.split('.');

    if (version !== VERSION || !iv || !tag || !ciphertext) {
        throw new Error('รูปแบบ ciphertext ไม่ถูกต้อง');
    }

    const decipher = createDecipheriv(
        'aes-256-gcm',
        encryptionKey(),
        Buffer.from(iv, 'base64url'),
    );
    decipher.setAuthTag(Buffer.from(tag, 'base64url'));

    return Buffer.concat([
        decipher.update(Buffer.from(ciphertext, 'base64url')),
        decipher.final(),
    ]).toString('utf8');
}

/**
 * 4 ตัวท้ายของ key ไว้ให้ผู้ดูแลยืนยันว่าใส่ตัวไหนไว้
 *
 * ปลอดภัยพอจะส่งออก API เพราะ 4 ตัวท้ายไม่พอให้เดา key ที่เหลือ แต่พอให้คน
 * ที่มีหลาย key แยกออกว่ากำลังดูตัวไหนอยู่ — ถ้าไม่มีตัวช่วยนี้ ผู้ดูแลจะไม่มี
 * ทางรู้เลยว่าที่บันทึกไว้คือ key ที่ตั้งใจหรือไม่ นอกจากลบแล้วใส่ใหม่
 */
export const secretPreview = (plaintext: string): string => plaintext.slice(-4);

/** เทียบ secret แบบไม่รั่วข้อมูลผ่านเวลาที่ใช้เปรียบเทียบ */
export function secretsMatch(a: string, b: string): boolean {
    const left = Buffer.from(a, 'utf8');
    const right = Buffer.from(b, 'utf8');

    if (left.length !== right.length) return false;
    return timingSafeEqual(left, right);
}
