export const RUNNER_CLI_COMMANDS = {
    getRunners: 'greentest-runner get runners',
    syncRunners: 'greentest-runner sync runners',
    startRunner: "greentest-runner start runner '<runner-id>'",
    stopRunner: "greentest-runner stop runner '<runner-id>'",
    logsRunner: "greentest-runner logs runner '<runner-id>' --tail 200",
    unpairRunner: "greentest-runner unpair runner '<runner-id>'",
} as const;

export function buildPairCommand(token: string | null, serverUrl: string): string {
    const tokenPart = token ?? '<pairing-token>';
    return `greentest-runner pair runner "${tokenPart}" --url "${serverUrl}"`;
}

export function buildStartRunnerCommand(runnerDisplayId: string): string {
    const escaped = runnerDisplayId.replace(/'/g, '\'\\\'\'');
    return `greentest-runner start runner '${escaped}'`;
}
