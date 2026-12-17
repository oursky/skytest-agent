import { useState } from 'react';
import { readHarnessState } from './harness-types';

export function useAuth() {
    const { config } = readHarnessState();
    const [isLoggedIn, setIsLoggedIn] = useState(config.isLoggedIn ?? false);

    return {
        identityConfig: {
            baseUrl: config.identityBaseUrl ?? 'http://127.0.0.1:3000',
            mcpResourceUri: '',
            isConfigured: true,
            signUpEnabled: config.signUpEnabled ?? false,
        },
        isLoggedIn,
        isLoading: false,
        user: config.user ?? null,
        login: async () => {},
        logout: async () => {},
        refreshUser: async () => {
            if (config.autoLoginOnRefresh) {
                setIsLoggedIn(true);
            }
        },
        getAccessToken: async () => null,
        openSettings: () => {},
    };
}
