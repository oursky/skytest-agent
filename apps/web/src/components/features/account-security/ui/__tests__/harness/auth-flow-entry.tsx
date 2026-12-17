import { createRoot } from 'react-dom/client';
import { I18nProvider } from '@/i18n';
import { EN_MESSAGES } from '@/i18n/locales/en';
import AccountSettingsPage from '@/app/settings/account/page';
import SignInPage from '@/app/sign-in/page';
import VerifyEmailPage from '@/app/verify-email/page';
import TwoFactorSection from '@/components/features/account-security/ui/TwoFactorSection';
import { readHarnessState } from './harness-types';

function Harness() {
    const target = readHarnessState().config.target ?? 'two-factor';
    if (target === 'sign-in') {
        return <SignInPage />;
    }
    if (target === 'verify-email') {
        return <VerifyEmailPage />;
    }
    if (target === 'account-settings') {
        return <AccountSettingsPage />;
    }
    return <TwoFactorSection />;
}

const container = document.getElementById('root');
if (container) {
    createRoot(container).render(
        <I18nProvider initialLocale="en" initialMessages={EN_MESSAGES}>
            <Harness />
        </I18nProvider>
    );
}
