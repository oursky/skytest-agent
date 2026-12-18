import type { Messages } from '../../types';

export const EN_CHROME_BRIDGE_MESSAGES = {
  "chromeBridge.check.title": "Chrome Bridge connection check",
  "chromeBridge.check.intro": "Run this on the machine that has the Chrome extension. It checks the same path the extension uses, from your browser.",
  "chromeBridge.check.step1": "Open the Chrome extension side panel and switch to Bridge Mode.",
  "chromeBridge.check.step2": "Press Stop if Bridge Mode is already running. The Bridge Server URL field is disabled while it runs.",
  "chromeBridge.check.step3": "Expand \"Use remote server (optional)\" and paste the Bridge Server URL. Keep the ?token= part.",
  "chromeBridge.check.step4": "Press Start, then paste the same token below and run the check.",
  "chromeBridge.check.interstitial": "ngrok shows a warning page the first time a browser visits the tunnel. Press \"Visit Site\" to continue.",
  "chromeBridge.check.tokenLabel": "Pairing token",
  "chromeBridge.check.tokenPlaceholder": "the token from the Bridge Server URL",
  "chromeBridge.check.run": "Run the check",
  "chromeBridge.check.running": "Checking...",
  "chromeBridge.check.passed": "The endpoint answered and the token was accepted.",
  "chromeBridge.check.failed": "The check did not pass.",
  "chromeBridge.check.failedHint": "A tokenless request must answer HTTP 401 and a token request must answer 200 or 502. A 401 with the token means the token does not match the control plane. A network error means this machine cannot reach the endpoint.",
} satisfies Messages;
