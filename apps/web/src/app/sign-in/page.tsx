'use client';

import { FormEvent, useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/app/auth-provider';
import { Button, CenteredLoading } from '@/components/shared';
import { authClient } from '@/lib/auth/client';
import { MIN_PASSWORD_LENGTH } from '@/lib/auth/password-policy';
import { useI18n } from '@/i18n';
import { readAuthErrorCode } from '@/components/features/account-security/model/auth-error';

const POST_LOGIN_REDIRECT_KEY = 'greentest.postLoginRedirect';
const VERIFICATION_CALLBACK_URL = '/sign-in';

type Mode = 'signIn' | 'signUp';
type Phase = 'form' | 'verifyEmail' | 'twoFactor';
type VerificationReason = 'signedUp' | 'notVerified';
type ResendStatus = 'idle' | 'sending' | 'sent';

function readPostLoginRedirect(): string | null {
    if (typeof window === 'undefined') {
        return null;
    }

    return window.sessionStorage.getItem(POST_LOGIN_REDIRECT_KEY);
}

function clearPostLoginRedirect(): void {
    if (typeof window !== 'undefined') {
        window.sessionStorage.removeItem(POST_LOGIN_REDIRECT_KEY);
    }
}

function readTwoFactorRedirect(data: unknown): boolean {
    if (!data || typeof data !== 'object' || !('twoFactorRedirect' in data)) {
        return false;
    }
    return (data as { twoFactorRedirect?: unknown }).twoFactorRedirect === true;
}

export default function SignInPage() {
    const router = useRouter();
    const { isLoggedIn, isLoading: isAuthLoading, refreshUser, getAccessToken, identityConfig } = useAuth();
    const { t } = useI18n();

    const [mode, setMode] = useState<Mode>('signIn');
    const [phase, setPhase] = useState<Phase>('form');
    const [verificationReason, setVerificationReason] = useState<VerificationReason>('signedUp');
    const [pendingEmail, setPendingEmail] = useState('');
    const [twoFactorCode, setTwoFactorCode] = useState('');
    const [resendStatus, setResendStatus] = useState<ResendStatus>('idle');
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const navigationStartedRef = useRef(false);
    const signUpEnabled = identityConfig.signUpEnabled;
    const isSignUp = mode === 'signUp' && signUpEnabled;

    const finishNavigation = useCallback(async () => {
        if (navigationStartedRef.current) {
            return;
        }
        navigationStartedRef.current = true;

        const redirectTo = readPostLoginRedirect();
        clearPostLoginRedirect();

        if (redirectTo) {
            router.replace(redirectTo);
            return;
        }

        const accessToken = await getAccessToken();
        if (!accessToken) {
            router.replace('/welcome');
            return;
        }

        try {
            const response = await fetch('/api/teams', {
                headers: { Authorization: `Bearer ${accessToken}` },
            });
            if (!response.ok) {
                router.replace('/projects');
                return;
            }
            const teams = await response.json() as Array<{ id: string }>;
            router.replace(teams.length > 0 ? '/projects' : '/welcome');
        } catch {
            router.replace('/projects');
        }
    }, [getAccessToken, router]);

    useEffect(() => {
        if (isAuthLoading || !isLoggedIn) {
            return;
        }

        void finishNavigation();
    }, [finishNavigation, isAuthLoading, isLoggedIn]);

    useEffect(() => {
        if (!signUpEnabled && mode !== 'signIn') {
            setMode('signIn');
        }
    }, [mode, signUpEnabled]);

    const showVerifyEmail = (emailToVerify: string, reason: VerificationReason) => {
        setPendingEmail(emailToVerify);
        setVerificationReason(reason);
        setResendStatus('idle');
        setPassword('');
        setError(null);
        setPhase('verifyEmail');
    };

    const returnToForm = () => {
        setPhase('form');
        setMode('signIn');
        setTwoFactorCode('');
        setResendStatus('idle');
        setError(null);
    };

    const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setError(null);

        const trimmedEmail = email.trim();
        if (!trimmedEmail.includes('@')) {
            setError(t('auth.signIn.invalidEmail'));
            return;
        }
        if (isSignUp && password.length < MIN_PASSWORD_LENGTH) {
            setError(t('auth.signIn.shortPassword', { min: MIN_PASSWORD_LENGTH }));
            return;
        }

        setIsSubmitting(true);
        try {
            const result = !isSignUp
                ? await authClient.signIn.email({ email: trimmedEmail, password })
                : await authClient.signUp.email({
                    email: trimmedEmail,
                    password,
                    name: name.trim() || trimmedEmail,
                });

            if (result.error) {
                const code = readAuthErrorCode(result.error);
                if (code === 'EMAIL_NOT_VERIFIED') {
                    showVerifyEmail(trimmedEmail, 'notVerified');
                    return;
                }
                if (code === 'INVALID_ORIGIN' || code === 'MISSING_OR_NULL_ORIGIN') {
                    // Signing in from a host other than GREENTEST_BASE_URL is rejected by the trusted
                    // origin check, which would otherwise read as a wrong password.
                    setError(t('auth.signIn.originMismatch', { baseUrl: identityConfig.baseUrl }));
                    return;
                }
                if (code === 'ACCOUNT_NOT_ALLOWED') {
                    setError(t('auth.signIn.accountNotAllowed'));
                    return;
                }
                if (code === 'EMAIL_PASSWORD_SIGN_UP_DISABLED') {
                    setMode('signIn');
                    setError(t('auth.signIn.signUpDisabled'));
                    return;
                }

                const message = result.error.message?.toLowerCase() ?? '';
                if (message.includes('exist') || message.includes('already')) {
                    setError(t('auth.signIn.emailTaken'));
                } else {
                    setError(t('auth.signIn.failed'));
                }
                return;
            }

            if (isSignUp) {
                showVerifyEmail(trimmedEmail, 'signedUp');
                return;
            }

            if (readTwoFactorRedirect(result.data)) {
                setPassword('');
                setTwoFactorCode('');
                setError(null);
                setPhase('twoFactor');
                return;
            }

            await refreshUser();
            await finishNavigation();
        } catch (submitError) {
            console.error('Authentication failed', submitError);
            setError(t('auth.signIn.failed'));
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleResendVerification = async () => {
        if (resendStatus === 'sending') {
            return;
        }
        setError(null);
        setResendStatus('sending');
        try {
            const result = await authClient.sendVerificationEmail({
                email: pendingEmail,
                callbackURL: VERIFICATION_CALLBACK_URL,
            });
            if (result.error) {
                setResendStatus('idle');
                setError(t('auth.signIn.verifyEmail.resendFailed'));
                return;
            }
            setResendStatus('sent');
        } catch (resendError) {
            console.error('Sending the verification email failed', resendError);
            setResendStatus('idle');
            setError(t('auth.signIn.verifyEmail.resendFailed'));
        }
    };

    const handleVerifyTwoFactor = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setError(null);
        const trimmedCode = twoFactorCode.trim();
        if (!/^\d{6}$/.test(trimmedCode)) {
            setError(t('auth.twoFactor.codeFormat'));
            return;
        }

        setIsSubmitting(true);
        try {
            const result = await authClient.twoFactor.verifyTotp({
                code: trimmedCode,
                trustDevice: false,
            });
            if (result.error) {
                const code = readAuthErrorCode(result.error);
                if (code === 'INVALID_CODE') {
                    setError(t('auth.twoFactor.invalidCode'));
                } else if (code === 'TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE' || code === 'ACCOUNT_TEMPORARILY_LOCKED') {
                    setError(t('auth.twoFactor.tooManyAttempts'));
                } else {
                    setError(t('auth.twoFactor.verifyFailed'));
                }
                return;
            }

            await refreshUser();
            await finishNavigation();
        } catch (verifyError) {
            console.error('Two-factor verification failed', verifyError);
            setError(t('auth.twoFactor.verifyFailed'));
        } finally {
            setIsSubmitting(false);
        }
    };

    if (isAuthLoading) {
        return <CenteredLoading className="h-[calc(100dvh-4.5rem)]" />;
    }

    return (
        <main className="h-[calc(100dvh-4.5rem)] box-border bg-gray-50 flex items-center justify-center px-6 py-12">
            <div className="w-full max-w-xl rounded-2xl border border-gray-200 bg-white p-8 shadow-sm">
                {phase === 'form' && (
                    <>
                        <div className="space-y-3">
                            <h1 className="text-3xl font-semibold text-gray-900">
                                {isSignUp ? t('auth.signIn.signUpTitle') : t('auth.signIn.title')}
                            </h1>
                            <p className="text-sm text-gray-600">
                                {isSignUp ? t('auth.signIn.signUpSubtitle') : t('auth.signIn.subtitle')}
                            </p>
                        </div>

                        <form onSubmit={handleSubmit} className="mt-8 space-y-4">
                            {isSignUp && (
                                <label className="block space-y-2">
                                    <span className="text-sm font-medium text-gray-700">{t('auth.signIn.name')}</span>
                                    <input
                                        type="text"
                                        value={name}
                                        onChange={(event) => setName(event.target.value)}
                                        className="w-full rounded-md border border-gray-300 px-4 py-3 focus:outline-none focus:ring-2 focus:ring-primary/50"
                                        autoComplete="name"
                                    />
                                </label>
                            )}

                            <label className="block space-y-2">
                                <span className="text-sm font-medium text-gray-700">{t('auth.signIn.email')}</span>
                                <input
                                    type="email"
                                    required
                                    value={email}
                                    onChange={(event) => setEmail(event.target.value)}
                                    className="w-full rounded-md border border-gray-300 px-4 py-3 focus:outline-none focus:ring-2 focus:ring-primary/50"
                                    autoComplete="email"
                                    autoFocus
                                />
                            </label>

                            <label className="block space-y-2">
                                <span className="text-sm font-medium text-gray-700">{t('auth.signIn.password')}</span>
                                <input
                                    type="password"
                                    required
                                    value={password}
                                    onChange={(event) => setPassword(event.target.value)}
                                    className="w-full rounded-md border border-gray-300 px-4 py-3 focus:outline-none focus:ring-2 focus:ring-primary/50"
                                    autoComplete={isSignUp ? 'new-password' : 'current-password'}
                                />
                            </label>

                            {error && <p className="text-sm text-red-600">{error}</p>}

                            <Button type="submit" disabled={isSubmitting} variant="primary" size="sm">
                                {isSubmitting
                                    ? t('auth.signIn.submitting')
                                    : isSignUp
                                        ? t('auth.signIn.signUpSubmit')
                                        : t('auth.signIn.submit')}
                            </Button>
                        </form>

                        {signUpEnabled && (
                            <button
                                type="button"
                                onClick={() => {
                                    setMode(isSignUp ? 'signIn' : 'signUp');
                                    setError(null);
                                }}
                                className="mt-6 text-sm font-medium text-blue-600 hover:underline"
                            >
                                {isSignUp ? t('auth.signIn.haveAccount') : t('auth.signIn.createAccount')}
                            </button>
                        )}
                    </>
                )}

                {phase === 'verifyEmail' && (
                    <div className="space-y-4">
                        <h1 className="text-2xl font-semibold text-gray-900">
                            {t('auth.signIn.verifyEmail.title')}
                        </h1>
                        <p className="text-sm text-gray-600">
                            {verificationReason === 'signedUp'
                                ? t('auth.signIn.verifyEmail.signedUp', { email: pendingEmail })
                                : t('auth.signIn.verifyEmail.notVerified', { email: pendingEmail })}
                        </p>
                        {resendStatus === 'sent' && (
                            <p className="text-sm text-green-700">{t('auth.signIn.verifyEmail.resent')}</p>
                        )}
                        {error && <p className="text-sm text-red-600">{error}</p>}
                        <div className="flex flex-wrap gap-2">
                            <Button
                                type="button"
                                variant="primary"
                                size="sm"
                                disabled={resendStatus === 'sending'}
                                onClick={() => void handleResendVerification()}
                            >
                                {t('auth.signIn.verifyEmail.resend')}
                            </Button>
                            <Button type="button" variant="secondary" size="sm" onClick={returnToForm}>
                                {t('auth.signIn.verifyEmail.back')}
                            </Button>
                        </div>
                    </div>
                )}

                {phase === 'twoFactor' && (
                    <form onSubmit={handleVerifyTwoFactor} className="space-y-4">
                        <div className="space-y-2">
                            <h1 className="text-2xl font-semibold text-gray-900">
                                {t('auth.signIn.twoFactor.title')}
                            </h1>
                            <p className="text-sm text-gray-600">{t('auth.signIn.twoFactor.body')}</p>
                        </div>
                        <label className="block space-y-2">
                            <span className="text-sm font-medium text-gray-700">{t('auth.twoFactor.code')}</span>
                            <input
                                type="text"
                                inputMode="numeric"
                                maxLength={6}
                                autoComplete="one-time-code"
                                autoFocus
                                value={twoFactorCode}
                                onChange={(event) => setTwoFactorCode(event.target.value)}
                                className="w-full rounded-md border border-gray-300 px-4 py-3 focus:outline-none focus:ring-2 focus:ring-primary/50"
                            />
                        </label>
                        {error && <p className="text-sm text-red-600">{error}</p>}
                        <Button type="submit" disabled={isSubmitting} variant="primary" size="sm">
                            {isSubmitting ? t('auth.signIn.submitting') : t('auth.signIn.twoFactor.submit')}
                        </Button>
                    </form>
                )}
            </div>
        </main>
    );
}
