import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';

const RUNTIME_CONFIG_TEMPLATE = `schemaVersion: 1
runtime:
  baseUrl: http://localhost:3000
  browser:
    headless: true
    timeoutMs: 30000
  timeouts:
    stepMs: 30000
    runMs: 600000
catalog:
  include:
    - .greentest/tests/**/*.case.yaml
  exclude: []
`;

const GREENTEST_GITIGNORE_TEMPLATE = `# Local instance lock
instance.lock.yaml

# Local "up" process state
local-up.pid
local-up.log

# Local run artifacts and generated reports
artifacts/
results/
`;

function deriveInstanceType(cwd: string): 'root' | 'worktree' {
    return cwd.includes(`${path.sep}.git${path.sep}worktrees${path.sep}`) ? 'worktree' : 'root';
}

function buildInstanceLockYaml(cwd: string): string {
    const instanceId = `inst_${crypto.randomUUID().replace(/-/g, '')}`;
    const instanceType = deriveInstanceType(cwd);
    const instanceName = path.basename(cwd);
    const generatedAt = new Date().toISOString();
    return [
        'schemaVersion: 1',
        `instanceId: ${instanceId}`,
        `instanceType: ${instanceType}`,
        `instanceName: ${instanceName}`,
        `generatedAt: ${generatedAt}`,
        '',
    ].join('\n');
}

async function ensureFile(pathname: string, content: string): Promise<boolean> {
    try {
        await readFile(pathname, 'utf8');
        return false;
    } catch {
        await writeFile(pathname, content, 'utf8');
        return true;
    }
}

function resolveInitRoot(): string {
    const initCwd = process.env.INIT_CWD?.trim();
    if (!initCwd) {
        return process.cwd();
    }
    return path.isAbsolute(initCwd) ? initCwd : path.resolve(process.cwd(), initCwd);
}

export async function runInitCommand(): Promise<void> {
    const cwd = resolveInitRoot();
    const greentestDir = path.join(cwd, '.greentest');
    const testsDir = path.join(greentestDir, 'tests');
    const runtimeConfigPath = path.join(greentestDir, 'greentest.yaml');
    const instanceLockPath = path.join(greentestDir, 'instance.lock.yaml');
    const gitignorePath = path.join(greentestDir, '.gitignore');

    await mkdir(testsDir, { recursive: true });

    const createdRuntimeConfig = await ensureFile(runtimeConfigPath, RUNTIME_CONFIG_TEMPLATE);
    const createdInstanceLock = await ensureFile(instanceLockPath, buildInstanceLockYaml(cwd));
    const createdGitignore = await ensureFile(gitignorePath, GREENTEST_GITIGNORE_TEMPLATE);

    const messages: string[] = ['Initialized .greentest workspace'];
    messages.push(
        createdRuntimeConfig
            ? `Created ${path.relative(cwd, runtimeConfigPath)}`
            : `Kept existing ${path.relative(cwd, runtimeConfigPath)}`
    );
    messages.push(
        createdInstanceLock
            ? `Created ${path.relative(cwd, instanceLockPath)}`
            : `Kept existing ${path.relative(cwd, instanceLockPath)}`
    );
    messages.push(
        createdGitignore
            ? `Created ${path.relative(cwd, gitignorePath)}`
            : `Kept existing ${path.relative(cwd, gitignorePath)}`
    );

    console.log(messages.join('\n'));
}
