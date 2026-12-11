import type { TestEvent } from '@/types';

export type RuntimeEventLogger = (
    message: string,
    level?: 'info' | 'error' | 'success',
    browserId?: string
) => void;

/**
 * Emits run log lines into the run event stream. Shared by the browser backends and the
 * test runner so every component logs with the same shape.
 */
export function createRuntimeEventLogger(onEvent: (event: TestEvent) => void): RuntimeEventLogger {
    return (message, level = 'info', browserId) => {
        onEvent({
            type: 'log',
            data: { message, level },
            browserId,
            timestamp: Date.now(),
        });
    };
}
