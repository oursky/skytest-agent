import { readHarnessState, type HarnessResponse } from './harness-types';

function takeResponse(method: string, body: unknown): HarnessResponse {
    const state = readHarnessState();
    state.calls.push({ method, body });
    const queue = state.config.responses?.[method] ?? [];
    if (queue.length === 0) {
        return {
            error: {
                code: 'NO_FAKE_RESPONSE',
                message: `No fake response configured for ${method}`,
            },
        };
    }
    return queue.length > 1 ? queue.shift()! : queue[0];
}

function useSession() {
    const state = readHarnessState();
    return {
        data: state.config.session ?? null,
        isPending: false,
        refetch: async () => {},
    };
}

export const authClient = {
    useSession,
    signIn: {
        email: (body: unknown) => Promise.resolve(takeResponse('signIn.email', body)),
    },
    signUp: {
        email: (body: unknown) => Promise.resolve(takeResponse('signUp.email', body)),
    },
    sendVerificationEmail: (body: unknown) => Promise.resolve(takeResponse('sendVerificationEmail', body)),
    verifyEmail: (body: unknown) => Promise.resolve(takeResponse('verifyEmail', body)),
    twoFactor: {
        enable: (body: unknown) => Promise.resolve(takeResponse('twoFactor.enable', body)),
        verifyTotp: (body: unknown) => Promise.resolve(takeResponse('twoFactor.verifyTotp', body)),
        disable: (body: unknown) => Promise.resolve(takeResponse('twoFactor.disable', body)),
    },
};
