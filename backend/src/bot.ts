import { startBot } from './bot/index.js';
import { logger } from './shared/logger.js';
import { onShutdown } from './shared/shutdown.js';

async function main(): Promise<void> {
    const bot = await startBot();

    onShutdown('bot', async () => {
        await bot.stop();
    });
}

main().catch((error: unknown) => {
    logger.fatal({ err: error }, 'bot failed to start');
    process.exit(1);
});
