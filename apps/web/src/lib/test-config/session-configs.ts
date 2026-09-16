import type { ResolvedConfig } from '@/types';
import { combineSharedConfigs, ConfigConflictError, resolveConfigs, type ConfigResolutionContext, type ResolvedConfigs } from './resolver';
import { referencesAnyVariable, type StoredTestCaseInstructions } from './variable-references';

interface SessionConfigMember {
    testCaseId: string;
    loginFlowIds?: string[];
    instructions?: StoredTestCaseInstructions;
}

export async function resolveSessionConfigs(projectId: string, members: SessionConfigMember[]): Promise<ResolvedConfigs[]> {
    const scopes = new Map<string, Map<string, ResolvedConfig>>();
    const usedRandomValues = new Set<string>();
    const context: ConfigResolutionContext = {};
    const results: ResolvedConfigs[] = [];

    for (const member of members) {
        const inherited = (member.loginFlowIds ?? []).flatMap((id) => {
            const scope = scopes.get(id);
            return scope ? [scope] : [];
        });
        const combined = combineSharedConfigs(inherited);
        const conflictingReferences = new Set(combined.conflicts);
        for (const scope of inherited) {
            for (const name of combined.conflicts) {
                const filename = scope.get(name)?.filename;
                if (filename) conflictingReferences.add(filename);
            }
        }
        if (member.instructions && referencesAnyVariable(member.instructions, conflictingReferences)) {
            throw new ConfigConflictError(`Test case ${member.testCaseId} may read conflicting login-session configurations: ${[...combined.conflicts].sort().join(', ')}. Use distinct names for different login values.`);
        }
        for (const name of combined.conflicts) combined.values.delete(name);
        const resolved = await resolveConfigs(projectId, member.testCaseId, combined.values, usedRandomValues, context);
        scopes.set(member.testCaseId, combined.values);
        results.push(resolved);
    }

    const maskedNames = new Set(results.flatMap((result) => result.allConfigs.filter((config) => config.masked).map((config) => config.name)));
    for (const result of results) {
        for (const config of result.allConfigs) {
            if (maskedNames.has(config.name)) config.masked = true;
        }
    }
    return results;
}
