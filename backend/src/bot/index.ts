import { Client, Events, GatewayIntentBits } from 'discord.js';
import { disconnectPrisma } from '../database/prisma.js';
import { startBackgroundJobs, type JobRunnerHandle } from '../jobs/index.js';
import { AlertKind, raiseAlert, resolveAlerts } from '../modules/monitoring/alert-service.js';
import { verifyMusicBinaries } from '../modules/music/config.js';
import {
    startMusicControlServer,
    type ControlServerHandle,
} from '../modules/music/control-server.js';
import { destroyAllPlayers, registerMusicVoiceWatcher } from '../modules/music/player.js';
import { reconcileSessions } from '../modules/reporting/session-service.js';
import { reconcileCooldowns } from '../modules/voice-guard/reconciliation.js';
import { startAfkWatcher, type AfkWatcherHandle } from '../modules/voice-ops/afk-service.js';
import { reconcileTempChannels } from '../modules/voice-ops/temp-channel-service.js';
import { env } from '../shared/env.js';
import { logger } from '../shared/logger.js';
import { registerCommands } from './commands/index.js';
import { registerGuildLifecycleEvents, syncBotGuilds } from './events/guild-lifecycle.js';
import { registerInteractionCreate } from './events/interaction-create.js';
import { registerVoiceOps } from './events/voice-ops.js';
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
        throw new Error('DISCORD_BOT_TOKEN ยังไม่ได้ตั้งค่า — เพิ่มลงใน backend/.env ก่อนรัน bot');
    }

    const client = new Client({
        intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildVoiceStates],
    });

    registerVoiceStateUpdate(client);
    registerInteractionCreate(client);
    registerGatewayMonitoring(client);

    /**
     * watcher ของฟีเจอร์เพลงเป็น listener แยกจาก rule engine โดยเจตนา
     *
     * ทั้งสองฟังบน `VoiceStateUpdate` เหมือนกัน แต่แยก listener ทำให้บั๊กของ
     * ฟีเจอร์เสริมไม่มีทางไปล้มการบังคับใช้กฎ ซึ่งเป็นหน้าที่หลักตาม NFR-01
     */
    registerMusicVoiceWatcher(client);

    /**
     * Phase 4C — ห้องชั่วคราวและการเก็บช่วงเวลาที่อยู่ในห้อง
     *
     * listener ตัวที่สามด้วยเหตุผลเดียวกับของเพลง: ของเสริมต้องล้มได้เองโดยไม่พา
     * rule engine ล้มไปด้วย
     */
    registerVoiceOps(client);

    /**
     * ตรวจ binary ของเพลงตอน boot แต่ **ไม่ทำให้ boot ล้ม**
     *
     * หลักเดียวกับ FR-AI-05 — ฟีเจอร์เสริมที่ตั้งค่าไม่ครบต้องไม่ทำให้ rule engine
     * ไม่ทำงาน ผู้ดูแลเห็นปัญหาใน log ตอน boot แทนที่จะไปเจอเป็น ENOENT
     * ตอนมีคนสั่งเพลงจริง
     */
    const musicProblems = verifyMusicBinaries();
    if (musicProblems.length > 0) {
        log.error({ problems: musicProblems }, 'ฟีเจอร์เพลงเปิดไว้แต่ binary ใช้ไม่ได้');
    }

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

    /**
     * Phase 4C — เก็บกวาดสิ่งที่ค้างจากรอบก่อน
     *
     * มาหลัง `reconcileCooldowns()` เพราะการบังคับใช้กฎต้องกลับมาถูกต้องก่อน
     * ห้องชั่วคราวที่ค้างและ session ที่ยังไม่ปิด เป็นความไม่เรียบร้อยที่รอได้อีก
     * ไม่กี่วินาที ส่วนคนที่ถูกระงับค้างอยู่รอไม่ได้
     */
    await reconcileTempChannels(client);
    await reconcileSessions(client);

    const jobs: JobRunnerHandle = await startBackgroundJobs(client);

    // Phase 4C — ตัวกวาด AFK เป็น timer ตัวเดียวของทั้ง process ไม่ใช่ตัวต่อสมาชิก
    const afkWatcher: AfkWatcherHandle = startAfkWatcher(client);

    /**
     * เปิดช่องให้ Dashboard สั่งงานคิวเพลง — เปิดหลัง ready เพราะก่อนหน้านั้น
     * ยังไม่มี player ให้สั่งอะไรได้ และคืน `null` ได้เมื่อไม่ได้ตั้ง token
     * ซึ่งไม่ใช่ความล้มเหลว แค่แปลว่าหน้าจัดการคิวใช้ไม่ได้
     */
    const musicControl: ControlServerHandle | null = await startMusicControlServer();

    return {
        stop: async () => {
            guildRegistry.stop();
            /**
             * ปิด voice connection ก่อน `client.destroy()`
             *
             * ถ้าปล่อยให้ client ตายไปพร้อม connection ที่ยังเปิดอยู่ ffmpeg และ
             * yt-dlp ที่ spawn ไว้จะค้างเป็น process กำพร้าที่ไม่มีใครฆ่า
             */
            /**
             * ปิดช่องรับคำสั่งก่อนทำลาย player เสมอ
             *
             * ไม่งั้นคำสั่งที่มาถึงระหว่างกำลังปิดจะไปเรียก `players` ที่กำลังถูก
             * รื้อ แล้วได้คำตอบที่ไม่ตรงกับความจริงส่งกลับไปให้หน้าเว็บ
             */
            afkWatcher.stop();
            await musicControl?.stop();
            destroyAllPlayers();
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
