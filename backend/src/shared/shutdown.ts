import { logger } from './logger.js';

type ShutdownHandler = () => Promise<void> | void;

/**
 * ผูก SIGINT/SIGTERM เข้ากับ cleanup ตัวเดียว และกัน handler ถูกเรียกซ้ำ
 * ถ้ากด Ctrl+C รัว ๆ — ใช้ร่วมกันทั้ง API และ Bot process
 */
export function onShutdown(name: string, handler: ShutdownHandler): void {
    let shuttingDown = false;

    const run = (signal: NodeJS.Signals) => {
        if (shuttingDown) return;
        shuttingDown = true;

        logger.info({ signal }, `${name}: shutting down`);

        void (async () => {
            try {
                await handler();
                logger.info(`${name}: shutdown complete`);
                process.exit(0);
            } catch (error) {
                logger.error({ err: error }, `${name}: shutdown failed`);
                process.exit(1);
            }
        })();
    };

    process.on('SIGINT', run);
    process.on('SIGTERM', run);
}
