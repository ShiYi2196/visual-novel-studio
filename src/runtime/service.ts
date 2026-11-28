import { requiresSpineRuntime, spineRuntimeProblem } from './spine-bundle';
import { spawn, type ChildProcess } from 'node:child_process';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { compileProject } from './compiler';
import { containedPath, assetSourcePath, atomicWrite } from '../desktop/project-store';
import { assetFiles, type Project } from '../core/model';
import type { PreviewOptions, RunResult } from '../core/bridge';
import { diagnosticsFromLog } from './diagnostics';
import { createPreviewRuntime } from './preview-runtime';
import { writeExportIcons } from './export-icons';
import { withPortraitMetadata } from '../desktop/image-metadata';
import { nativeEnvironment } from './process-env';
import { androidAssets } from './android-assets';
import { exportSettings } from '../core/export-settings';
import { projectForExport } from '../core/export-assets';
import { extensionMediaDirectory, extensionMediaDigest } from '../core/extension-package';
import { createHash } from 'node:crypto';
import { isResolvedSharedMedia } from '../desktop/shared-extension-media';
import { verifyProjectExtensionMedia } from '../desktop/extension-library';
import { shippedExtensionOrigins } from '../core/extension-provenance';
import { prepareRuntimeExtensions, type RuntimeExtensionSnapshot } from '../desktop/runtime-extension-library';
import { runtimeExtensionCodeDirectory } from '../core/runtime-extension-schema';

export function sampleCredits(project: Project): string {
  const lines = ['# 素材来源与许可', '', '请依据实际使用的素材及其授权条款填写来源和许可。', ''];
  for (const extension of shippedExtensionOrigins(project).sort((left, right) => left.name.localeCompare(right.name, 'zh-CN'))) {
    lines.push(`## ${extension.name} ${extension.version}`, '', `来源包：${extension.id}`, `作者：${extension.author}`, `许可：${extension.license}`, '');
  }
  for (const extension of project.runtimeExtensions ?? []) lines.push(`## ${extension.name} ${extension.version}`, '', `高级代码包：${extension.id}`, `作者：${extension.author}`, `许可：${extension.license}`, '运行环境：Windows / Ren’Py 8.5', '');
  return lines.join('\n') + '\n';
}

export async function clearGeneratedGameFolders(gameRoot: string): Promise<void> {
  for (const folder of ['assets', 'scripts', extensionMediaDirectory, runtimeExtensionCodeDirectory]) await fs.rm(containedPath(gameRoot, folder), { recursive: true, force: true });
}

export async function clearRuntimeExtensionBuild(gameRoot: string) {
  await fs.rm(containedPath(gameRoot, runtimeExtensionCodeDirectory), { recursive: true, force: true });
  for (const file of ['00-vn-native-extensions.rpy', '00-vn-native-extensions.rpyc']) await fs.rm(containedPath(gameRoot, file), { force: true });
}

export interface BuildOptions { project: Project; projectDir?: string; sdkRoot: string; spineRuntimeDir?: string; outputDir: string; development?: boolean; preview?: PreviewOptions; previewHost?: boolean; signal?: AbortSignal }
export function spawnRenpy(sdkRoot: string, projectDir: string, command: string[], options: { savedir?: string; onData?: (text: string) => void; env?: Record<string, string>; signal?: AbortSignal } = {}): ChildProcess {
  const args = [path.join(sdkRoot, 'renpy.py')];
  if (options.savedir) args.push('--savedir', options.savedir);
  args.push(projectDir, ...command);
  // A game is a GUI process. STARTF_USESHOWWINDOW/SW_HIDE can suppress SDL's
  // first ShowWindow call; pythonw avoids a console without hiding the game.
  const interactive = command[0] === 'run';
  const child = spawn(path.join(sdkRoot, 'lib', 'py3-windows-x86_64', interactive ? 'pythonw.exe' : 'python.exe'), args, {
    cwd: sdkRoot, windowsHide: !interactive, env: nativeEnvironment({ PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', ...options.env }), stdio: ['ignore', 'pipe', 'pipe'], signal: options.signal,
  });
  child.stdout?.setEncoding('utf8'); child.stderr?.setEncoding('utf8');
  child.stdout?.on('data', options.onData ?? (() => undefined));
  child.stderr?.on('data', options.onData ?? (() => undefined));
  return child;
}

export function runRenpy(sdkRoot: string, projectDir: string, command: string[], options: { savedir?: string; timeoutMs?: number; onData?: (text: string) => void; signal?: AbortSignal; env?: Record<string, string> } = {}): Promise<{ code: number; log: string }> {
  return new Promise((resolve, reject) => {
    let log = '';
    let timedOut = false;
    const child = spawnRenpy(sdkRoot, projectDir, command, { ...options, onData(text) { log = (log + text).slice(-1_000_000); options.onData?.(text); } });
    const timeout = setTimeout(() => { timedOut = true; child.kill(); }, options.timeoutMs ?? 120_000);
    child.on('error', error => { clearTimeout(timeout); reject(error); });
    child.on('close', code => { clearTimeout(timeout); resolve({ code: timedOut ? 124 : (code ?? 1), log: log + (timedOut ? '\n运行超时。' : '') }); });
  });
}

export async function buildProject(options: BuildOptions): Promise<RunResult> {
  const { projectDir, sdkRoot, outputDir } = options;
  const gameRoot = containedPath(outputDir, 'game');
  await clearRuntimeExtensionBuild(gameRoot);
  let runtimeExtensions: RuntimeExtensionSnapshot[];
  try {
    if (options.project.runtimeExtensions?.length && options.development === false && exportSettings(options.project).platform !== 'windows') throw new Error('高级代码扩展仅支持 Windows 游戏，请移除高级代码扩展后再导出 Android。');
    runtimeExtensions = await prepareRuntimeExtensions(options.project, projectDir);
  } catch (error) { return { ok: false, diagnostics: [{ severity: 'error', message: error instanceof Error ? error.message : String(error) }], log: '' }; }
  const selectedProject = options.development === false ? projectForExport(options.project) : options.project;
  const sourceProject = projectDir ? await withPortraitMetadata(selectedProject, projectDir) : selectedProject;
  const android = options.development === false && exportSettings(sourceProject).platform === 'android' ? androidAssets(sourceProject) : undefined;
  const project = android?.project ?? sourceProject;
  options.signal?.throwIfAborted();
  const compiled = compileProject(project, { development: options.development, preview: options.preview, blueprintDebug: options.previewHost === true && options.preview?.blueprintDebug !== false });
  const diagnostics = [...compiled.diagnostics];
  if (diagnostics.some(d => d.severity === 'error')) return { ok: false, diagnostics, log: '' };
  for (const asset of sourceProject.assets) {
    if (!projectDir) { diagnostics.push({ severity: 'error', message: `请先保存项目并导入素材：${asset.name}`, assetId: asset.id }); continue; }
    try {
      const realRoot = (await fs.realpath(projectDir)) + path.sep;
      for (const relative of assetFiles(asset)) {
        const source = assetSourcePath(projectDir, asset, relative);
        const realSource = await fs.realpath(source);
        const external = asset.externalFiles?.[relative] ?? (relative === asset.path ? asset.externalPath : undefined);
        if (!external && !realSource.toLowerCase().startsWith(realRoot.toLowerCase()) && !isResolvedSharedMedia(projectDir, relative, realSource)) throw new Error('资源链接离开项目目录。');
        await fs.access(source);
        await verifyProjectExtensionMedia(projectDir, [relative]);
      }
    } catch (error) { diagnostics.push({ severity: 'error', message: `无法读取素材“${asset.name}”：${error instanceof Error ? error.message : String(error)}`, assetId: asset.id }); }
  }
  if (diagnostics.some(d => d.severity === 'error')) return { ok: false, diagnostics, log: '' };
  const needsSpine = requiresSpineRuntime(project);
  const spineRuntime = options.spineRuntimeDir ?? path.join(path.dirname(sdkRoot), 'spine');
  if (needsSpine) {
    const problem = await spineRuntimeProblem(spineRuntime, 'windows');
    if (problem) return { ok: false, diagnostics: [...diagnostics, { severity: 'error', message: problem }], log: '' };
  }
  await fs.mkdir(outputDir, { recursive: true });
  // A reused build directory must not retain assets removed from the project.
  await clearGeneratedGameFolders(gameRoot);
  for (const [relative, content] of Object.entries(compiled.files)) await atomicWrite(containedPath(outputDir, relative), content);
  for (const file of ['00-vn-android-assets.rpy', '00-vn-android-assets.rpyc']) await fs.rm(containedPath(gameRoot, file), { force: true });
  if (android?.runtime) await atomicWrite(path.join(gameRoot, '00-vn-android-assets.rpy'), android.runtime);
  if (!compiled.files['game/98-blueprint-debug.rpy']) for (const file of ['98-blueprint-debug.rpy', '98-blueprint-debug.rpyc']) await fs.rm(containedPath(gameRoot, file), { force: true });
  if (options.previewHost) await atomicWrite(path.join(gameRoot, '99-studio-preview.rpy'), createPreviewRuntime());
  else for (const file of ['99-studio-preview.rpy', '99-studio-preview.rpyc']) await fs.rm(containedPath(gameRoot, file), { force: true });
  const sourceAssets = new Map(sourceProject.assets.flatMap(asset => assetFiles(asset).map(file => [file, asset] as const)));
  for (const { source, destination: relative } of android?.files ?? sourceProject.assets.flatMap(assetFiles).map(relative => ({ source: relative, destination: relative }))) {
    options.signal?.throwIfAborted();
    const destination = containedPath(path.join(outputDir, 'game'), relative);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.copyFile(assetSourcePath(projectDir!, sourceAssets.get(source)!, source), destination);
    const expected = extensionMediaDigest(source);
    if (expected && createHash('sha256').update(await fs.readFile(destination)).digest('hex') !== expected) return { ok: false, diagnostics: [...diagnostics, { severity: 'error', message: `复制扩展素材时文件已改变：${source}。请检查原扩展后重试。` }], log: '' };
  }
  try {
    for (const extension of runtimeExtensions) for (const file of extension.files) {
      options.signal?.throwIfAborted();
      const destination = containedPath(gameRoot, `${runtimeExtensionCodeDirectory}/${extension.fingerprint}/${file.path}`);
      await fs.mkdir(path.dirname(destination), { recursive: true });
      await fs.writeFile(destination, file.bytes, { flag: 'wx' });
      const expected = extension.manifest.files.find(entry => entry.path === file.path)!.sha256;
      if (createHash('sha256').update(await fs.readFile(destination)).digest('hex') !== expected) throw new Error(`高级代码复制后校验失败：${extension.manifest.name} / ${file.path}`);
    }
    await prepareRuntimeExtensions(options.project, projectDir);
  } catch (error) {
    await clearRuntimeExtensionBuild(gameRoot);
    return { ok: false, diagnostics: [...diagnostics, { severity: 'error', message: error instanceof Error ? error.message : String(error) }], log: '' };
  }
  if (needsSpine) {
    const python = path.join(outputDir, 'game/python-packages');
    await fs.mkdir(python, { recursive: true });
    for (const name of ['vns_spine.py', 'vns_spine.dll']) await fs.copyFile(path.join(spineRuntime, name), path.join(python, name));
    await fs.copyFile(path.join(spineRuntime, 'LICENSE-Spine.txt'), path.join(outputDir, 'LICENSE-Spine.txt'));
  }
  try { await writeExportIcons(project, outputDir); }
  catch (error) { return { ok: false, diagnostics: [...diagnostics, { severity: 'error', message: `游戏图标生成失败：${error instanceof Error ? error.message : String(error)}` }], log: '' }; }
  await fs.mkdir(path.join(outputDir, 'game', 'fonts'), { recursive: true });
  await fs.copyFile(path.join(sdkRoot, 'sdk-fonts', 'SourceHanSansLite.ttf'), path.join(outputDir, 'game', 'fonts', 'SourceHanSansLite.ttf'));
  await fs.copyFile(path.join(sdkRoot, 'LICENSE.txt'), path.join(outputDir, 'LICENSE-RenPy.txt'));
  await atomicWrite(path.join(outputDir, 'SAMPLE-CREDITS.md'), sampleCredits(project));
  await atomicWrite(path.join(outputDir, 'source-map.json'), JSON.stringify(compiled.sourceMap, null, 2));
  await atomicWrite(path.join(outputDir, 'build-manifest.json'), JSON.stringify({ projectId: project.id, projectVersion: project.version, schemaVersion: project.schemaVersion, compilerVersion: '1.0.0', runtimeVersion: '8.5.3', runtimeExtensions: runtimeExtensions.map(({ manifest, fingerprint }) => ({ id: manifest.id, version: manifest.version, fingerprint })), assets: project.assets.map(a => ({ id: a.id, path: a.path, files: assetFiles(a) })) }, null, 2));
  try { await prepareRuntimeExtensions(options.project, projectDir); }
  catch (error) { await clearRuntimeExtensionBuild(gameRoot); return { ok: false, diagnostics: [...diagnostics, { severity: 'error', message: error instanceof Error ? error.message : String(error) }], log: '' }; }
  const result = await runRenpy(sdkRoot, outputDir, ['compile'], { signal: options.signal });
  let log = result.log;
  if (sourceProject.assets.length < options.project.assets.length) log += `\n导出已省略 ${options.project.assets.length - sourceProject.assets.length} 个未引用素材，保留 ${sourceProject.assets.length} 个素材。\n`;
  if (result.code !== 0) {
    log += await fs.readFile(path.join(outputDir, 'errors.txt'), 'utf8').catch(() => '');
    const mapped = diagnosticsFromLog(log, compiled.sourceMap);
    diagnostics.push(...(mapped.length ? mapped : [{ severity: 'error' as const, message: '游戏编译失败，请查看运行记录。' }]));
  }
  return { ok: result.code === 0, diagnostics, log, buildPath: outputDir };
}

export async function preserveCompiledGame(buildDir: string, baselineDir: string): Promise<void> {
  const sourceRoot = path.join(buildDir, 'game');
  await clearRuntimeExtensionBuild(baselineDir);
  async function visit(dir: string) {
    for (const entry of await fs.readdir(dir, { withFileTypes: true })) {
      const source = path.join(dir, entry.name);
      if (entry.isDirectory()) await visit(source);
      else if (entry.name.endsWith('.rpyc')) {
        const destination = path.join(baselineDir, path.relative(sourceRoot, source));
        await fs.mkdir(path.dirname(destination), { recursive: true });
        await fs.copyFile(source, destination);
      }
    }
  }
  await visit(sourceRoot);
}
