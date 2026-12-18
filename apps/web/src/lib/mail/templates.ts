export const VERIFICATION_EMAIL_SUBJECT = 'Verify your GreenTest email address';

export function verificationEmailText(url: string): string {
    return [
        'Confirm this email address to finish creating your GreenTest account:',
        '',
        url,
        '',
        'The link expires in one hour. If you did not create this account, ignore this message.',
    ].join('\n');
}
