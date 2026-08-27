import { Client, Events, GatewayIntentBits } from 'discord.js';
import { disconnectPrisma } from '../database/prisma.js';
import { startBackgroundJobs, type JobRunnerHandle } from '../jobs/index.js';
import { AlertKind, raiseAlert, resolveAlerts } from '../modules/monitoring/alert-service.js';
import { reconcileCooldowns } from '../modules/voice-guard/reconciliation.js';
import { env } from '../shared/env.js';
import { logger } from '../shared/logger.js';
import { registerCommands } from './commands/index.js';
import { registerGuildLifecycleEvents, syncBotGuilds } from './events/guild-lifecycle.js';
import { registerInteractionCreate } from './events/interaction-create.js';
import { registerVoiceStateUpdate } from './events/voice-state-update.js';

const log = logger.child({ component: 'bot' });

export type BotHandle = {
    stop: () => Promise<void>;
};

/**
 * Long-running Discord Gateway process (NFR-01)
 *
 * Intent ที่ใช้มีเพียง `Guilds` และ `GuildVoiceStates` ตามหัวข้อ 9
 * ไม่ต้องใช้ privileged intent เพราะ payload ของ VOICE_STATE_UPDATE
 * ส่ง member และ role มาให้แล้ว
 */
export async function startBot(): Promise<BotHandle> {
    const token = env.DISCORD_BOT_TOKEN;
    if (!token) {
        throw new Error('DISCORD_BOT_TOKEN ยังไม่ได้ตั้งค่า — เพิ่มลงใน backend/.env.local ก่อนรัน bot');
    }

    const client = new Client({
        intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
    });

    registerVoiceStateUpdate(client);
    registerInteractionCreate(client);
    registerGatewayMonitoring(client);

    // ลงทะเบียนก่อน login เพื่อไม่พลาด GuildCreate/GuildDelete ระหว่าง reconnect
    const guildRegistry = registerGuildLifecycleEvents(client);

    const ready = new Promise<void>((resolve) => {
        client.once(Events.ClientReady, (readyClient) => {
            log.info(
                { user: readyClient.user.tag, guilds: readyClient.guilds.cache.size },
                'discord gateway ready',
            );
            resolve();
        });
    });

    await client.login(token);
    await ready;

    // เติมข้อมูล snapshot จาก Gateway หลัง ready เพื่อรองรับ restart และ event ที่หาย
    await syncBotGuilds(client);

    // Phase 4 — ลงทะเบียน slash command หลัง ready เพราะต้องใช้ client.application
    await registerCommands(client);

    // Phase 2 item 3 / AC-05 — ปรับสถานะจริงให้ตรงกับ DB ก่อนเริ่มรับงานปกติ
    await reconcileCooldowns(client);

    const jobs: JobRunnerHandle = await startBackgroundJobs(client);

    return {
        stop: async () => {
            guildRegistry.stop();
            await jobs.stop();
            await client.destroy();
            await disconnectPrisma();
        },
    };
}

/**
 * Phase 2 item 9 — Monitoring เมื่อ Gateway หลุด
 *
 * ระหว่างที่ gateway หลุด bot จะไม่เห็น voice event เลย ผู้ดูแลต้องรู้ว่า
 * ช่วงเวลานั้นกฎไม่ได้ถูกบังคับใช้ ไม่ใช่ว่าไม่มีใครทำผิด
 */
function registerGatewayMonitoring(client: Client): void {
    client.on(Events.Error, (error) => {
        log.error({ err: error }, 'discord client error');
    });

    client.on(Events.Warn, (message) => {
        log.warn({ message }, 'discord client warning');
    });

    client.on(Events.ShardError, (error, shardId) => {
        log.error({ err: error, shardId }, 'shard error');
    });

    client.on(Events.ShardDisconnect, (event, shardId) => {
        log.error({ shardId, code: event.code }, 'gateway disconnected');
        void raiseAlert({
            kind: AlertKind.GatewayDisconnected,
            severity: 'CRITICAL',
            message: 'Bot หลุดจาก Discord Gateway — ระหว่างนี้ระบบไม่เห็นเหตุการณ์ voice',
            detail: `shard=${shardId} code=${event.code}`,
        });
    });

    client.on(Events.ShardReconnecting, (shardId) => {
        log.warn({ shardId }, 'gateway reconnecting');
    });

    client.on(Events.ShardResume, (shardId, replayedEvents) => {
        log.info({ shardId, replayedEvents }, 'gateway resumed');
        void resolveAlerts(AlertKind.GatewayDisconnected);
        void raiseAlert({
            kind: AlertKind.GatewayReconnected,
            severity: 'INFO',
            message: 'Bot กลับมาเชื่อมต่อ Discord Gateway แล้ว',
            detail: `shard=${shardId} replayedEvents=${replayedEvents}`,
        });
    });
}
