import { parseBoundedIntEnv } from '@/lib/core/env';
import { PLAYWRIGHT_CODE_BLOCKED_TOKENS } from '@/lib/test-config/playwright-blocked-tokens';
import { TEST_STATUS } from '@/types';

function parseBooleanEnv(name: string, fallback: boolean): boolean {
    const raw = process.env[name];
    if (typeof raw === 'undefined' || raw.trim() === '') {
        return fallback;
    }

    if (raw === 'true') {
        return true;
    }
    if (raw === 'false') {
        return false;
    }

    throw new Error(`${name} must be "true" or "false" when set`);
}

const storageSignedUrlTtlSeconds = parseBoundedIntEnv({
    name: 'STORAGE_SIGNED_URL_TTL_SECONDS',
    fallback: 900,
    min: 60,
    max: 86_400,
});
const streamPollIntervalMs = parseBoundedIntEnv({
    name: 'STREAM_POLL_INTERVAL_MS',
    fallback: 5_000,
    min: 500,
    max: 30_000,
});
const streamMaxPollIntervalMs = parseBoundedIntEnv({
    name: 'STREAM_MAX_POLL_INTERVAL_MS',
    fallback: 30_000,
    min: streamPollIntervalMs,
    max: 120_000,
});
const runnerLeaseDurationSeconds = parseBoundedIntEnv({
    name: 'RUNNER_LEASE_DURATION_SECONDS',
    fallback: 120,
    min: 30,
    max: 900,
});
const runnerMaxConcurrentRuns = parseBoundedIntEnv({
    name: 'RUNNER_MAX_CONCURRENT_RUNS',
    fallback: 4,
    min: 1,
    max: 200,
});
const projectMaxConcurrentRunsMax = Math.max(1, Math.floor(runnerMaxConcurrentRuns / 2));
const runnerLeaseReaperIntervalMs = parseBoundedIntEnv({
    name: 'RUNNER_LEASE_REAPER_INTERVAL_MS',
    fallback: 60_000,
    min: 5_000,
    max: 600_000,
});
const runnerLocalBrowserStaleTimeoutMs = parseBoundedIntEnv({
    name: 'RUNNER_LOCAL_BROWSER_STALE_TIMEOUT_MS',
    fallback: 15 * 60 * 1000,
    min: 60_000,
    max: 24 * 60 * 60 * 1000,
});
const runnerMaxLocalBrowserRuns = parseBoundedIntEnv({
    name: 'RUNNER_MAX_LOCAL_BROWSER_RUNS',
    fallback: runnerMaxConcurrentRuns,
    min: 1,
    max: 20,
});
const runnerMaxConcurrentRunsPerAndroidRunner = parseBoundedIntEnv({
    name: 'RUNNER_MAX_CONCURRENT_RUNS_PER_ANDROID_RUNNER',
    fallback: 2,
    min: 1,
    max: 10,
});
const runnerRunStatusPollIntervalMs = parseBoundedIntEnv({
    name: 'RUNNER_RUN_STATUS_POLL_INTERVAL_MS',
    fallback: 5_000,
    min: 500,
    max: 30_000,
});
const runnerRunStatusMaxPollIntervalMs = parseBoundedIntEnv({
    name: 'RUNNER_RUN_STATUS_MAX_POLL_INTERVAL_MS',
    fallback: 30_000,
    min: runnerRunStatusPollIntervalMs,
    max: 120_000,
});
const runnerRunStatusMaxCancellationPollIntervalMs = parseBoundedIntEnv({
    name: 'RUNNER_RUN_STATUS_MAX_CANCELLATION_POLL_INTERVAL_MS',
    fallback: Math.min(
        runnerRunStatusMaxPollIntervalMs,
        Math.max(runnerRunStatusPollIntervalMs, 10_000)
    ),
    min: runnerRunStatusPollIntervalMs,
    max: runnerRunStatusMaxPollIntervalMs,
});
const runnerBrowserAiStepTimeoutMs = parseBoundedIntEnv({
    name: 'RUNNER_BROWSER_AI_STEP_TIMEOUT_MS',
    fallback: 300_000,
    min: 5_000,
    max: 600_000,
});
const runnerBrowserStepHeartbeatIntervalMs = parseBoundedIntEnv({
    name: 'RUNNER_BROWSER_STEP_HEARTBEAT_INTERVAL_MS',
    fallback: 60_000,
    min: 10_000,
    max: 300_000,
});
const browserWorkerDispatchIntervalMs = parseBoundedIntEnv({
    name: 'BROWSER_WORKER_DISPATCH_INTERVAL_MS',
    fallback: 1_000,
    min: 100,
    max: 60_000,
});
const browserWorkerMaxDispatchIntervalMs = parseBoundedIntEnv({
    name: 'BROWSER_WORKER_MAX_DISPATCH_INTERVAL_MS',
    fallback: 5_000,
    min: browserWorkerDispatchIntervalMs,
    max: 120_000,
});
const browserWorkerMaxDispatchesPerCycle = parseBoundedIntEnv({
    name: 'BROWSER_WORKER_MAX_DISPATCHES_PER_CYCLE',
    fallback: runnerMaxLocalBrowserRuns,
    min: 1,
    max: 100,
});
const runnerEventRetentionDays = parseBoundedIntEnv({
    name: 'RUNNER_EVENT_RETENTION_DAYS',
    fallback: 30,
    min: 1,
    max: 3_650,
});
const runnerArtifactRetentionDays = parseBoundedIntEnv({
    name: 'RUNNER_ARTIFACT_RETENTION_DAYS',
    fallback: 90,
    min: 1,
    max: 3_650,
});
const runnerArtifactRetentionBatchSize = parseBoundedIntEnv({
    name: 'RUNNER_ARTIFACT_RETENTION_BATCH_SIZE',
    fallback: 50,
    min: 1,
    max: 2_000,
});
const databaseBackupIntervalHours = parseBoundedIntEnv({
    name: 'SKYTEST_DB_BACKUP_INTERVAL_HOURS',
    fallback: 24,
    min: 1,
    max: 24 * 30,
});
const databaseBackupRetentionDays = parseBoundedIntEnv({
    name: 'SKYTEST_DB_BACKUP_RETENTION_DAYS',
    fallback: 30,
    min: 1,
    max: 3_650,
});
const databaseBackupMaxBytes = parseBoundedIntEnv({
    name: 'SKYTEST_DB_BACKUP_MAX_BYTES',
    fallback: 512 * 1024 * 1024,
    min: 1024 * 1024,
    max: 8 * 1024 * 1024 * 1024,
});
const uiDeviceStatusPollIntervalMs = parseBoundedIntEnv({
    name: 'UI_DEVICE_STATUS_POLL_INTERVAL_MS',
    fallback: 10_000,
    min: 1_000,
    max: 120_000,
});
const playwrightCodeExpectTimeoutMs = parseBoundedIntEnv({
    name: 'PLAYWRIGHT_CODE_EXPECT_TIMEOUT_MS',
    fallback: 10_000,
    min: 1_000,
    max: 120_000,
});
const browserWorkerEnabled = process.env.SKYTEST_BROWSER_WORKER === 'true';
const schedulerWorkerEnabled = process.env.SKYTEST_SCHEDULER === 'true';
const databaseBackupEnabled = parseBooleanEnv('SKYTEST_DB_BACKUP_ENABLED', false);
const midsceneGenerateReport = process.env.SKYTEST_MIDSCENE_GENERATE_REPORT === 'true';
const midsceneAutoPrintReportMsg = process.env.SKYTEST_MIDSCENE_AUTO_PRINT_REPORT_MSG === 'true';
const s3ForcePathStyle = parseBooleanEnv('S3_FORCE_PATH_STYLE', false);
const allowLocalhostTestTargets = parseBooleanEnv('ALLOW_LOCALHOST_TEST_TARGETS', false);
const chromeBridgeEnabled = parseBooleanEnv('SKYTEST_CHROME_BRIDGE_ENABLED', false);
const chromeBridgePublicPort = parseBoundedIntEnv({
    name: 'SKYTEST_CHROME_BRIDGE_PUBLIC_PORT',
    fallback: 3766,
    min: 1,
    max: 65_535,
});
const chromeBridgeInternalPort = parseBoundedIntEnv({
    name: 'SKYTEST_CHROME_BRIDGE_INTERNAL_PORT',
    fallback: 3767,
    min: 1,
    max: 65_535,
});
const chromeBridgePairingToken = (process.env.SKYTEST_CHROME_BRIDGE_PAIRING_TOKEN ?? '').trim();
const chromeBridgePublicHost = (process.env.SKYTEST_CHROME_BRIDGE_PUBLIC_HOST ?? '0.0.0.0').trim();
const chromeBridgeRequireToken = parseBooleanEnv('SKYTEST_CHROME_BRIDGE_REQUIRE_TOKEN', false);
const chromeBridgeExtensionIds = (process.env.SKYTEST_CHROME_BRIDGE_ALLOWED_EXTENSION_IDS ?? '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id.length > 0);
const chromeBridgeAllowAnyExtension = chromeBridgeExtensionIds.includes('*');
const chromeBridgeAllowedExtensionIds = chromeBridgeExtensionIds
    .filter((id) => id !== '*')
    .map((id) => `chrome-extension://${id}`);
const chromeBridgeAllowedHosts = (process.env.SKYTEST_CHROME_BRIDGE_ALLOWED_HOSTS ?? '')
    .split(',')
    .map((host) => host.trim())
    .filter((host) => host.length > 0);

export const config = {
    app: {
        name: 'SkyTest Agent',
        locale: 'en-GB',
    },

    logging: {
        // Server-side log level: 'debug' | 'info' | 'warn' | 'error'
        // Override with LOG_LEVEL environment variable
        defaultLevel: 'info',
        // Enable Prisma query logging with PRISMA_LOG_QUERIES=true
        // Note: "Midscene - report file updated" logs come from @midscene/web library
    },

    api: {
        maxRunRequestBodyBytes: 64 * 1024,
        endpoints: {
            PROJECTS: '/api/projects',
            TEST_CASES: '/api/test-cases',
            TEST_RUNS: '/api/test-runs',
            TEST_RUNS_DISPATCH: '/api/test-runs/dispatch',
        },
    },

    stream: {
        pollInterval: streamPollIntervalMs,
        maxPollIntervalMs: streamMaxPollIntervalMs,
        sseConnectionTtlMs: 5 * 60 * 1000,
    },

    runner: {
        leaseDurationSeconds: runnerLeaseDurationSeconds,
        maxConcurrentRuns: runnerMaxConcurrentRuns,
        maxProjectConcurrentRuns: projectMaxConcurrentRunsMax,
        maxLocalBrowserRuns: runnerMaxLocalBrowserRuns,
        maxConcurrentRunsPerAndroidRunner: runnerMaxConcurrentRunsPerAndroidRunner,
        runStatusPollIntervalMs: runnerRunStatusPollIntervalMs,
        runStatusMaxPollIntervalMs: runnerRunStatusMaxPollIntervalMs,
        runStatusMaxCancellationPollIntervalMs: runnerRunStatusMaxCancellationPollIntervalMs,
        browserAiStepTimeoutMs: runnerBrowserAiStepTimeoutMs,
        browserStepHeartbeatIntervalMs: runnerBrowserStepHeartbeatIntervalMs,
        leaseReaperIntervalMs: runnerLeaseReaperIntervalMs,
        localBrowserStaleTimeoutMs: runnerLocalBrowserStaleTimeoutMs,
        eventRetentionDays: runnerEventRetentionDays,
        artifactRetentionDays: runnerArtifactRetentionDays,
        artifactRetentionBatchSize: runnerArtifactRetentionBatchSize,
    },

    databaseBackup: {
        // Off by default: only enable where the platform does not back the database up itself.
        enabled: databaseBackupEnabled,
        intervalHours: databaseBackupIntervalHours,
        retentionDays: databaseBackupRetentionDays,
        maxBytes: databaseBackupMaxBytes,
        objectPrefix: 'backups/',
    },

    browserWorker: {
        enabled: browserWorkerEnabled,
        dispatchIntervalMs: browserWorkerDispatchIntervalMs,
        maxDispatchIntervalMs: browserWorkerMaxDispatchIntervalMs,
        maxDispatchesPerCycle: browserWorkerMaxDispatchesPerCycle,
    },

    scheduler: {
        enabled: schedulerWorkerEnabled,
        maxDuePerTick: parseBoundedIntEnv({
            name: 'SKYTEST_SCHEDULER_MAX_DUE_PER_TICK',
            fallback: 50,
            min: 1,
            max: 1_000,
        }),
    },

    test: {
        maxDuration: 900,
        browser: {
            viewport: {
                width: 1280,
                height: 800,
            },
            timeout: 30000,
            navigation: {
                urlChangeTimeoutMs: 3000,
                domContentLoadedTimeoutMs: 10000,
                settleDelayMs: 3000,
            },
            args: [
                '--no-default-browser-check',
                '--no-first-run',
                '--disable-default-apps',
                '--password-store=basic',
                '--use-mock-keychain',
                // Containers default to a 64 MiB /dev/shm, which Chromium exhausts and then crashes
                // tabs on. VMs size it generously, which is why this only bites under Kubernetes.
                '--disable-dev-shm-usage',
            ] as string[],
        },
        screenshot: {
            type: 'jpeg' as const,
            quality: 60,
        },
        android: {
            postLaunchStabilizationMs: 8_000,
            recoveryRetryDelayMs: 1_000,
            recoveryForegroundTimeoutMs: 10_000,
            launchForegroundTimeoutMs: 20_000,
            uiReadyCheckIntervalMs: 1_000,
            wakeUnlockStabilizationMs: 500,
        },
        security: {
            allowLocalhostTestTargets,
            allowedUrlProtocols: ['http:', 'https:'],
            blockedHostnames: ['localhost', '127.0.0.1', '0.0.0.0', '::1'],
            blockedHostnameSuffixes: ['.local', '.internal', '.home', '.lan'],
            blockedIpv4Cidrs: [
                '0.0.0.0/8',
                '10.0.0.0/8',
                '127.0.0.0/8',
                '169.254.0.0/16',
                '172.16.0.0/12',
                '192.168.0.0/16',
            ],
            blockedIpv6Prefixes: ['::1', 'fc', 'fd'],
            dnsLookupTimeoutMs: 5000,
            dnsLookupRetryAttempts: 3,
            dnsLookupRetryDelayMs: 200,
            dnsCacheTtlMs: 5 * 60 * 1000,
            blockedRequestLogDedupMs: 10000,
            playwrightCodeBlockedTokens: [...PLAYWRIGHT_CODE_BLOCKED_TOKENS],
        },
        playwrightCode: {
            statementTimeoutMs: 30000,
            syncTimeoutMs: 5000,
            expectTimeoutMs: playwrightCodeExpectTimeoutMs,
        },
        midscene: {
            generateReport: midsceneGenerateReport,
            autoPrintReportMsg: midsceneAutoPrintReportMsg,
        },
        chromeBridge: {
            enabled: chromeBridgeEnabled,
            pairingToken: chromeBridgePairingToken,
            requireToken: chromeBridgeRequireToken,
            allowedExtensionOrigins: chromeBridgeAllowedExtensionIds,
            allowAnyExtensionOrigin: chromeBridgeAllowAnyExtension,
            publicHost: chromeBridgePublicHost,
            publicPort: chromeBridgePublicPort,
            internalPort: chromeBridgeInternalPort,
            allowedHosts: chromeBridgeAllowedHosts,
        },
    },

    ui: {
        deviceStatusPollIntervalMs: uiDeviceStatusPollIntervalMs,
        statusColors: {
            [TEST_STATUS.QUEUED]: 'bg-blue-100 text-blue-700',
            [TEST_STATUS.PREPARING]: 'bg-cyan-100 text-cyan-700',
            [TEST_STATUS.RUNNING]: 'bg-yellow-100 text-yellow-700',
            [TEST_STATUS.PASS]: 'bg-green-100 text-green-700',
            [TEST_STATUS.FAIL]: 'bg-red-100 text-red-700',
            [TEST_STATUS.CANCELLED]: 'bg-gray-100 text-gray-700',
        },
        browserColors: [
            'bg-blue-500',
            'bg-green-500',
            'bg-purple-500',
            'bg-orange-500',
            'bg-pink-500',
            'bg-teal-500',
            'bg-indigo-500',
            'bg-yellow-500',
        ],
    },

    files: {
        maxFileSize: 10 * 1024 * 1024,
        maxFilesPerTestCase: 20,
        allowedMimeTypes: [
            'application/pdf',
            'text/plain',
            'text/markdown',
            'text/csv',
            'application/json',
            'application/xml',
            'image/jpeg',
            'image/png',
            'image/gif',
            'image/webp',
            'application/zip',
            'application/msword',
            'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
            'application/vnd.ms-excel',
            'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
            'application/vnd.ms-powerpoint',
            'application/vnd.openxmlformats-officedocument.presentationml.presentation',
        ] as string[],
        allowedExtensions: [
            '.pdf', '.txt', '.md', '.csv', '.json', '.xml',
            '.jpg', '.jpeg', '.png', '.gif', '.webp',
            '.zip',
            '.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx',
        ] as string[],
    },

    storage: {
        endpoint: process.env.S3_ENDPOINT ?? '',
        region: process.env.S3_REGION ?? '',
        bucket: process.env.S3_BUCKET ?? '',
        accessKeyId: process.env.S3_ACCESS_KEY_ID ?? '',
        secretAccessKey: process.env.S3_SECRET_ACCESS_KEY ?? '',
        forcePathStyle: s3ForcePathStyle,
        signedUrlTtlSeconds: storageSignedUrlTtlSeconds,
    },

    emulator: {
        bootTimeoutMs: 120_000,
        bootMaxAttempts: 2,
        bootRetryDelayMs: 5_000,
        idleTimeoutMs: 300_000,
        windowIdleTimeoutMs: 600_000,
        healthCheckIntervalMs: 60_000,

        adb: {
            commandTimeoutMs: 15_000,
            maxRetries: 3,
            retryDelayMs: 2_000,
        },

        basePort: 5554,
        launchArgs: {
            shared: [
                '-no-audio',
                '-no-boot-anim',
                '-gpu',
                'swiftshader_indirect',
            ] as string[],
            headless: [
                '-no-window',
            ] as string[],
        },
    },

} as const;

export type Config = typeof config;
