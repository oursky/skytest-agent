import { describe, expect, it } from 'vitest';

import { acquireChromeBridgeSlot } from '@/lib/runtime/chrome-bridge/bridge-slot';

describe('chrome bridge slot', () => {
    it('grants the slot immediately when it is free', async () => {
        const release = await acquireChromeBridgeSlot();
        expect(typeof release).toBe('function');
        release();
    });

    it('queues a second run until the first releases', async () => {
        const order: string[] = [];

        const releaseFirst = await acquireChromeBridgeSlot();
        const second = acquireChromeBridgeSlot().then((release) => {
            order.push('second acquired');
            release();
        });

        order.push('first holds');
        expect(order).toEqual(['first holds']);

        releaseFirst();
        await second;

        expect(order).toEqual(['first holds', 'second acquired']);
    });

    it('treats a double release as one release', async () => {
        const release = await acquireChromeBridgeSlot();
        release();
        release();

        const releaseNext = await acquireChromeBridgeSlot();
        releaseNext();
    });
});
