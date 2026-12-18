# macOS Runner

Headless runner agent for Android execution.
This runtime is managed by the `greentest-runner` CLI and is not started directly in normal workflows.

Setup, environment, and lifecycle are driven through the CLI. For the runtime and isolation model
this agent implements, see [android-runtime-maintenance.md](../../docs/maintainers/android-runtime-maintenance.md).

From a source checkout, invoke the CLI through the root workspace script:

```bash
npm run greentest-runner -- <command>
```

For Homebrew installs, invoke `greentest-runner` directly.
