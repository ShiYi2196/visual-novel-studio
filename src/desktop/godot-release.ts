import { promises as fs } from 'node:fs';
import path from 'node:path';
import type { AndroidToolDirectories, ExportCheck, RunResult } from '../core/bridge';
import { uniqueDiagnostics } from '../core/diagnostic-location';
import { androidFixedSigningNotice, androidSigningNotice, androidSigningRequired, exportDiagnostics, exportPlatformNames, exportSettings, windowsReleaseFormat, type ExportSettings } from '../core/export-settings';
import type { AndroidSigningKey } from './android-signing';
import type { Diagnostic, Project } from '../core/model';
import { validateProject } from '../core/validate';
import { compileGodotStory } from '../runtime/godot-story';
import { createGodotSession, type GodotSession } from './godot-session';
import { godotExecutable, godotVersion, requireGodotBinary } from './godot-player';
import { checkGodotVideoTools } from './godot-video';
import { resolveAndroidTools, writeAndroidRelease } from './godot-release-android';
import { prepareReleaseIcon } from './godot-release-icon';
import { checkReleaseMedia } from './godot-release-media';
import { packageResources, releaseManifest } from './godot-release-pack';
import { webPackName, webSaveDirectory, writeWebRelease } from './godot-release-web';
import { resolveWebTemplate } from './godot-release-web-template';
import { checkWindowsTemplate, writeWindowsRelease } from './godot-release-windows';

export { sampleCredits } from './godot-release-pack';

type Environment = { resources: string; projectDir?: string; androidTools?: AndroidToolDirectories; androidCertificate?: string };
type ReleaseOptions = Environment & { project: Project; projectDir: string; outputDir: string; onData?: (message: string) => void; androidSigning?: AndroidSigningKey };
const templateName = 'windows_release_x86_64.exe';
const messageOf = (error: unknown) => error instanceof Error ? error.message : String(error);
const fileExists = (file: string) => fs.stat(file).then(stat => stat.isFile() && stat.size > 0, () => false);

function releaseFailure(error: unknown) {
  const code = error instanceof Error && 'code' in error ? error.code : undefined;
  switch (code) {
    case 'ENOSPC': return '磁盘空间不足，请清理临时目录和导出目录所在的磁盘后重试。';
    case 'EROFS': case 'EACCES': case 'EPERM': case 'EBUSY': return '无法读写发布文件，请检查目录权限或关闭占用文件的程序。';
    case 'ENAMETOOLONG': return '导出路径过长，请缩短导出名称或选择层级较少的文件夹。';
    case 'EEXIST': case 'ENOTEMPTY': return '发布文件或文件夹已存在，请更改名称或导出位置。';
    case 'ENOTDIR': case 'EISDIR': return '发布路径中的文件或文件夹类型不符，请重新选择导出位置。';
    case 'ENOENT': return '找不到发布所需文件或目录，请检查 Godot 发行工具和导出位置。';
    default: return messageOf(error);
  }
}

async function releaseTools({ resources, androidTools }: Environment, settings: ExportSettings) {
  if (settings.platform === 'android') {
    return { platform: 'android' as const, android: await resolveAndroidTools(resources, androidTools) };
  }
  const development = await fileExists(path.resolve(resources, '../src/desktop/godot-release.ts'));
  const executable = await godotExecutable(resources, development);
  if (!await fileExists(executable)) throw new Error('Godot 打包程序为空或无法读取，请恢复标准版运行时。');
  const pack = path.join(resources, 'godot', 'tools', 'pack.gd');
  if (!await fileExists(pack)) throw new Error('缺少 Godot 资源打包工具。');
  if (settings.platform === 'web') {
    const files = await resolveWebTemplate(resources, executable, development);
    return { platform: 'web' as const, executable, pack, files };
  }
  const candidates = [path.join(path.dirname(executable), templateName),
    path.join(path.dirname(executable), 'editor_data', 'export_templates', `${godotVersion}.stable`, templateName)];
  for (const template of candidates) if (await fileExists(template)) {
    const version = await checkWindowsTemplate(template, !!settings.iconAssetId);
    if (version !== godotVersion) {
      throw new Error(`Windows 发行模板版本为 ${version}，请使用 Godot ${godotVersion} 的正式发行模板。`);
    }
    await requireGodotBinary(template, templateName);
    return { platform: 'windows' as const, executable, template, pack, version };
  }
  throw new Error(`未找到 Godot ${godotVersion} 的 Windows 发行模板。请将 ${templateName} 放在 Godot 程序旁。`);
}

function releaseDiagnostic(issue: Diagnostic): Diagnostic {
  if (!issue.code?.startsWith('preview.godot.')) return issue;
  const result = { ...issue, code: issue.code.replace('preview.godot.', 'release.godot.') };
  if (issue.code === 'preview.godot.startup') result.help = '请检查作品的启动流程和标题页面，再重新检查发布条件。';
  if (issue.code === 'preview.godot.story') result.help = '请检查对应的剧情内容，修改后重新检查 Godot 发布条件。';
  return result;
}

async function inspectRelease(project: Project, options: Environment, settings = exportSettings(project)) {
  const checks: ExportCheck['checks'] = [];
  const diagnostics = exportDiagnostics(project, settings);
  if (settings.platform === null) {
    const result: ExportCheck = { platform: null, ready: false, checks, diagnostics };
    return { result };
  }
  const check = (id: string, label: string, missing: string | undefined, ready: string) => {
    checks.push({ id, label, status: missing ? 'missing' : 'ready', detail: missing || ready });
    if (missing) diagnostics.push({ severity: 'error', message: missing });
  };
  const tools = await releaseTools(options, settings).catch(error => {
    check('godot', settings.platform === 'android' ? 'Android 发行模板与本机工具' : 'Godot 发行模板', releaseFailure(error), '');
    return undefined;
  });
  const target = { windows: 'Windows x64', web: 'Web 单线程', android: 'Android APK' }[settings.platform];
  if (tools) check('godot', 'Godot 发行模板', undefined, (tools.platform === 'windows' ? tools.version : godotVersion) + ' · ' + target);
  if (settings.platform === 'android') {
    const { signing, certificateSha256 } = settings.android;
    if (signing === 'fixed') {
      check('androidSigning', '固定签名', !options.androidCertificate ? androidSigningRequired
        : options.androidCertificate !== certificateSha256 ? '签名证书与作品不一致，请选择原文件。' : undefined,
      '本次签名已验证。' + androidFixedSigningNotice);
    } else checks.push({ id: 'androidSigning', label: '临时测试签名', status: 'info', detail: androidSigningNotice });
  }
  const hasProject = options.projectDir && await fs.stat(options.projectDir).then(stat => stat.isDirectory(), () => false);
  check('project', '作品目录', hasProject ? undefined : '请先保存作品，再导出游戏。', '可读取');
  const invalid = validateProject(project).filter(issue => issue.severity === 'error');
  const story = compileGodotStory(project, { flowStart: 'launch', blueprintDebug: false }, 'release');
  if (settings.platform === 'web') {
    const fontId = story.book.ui.fontAssetId;
    const font = fontId && story.media.get(fontId)?.asset;
    check('webFont', '网页主题字体', font && font.kind === 'font' ? undefined : '浏览器无法直接使用系统中文字体，请为作品选择一款有分发授权的 TTF 或 OTF 主题字体。',
      font ? font.name + ' · 请确认字体覆盖游戏文字并附上所需许可。' : '');
    checks.push({ id: 'webHosting', label: '网页部署', status: 'info',
      detail: '使用 HTTPS 或本机 localhost，需 WebGL 2。资源包整包加载，最多 512 MiB；存档保存在本浏览器中。' });
  }
  if (Array.from(story.media.values()).some(({ asset }) => asset.kind === 'video')) {
    const missing = await checkGodotVideoTools().then(() => undefined, messageOf);
    check('video', '视频转换工具', missing, '可以在本机处理视频');
  }
  const issues = uniqueDiagnostics([...invalid, ...story.diagnostics]);
  diagnostics.push(...issues.map(releaseDiagnostic), ...story.warnings.map(releaseDiagnostic));
  checks.push({ id: 'godotStory', label: '游戏内容', status: issues.length ? 'missing' : 'ready',
    detail: issues.length ? issues[0].message : '已检查启动流程和剧情内容' });
  const result: ExportCheck = { platform: settings.platform, engine: 'godot', checks, diagnostics, ready: !diagnostics.some(item => item.severity === 'error') };
  return { tools, story, result, directory: hasProject ? options.projectDir : undefined };
}

export async function checkGodotRelease(project: Project, options: Environment): Promise<ExportCheck> {
  const settings = exportSettings(project);
  const { result, story, directory } = await inspectRelease(project, options, settings);
  if (directory && settings.iconAssetId) {
    const icon = await prepareReleaseIcon(project, directory, settings, 'check');
    if (icon) result.checks.push(icon.check);
    if (icon?.diagnostic) {
      result.diagnostics.push(icon.diagnostic);
      result.ready = false;
    }
  }
  const media = story && directory ? await checkReleaseMedia(project, directory, story) : undefined;
  if (media) {
    result.checks.push(media.check);
    result.diagnostics.push(...media.diagnostics);
    if (media.check.status === 'missing') result.ready = false;
  }
  return result;
}


export async function exportGodotRelease(options: ReleaseOptions): Promise<RunResult> {
  const { project, projectDir, outputDir, resources, onData } = options;
  const log: string[] = [];
  const report = (message: string) => { log.push(message); onData?.(message + '\n'); };
  const diagnostics: Diagnostic[] = [];
  let session: GodotSession | undefined;
  let temporary: string | undefined;
  try {
    const settings = exportSettings(project);
    if (settings.platform !== null && !path.isAbsolute(outputDir)) throw new Error('请选择绝对路径作为游戏导出目录。');
    const { story, tools, result } = await inspectRelease(project, { ...options, androidCertificate: options.androidSigning?.fingerprint }, settings);
    diagnostics.push(...result.diagnostics);
    if (!story || !tools || !result.ready) return { ok: false, diagnostics, log: diagnostics.map(issue => issue.message).join('\n') };
    const { fileName } = settings;
    const outputPath = path.join(outputDir, fileName);
    if (await fs.lstat(outputPath).then(() => true, error => { if (error.code === 'ENOENT') return false; throw error; })) {
      throw new Error(`已存在同名文件或文件夹「${fileName}」，请更改名称或导出位置。`);
    }
    const preparedIcon = settings.iconAssetId ? await prepareReleaseIcon(project, projectDir, settings, 'export') : undefined;
    if (preparedIcon?.diagnostic) {
      diagnostics.push(preparedIcon.diagnostic);
      return { ok: false, diagnostics, log: preparedIcon.diagnostic.message };
    }
    const icon = preparedIcon?.icon;
    if (settings.iconAssetId && !icon) throw new Error('无法生成游戏图标，请重新选择 PNG 图片。');
    report('正在准备 Godot 游戏资源…');
    session = await createGodotSession(undefined, project.id);
    const warningCount = story.warnings.length;
    const errors = await session.prepare(resources, project, projectDir, story, new AbortController().signal, report);
    diagnostics.push(...errors.map(releaseDiagnostic), ...story.warnings.slice(warningCount).map(releaseDiagnostic));
    if (errors.length) return { ok: false, diagnostics, log: errors.map(issue => issue.message).join('\n') };
    await fs.mkdir(outputDir, { recursive: true });
    temporary = await fs.mkdtemp(path.join(outputDir, '.vns-release-'));
    const web = tools.platform === 'web' ? { saves: webSaveDirectory(project.id) } : undefined;
    const contents = await releaseManifest(session, project, icon, web);
    if (tools.platform === 'android') {
      report(settings.android.signing === 'fixed' ? androidFixedSigningNotice : androidSigningNotice);
      await writeAndroidRelease({ tools: tools.android, project, manifest: contents.manifest, outputDir: temporary,
        icon, onData: report, signingKey: options.androidSigning });
      if (!await fileExists(path.join(temporary, fileName + '.apk'))) throw new Error('Android 发布没有生成预期的 APK 文件。');
    } else {
      const pack = path.join(temporary, tools.platform === 'web' ? webPackName : fileName + '.pck');
      report('正在打包 Godot 资源…');
      const count = await packageResources(session, tools, contents, pack);
      if (tools.platform === 'web') {
        report('正在生成单线程网页、引擎和音频脚本…');
        await writeWebRelease({ project, files: tools.files, outputDir: temporary, count, icon });
      } else {
        const embedded = windowsReleaseFormat(settings) === 'exe';
        const executable = path.join(temporary, fileName + '.exe');
        report(embedded ? '正在生成单文件 EXE…' : '正在写入 Windows 游戏程序和资源包…');
        await writeWindowsRelease({ template: tools.template, version: tools.version, executable, pack, count, embedded, icon });
      }
    }
    await fs.rename(temporary, outputPath);
    temporary = undefined;
    report(exportPlatformNames[tools.platform] + ' 游戏已导出至 ' + outputPath);
    return { ok: true, diagnostics, outputPath, log: log.join('\n') };
  } catch (error) {
    const message = releaseFailure(error);
    diagnostics.push({ severity: 'error', code: 'release.godot', message });
    return { ok: false, diagnostics, log: [...log, message].join('\n') };
  } finally {
    try { await session?.dispose(); }
    finally { if (temporary) await fs.rm(temporary, { recursive: true, force: true, maxRetries: 4 }); }
  }
}
