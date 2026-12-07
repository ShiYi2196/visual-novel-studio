import type { ElectronApplication, Locator, Page } from '@playwright/test';
import type { Project } from '../../src/core/model';

export type DesktopAcceptanceTheme = 'codexDark' | 'codexLight';

export interface DesktopAcceptanceFixture {
  readonly root: string;
  readonly fixtureDirectory: string;
  readonly projectFile: string;
  readonly name: string;
}

export interface DesktopAcceptanceContext extends DesktopAcceptanceFixture {
  readonly app: ElectronApplication;
  readonly page: Page;
  readonly output: string;
  readonly evidence: Record<string, unknown>;
  check(name: string, action: () => Promise<void>): Promise<void>;
  capture(name: string, target?: Page | Locator, inspect?: (png: Buffer) => void, verifyBeforeCapture?: () => Promise<void>): Promise<void>;
  design(pageId?: string): Promise<void>;
  selectObject(id: string): Promise<void>;
  setTheme(theme: DesktopAcceptanceTheme): Promise<void>;
  setWindowWidth(width: number): Promise<void>;
  narrowTo199(panel?: Locator): Promise<number>;
  restoreWidth(): Promise<void>;
  assertNoHorizontalOverflow(label: string, panel: Locator, expectedWidth?: number): Promise<void>;
  assertPopoverFits(label: string, popover: Locator): Promise<void>;
  read(file?: string): Promise<Project>;
  save(): Promise<Project>;
  reopen(options?: { file?: string; confirmedDirtyClose?: true }): Promise<void>;
}

export interface DesktopAcceptanceModule {
  readonly templateFixtures?: true;
  readonly expectedConsoleErrors?: readonly { message: RegExp; urlPrefix: string }[];
  readonly saveTimeoutMs?: number;
  readonly fixture?: (fixture: DesktopAcceptanceFixture) => Project | Promise<Project>;
  readonly prepare?: (fixture: DesktopAcceptanceFixture, savedProject: Project) => Promise<void>;
  readonly confirmClose?: boolean;
  readonly run: (context: DesktopAcceptanceContext) => Promise<void>;
}

