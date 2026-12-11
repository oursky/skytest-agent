/**
 * Serializes access to the remote Chrome.
 *
 * The upstream bridge server accepts a single client and drives a single tab, so two
 * concurrent bridge runs would fight over the same browser. Runs queue on this mutex
 * instead of running in parallel.
 */
let tail: Promise<void> = Promise.resolve();
let activeCount = 0;

export function isChromeBridgeSlotBusy(): boolean {
    return activeCount > 0;
}

/** Waits for the previous bridge run to release the browser and returns a release function. */
export async function acquireChromeBridgeSlot(): Promise<() => void> {
    const previous = tail;
    let release: () => void = () => undefined;
    tail = new Promise<void>((resolve) => {
        release = resolve;
    });

    await previous;
    activeCount += 1;

    let released = false;
    return () => {
        if (released) {
            return;
        }
        released = true;
        activeCount -= 1;
        release();
    };
}
