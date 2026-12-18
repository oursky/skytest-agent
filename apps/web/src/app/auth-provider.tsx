"use client";

import React, {
    createContext,
    useContext,
    useState,
    useCallback,
} from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth/client";
import type { IdentityRuntimeConfig } from "@/types";

export interface AuthUser {
    id: string;
    name: string | null;
    email: string | null;
}

interface AuthContextType {
    identityConfig: IdentityRuntimeConfig;
    isLoggedIn: boolean;
    isLoading: boolean;
    user: AuthUser | null;
    login: (options?: { redirectTo?: string }) => Promise<void>;
    logout: () => Promise<void>;
    refreshUser: () => Promise<void>;
    getAccessToken: () => Promise<string | null>;
    openSettings: () => void;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

const POST_LOGIN_REDIRECT_KEY = 'greentest.postLoginRedirect';

function toAuthUser(sessionUser: {
    id: string;
    name?: string | null;
    email?: string | null;
} | null): AuthUser | null {
    if (!sessionUser) {
        return null;
    }

    return {
        id: sessionUser.id,
        name: sessionUser.name ?? null,
        email: sessionUser.email ?? null,
    };
}

export const AuthProvider = ({
    children,
    identityConfig,
}: {
    children: React.ReactNode;
    identityConfig: IdentityRuntimeConfig;
}) => {
    const router = useRouter();
    const { data: session, isPending, refetch } = authClient.useSession();
    const [isRefreshing, setIsRefreshing] = useState(false);

    const user = toAuthUser(session?.user ?? null);
    const isLoggedIn = Boolean(user);
    const isLoading = isPending || isRefreshing;

    const login = useCallback(async (options?: { redirectTo?: string }) => {
        if (typeof window !== 'undefined') {
            const redirectTo = options?.redirectTo?.trim();
            if (redirectTo) {
                window.sessionStorage.setItem(POST_LOGIN_REDIRECT_KEY, redirectTo);
            } else {
                window.sessionStorage.removeItem(POST_LOGIN_REDIRECT_KEY);
            }
        }

        router.push('/sign-in');
    }, [router]);

    const logout = useCallback(async () => {
        try {
            await authClient.signOut();
        } catch (error) {
            console.error("Sign out failed", error);
        }

        await refetch();
        router.push('/');
    }, [refetch, router]);

    const refreshUser = useCallback(async () => {
        setIsRefreshing(true);
        try {
            await refetch();
        } finally {
            setIsRefreshing(false);
        }
    }, [refetch]);

    const getAccessToken = useCallback(async (): Promise<string | null> => {
        try {
            const { data, error } = await authClient.token();
            if (error || !data?.token) {
                return null;
            }

            return data.token;
        } catch (error) {
            // A navigation aborts the in-flight request, which reaches here as "Failed to fetch".
            // That is not an application error, so it stays a warning; callers treat null as
            // unauthenticated and the page redirects on its own.
            console.warn("Could not read an access token", error);
            return null;
        }
    }, []);

    const openSettings = useCallback(() => {
        router.push('/settings/account');
    }, [router]);

    return (
        <AuthContext.Provider
            value={{
                identityConfig,
                isLoggedIn,
                isLoading,
                user,
                login,
                logout,
                refreshUser,
                getAccessToken,
                openSettings,
            }}
        >
            {children}
        </AuthContext.Provider>
    );
};

export const useAuth = () => {
    const context = useContext(AuthContext);
    if (context === undefined) {
        throw new Error("useAuth must be used within an AuthProvider");
    }
    return context;
};
