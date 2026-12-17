import { readHarnessState } from './harness-types';

type NavigationAction = 'push' | 'replace';

function recordNavigation(action: NavigationAction) {
    return (url: string) => {
        readHarnessState().navigations.push(`${action}:${url}`);
    };
}

export function useRouter() {
    return {
        push: recordNavigation('push'),
        replace: recordNavigation('replace'),
        prefetch: async () => {},
        back: () => {},
        forward: () => {},
        refresh: () => {},
    };
}

export function useSearchParams() {
    return new URLSearchParams(window.location.search);
}

export function usePathname() {
    return window.location.pathname;
}
