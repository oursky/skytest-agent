import { expect, it } from 'vitest';
import { MIN_PASSWORD_LENGTH } from '@/lib/auth/password-policy';

it('requires at least twelve characters for a password', () => {
    expect(MIN_PASSWORD_LENGTH).toBe(12);
});
