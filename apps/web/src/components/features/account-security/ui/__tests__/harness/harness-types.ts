export type HarnessTarget = 'two-factor' | 'sign-in' | 'verify-email' | 'account-settings';

export interface HarnessResponse {
    data?: unknown;
    error?: unknown;
}

export interface HarnessSessionUser {
    id: string;
    name: string;
    email: string;
    emailVerified?: boolean;
    twoFactorEnabled?: boolean;
}

export interface HarnessSession {
    user: HarnessSessionUser;
    session?: Record<string, unknown>;
}

export interface HarnessAuthUser {
    id: string;
    name: string | null;
    email: string | null;
}

export interface HarnessConfig {
    target?: HarnessTarget;
    responses?: Record<string, HarnessResponse[]>;
    session?: HarnessSession | null;
    isLoggedIn?: boolean;
    autoLoginOnRefresh?: boolean;
    user?: HarnessAuthUser | null;
    identityBaseUrl?: string;
    signUpEnabled?: boolean;
}

export interface HarnessCall {
    method: string;
    body: unknown;
}

export interface HarnessState {
    calls: HarnessCall[];
    navigations: string[];
    config: HarnessConfig;
}

declare global {
    interface Window {
        __harnessConfig?: HarnessConfig;
        __harnessState?: HarnessState;
    }
}

export function readHarnessState(): HarnessState {
    if (!window.__harnessState) {
        window.__harnessState = {
            calls: [],
            navigations: [],
            config: window.__harnessConfig ?? {},
        };
    }
    return window.__harnessState;
}
