'use client';

import { FormEvent, useState } from 'react';
import { Button, CopyableCodeBlock } from '@/components/shared';
import { authClient } from '@/lib/auth/client';
import { useI18n } from '@/i18n';
import { readAuthErrorCode } from '../model/auth-error';
import { extractTotpSecret } from '../model/totp-uri';

type Flow =
    | { kind: 'idle' }
    | { kind: 'enablePassword' }
    | { kind: 'setup'; totpURI: string; backupCodes: string[] }
    | { kind: 'disablePassword' };

function readTwoFactorEnabled(user: unknown): boolean {
    if (!user || typeof user !== 'object') {
        return false;
    }
    return (user as { twoFactorEnabled?: unknown }).twoFactorEnabled === true;
}

function isSixDigitCode(code: string): boolean {
    return /^\d{6}$/.test(code);
}

export default function TwoFactorSection() {
    const { data: session, isPending: isSessionPending, refetch } = authClient.useSession();
    const { t } = useI18n();
    const [flow, setFlow] = useState<Flow>({ kind: 'idle' });
    const [password, setPassword] = useState('');
    const [code, setCode] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [isSubmitting, setIsSubmitting] = useState(false);
    const [copiedField, setCopiedField] = useState<string | null>(null);
    const [enabledOverride, setEnabledOverride] = useState<boolean | null>(null);
    const [backupCodesOnce, setBackupCodesOnce] = useState<string[] | null>(null);

    const sessionEnabled = readTwoFactorEnabled(session?.user);
    const isEnabled = enabledOverride ?? sessionEnabled;

    if (isSessionPending) {
        return (
            <section className="rounded-2xl border border-gray-200 bg-white p-8 shadow-sm">
                <h2 className="text-xl font-semibold text-gray-900">{t('settings.account.twoFactor.title')}</h2>
                <p className="mt-4 text-sm text-gray-600">{t('common.loading')}</p>
            </section>
        );
    }

    const describeFailure = (errorCode: string, fallback: string): string => {
        if (errorCode === 'INVALID_CODE') {
            return t('auth.twoFactor.invalidCode');
        }
        if (errorCode === 'TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE' || errorCode === 'ACCOUNT_TEMPORARILY_LOCKED') {
            return t('auth.twoFactor.tooManyAttempts');
        }
        if (errorCode === 'INVALID_PASSWORD') {
            return t('auth.twoFactor.invalidPassword');
        }
        return fallback;
    };

    const resetInputs = () => {
        setPassword('');
        setCode('');
        setError(null);
    };

    const returnToIdle = () => {
        resetInputs();
        setFlow({ kind: 'idle' });
    };

    const copyValue = async (field: string, value: string) => {
        try {
            await navigator.clipboard.writeText(value);
            setCopiedField(field);
            window.setTimeout(() => {
                setCopiedField((current) => (current === field ? null : current));
            }, 1500);
        } catch (copyError) {
            console.error('Could not copy two-factor setup details', copyError);
        }
    };

    const startEnabling = () => {
        resetInputs();
        setFlow({ kind: 'enablePassword' });
    };

    const startDisabling = () => {
        resetInputs();
        setFlow({ kind: 'disablePassword' });
    };

    const handleEnable = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setIsSubmitting(true);
        setError(null);
        try {
            const result = await authClient.twoFactor.enable({ password, method: 'totp' });
            if (result.error) {
                setError(describeFailure(readAuthErrorCode(result.error), t('settings.account.twoFactor.enableFailed')));
                return;
            }
            if (!result.data || result.data.method !== 'totp') {
                setError(t('settings.account.twoFactor.enableFailed'));
                return;
            }
            setPassword('');
            setCode('');
            setFlow({
                kind: 'setup',
                totpURI: result.data.totpURI,
                backupCodes: result.data.backupCodes,
            });
        } catch (enableError) {
            console.error('Two-factor enable failed', enableError);
            setError(t('settings.account.twoFactor.enableFailed'));
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleVerify = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        if (flow.kind !== 'setup') {
            return;
        }
        const trimmedCode = code.trim();
        if (!isSixDigitCode(trimmedCode)) {
            setError(t('auth.twoFactor.codeFormat'));
            return;
        }

        setIsSubmitting(true);
        setError(null);
        try {
            const result = await authClient.twoFactor.verifyTotp({
                code: trimmedCode,
                trustDevice: false,
            });
            if (result.error) {
                setError(describeFailure(readAuthErrorCode(result.error), t('auth.twoFactor.verifyFailed')));
                return;
            }
            setFlow({ kind: 'idle' });
            setEnabledOverride(true);
            setBackupCodesOnce(flow.backupCodes.length > 0 ? flow.backupCodes : null);
            setCode('');
            void refetch();
        } catch (verifyError) {
            console.error('Two-factor verification failed', verifyError);
            setError(t('auth.twoFactor.verifyFailed'));
        } finally {
            setIsSubmitting(false);
        }
    };

    const handleDisable = async (event: FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        setIsSubmitting(true);
        setError(null);
        try {
            const result = await authClient.twoFactor.disable({ password });
            if (result.error) {
                setError(describeFailure(readAuthErrorCode(result.error), t('settings.account.twoFactor.disableFailed')));
                return;
            }
            setPassword('');
            setFlow({ kind: 'idle' });
            setEnabledOverride(false);
            setBackupCodesOnce(null);
            void refetch();
        } catch (disableError) {
            console.error('Two-factor disable failed', disableError);
            setError(t('settings.account.twoFactor.disableFailed'));
        } finally {
            setIsSubmitting(false);
        }
    };

    const isBusy = isSubmitting;
    const secret = flow.kind === 'setup' ? extractTotpSecret(flow.totpURI) : null;
    const backupCodesText = backupCodesOnce ? backupCodesOnce.join('\n') : '';

    return (
        <section className="rounded-2xl border border-gray-200 bg-white p-8 shadow-sm">
            <div className="space-y-3">
                <h2 className="text-xl font-semibold text-gray-900">{t('settings.account.twoFactor.title')}</h2>
                {flow.kind === 'idle' && (
                    <p className="text-sm text-gray-600">
                        {isEnabled ? t('settings.account.twoFactor.on') : t('settings.account.twoFactor.off')}
                    </p>
                )}
            </div>

            {flow.kind === 'idle' && !isEnabled && (
                <div className="mt-6">
                    <Button type="button" variant="primary" size="sm" onClick={startEnabling} disabled={isSessionPending}>
                        {t('settings.account.twoFactor.enable')}
                    </Button>
                </div>
            )}

            {flow.kind === 'idle' && isEnabled && backupCodesOnce && (
                <div className="mt-6 space-y-3">
                    <div className="space-y-1">
                        <h3 className="text-base font-semibold text-gray-900">
                            {t('settings.account.twoFactor.backupCodesTitle')}
                        </h3>
                        <p className="text-sm text-gray-600">{t('settings.account.twoFactor.backupCodesBody')}</p>
                    </div>
                    <CopyableCodeBlock
                        code={backupCodesText}
                        copied={copiedField === 'backupCodes'}
                        onCopy={() => void copyValue('backupCodes', backupCodesText)}
                        copyLabel={t('common.copy')}
                        copiedLabel={t('common.copied')}
                    />
                    <Button type="button" variant="secondary" size="sm" onClick={() => setBackupCodesOnce(null)}>
                        {t('common.done')}
                    </Button>
                </div>
            )}

            {flow.kind === 'idle' && isEnabled && !backupCodesOnce && (
                <div className="mt-6">
                    <Button type="button" variant="secondary" size="sm" onClick={startDisabling}>
                        {t('settings.account.twoFactor.disable')}
                    </Button>
                </div>
            )}

            {flow.kind === 'enablePassword' && (
                <form onSubmit={handleEnable} className="mt-6 space-y-4">
                    <p className="text-sm text-gray-600">{t('settings.account.twoFactor.enablePasswordPrompt')}</p>
                    <label className="block space-y-2">
                        <span className="text-sm font-medium text-gray-700">
                            {t('settings.account.twoFactor.password')}
                        </span>
                        <input
                            type="password"
                            required
                            autoFocus
                            autoComplete="current-password"
                            value={password}
                            onChange={(event) => setPassword(event.target.value)}
                            className="w-full rounded-md border border-gray-300 px-4 py-3 focus:outline-none focus:ring-2 focus:ring-primary/50"
                        />
                    </label>
                    {error && <p className="text-sm text-red-600">{error}</p>}
                    <div className="flex flex-wrap gap-2">
                        <Button type="submit" variant="primary" size="sm" disabled={isBusy || password.length === 0}>
                            {t('settings.account.twoFactor.continue')}
                        </Button>
                        <Button type="button" variant="secondary" size="sm" onClick={returnToIdle} disabled={isBusy}>
                            {t('common.cancel')}
                        </Button>
                    </div>
                </form>
            )}

            {flow.kind === 'setup' && (
                <div className="mt-6 space-y-5">
                    <div className="space-y-1">
                        <h3 className="text-base font-semibold text-gray-900">
                            {t('settings.account.twoFactor.setupTitle')}
                        </h3>
                        <p className="text-sm text-gray-600">{t('settings.account.twoFactor.setupBody')}</p>
                    </div>

                    <div className="space-y-2">
                        <p className="text-sm font-medium text-gray-700">
                            {t('settings.account.twoFactor.secretLabel')}
                        </p>
                        {secret ? (
                            <CopyableCodeBlock
                                code={secret}
                                copied={copiedField === 'secret'}
                                onCopy={() => void copyValue('secret', secret)}
                                copyLabel={t('common.copy')}
                                copiedLabel={t('common.copied')}
                            />
                        ) : (
                            <p className="text-sm text-amber-700">
                                {t('settings.account.twoFactor.secretUnavailable')}
                            </p>
                        )}
                        <p className="pt-2 text-sm font-medium text-gray-700">
                            {t('settings.account.twoFactor.uriLabel')}
                        </p>
                        <CopyableCodeBlock
                            code={flow.totpURI}
                            copied={copiedField === 'uri'}
                            onCopy={() => void copyValue('uri', flow.totpURI)}
                            copyLabel={t('common.copy')}
                            copiedLabel={t('common.copied')}
                        />
                    </div>

                    <form onSubmit={handleVerify} className="space-y-4">
                        <p className="text-sm text-gray-600">{t('settings.account.twoFactor.verifyBody')}</p>
                        <label className="block space-y-2">
                            <span className="text-sm font-medium text-gray-700">{t('auth.twoFactor.code')}</span>
                            <input
                                type="text"
                                inputMode="numeric"
                                maxLength={6}
                                autoComplete="one-time-code"
                                value={code}
                                onChange={(event) => setCode(event.target.value)}
                                className="w-full rounded-md border border-gray-300 px-4 py-3 focus:outline-none focus:ring-2 focus:ring-primary/50"
                            />
                        </label>
                        {error && <p className="text-sm text-red-600">{error}</p>}
                        <div className="flex flex-wrap gap-2">
                            <Button type="submit" variant="primary" size="sm" disabled={isBusy}>
                                {t('settings.account.twoFactor.verify')}
                            </Button>
                            <Button type="button" variant="secondary" size="sm" onClick={returnToIdle} disabled={isBusy}>
                                {t('common.cancel')}
                            </Button>
                        </div>
                    </form>
                </div>
            )}

            {flow.kind === 'disablePassword' && (
                <form onSubmit={handleDisable} className="mt-6 space-y-4">
                    <p className="text-sm text-gray-600">{t('settings.account.twoFactor.disablePrompt')}</p>
                    <label className="block space-y-2">
                        <span className="text-sm font-medium text-gray-700">
                            {t('settings.account.twoFactor.password')}
                        </span>
                        <input
                            type="password"
                            required
                            autoFocus
                            autoComplete="current-password"
                            value={password}
                            onChange={(event) => setPassword(event.target.value)}
                            className="w-full rounded-md border border-gray-300 px-4 py-3 focus:outline-none focus:ring-2 focus:ring-primary/50"
                        />
                    </label>
                    {error && <p className="text-sm text-red-600">{error}</p>}
                    <div className="flex flex-wrap gap-2">
                        <Button type="submit" variant="danger" size="sm" disabled={isBusy || password.length === 0}>
                            {t('settings.account.twoFactor.disableSubmit')}
                        </Button>
                        <Button type="button" variant="secondary" size="sm" onClick={returnToIdle} disabled={isBusy}>
                            {t('common.cancel')}
                        </Button>
                    </div>
                </form>
            )}
        </section>
    );
}
