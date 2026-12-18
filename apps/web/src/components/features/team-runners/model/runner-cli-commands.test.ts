import { describe, expect, it } from 'vitest';
import {
    RUNNER_CLI_COMMANDS,
    buildPairCommand,
    buildStartRunnerCommand,
} from './runner-cli-commands';

describe('runner CLI commands', () => {
    it('uses the released greentest-runner binary for troubleshooting commands', () => {
        expect(Object.values(RUNNER_CLI_COMMANDS)).toEqual([
            'greentest-runner get runners',
            'greentest-runner sync runners',
            "greentest-runner start runner '<runner-id>'",
            "greentest-runner stop runner '<runner-id>'",
            "greentest-runner logs runner '<runner-id>' --tail 200",
            "greentest-runner unpair runner '<runner-id>'",
        ]);
    });

    it('builds a pair command for the current server', () => {
        expect(buildPairCommand('pair-token', 'https://app.greentest.test')).toBe(
            'greentest-runner pair runner "pair-token" --url "https://app.greentest.test"'
        );
    });

    it('escapes runner display IDs in start commands', () => {
        expect(buildStartRunnerCommand("runner'01")).toBe(
            "greentest-runner start runner 'runner'\\''01'"
        );
    });
});
