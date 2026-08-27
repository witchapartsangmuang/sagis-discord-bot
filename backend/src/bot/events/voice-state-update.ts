import { Events } from 'discord.js';
import type { Client } from 'discord.js';
import { classifyVoiceState } from '../../modules/voice-guard/voice-event.js';
import { handleVoiceEvent } from '../../modules/voice-guard/voice-guard.js';
import { logger } from '../../shared/logger.js';

const log = logger.child({ component: 'voice-state-update' });

/** FR-BOT-01, FR-BOT-02 */
export function registerVoiceStateUpdate(client: Client): void {
    client.on(Events.VoiceStateUpdate, (oldState, newState) => {
        const event = classifyVoiceState(oldState, newState);
        if (!event) return;

        /**
         * event ของ bot ไม่ใช่ข้อมูลของ rule engine
         *
         * `checkExemption()` ยกเว้น bot จากการ **ลงโทษ** อยู่แล้วตาม FR-BOT-07
         * แต่ `onJoin()` เขียนแถว `VoiceActivity` ทุกครั้งก่อนที่ใครจะเช็ค exemption
         * และ `onLeave()` ก็ยิง query ไปแล้ว 3 ตัว
         *
         * เดิมไม่มีปัญหาเพราะไม่มี bot ตัวไหนเข้าห้อง voice แต่ตั้งแต่มีฟีเจอร์เพลง
         * bot ของเราเองเข้าออกห้องเป็นเรื่องปกติ ประวัติจะมีขยะปนและ query
         * ก็เสียเปล่าทุกครั้ง
         *
         * ด่านนี้อยู่ที่นี่ไม่ใช่ใน `checkExemption()` เพราะสองอย่างตอบคำถามต่างกัน:
         * `checkExemption()` ตอบว่า "ลงโทษคนนี้ไหม" ส่วนอันนี้ตอบว่า
         * "เหตุการณ์นี้เป็นข้อมูลของ rule engine หรือเปล่า"
         */
        if (event.member.user.bot) {
            log.trace({ type: event.type, userId: event.userId }, 'bot voice event ignored');
            return;
        }

        // error ของ event เดียวต้องไม่ทำให้ handler หยุดรับ event ถัดไป
        void handleVoiceEvent(client, event).catch((error: unknown) => {
            log.error(
                { err: error, type: event.type, guildId: event.guildId, userId: event.userId },
                'failed to handle voice event',
            );
        });
    });
}
