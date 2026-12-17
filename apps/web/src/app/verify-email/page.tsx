'use client';

import { useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { Button, LoadingSpinner } from '@/components/shared';
import { authClient } from '@/lib/auth/client';
import { useI18n } from '@/i18n';
import { readAuthErrorCode } from '@/components/features/account-security/model/auth-error';

type VerifyStatus = 'verifying' | 'success' | 'failed';
type VerifyFailure = 'missing' | 'expired' | 'invalid';

export default function VerifyEmailPage() {
    const searchParams = useSearchParams();
    const router = useRouter();
    const { t } = useI18n();
    const token = searchParams.get('token')?.trim() ?? '';
    const attemptedToken = useRef<string | null>(null);
    const [status, setStatus] = useState<VerifyStatus>(token ? 'verifying' : 'failed');
    const [failure, setFailure] = useState<VerifyFailure>('missing');

    useEffect(() => {
        if (!token || attemptedToken.current === token) {
            return;
        }
        attemptedToken.current = token;

        void (async () => {
            try {
                const result = await authClient.verifyEmail({ query: { token } });
                if (result.error) {
                    setFailure(readAuthErrorCode(result.error) === 'TOKEN_EXPIRED' ? 'expired' : 'invalid');
                    setStatus('failed');
                    return;
                }
                setStatus('success');
            } catch (verifyError) {
                console.error('Email verification failed', verifyError);
                setFailure('invalid');
                setStatus('failed');
            }
        })();
    }, [token]);

    const goToSignIn = () => {
        router.push('/sign-in');
    };

    return (
        <main className="min-h-[calc(100dvh-4.5rem)] box-border bg-gray-50 flex items-center justify-center px-6 py-12">
            <div className="w-full max-w-xl rounded-2xl border border-gray-200 bg-white p-8 shadow-sm">
                {status === 'verifying' && (
                    <div className="space-y-4">
                        <h1 className="text-2xl font-semibold text-gray-900">{t('auth.verifyEmail.title')}</h1>
                        <p className="flex items-center gap-3 text-sm text-gray-600">
                            <LoadingSpinner size={16} />
                            {t('auth.verifyEmail.verifying')}
                        </p>
                    </div>
                )}

                {status === 'success' && (
                    <div className="space-y-4">
                        <h1 className="text-2xl font-semibold text-gray-900">
                            {t('auth.verifyEmail.successTitle')}
                        </h1>
                        <p className="text-sm text-gray-600">{t('auth.verifyEmail.successBody')}</p>
                        <Button type="button" variant="primary" size="sm" onClick={goToSignIn}>
                            {t('auth.verifyEmail.goToSignIn')}
                        </Button>
                    </div>
                )}

                {status === 'failed' && (
                    <div className="space-y-4">
                        <h1 className="text-2xl font-semibold text-gray-900">
                            {t('auth.verifyEmail.failedTitle')}
                        </h1>
                        <p className="text-sm text-gray-600">
                            {failure === 'missing'
                                ? t('auth.verifyEmail.missing')
                                : failure === 'expired'
                                    ? t('auth.verifyEmail.expired')
                                    : t('auth.verifyEmail.invalid')}
                        </p>
                        <Button type="button" variant="primary" size="sm" onClick={goToSignIn}>
                            {t('auth.verifyEmail.goToSignIn')}
                        </Button>
                    </div>
                )}
            </div>
        </main>
    );
}
