import { PrismaClient } from '@prisma/client';
import { env, isDevelopment } from '../shared/env.js';

export const prisma = new PrismaClient({
    datasourceUrl: env.DATABASE_URL,
    log: isDevelopment ? ['warn', 'error'] : ['error'],
});

export async function disconnectPrisma(): Promise<void> {
    await prisma.$disconnect();
}
