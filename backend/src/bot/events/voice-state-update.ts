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

        // error ของ event เดียวต้องไม่ทำให้ handler หยุดรับ event ถัดไป
        void handleVoiceEvent(client, event).catch((error: unknown) => {
            log.error(
                { err: error, type: event.type, guildId: event.guildId, userId: event.userId },
                'failed to handle voice event',
            );
        });
    });
}
