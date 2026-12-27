import { existsSync } from 'node:fs';
import type { LaunchOptions } from '@playwright/test';

/** Independent DOM fixtures, never an existing user session. Keep the browser's OS sandbox on. */
export function localChromiumOptions(executablePath: string): LaunchOptions {
  return { chromiumSandbox: true, ...(existsSync(executablePath) ? { executablePath } : process.platform === 'win32' ? { channel: 'msedge' } : {}) };
}
