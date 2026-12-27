import path from 'node:path';
import type { AndroidToolDirectories, ExportCheck, RunResult } from '../core/bridge';
import { androidSigningRequired, exportDiagnostics, exportPlatformNames, exportSettings, type ExportPlatform } from '../core/export-settings';
import type { Project } from '../core/model';
import type { createSigningGrants } from './android-signing-session';
import { revealExportResult } from './export-result';
import type { checkGodotRelease, exportGodotRelease } from './godot-release';
import { parseProject } from './project-store';

export interface GameExportHost {
  resources: string;
  testRoot?: string;
  projectDirectory: (project: Project) => string | undefined;
  captureWorkingProject: (project: Project) => { directory: string; assertAvailable: (writing: boolean) => Promise<void> };
  emit: (message: string) => void;
}

export interface GameExportOperations {
  readAndroidTools?: () => Promise<AndroidToolDirectories>;
  signing?: Pick<ReturnType<typeof createSigningGrants>, 'certificate' | 'take'>;
  checkGodot: typeof checkGodotRelease;
  exportGodot: typeof exportGodotRelease;
  chooseDirectory: (title: string, defaultPath?: string) => Promise<string | null>;
  isDirectory: (directory: string) => Promise<boolean>;
  openPath: (directory: string) => Promise<string>;
}

function exportFailure(message: string, log = ''): RunResult {
  return { ok: false, diagnostics: [{ severity: 'error', message }], log };
}

export function createGameExportService(host: GameExportHost, operations: GameExportOperations) {
  const testDirectory = host.testRoot && path.join(host.testRoot, 'exports');
  let exporting = false;

  async function environment(platform: ExportPlatform, projectDir: string | undefined, androidCertificate?: string) {
    const local = platform === 'android' && operations.readAndroidTools ? { androidTools: await operations.readAndroidTools() } : {};
    return { resources: host.resources, projectDir, ...local, ...(androidCertificate && { androidCertificate }) };
  }

  async function inspectGodot(project: Project, options: Awaited<ReturnType<typeof environment>>): Promise<ExportCheck> {
    const check = await operations.checkGodot(project, options);
    if (check.platform !== exportSettings(project).platform || (check.engine !== undefined && check.engine !== 'godot')) {
      throw new Error('导出检查返回的平台或引擎与当前选择不一致，请重新检查。');
    }
    return { ...check, engine: 'godot' };
  }

  async function checkExport(input: unknown, signingId?: unknown): Promise<ExportCheck> {
    const project = parseProject(input).project;
    const settings = exportSettings(project);
    if (settings.platform === null) {
      return { platform: null, ready: false, checks: [], diagnostics: exportDiagnostics(project, settings) };
    }
    const directory = host.projectDirectory(project);
    const fingerprint = operations.signing?.certificate(signingId, project, directory);
    return inspectGodot(project, await environment(settings.platform, directory, fingerprint));
  }

  async function chooseExportDirectory(current: unknown) {
    return testDirectory || operations.chooseDirectory('选择游戏导出位置', typeof current === 'string' && current ? current : undefined);
  }

  async function outputDirectory(location: string, platform: NonNullable<ExportPlatform>) {
    const directory = location.trim();
    if (directory && !path.isAbsolute(directory)) throw new Error('导出文件位置必须是绝对路径，请点击「选择位置」选择文件夹。');
    return directory || testDirectory || operations.chooseDirectory('选择 ' + exportPlatformNames[platform] + ' 游戏导出目录');
  }

  async function exportGame(input: unknown, signingId?: unknown): Promise<RunResult | null> {
    if (exporting) return exportFailure('已有游戏正在导出，请等待完成。');
    exporting = true;
    try {
      const project = parseProject(input).project;
      const settings = exportSettings(project);
      const diagnostics = exportDiagnostics(project, settings);
      if (diagnostics.length || !settings.platform) return { ok: false, diagnostics, log: '' };

      const workspace = host.captureWorkingProject(project);
      const androidSigning = operations.signing?.take(signingId, project, workspace.directory);
      if (settings.platform === 'android' && settings.android.signing === 'fixed' && !androidSigning) return exportFailure(androidSigningRequired);
      await workspace.assertAvailable(false);
      const options = await environment(settings.platform, workspace.directory, androidSigning?.fingerprint);
      const check = await inspectGodot(project, options);
      if (!check.ready) return { ok: false, diagnostics: check.diagnostics, log: check.diagnostics.map(item => item.message).join('\n') };
      const outputDir = await outputDirectory(settings.directory, settings.platform);
      if (!outputDir) return null;

      await workspace.assertAvailable(false);
      const result = await operations.exportGodot({
        ...options, project, projectDir: workspace.directory, outputDir, onData: host.emit,
        ...(androidSigning && { androidSigning }),
      });
      return await revealExportResult(result, operations.openPath);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return exportFailure(message, message);
    } finally {
      exporting = false;
    }
  }

  async function openExportDirectory(directory: unknown) {
    if (typeof directory !== 'string' || !path.isAbsolute(directory) || !await operations.isDirectory(directory)) {
      throw new Error('请选择有效的导出文件夹。');
    }
    const error = await operations.openPath(directory);
    if (error) throw new Error(error);
  }

  return { checkExport, exportGame, chooseExportDirectory, openExportDirectory };
}
