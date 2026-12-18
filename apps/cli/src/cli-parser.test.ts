import { describe, expect, it } from 'vitest';
import { parseGreenTestCliCommand } from './cli-parser';

describe('parseGreenTestCliCommand', () => {
    it('parses help with empty args', () => {
        expect(parseGreenTestCliCommand([])).toEqual({ kind: 'help' });
    });

    it('parses version command', () => {
        expect(parseGreenTestCliCommand(['version'])).toEqual({ kind: 'version' });
    });

    it('parses init command', () => {
        expect(parseGreenTestCliCommand(['init'])).toEqual({ kind: 'init' });
    });

    it('parses local setup command', () => {
        expect(parseGreenTestCliCommand(['local', 'setup'])).toEqual({
            kind: 'local',
            action: 'setup',
        });
    });

    it('parses local up command', () => {
        expect(parseGreenTestCliCommand(['local', 'up'])).toEqual({
            kind: 'local',
            action: 'up',
        });
    });

    it('parses local up command with detach flag', () => {
        expect(parseGreenTestCliCommand(['local', 'up', '-d'])).toEqual({
            kind: 'local',
            action: 'up',
            detach: true,
        });
    });

    it('parses local up command with detach timeout', () => {
        expect(parseGreenTestCliCommand(['local', 'up', '--detach', '--timeout-ms', '120000'])).toEqual({
            kind: 'local',
            action: 'up',
            detach: true,
            timeoutMs: 120000,
        });
    });

    it('parses local down command', () => {
        expect(parseGreenTestCliCommand(['local', 'down'])).toEqual({
            kind: 'local',
            action: 'down',
        });
    });

    it('parses local status command', () => {
        expect(parseGreenTestCliCommand(['local', 'status'])).toEqual({
            kind: 'local',
            action: 'status',
        });
    });

    it('parses local update command', () => {
        expect(parseGreenTestCliCommand(['local', 'update'])).toEqual({
            kind: 'local',
            action: 'update',
        });
    });

    it('rejects unknown local subcommand', () => {
        expect(() => parseGreenTestCliCommand(['local', 'restart'])).toThrow('Unknown local subcommand: restart');
    });

    it('rejects local subcommand with extra args', () => {
        expect(() => parseGreenTestCliCommand(['local', 'status', '--json']))
            .toThrow('Unknown argument(s) for `local status`: --json');
    });

    it('rejects invalid local up timeout', () => {
        expect(() => parseGreenTestCliCommand(['local', 'up', '--timeout-ms', 'abc']))
            .toThrow('`--timeout-ms` must be a positive integer.');
    });

    it('rejects unknown init arguments', () => {
        expect(() => parseGreenTestCliCommand(['init', '--foo'])).toThrow('Unknown argument(s) for `init`: --foo');
    });

    it('parses pair runner with options', () => {
        expect(parseGreenTestCliCommand([
            'pair',
            'runner',
            'token-123',
            '--label',
            'QA Runner',
            '--url',
            'http://127.0.0.1:3000',
            '--no-start',
        ])).toEqual({
            kind: 'pair-runner',
            pairingToken: 'token-123',
            label: 'QA Runner',
            controlPlaneBaseUrl: 'http://127.0.0.1:3000',
            autoStart: false,
        });
    });

    it('parses get runners with json format', () => {
        expect(parseGreenTestCliCommand(['get', 'runners', '--json'])).toEqual({
            kind: 'get-runners',
            format: 'json',
        });
    });

    it('parses sync runners with text format', () => {
        expect(parseGreenTestCliCommand(['sync', 'runners', '--format', 'text'])).toEqual({
            kind: 'sync-runners',
            format: 'text',
        });
    });

    it('parses sync runners with default text format', () => {
        expect(parseGreenTestCliCommand(['sync', 'runners'])).toEqual({
            kind: 'sync-runners',
            format: 'text',
        });
    });

    it('parses sync runners with json format', () => {
        expect(parseGreenTestCliCommand(['sync', 'runners', '--json'])).toEqual({
            kind: 'sync-runners',
            format: 'json',
        });
    });

    it('parses start runner with repair token option', () => {
        expect(parseGreenTestCliCommand(['start', 'runner', 'abc123', '--repair-token', 'st_pair_token'])).toEqual({
            kind: 'start-runner',
            runnerId: 'abc123',
            repairPairingToken: 'st_pair_token',
        });
    });

    it('rejects start runner with missing repair token value', () => {
        expect(() => parseGreenTestCliCommand(['start', 'runner', 'abc123', '--repair-token']))
            .toThrow('Missing value for `--repair-token`.');
    });

    it('rejects unknown start runner option', () => {
        expect(() => parseGreenTestCliCommand(['start', 'runner', 'abc123', '--foo']))
            .toThrow('Unknown option for `start runner`: --foo');
    });

    it('parses logs runner with follow and tail', () => {
        expect(parseGreenTestCliCommand(['logs', 'runner', 'abc123', '--follow', '--tail', '20'])).toEqual({
            kind: 'logs-runner',
            runnerId: 'abc123',
            follow: true,
            tail: 20,
        });
    });

    it('parses reset force flag', () => {
        expect(parseGreenTestCliCommand(['reset', '--force'])).toEqual({
            kind: 'reset',
            force: true,
        });
    });

    it('throws on unknown command', () => {
        expect(() => parseGreenTestCliCommand(['unknown', 'command'])).toThrow('Unknown command');
    });
});
