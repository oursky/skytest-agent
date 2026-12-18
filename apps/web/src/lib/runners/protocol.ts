import {
    RUNNER_DEFAULT_TRANSPORT,
    RUNNER_MINIMUM_VERSION,
    RUNNER_PROTOCOL_CURRENT_VERSION,
    RUNNER_PROTOCOL_MINIMUM_VERSION,
    type CompatibilityMetadata,
    type RunnerTransportMetadata,
} from '@greentest/runner-protocol';
import { parseBoundedIntEnv } from '@/lib/core/env';

const SEMVER_PATTERN = /^(\d+)\.(\d+)\.(\d+)$/;
const HEARTBEAT_INTERVAL_SECONDS = parseBoundedIntEnv({
    name: 'RUNNER_HEARTBEAT_INTERVAL_SECONDS',
    fallback: RUNNER_DEFAULT_TRANSPORT.heartbeatIntervalSeconds,
    min: 5,
    max: 300,
});
const CLAIM_LONG_POLL_TIMEOUT_SECONDS = parseBoundedIntEnv({
    name: 'RUNNER_CLAIM_LONG_POLL_TIMEOUT_SECONDS',
    fallback: RUNNER_DEFAULT_TRANSPORT.claimLongPollTimeoutSeconds,
    min: 10,
    max: 120,
});
const DEVICE_SYNC_INTERVAL_SECONDS = parseBoundedIntEnv({
    name: 'RUNNER_DEVICE_SYNC_INTERVAL_SECONDS',
    fallback: RUNNER_DEFAULT_TRANSPORT.deviceSyncIntervalSeconds,
    min: 10,
    max: 600,
});

const parseSemver = (version: string): [number, number, number] | null => {
    const match = SEMVER_PATTERN.exec(version.trim());
    if (!match) {
        return null;
    }

    return [
        Number.parseInt(match[1], 10),
        Number.parseInt(match[2], 10),
        Number.parseInt(match[3], 10),
    ];
};

const compareSemver = (left: string, right: string): number | null => {
    const leftParts = parseSemver(left);
    const rightParts = parseSemver(right);
    if (!leftParts || !rightParts) {
        return null;
    }

    for (let i = 0; i < leftParts.length; i += 1) {
        if (leftParts[i] > rightParts[i]) {
            return 1;
        }
        if (leftParts[i] < rightParts[i]) {
            return -1;
        }
    }

    return 0;
};

export function evaluateRunnerCompatibility(input: {
    protocolVersion: string;
    runnerVersion: string;
}): CompatibilityMetadata {
    const protocolVsMinimum = compareSemver(input.protocolVersion, RUNNER_PROTOCOL_MINIMUM_VERSION);
    const protocolVsCurrent = compareSemver(input.protocolVersion, RUNNER_PROTOCOL_CURRENT_VERSION);
    const runnerVsMinimum = compareSemver(input.runnerVersion, RUNNER_MINIMUM_VERSION);

    const unsupportedProtocol = protocolVsMinimum === null
        || protocolVsCurrent === null
        || protocolVsMinimum < 0
        || protocolVsCurrent > 0;
    const outdatedRunner = runnerVsMinimum === null || runnerVsMinimum < 0;

    return {
        currentProtocolVersion: RUNNER_PROTOCOL_CURRENT_VERSION,
        minimumSupportedProtocolVersion: RUNNER_PROTOCOL_MINIMUM_VERSION,
        minimumSupportedRunnerVersion: RUNNER_MINIMUM_VERSION,
        upgradeRequired: unsupportedProtocol || outdatedRunner,
    };
}

export function getRunnerTransportMetadata(): RunnerTransportMetadata {
    return {
        heartbeatIntervalSeconds: HEARTBEAT_INTERVAL_SECONDS,
        claimLongPollTimeoutSeconds: CLAIM_LONG_POLL_TIMEOUT_SECONDS,
        deviceSyncIntervalSeconds: DEVICE_SYNC_INTERVAL_SECONDS,
    };
}
