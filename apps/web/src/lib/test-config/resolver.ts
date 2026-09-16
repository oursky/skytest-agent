import { randomUUID } from 'crypto';
import { prisma } from '@/lib/core/prisma';
import type { ResolvedConfig, ConfigType, RandomStringGenerationType } from '@/types';
export { substituteAll, substituteFileReferences, substituteVariables } from '@/lib/test-config/substitution';

export interface ResolvedConfigs {
    variables: Record<string, string>;
    files: Record<string, string>;
    allConfigs: ResolvedConfig[];
}

const RESOLVABLE_CONFIG_TYPES: ConfigType[] = ['URL', 'APP_ID', 'VARIABLE', 'RANDOM_STRING', 'FILE'];

export class ConfigConflictError extends Error {}

export interface ConfigResolutionContext {
    projectConfigs?: { projectId: string; promise: ReturnType<typeof loadProjectConfigs> };
}

function loadProjectConfigs(projectId: string) {
    return prisma.projectConfig.findMany({
        where: { projectId, type: { in: RESOLVABLE_CONFIG_TYPES } },
        orderBy: { createdAt: 'asc' },
    });
}

export function combineSharedConfigs(scopes: Iterable<ReadonlyMap<string, ResolvedConfig>>): {
    values: Map<string, ResolvedConfig>;
    conflicts: Set<string>;
} {
    const values = new Map<string, ResolvedConfig>();
    const conflicts = new Set<string>();
    for (const scope of scopes) {
        for (const [name, value] of scope) {
            const existing = values.get(name);
            if (existing && (existing.type !== value.type || existing.value !== value.value
                || existing.filename !== value.filename || existing.generationType !== value.generationType)) {
                conflicts.add(name);
                continue;
            }
            values.set(name, existing ? { ...existing, masked: existing.masked || value.masked } : value);
        }
    }
    return { values, conflicts };
}

function generateRandomStringValue(generationType: string, attempt = 0): string {
    switch (generationType) {
        case 'TIMESTAMP_UNIX':
            return (Date.now() + attempt).toString();
        case 'TIMESTAMP_DATETIME': {
            const now = new Date(Date.now() + attempt * 1000);
            const pad = (n: number, len = 2) => String(n).padStart(len, '0');
            return `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
        }
        case 'UUID':
            return randomUUID().replace(/-/g, '');
        default:
            return randomUUID().replace(/-/g, '');
    }
}

export async function resolveConfigs(
    projectId: string,
    testCaseId?: string,
    sharedConfigs?: Map<string, ResolvedConfig>,
    usedRandomValues?: Set<string>,
    context: ConfigResolutionContext = {},
): Promise<ResolvedConfigs> {
    if (context.projectConfigs && context.projectConfigs.projectId !== projectId) {
        throw new Error('Configuration resolution context cannot be reused across projects');
    }
    const projectConfigs = await (context.projectConfigs ??= { projectId, promise: loadProjectConfigs(projectId) }).promise;

    const testCaseConfigs = testCaseId
        ? await prisma.testCaseConfig.findMany({
            where: {
                testCaseId,
                type: {
                    in: RESOLVABLE_CONFIG_TYPES
                }
            },
            orderBy: { createdAt: 'asc' }
        })
        : [];

    const merged = new Map<string, ResolvedConfig>();

    for (const pc of projectConfigs) {
        merged.set(pc.name, {
            name: pc.name,
            type: pc.type as ConfigType,
            value: pc.value,
            masked: pc.masked,
            filename: pc.filename ?? undefined,
            source: 'project',
        });
    }

    for (const tc of testCaseConfigs) {
        merged.set(tc.name, {
            name: tc.name,
            type: tc.type as ConfigType,
            value: tc.value,
            masked: tc.masked,
            filename: tc.filename ?? undefined,
            source: 'test-case',
        });
    }

    for (const [name, config] of sharedConfigs ?? []) {
        if (!merged.has(name)) merged.set(name, config);
    }

    const generatedValues = new Set<string>(
        [...(sharedConfigs?.values() ?? [])]
            .filter((config) => config.type === 'RANDOM_STRING')
            .map((config) => config.value),
    );
    for (const config of merged.values()) {
        const shared = sharedConfigs?.get(config.name);
        if (shared) {
            if (config.source === 'test-case' && (shared.type !== config.type
                || (config.type === 'FILE' && shared.filename !== config.filename)
                || (config.type === 'RANDOM_STRING'
                    ? shared.generationType !== (config.generationType ?? config.value)
                    : shared.value !== config.value))) {
                throw new ConfigConflictError(`Configuration ${config.name} in test case ${testCaseId} conflicts with its login session. Use the same definition or a different name.`);
            }
            const reused = { ...shared, masked: shared.masked || config.masked };
            merged.set(config.name, reused);
            sharedConfigs?.set(config.name, reused);
            continue;
        }
        if (config.type === 'RANDOM_STRING') {
            config.generationType = config.value as RandomStringGenerationType;
            let attempt = 0;
            let value = generateRandomStringValue(config.value, attempt);
            while (generatedValues.has(value) || usedRandomValues?.has(value)) {
                attempt += 1;
                value = generateRandomStringValue(config.value, attempt);
            }
            generatedValues.add(value);
            usedRandomValues?.add(value);
            config.value = value;
        }
        if (config.source === 'test-case' || config.type === 'RANDOM_STRING') sharedConfigs?.set(config.name, config);
    }

    const variables: Record<string, string> = {};
    const files: Record<string, string> = {};

    for (const config of merged.values()) {
        if (config.type === 'FILE') {
            files[config.name] = config.value;
            if (config.filename) {
                files[config.filename] = config.value;
            }
        } else {
            variables[config.name] = config.value;
        }
    }

    return {
        variables,
        files,
        allConfigs: Array.from(merged.values()),
    };
}
