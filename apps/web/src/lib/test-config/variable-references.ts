export interface StoredTestCaseInstructions {
    url: string | null;
    prompt: string | null;
    browserConfig: string | null;
    steps: string | null;
}

const PLACEHOLDER = /\{\{([A-Z][A-Z0-9_]*)\}\}/g;
const FILE_PLACEHOLDER = /\{\{file:([^}]+)\}\}/g;
const LITERAL_BRACKET_ACCESS = /\bvars\s*\[\s*(['"])([A-Z][A-Z0-9_]*)\1\s*\]/g;
const PROPERTY_ACCESS = /\bvars\s*(?:\?\.|\.)\s*([A-Z][A-Z0-9_]*)/g;
const STRING_LITERAL = /"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'/g;
const COMMENT = /\/\/[^\n]*|\/\*[\s\S]*?\*\//g;

export function referencesAnyVariable(testCase: StoredTestCaseInstructions, names: ReadonlySet<string>): boolean {
    if (names.size === 0) return false;

    const containsPlaceholder = (text: string) => [...text.matchAll(PLACEHOLDER)]
        .some((match) => names.has(match[1]))
        || [...text.matchAll(FILE_PLACEHOLDER)].some((match) => names.has(match[1]));

    if ([testCase.url, testCase.prompt, testCase.browserConfig].some((text) => text && containsPlaceholder(text))) {
        return true;
    }

    let steps: unknown;
    try {
        steps = testCase.steps ? JSON.parse(testCase.steps) : [];
    } catch {
        return false;
    }
    if (!Array.isArray(steps)) return false;

    for (const entry of steps) {
        if (!entry || typeof entry !== 'object') continue;
        const step = entry as { action?: unknown; aiAction?: unknown; codeAction?: unknown; type?: unknown };
        for (const action of [step.action, step.aiAction, step.codeAction]) {
            if (typeof action !== 'string') continue;
            if (containsPlaceholder(action)) return true;
            if (step.type !== 'playwright-code') continue;
            if ([...action.matchAll(LITERAL_BRACKET_ACCESS)].some((match) => names.has(match[2]))) return true;
            if ([...action.matchAll(PROPERTY_ACCESS)].some((match) => names.has(match[1]))) return true;
            const remaining = action
                .replace(LITERAL_BRACKET_ACCESS, '')
                .replace(PROPERTY_ACCESS, '')
                .replace(STRING_LITERAL, '')
                .replace(COMMENT, '');
            if (/\bvars\b/.test(remaining)) return true;
        }
    }
    return false;
}
