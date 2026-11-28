import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { createProject, projectSchema, type Project } from '../src/core/model';
import { exportSettings } from '../src/core/export-settings';
import { projectDraftSchema } from '../src/core/project-draft-schema';
import { iconScaleFormat, requireProjectFormat } from '../src/core/project-format';
import { setUiButtonBehavior } from '../src/core/ui-button-behaviors';
import { uiButtonBehaviorInstalled } from '../src/core/ui-button-behavior-state';
import { addUiPart, uiPartOptions } from '../src/core/ui-component-parts';
import { insertUiTemplate } from '../src/core/ui-component-templates';
import { autosaveProject, loadProject, saveProject } from '../src/desktop/project-store';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

// Exercise the actual release reader. Re-implementing its version check here
// would miss a recovery path that accepted a previous file or half an autosave.
const run = promisify(execFile), oldCommit = '4de15a82b90a979f0d6f32c0a15d3bf735ab270f';
const parent = path.resolve('artifacts/ui-component-templates-2026-11-18');
await fs.mkdir(parent, { recursive: true });
const output = await fs.mkdtemp(path.join(parent, 'format-'));
const scratch = path.join(output, 'fixture');
const report: { commit: string; checks: string[]; bytesPreserved: Record<string, string>; error?: string } = { commit: oldCommit, checks: [], bytesPreserved: {} };
try {
  await fs.mkdir(scratch);
  const archive = path.join(scratch, 'reader.tar');
  assert.equal((await run('git', ['rev-parse', 'v0.8.1^{commit}'])).stdout.trim(), oldCommit);
  await run('git', ['archive', '--format=tar', '-o', archive, oldCommit, 'src/core', 'src/desktop', 'package.json'], { windowsHide: true });
  await run('tar', ['-xf', archive, '-C', scratch], { windowsHide: true });
  const old = await import(pathToFileURL(path.join(scratch, 'src/desktop/project-store.ts')).href) as typeof import('../src/desktop/project-store');
  const file = path.join(scratch, 'project', 'project.vns.json');
  const { project: base } = await saveProject(file, createProject('格式兼容验收'));
  assert.equal((await old.loadProject(file)).project.schemaVersion, 1);
  report.checks.push('v0.8.1 打开普通工程');

  const draft = structuredClone(base);
  const rowId = insertUiTemplate(draft, 'ui:preferences', 'volumeRow').id;
  await fs.utimes(file, new Date(0), new Date(0));
  await autosaveProject(file, base, true, { projectDirty: false, uiDraft: draft });
  const requireProtected = async (name: string, target: string, ...companions: string[]) => {
    const paths = [target, ...companions];
    const before = await Promise.all(paths.map(file => fs.readFile(file)));
    await assert.rejects(old.loadProject(target), old.UnsupportedProjectFormatError);
    for (const [index, target] of paths.entries()) {
      assert.deepEqual(await fs.readFile(target), before[index]);
      report.bytesPreserved[`${name}/${path.basename(target)}`] = createHash('sha256').update(before[index]).digest('hex');
    }
    report.checks.push(name);
  };
  await requireProtected('v0.8.1 保留模板草稿与旧格式主文件', file, file + '.autosave');
  const recovered = await loadProject(file);
  assert.equal(recovered.project.schemaVersion, 1);
  assert.ok(recovered.uiDraft?.ui.components.some(item => item.id === rowId && item.template?.kind === 'volumeRow'));
  await saveProject(file, recovered.uiDraft!);
  await requireProtected('v0.8.1 保留模板工程与旧格式备份', file, file + '.previous');
  assert.equal((await old.loadProject(file + '.previous')).project.schemaVersion, 1);
  const current = await loadProject(file);
  assert.equal(current.project.schemaVersion, 2);
  assert.ok(current.project.ui.components.some(item => item.id === rowId && item.template?.kind === 'volumeRow'));
  report.checks.push('新版保存重开后保持实例标识');

  async function checkOrdinaryControl(name: string, target: string, initial: Project, change: (draft: Project) => (project: Project) => void) {
    const { project: saved } = await saveProject(target, initial);
    assert.equal((await old.loadProject(target)).project.schemaVersion, 1);
    const edited = structuredClone(saved), assertState = change(edited);
    assert.equal(edited.schemaVersion, 2);
    assert.ok(edited.ui.components.every(component => !component.template));
    assert.equal(edited.ui.componentTemplates, undefined);
    for (const schema of [projectSchema, projectDraftSchema]) {
      const downgraded = schema.safeParse({ ...edited, schemaVersion: 1 });
      assert.ok(!downgraded.success && downgraded.error.issues.some(issue => issue.path[0] === 'schemaVersion'));
    }
    await fs.utimes(target, new Date(0), new Date(0));
    await autosaveProject(target, saved, true, { projectDirty: false, uiDraft: edited });
    await requireProtected(`${name}：旧版保留主文件与草稿`, target, target + '.autosave');
    const restored = await loadProject(target);
    assert.equal(restored.project.schemaVersion, 1);
    assert.equal(restored.uiDraft?.schemaVersion, 2);
    assertState(restored.uiDraft!);
    await saveProject(target, restored.uiDraft!);
    await requireProtected(`${name}：旧版保留主文件与备份`, target, target + '.previous');
    const reopened = await loadProject(target);
    assert.equal(reopened.project.schemaVersion, 2);
    assertState(reopened.project);
    report.checks.push(`${name}：新版恢复草稿并保存重开`);
  }
  const host = { id: 'plain_host', name: '透明控件', page: 'main' as const, kind: 'panel' as const, text: '',
    x: .2, y: .2, width: .45, height: .15, style: { background: '#00000000' } };
  const partsProject = createProject('普通透明控件'), partsFile = path.join(scratch, 'plain-parts', 'project.vns.json');
  const iconPath = 'assets/icon.png';
  await fs.mkdir(path.join(path.dirname(partsFile), 'assets'), { recursive: true });
  await fs.writeFile(path.join(path.dirname(partsFile), iconPath), Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aLngAAAAASUVORK5CYII=', 'base64'));
  partsProject.resourceSettings!.syncFolders = false;
  partsProject.assets.push({ id: 'qa_icon', name: '小图标', kind: 'image', path: iconPath });
  partsProject.ui.components.push(host);
  await checkOrdinaryControl('透明控件安装文字和图片', partsFile, partsProject, project => {
    const title = addUiPart(project, 'ui:main', host.id, 'title');
    title.text = '继续阅读';
    const icon = addUiPart(project, 'ui:main', host.id, 'icon');
    icon.assetId = 'qa_icon';
    return value => {
      const installed = uiPartOptions(value, 'ui:main', host.id).filter(part => part.component);
      assert.deepEqual(installed.map(part => part.kind).sort(), ['icon', 'title']);
      assert.equal(installed.find(part => part.kind === 'title')?.component?.id, title.id);
      assert.equal(installed.find(part => part.kind === 'title')?.component?.text, '继续阅读');
      assert.equal(installed.find(part => part.kind === 'icon')?.component?.id, icon.id);
      assert.equal(installed.find(part => part.kind === 'icon')?.component?.assetId, 'qa_icon');
      assert.equal(value.ui.components.find(item => item.id === host.id)?.style?.background, '#00000000');
    };
  });
  const buttonProject = createProject('旧按钮卸下声音');
  buttonProject.ui.components.push({ ...host, id: 'plain_button', kind: 'button', name: '继续', text: '继续', action: 'start' });
  await checkOrdinaryControl('旧按钮只卸下声音', path.join(scratch, 'plain-sound', 'project.vns.json'), buttonProject, project => {
    const button = project.ui.components[0];
    assert.equal(button.buttonBehaviors, undefined);
    assert.equal(uiButtonBehaviorInstalled(button, 'sound'), true);
    setUiButtonBehavior(project, button, 'sound', false);
    return value => {
      assert.equal(value.ui.components.length, 1);
      const restored = value.ui.components[0];
      assert.deepEqual(restored.buttonBehaviors, { sound: false });
      assert.equal(uiButtonBehaviorInstalled(restored, 'sound'), false);
      assert.equal(restored.action, 'start');
    };
  });

  const iconFile = path.join(scratch, 'icon-scale', 'project.vns.json');
  const { project: ordinary } = await saveProject(iconFile, createProject('扩展图标倍率'));
  ordinary.exportSettings = exportSettings(ordinary);
  ordinary.exportSettings.windows.iconScale = 2; ordinary.exportSettings.android.iconScale = .1;
  requireProjectFormat(ordinary, iconScaleFormat(ordinary.exportSettings));
  await saveProject(iconFile, ordinary);
  const legacy = await old.loadProject(iconFile);
  assert.equal(legacy.project.schemaVersion, 1);
  assert.equal(legacy.project.exportSettings?.windows.iconScale, 2);
  assert.equal(legacy.project.exportSettings?.android.iconScale, .1);
  const legacyBytes = await fs.readFile(iconFile);
  report.checks.push('v0.8.1 正常读取 10% 和 200% 边界');
  const scaled = structuredClone(ordinary);
  scaled.exportSettings!.windows.iconScale = 25; scaled.exportSettings!.android.iconScale = .01;
  requireProjectFormat(scaled, iconScaleFormat(scaled.exportSettings));
  assert.equal(scaled.schemaVersion, 3);
  for (const draftOnly of [true, false]) {
    await fs.utimes(iconFile, new Date(0), new Date(0));
    await autosaveProject(iconFile, draftOnly ? ordinary : scaled, true, { projectDirty: !draftOnly, uiDraft: draftOnly ? scaled : undefined });
    const name = draftOnly ? '扩展倍率仅在界面草稿' : '扩展倍率在未保存主工程';
    await requireProtected(`${name}：v0.8.1 拒绝打开并保留所有恢复文件`, iconFile, iconFile + '.autosave', iconFile + '.previous');
    const recovery = await loadProject(iconFile);
    assert.equal(recovery.recovered, true);
    assert.equal(recovery.recoveredProjectDirty, !draftOnly);
    assert.equal(recovery.project.schemaVersion, draftOnly ? 1 : 3);
    const restored = draftOnly ? recovery.uiDraft : recovery.project;
    assert.ok(restored);
    assert.equal(restored.schemaVersion, 3);
    assert.equal(restored.exportSettings?.windows.iconScale, 25);
    assert.equal(restored.exportSettings?.android.iconScale, .01);
    report.checks.push(`${name}：新版正确恢复两个平台的倍率`);
  }
  await saveProject(iconFile, scaled);
  await requireProtected('扩展倍率正式保存：v0.8.1 拒绝回退到旧备份', iconFile, iconFile + '.previous');
  assert.deepEqual(await fs.readFile(iconFile + '.previous'), legacyBytes);
  assert.equal((await old.loadProject(iconFile + '.previous')).project.schemaVersion, 1);
  const reopenedIcon = await loadProject(iconFile);
  assert.equal(reopenedIcon.project.schemaVersion, 3);
  assert.equal(reopenedIcon.project.exportSettings?.windows.iconScale, 25);
  assert.equal(reopenedIcon.project.exportSettings?.android.iconScale, .01);
  report.checks.push('新版正式重开后仍保留扩展倍率，旧格式备份可单独读取');
} catch (error) {
  report.error = String(error);
  throw error;
} finally {
  const cleanup = await cleanVerificationDirectories(output, ['fixture']);
  await fs.writeFile(path.join(output, 'report.json'), JSON.stringify(report, null, 2));
  console.log(output);
  assert.deepEqual(cleanup.errors, []);
}
