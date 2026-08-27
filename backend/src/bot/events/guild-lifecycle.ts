import type { Client } from 'discord.js';
import {
    registerGuildLifecycle,
    syncBotGuilds,
    type GuildRegistryHandle,
} from '../../modules/discord/guild-registry-service.js';

/** บันทึกการเข้า/ออก/เปลี่ยน metadata ของทุก Discord Server ที่ Bot อยู่ */
export function registerGuildLifecycleEvents(client: Client): GuildRegistryHandle {
    return registerGuildLifecycle(client);
}

export { syncBotGuilds };
