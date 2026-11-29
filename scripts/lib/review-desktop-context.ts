import type { ElectronApplication, Page } from '@playwright/test';
import type { Project } from '../../src/core/model';

export interface ReviewDesktopContext {
  root: string;
  output: string;
  fixtureDirectory: string;
  projectFile: string;
  profile: string;
  project: Project;
  app: ElectronApplication;
  page: Page;
  capture: (name: string, target?: Page) => Promise<void>;
  check: (name: string, run: () => Promise<void>) => Promise<void>;
  evidence: Record<string, unknown>;
}
