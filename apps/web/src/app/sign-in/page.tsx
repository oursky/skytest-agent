'use client';

import { FormEvent, useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/app/auth-provider';
import { Button, CenteredLoading } from '@/components/shared';
import { authClient } from '@/lib/auth/client';
import { useI18n } from '@/i18n';

const POST_LOGIN_REDIRECT_KEY = 'skytest.postLoginRedirect';
const MIN_PASSWORD_LENGTH = 8;

type Mode = 'signIn' | 'signUp';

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

export default function SignInPage() {
    const router = useRouter();
    const { isLoggedIn, isLoading: isAuthLoading, refreshUser, getAccessToken, identityConfig } = useAuth();
    const { t } = useI18n();

    const [mode, setMode] = useState<Mode>('signIn');
    const [name, setName] = useState('');
    const [email, setEmail] = useState('');
    const [password, setPassword] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);

    const finishNavigation = useCallback(async () => {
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

    const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setError(null);

        const trimmedEmail = email.trim();
        if (!trimmedEmail.includes('@')) {
            setError(t('auth.signIn.invalidEmail'));
            return;
        }
        if (password.length < MIN_PASSWORD_LENGTH) {
            setError(t('auth.signIn.shortPassword'));
            return;
        }

        setIsSubmitting(true);
        try {
            const result = mode === 'signIn'
                ? await authClient.signIn.email({ email: trimmedEmail, password })
                : await authClient.signUp.email({
                    email: trimmedEmail,
                    password,
                    name: name.trim() || trimmedEmail,
                });

            if (result.error) {
                const code = (result.error as { code?: string }).code ?? '';
                if (code === 'INVALID_ORIGIN' || code === 'MISSING_OR_NULL_ORIGIN') {
                    // Signing in from a host other than SKYTEST_BASE_URL is rejected by the trusted
                    // origin check, which would otherwise read as a wrong password.
                    setError(t('auth.signIn.originMismatch', { baseUrl: identityConfig.baseUrl }));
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

            await refreshUser();
            await finishNavigation();
        } catch (submitError) {
            console.error('Authentication failed', submitError);
            setError(t('auth.signIn.failed'));
        } finally {
            setIsSubmitting(false);
        }
    };

    if (isAuthLoading) {
        return <CenteredLoading className="h-[calc(100dvh-4.5rem)]" />;
    }

    const isSignUp = mode === 'signUp';

    return (
        <main className="h-[calc(100dvh-4.5rem)] box-border bg-gray-50 flex items-center justify-center px-6 py-12">
            <div className="w-full max-w-xl rounded-2xl border border-gray-200 bg-white p-8 shadow-sm">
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
            </div>
        </main>
    );
}
