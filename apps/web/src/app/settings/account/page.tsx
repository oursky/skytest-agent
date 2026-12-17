'use client';

import { useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/app/auth-provider';
import { Button, CenteredLoading } from '@/components/shared';
import TwoFactorSection from '@/components/features/account-security/ui/TwoFactorSection';
import { useI18n } from '@/i18n';

export default function AccountSettingsPage() {
    const router = useRouter();
    const { user, isLoggedIn, isLoading: isAuthLoading, logout } = useAuth();
    const { t } = useI18n();

    useEffect(() => {
        if (!isAuthLoading && !isLoggedIn) {
            router.push('/');
        }
    }, [isAuthLoading, isLoggedIn, router]);

    if (isAuthLoading || !user) {
        return <CenteredLoading className="h-[calc(100dvh-4.5rem)]" />;
    }

    return (
        <main className="min-h-[calc(100dvh-4.5rem)] box-border bg-gray-50 flex items-center justify-center px-6 py-12">
            <div className="w-full max-w-xl space-y-6">
                <div className="rounded-2xl border border-gray-200 bg-white p-8 shadow-sm">
                    <h1 className="text-2xl font-semibold text-gray-900">{t('settings.account.title')}</h1>

                    <dl className="mt-8 space-y-4">
                        <div className="flex items-center justify-between gap-6">
                            <dt className="text-sm font-medium text-gray-700">{t('settings.account.email')}</dt>
                            <dd className="text-sm text-gray-900">{user.email ?? '-'}</dd>
                        </div>
                        <div className="flex items-center justify-between gap-6">
                            <dt className="text-sm font-medium text-gray-700">{t('settings.account.name')}</dt>
                            <dd className="text-sm text-gray-900">{user.name ?? '-'}</dd>
                        </div>
                    </dl>

                    <div className="mt-8">
                        <Button type="button" variant="primary" size="sm" onClick={() => void logout()}>
                            {t('settings.account.signOut')}
                        </Button>
                    </div>
                </div>

                <TwoFactorSection />
            </div>
        </main>
    );
}
