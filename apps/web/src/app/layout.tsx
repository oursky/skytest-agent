import type { Metadata } from "next";
import { cookies } from "next/headers";
import "./globals.css";

import { AuthProvider } from "./auth-provider";
import { AppVersionConsoleLogger } from "@/components/layout/AppVersionConsoleLogger";
import { WebVitalsReporter } from "@/components/layout/WebVitalsReporter";
import { Header } from "@/components/layout";
import { DevRuntimeErrorLogger } from "@/components/layout/DevRuntimeErrorLogger";
import { I18nProvider } from "@/i18n";
import { LOCALE_META, type Locale } from "@/i18n";
import { loadLocaleMessages } from "@/i18n/load-messages";
import { TeamSessionProvider } from "@/hooks/team/useTeamSession";
import { getIdentityRuntimeConfig } from "@/lib/security/identity-config";

export const metadata: Metadata = {
  title: "GreenTest Agent",
  description: "Next-generation AI testing platform that executes end-to-end tests in natural language. Powered by Midscene.js and Playwright for autonomous, intelligent quality assurance.",
};

function isLocale(value: string): value is Locale {
  return Object.prototype.hasOwnProperty.call(LOCALE_META, value);
}

export default async function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  const cookieStore = await cookies();
  const cookieLocale = cookieStore.get("skyt_locale")?.value;
  const initialLocale: Locale = cookieLocale && isLocale(cookieLocale) ? cookieLocale : "en";
  const initialMessages = await loadLocaleMessages(initialLocale);
  const identityConfig = getIdentityRuntimeConfig();

  return (
    <html lang={LOCALE_META[initialLocale].htmlLang}>
      <body className="antialiased">
        <I18nProvider initialLocale={initialLocale} initialMessages={initialMessages}>
          <AuthProvider identityConfig={identityConfig}>
            <TeamSessionProvider>
              <AppVersionConsoleLogger />
              <WebVitalsReporter />
              <DevRuntimeErrorLogger />
              <Header />
              {children}
            </TeamSessionProvider>
          </AuthProvider>
        </I18nProvider>
      </body>
    </html>
  );
}
