import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import { describe, expect, it } from 'vitest';

function loadDatabaseUrl(): void {
    if (process.env.DATABASE_URL) {
        return;
    }
    const candidates = [
        path.resolve(process.cwd(), '.env.local'),
        path.resolve(process.cwd(), '../../.env.local'),
    ];
    for (const file of candidates) {
        if (!existsSync(file)) {
            continue;
        }
        const match = /^DATABASE_URL\s*=\s*(.+)$/m.exec(readFileSync(file, 'utf8'));
        if (match) {
            process.env.DATABASE_URL = match[1].trim().replace(/^["']|["']$/g, '');
            return;
        }
    }
}

loadDatabaseUrl();

describe('Prisma auth models', () => {
    it('exposes the user and twoFactor delegates on the generated client', async () => {
        const prisma = new PrismaClient();
        try {
            expect(typeof prisma.user.count).toBe('function');
            expect(typeof prisma.twoFactor.count).toBe('function');
        } finally {
            await prisma.$disconnect();
        }
    });

    it.runIf(Boolean(process.env.DATABASE_URL))(
        'queries both models against the real database',
        async () => {
            const prisma = new PrismaClient();
            try {
                expect(await prisma.user.count()).toBeGreaterThanOrEqual(0);
                expect(await prisma.twoFactor.count()).toBeGreaterThanOrEqual(0);
            } finally {
                await prisma.$disconnect();
            }
        }
    );
});
