"use client";

import { createAuthClient } from 'better-auth/react';
import { jwtClient, twoFactorClient } from 'better-auth/client/plugins';

export const authClient = createAuthClient({
    basePath: '/api/auth',
    plugins: [jwtClient(), twoFactorClient()],
});
