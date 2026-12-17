/**
 * Better Auth returns failures as a structured error object. The code, not the message, is the
 * stable contract callers branch on.
 */
export function readAuthErrorCode(error: unknown): string {
    if (error && typeof error === 'object' && 'code' in error) {
        const code = (error as { code?: unknown }).code;
        return typeof code === 'string' ? code : '';
    }
    return '';
}
