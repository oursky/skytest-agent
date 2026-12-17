export function extractTotpSecret(totpURI: string): string | null {
    try {
        const secret = new URL(totpURI).searchParams.get('secret');
        return secret && secret.length > 0 ? secret : null;
    } catch {
        return null;
    }
}
