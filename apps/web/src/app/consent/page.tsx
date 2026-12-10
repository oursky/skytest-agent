'use client';

import { useRouter } from 'next/navigation';
import { Button } from '@/components/shared';
import { useI18n } from '@/i18n';

/**
 * The authorization server points OAuth consent here. Approving an AI agent is deferred: the
 * endpoint that records consent is wired, but the MCP client onboarding flow is not built yet, so
 * this page states that plainly instead of rendering a control that could not complete.
 */
export default function ConsentPage() {
    const router = useRouter();
    const { t } = useI18n();

    return (
        <main className="h-[calc(100dvh-4.5rem)] box-border bg-gray-50 flex items-center justify-center px-6 py-12">
            <div className="w-full max-w-xl rounded-2xl border border-gray-200 bg-white p-8 shadow-sm">
                <h1 className="text-2xl font-semibold text-gray-900">{t('auth.consent.title')}</h1>
                <p className="mt-4 text-sm text-gray-600">{t('auth.consent.body')}</p>
                <div className="mt-8">
                    <Button
                        type="button"
                        variant="primary"
                        size="sm"
                        onClick={() => router.push('/projects')}
                    >
                        {t('auth.consent.back')}
                    </Button>
                </div>
            </div>
        </main>
    );
}
