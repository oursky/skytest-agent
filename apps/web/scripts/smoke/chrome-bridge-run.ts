/**
 * Enqueues a Chrome Bridge run without going through the UI.
 *
 * The test-configuration panel has no backend picker yet, so validating the bridge otherwise
 * means hand-editing `TestCase.browserConfig`. This script creates a throwaway test case with
 * `backend: "chrome-bridge"` in an existing project and queues one run, then follows it to a
 * terminal status.
 *
 * Usage (from apps/web, with .env.local loaded):
 *   npx tsx scripts/smoke/chrome-bridge-run.ts https://example.com "Describe what you see"
 *
 * Requires the browser worker to be running (GREENTEST_BROWSER_WORKER=true).
 */

import { prisma } from '../../src/lib/core/prisma';
import { BROWSER_EXECUTION_CAPABILITY } from '../../src/lib/runners/constants';

const TERMINAL = new Set(['PASS', 'FAIL', 'CANCELLED']);

function parseArgs(): { url: string; steps: string[]; timeoutMs: number } {
    const url = process.argv[2];
    if (!url || !/^https?:\/\//.test(url)) {
        console.error('Usage: npx tsx scripts/smoke/chrome-bridge-run.ts <http(s) url> [step]... [--timeout-seconds=N]');
        process.exit(1);
    }
    const rest = process.argv.slice(3);
    const timeoutArg = rest.find((arg) => arg.startsWith('--timeout-seconds='));
    const timeoutMs = timeoutArg ? Number.parseInt(timeoutArg.split('=')[1], 10) * 1000 : 180_000;
    const steps = rest.filter((arg) => !arg.startsWith('--'));
    return {
        url,
        steps: steps.length > 0 ? steps : ['Describe what is visible on the page'],
        timeoutMs: Number.isFinite(timeoutMs) ? timeoutMs : 180_000,
    };
}

async function main(): Promise<void> {
    const { url, steps, timeoutMs } = parseArgs();

    const project = await prisma.project.findFirst({
        select: { id: true, name: true, teamId: true },
        orderBy: { createdAt: 'asc' },
    });
    if (!project) {
        throw new Error('No project exists. Create one through the UI first.');
    }

    const name = `chrome-bridge-smoke-${Date.now()}`;
    const testCase = await prisma.testCase.create({
        data: {
            name,
            projectId: project.id,
            url,
            steps: JSON.stringify(
                steps.map((action, index) => ({
                    id: `step-${index + 1}`,
                    target: 'browser_a',
                    type: 'ai-action',
                    action,
                }))
            ),
            browserConfig: JSON.stringify({
                browser_a: { url, width: 1280, height: 800, backend: 'chrome-bridge' },
            }),
        },
        select: { id: true },
    });

    const run = await prisma.testRun.create({
        data: {
            testCaseId: testCase.id,
            status: 'QUEUED',
            requiredCapability: BROWSER_EXECUTION_CAPABILITY,
            triggerSource: 'USER',
        },
        select: { id: true },
    });

    console.log(`project   ${project.name}`);
    console.log(`test case ${name}`);
    console.log(`run       ${run.id}`);
    console.log(`target    ${url} (chrome-bridge)`);
    console.log('waiting for the browser worker...');

    const deadline = Date.now() + timeoutMs;
    let status = 'QUEUED';
    let printedSteps = 0;

    while (Date.now() < deadline) {
        const current = await prisma.testRun.findUnique({
            where: { id: run.id },
            select: { status: true, error: true, result: true },
        });
        if (!current) {
            throw new Error('Run disappeared');
        }
        if (current.status !== status) {
            status = current.status;
            console.log(`status    ${status}`);
        }

        const events = await prisma.testRunEvent.findMany({
            where: { runId: run.id },
            orderBy: { sequence: 'asc' },
            select: { sequence: true, kind: true, message: true },
        });
        for (const event of events.slice(printedSteps)) {
            if (event.message) {
                console.log(`  [${event.kind}] ${event.message}`);
            }
        }
        printedSteps = events.length;

        if (TERMINAL.has(current.status)) {
            if (current.error) {
                console.log(`error     ${current.error}`);
            }
            if (current.result) {
                console.log(`result    ${current.result}`);
            }
            await prisma.$disconnect();
            process.exit(current.status === 'PASS' ? 0 : 1);
        }

        await new Promise((resolve) => setTimeout(resolve, 2000));
    }

    console.log(`timed out after ${Math.round(timeoutMs / 1000)}s with status ${status}`);
    await prisma.$disconnect();
    process.exit(1);
}

main().catch(async (error: unknown) => {
    console.error(error instanceof Error ? error.message : String(error));
    await prisma.$disconnect().catch(() => undefined);
    process.exit(1);
});
