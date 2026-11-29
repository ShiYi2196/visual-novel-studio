import type { ElectronApplication, Locator, Page } from '@playwright/test';
import type { Project } from '../../src/core/model';

export type PagePresetsTheme = 'codexDark' | 'codexLight';

export interface PagePresetsFixture {
  readonly root: string;
  readonly fixtureDirectory: string;
  readonly projectFile: string;
  readonly name: string;
}

export interface PagePresetsDesktopContext extends PagePresetsFixture {
  readonly app: ElectronApplication;
  readonly page: Page;
  readonly evidence: Record<string, unknown>;
  check(name: string, action: () => Promise<void>): Promise<void>;
  capture(name: string, target?: Page | Locator, inspect?: (png: Buffer) => void): Promise<void>;
  design(pageId?: string): Promise<void>;
  selectObject(id: string): Promise<void>;
  setTheme(theme: PagePresetsTheme): Promise<void>;
  setWindowWidth(width: number): Promise<void>;
  narrowTo199(panel?: Locator): Promise<number>;
  restoreWidth(): Promise<void>;
  assertNoHorizontalOverflow(label: string, panel: Locator, expectedWidth?: number): Promise<void>;
  assertPopoverFits(label: string, popover: Locator): Promise<void>;
  read(file?: string): Promise<Project>;
  save(): Promise<Project>;
  reopen(): Promise<void>;
}

export interface PagePresetsDesktopModule {
  readonly fixture?: (fixture: PagePresetsFixture) => Project | Promise<Project>;
  readonly run: (context: PagePresetsDesktopContext) => Promise<void>;
}

