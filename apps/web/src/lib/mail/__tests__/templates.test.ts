import { describe, expect, it } from 'vitest';
import { VERIFICATION_EMAIL_SUBJECT, verificationEmailText } from '@/lib/mail/templates';

describe('verification email template', () => {
    it('names the app in the subject and carries the verification link', () => {
        const url = 'https://example.test/api/auth/verify-email?token=abc123';

        expect(VERIFICATION_EMAIL_SUBJECT).toContain('GreenTest');
        expect(verificationEmailText(url)).toContain(url);
    });
});
