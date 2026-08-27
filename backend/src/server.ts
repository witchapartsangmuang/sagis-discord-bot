import { buildApp } from './api/app.js';
import { env } from './shared/env.js';
import { logger } from './shared/logger.js';
import { onShutdown } from './shared/shutdown.js';

async function main(): Promise<void> {
    const app = await buildApp();

    onShutdown('api', async () => {
        await app.close();
    });

    await app.listen({ host: env.HOST, port: env.PORT });
}

main().catch((error: unknown) => {
    logger.fatal({ err: error }, 'api failed to start');
    process.exit(1);
});
