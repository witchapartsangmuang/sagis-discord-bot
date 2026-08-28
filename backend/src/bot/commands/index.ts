import type { Client } from 'discord.js';
import { env } from '../../shared/env.js';
import { logger } from '../../shared/logger.js';
import { aiCommands } from './ai-commands.js';
import { diagnosticsCommand } from './diagnostics-command.js';
import { memberCommands } from './member-commands.js';
import { moderatorCommands } from './moderator-commands.js';
import { musicCommands } from './music-commands.js';
import type { CommandDefinition } from './types.js';

const log = logger.child({ component: 'commands' });

export const commands: CommandDefinition[] = [
    ...memberCommands,
    ...moderatorCommands,
    ...aiCommands,
    ...musicCommands,
    diagnosticsCommand,
];

export const commandMap = new Map(commands.map((command) => [command.name, command]));

/**
 * ลงทะเบียน slash command กับ Discord
 *
 * `DEV_GUILD_ID` ทำให้ลงเป็น guild command ซึ่งเห็นผลทันที ต่างจาก global command
 * ที่ Discord ใช้เวลากระจายและ cache นานกว่า — ใช้ตอน dev เพื่อไม่ต้องรอ
 *
 * ใช้ `set()` แทน `create()` เพราะเป็น idempotent: ยิงซ้ำได้ทุกครั้งที่ boot
 * และคำสั่งที่ถูกลบออกจากโค้ดจะหายจาก Discord ตามไปเอง ไม่ค้างเป็นซาก
 */
export async function registerCommands(client: Client): Promise<void> {
    const application = client.application;
    if (!application) {
        log.error('client.application ไม่พร้อม ข้ามการลงทะเบียน command');
        return;
    }

    const body = commands.map((command) => command.data);

    try {
        if (env.DEV_GUILD_ID) {
            await application.commands.set(body, env.DEV_GUILD_ID);
            log.info({ count: body.length, guildId: env.DEV_GUILD_ID }, 'registered guild commands');
            return;
        }

        await application.commands.set(body);
        log.info({ count: body.length }, 'registered global commands');
    } catch (error) {
        // ลงคำสั่งไม่ได้ต้องไม่ทำให้ bot หยุดบังคับใช้กฎ ซึ่งเป็นหน้าที่หลัก
        log.error({ err: error }, 'failed to register slash commands');
    }
}
