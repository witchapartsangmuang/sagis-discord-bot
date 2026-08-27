import { pino } from 'pino';
import { env, isDevelopment } from './env.js';

export const logger = pino({
    level: env.LOG_LEVEL,
    ...(isDevelopment
        ? {
                transport: {
                    target: 'pino-pretty',
                    options: { colorize: true, translateTime: 'SYS:HH:MM:ss.l', ignore: 'pid,hostname' },
                },
            }
        : {}),
});

export type Logger = typeof logger;
