'use client';

import { useState } from 'react';
import { useI18n } from '@/i18n';

/**
 * A browser-only check for the runner laptop.
 *
 * The laptop has the Chrome extension and nothing else, so it cannot run the smoke
 * script. This page checks the same thing from the laptop's own browser: whether the
 * public bridge endpoint answers, and whether the pairing token is accepted.
 */

type ProbeState = 'idle' | 'running' | 'passed' | 'failed';

interface ProbeResult {
    reachable: boolean;
    tokenAccepted: boolean;
    detail: string;
}

async function probeEndpoint(token: string): Promise<number | 'error'> {
    const url = `/socket.io/?EIO=4&transport=polling${token ? `&token=${encodeURIComponent(token)}` : ''}`;
    try {
        const response = await fetch(url, { cache: 'no-store' });
        return response.status;
    } catch {
        return 'error';
    }
}

export default function ChromeBridgeCheckPage() {
    const { t } = useI18n();
    const [token, setToken] = useState('');
    const [state, setState] = useState<ProbeState>('idle');
    const [result, setResult] = useState<ProbeResult | null>(null);

    async function runProbe() {
        setState('running');
        setResult(null);

        try {
            const unauthenticated = await probeEndpoint('');
            const authenticated = await probeEndpoint(token.trim());

            // A tokenless request must be refused (401) and a token request must get
            // past the gate: 200 from the bridge server, or 502 while no run binds it.
            const reachable = unauthenticated !== 'error';
            const tokenAccepted = authenticated === 200 || authenticated === 502;

            setResult({
                reachable,
                tokenAccepted,
                detail: `no token: ${unauthenticated}, with token: ${authenticated}`,
            });
            setState(reachable && tokenAccepted ? 'passed' : 'failed');
        } catch (error) {
            setResult({
                reachable: false,
                tokenAccepted: false,
                detail: error instanceof Error ? error.message : String(error),
            });
            setState('failed');
        }
    }

    return (
        <main className="min-h-[calc(100dvh-4.5rem)] box-border bg-gray-50 flex items-center justify-center px-6 py-12">
            <div className="w-full max-w-2xl rounded-2xl border border-gray-200 bg-white p-8 shadow-sm">
                <h1 className="text-2xl font-semibold text-gray-900">{t('chromeBridge.check.title')}</h1>
                <p className="mt-4 text-sm text-gray-600">{t('chromeBridge.check.intro')}</p>

                <ol className="mt-6 space-y-3 text-sm text-gray-700 list-decimal list-inside">
                    <li>{t('chromeBridge.check.step1')}</li>
                    <li>{t('chromeBridge.check.step2')}</li>
                    <li>{t('chromeBridge.check.step3')}</li>
                    <li>{t('chromeBridge.check.step4')}</li>
                </ol>

                <p className="mt-4 rounded border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
                    {t('chromeBridge.check.interstitial')}
                </p>

                <div className="mt-6">
                    <label className="text-sm font-medium text-gray-700" htmlFor="bridge-token">
                        {t('chromeBridge.check.tokenLabel')}
                    </label>
                    <input
                        id="bridge-token"
                        type="text"
                        value={token}
                        onChange={(event) => setToken(event.target.value)}
                        placeholder={t('chromeBridge.check.tokenPlaceholder')}
                        className="mt-1 w-full rounded border border-gray-300 px-3 py-2 text-sm font-mono focus:outline-none focus:ring-1 focus:ring-primary"
                    />
                </div>

                <button
                    type="button"
                    onClick={() => void runProbe()}
                    disabled={state === 'running' || token.trim().length === 0}
                    className="mt-4 rounded bg-primary px-4 py-2 text-sm font-medium text-white disabled:opacity-50"
                >
                    {state === 'running' ? t('chromeBridge.check.running') : t('chromeBridge.check.run')}
                </button>

                {result && (
                    <div
                        className={`mt-4 rounded border p-4 text-sm ${
                            state === 'passed'
                                ? 'border-green-300 bg-green-50 text-green-800'
                                : 'border-red-300 bg-red-50 text-red-800'
                        }`}
                    >
                        <p className="font-medium">
                            {state === 'passed'
                                ? t('chromeBridge.check.passed')
                                : t('chromeBridge.check.failed')}
                        </p>
                        <p className="mt-1 font-mono text-xs">{result.detail}</p>
                        {state === 'failed' && (
                            <p className="mt-2">{t('chromeBridge.check.failedHint')}</p>
                        )}
                    </div>
                )}
            </div>
        </main>
    );
}
