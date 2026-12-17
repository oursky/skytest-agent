export const VERIFICATION_EMAIL_SUBJECT = 'Verify your SkyTest email address';

export function verificationEmailText(url: string): string {
    return [
        'Confirm this email address to finish creating your SkyTest account:',
        '',
        url,
        '',
        'The link expires in one hour. If you did not create this account, ignore this message.',
    ].join('\n');
}
