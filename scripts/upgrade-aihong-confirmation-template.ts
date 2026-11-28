import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assetFiles, projectSchema, type Project, type UiComponent } from '../src/core/model';
import { requireProjectFormat, uiConfirmationProjectFormat } from '../src/core/project-format';
import { baseConfirmationInterface, defaultConfirmationPageId } from '../src/core/ui-confirmation-schema';
import { uiControllerPageInputs } from '../src/core/ui-controller-page-ports';
import { resolveUiControllerPage } from '../src/core/ui-controller-routes';
import { resolveUiLayout } from '../src/core/ui-layout';
import { assetSourcePath, atomicWrite, PROJECT_FILENAME } from '../src/desktop/project-store';

const localProjectId = 'project_62ba201cdffb42cf9e6e7de05c21647f';
const bundledProjectId = 'project_aihong_ui_template';
const backdropAssetId = 'ai_ui_6a64387e34b99232';
const backdropDigest = 'cd02a5bf5fc6a0f0712dbfd36fffae3805e7dacd410de74bf68823916b94fa11';
const maskId = 'ai_confirm_panel_owner', windowId = 'ai_confirm_window', headerId = 'ai_confirm_header', maskImageId = 'ai_confirm_mask_image';
const surfaceId = 'ai_confirm_panel', messageId = 'ai_confirm_message', yesId = 'ai_confirm_yes', noId = 'ai_confirm_no';
const captionRootId = 'ai_confirm_message_owner', yesRootId = 'ai_confirm_yes_owner', noRootId = 'ai_confirm_no_owner';
const oldPageIds = [maskId, captionRootId, yesRootId, noRootId, surfaceId, messageId, yesId, noId,
  'ai_confirm_yes_visual', 'ai_confirm_yes_image', 'ai_confirm_no_visual', 'ai_confirm_no_image'];
const newPageIds = [windowId, headerId, maskImageId];
const digest = (bytes: Buffer | string) => createHash('sha256').update(bytes).digest('hex');
const confirmationComponents = (project: Project) => project.ui.components.filter(component => component.page === 'messageBox');
const geometryFields = ({ x, y, width, height }: UiComponent) => ({ x, y, width, height });

function withoutConfirmation(project: Project) {
  const { schemaVersion: _version, ui, ...other } = project;
  const { messageBox: _settings, ...pages } = ui.pages ?? {};
  const { [defaultConfirmationPageId]: _contract, ...pageInterfaces } = ui.pageInterfaces ?? {};
  return { ...other, ui: { ...ui, pages, pageInterfaces, components: ui.components.filter(component => component.page !== 'messageBox') } };
}

export function planAihongConfirmationTemplate(raw: Project & { uiDraft?: unknown }, bundled: Project): Project | undefined {
  assert.equal(raw.id, localProjectId, '不是指定的本机哀鸿模板，未修改。');
  assert.equal(bundled.id, bundledProjectId, '随附模板身份不符，未修改。');
  assert.equal(raw.uiDraft, undefined, '模板有界面恢复稿，未修改。');
  const current = confirmationComponents(raw), old = new Map(current.map(component => [component.id, component]));
  if (raw.ui.pages?.messageBox?.dialogMotion?.windowId === windowId && old.get(windowId)?.objectRoot) return;
  assert.ok(!raw.ui.instances?.some(instance => instance.pages?.messageBox || instance.hiddenComponentIds?.some(id => old.has(id))
    || instance.components.some(component => component.page === 'messageBox')), '另有独立确认框方案，需手动确认，未修改。');
  assert.deepEqual(current.map(component => component.id).sort(), [...oldPageIds].sort(), '旧确认框形态不符合已知模板，未修改。');
  for (const id of newPageIds) assert.ok(!raw.ui.components.some(component => component.id === id), `已存在同名对象 ${id}，未修改。`);
  assert.deepEqual(raw.ui.pages?.messageBox, { layout: 'custom', backgroundOpacity: 0 }, '旧确认框页面设置已修改，未覆盖。');
  const settings = bundled.ui.pages?.messageBox;
  assert.equal(settings?.dialogMotion?.windowId, windowId, '随附弹窗窗口与页面设置不匹配。');
  const oldSurface = old.get(surfaceId);
  assert.ok(oldSurface?.kind === 'image' && oldSurface.assetId === backdropAssetId && oldSurface.objectId === maskId
    && oldSurface.style?.imageFit === 'stretch' && !oldSurface.imageEffects, '原作确认框图源或裁剪已改变，不套用固定裁剪。');
  assert.deepEqual(geometryFields(old.get(maskId)!), { x: 0, y: 0, width: 1, height: 1 });
  for (const id of [maskId, captionRootId, yesRootId, noRootId]) {
    const root = old.get(id)!;
    assert.ok(root.objectRoot && !root.parentId && !root.layout && !root.transformInput && !root.repeat && root.layer === undefined, `旧对象 ${id} 有不同的结构或锚点，未覆盖。`);
  }
  assert.deepEqual(old.get(captionRootId)?.controller, { version: 1, routes: [{ kind: 'text', targetId: messageId, binding: 'confirmation' }] });
  for (const [targetId, ownerId, action] of [[yesId, yesRootId, 'confirmYes'], [noId, noRootId, 'confirmNo']] as const) {
    const button = old.get(targetId);
    assert.ok(button?.kind === 'button' && button.action === action && button.objectId === ownerId, `旧按钮 ${targetId} 的接线已修改，未覆盖。`);
  }
  const next = structuredClone(raw), references = new Map(confirmationComponents(bundled).map(component => [component.id, component]));
  const nextComponents = new Map(confirmationComponents(next).map(component => [component.id, component]));
  const window = references.get(windowId)!;
  assert.ok(window.objectRoot && window.controller && window.layout?.anchorX === .5 && window.layout.anchorY === .5);
  for (const id of newPageIds) {
    const added = references.get(id);
    assert.ok(added && !added.assetId);
    next.ui.components.push(structuredClone(added));
  }
  const mask = nextComponents.get(maskId)!;
  Object.assign(mask, { name: references.get(maskId)!.name, layer: references.get(maskId)!.layer });
  const oldWidth = next.width, oldHeight = next.height;
  const bounds = resolveUiLayout(current, { width: oldWidth, height: oldHeight });
  for (const id of [captionRootId, yesRootId, noRootId]) {
    const root = nextComponents.get(id)!, donor = references.get(id)!;
    Object.assign(root, { ...geometryFields(donor), name: donor.name, parentId: windowId });
  }
  delete nextComponents.get(captionRootId)!.controller;
  for (const id of [yesId, noId]) {
    delete nextComponents.get(id)!.action;
    delete nextComponents.get(id)!.nativeSlot;
  }
  const surface = nextComponents.get(surfaceId)!, sourceSurface = references.get(surfaceId)!;
  assert.ok(sourceSurface.objectId === headerId && sourceSurface.assetId === surface.assetId && sourceSurface.imageEffects);
  Object.assign(surface, { text: sourceSurface.text, objectId: sourceSurface.objectId, imageEffects: { ...sourceSurface.imageEffects } });
  assert.ok(next.ui.pages?.messageBox);
  next.ui.pages.messageBox = { layout: 'custom', dialogMotion: structuredClone(settings!.dialogMotion) };
  (next.ui.pageInterfaces ??= {})[defaultConfirmationPageId] ??= baseConfirmationInterface();
  requireProjectFormat(next, uiConfirmationProjectFormat);
  const after = resolveUiLayout(confirmationComponents(next), { width: oldWidth, height: oldHeight });
  for (const id of [captionRootId, yesRootId, noRootId]) {
    const beforeRect = bounds.get(id)!.bounds, afterRect = after.get(id)!.bounds;
    for (const key of ['x', 'y', 'width', 'height'] as const) assert.ok(Math.abs(beforeRect[key] - afterRect[key]) <= .51, `旧对象 ${id} 的布局坐标 ${key} 将变化，未覆盖。`);
  }
  const resolved = resolveUiControllerPage(next, confirmationComponents(next), defaultConfirmationPageId);
  assert.deepEqual(resolved.problems, [], '确认对话框联动无法解析，未修改。');
  assert.equal(uiControllerPageInputs(resolved.components.find(component => component.id === messageId))?.text?.parameterId, 'message');
  assert.deepEqual(withoutConfirmation(next), withoutConfirmation(raw), '非确认画面、素材或剧情身份将改变，未修改。');
  return next;
}

async function ordinaryBytes(file: string) {
  const info = await fs.lstat(file);
  assert.ok(info.isFile() && !info.isSymbolicLink() && !path.relative(file, await fs.realpath(file)), `拒绝读取链接或特殊文件：${file}`);
  return fs.readFile(file);
}

async function noRecovery(file: string) {
  await fs.lstat(file + '.autosave').then(() => assert.fail('模板有自动保存恢复稿，未修改。'), (error: NodeJS.ErrnoException) => {
    if (error.code !== 'ENOENT') throw error;
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [mode = '--plan', expected, ...extra] = process.argv.slice(2);
  const apply = mode === '--apply';
  assert.ok(!extra.length && (mode === '--plan' && !expected || apply && /^[a-f0-9]{64}$/.test(expected ?? '')), '用法：upgrade-aihong-confirmation-template.ts [--plan | --apply <预览 SHA-256>]');
  assert.ok(process.env.APPDATA && path.isAbsolute(process.env.APPDATA), '缺少本机 APPDATA。');
  const root = path.join(process.env.APPDATA, 'visual-novel-studio', 'templates', 'aihong');
  assert.ok(!path.relative(root, await fs.realpath(root)), '本机哀鸿模板目录已被重定向，未修改。');
  const file = path.join(root, PROJECT_FILENAME);
  await noRecovery(file);
  const original = await ordinaryBytes(file), before = digest(original);
  if (apply) assert.equal(before, expected, '模板在预览后已改变，未修改。');
  const raw = JSON.parse(original.toString('utf8')) as Project, initial = projectSchema.parse(raw);
  const bundled = projectSchema.parse(JSON.parse(await fs.readFile(new URL('../resources/templates/aihong/project.vns.json', import.meta.url), 'utf8')));
  const updated = planAihongConfirmationTemplate(raw, bundled);
  let after = before, backup: string | undefined, mediaReferences = 0;
  if (updated) {
    assert.ok(initial.assets.every(asset => !asset.externalPath && !asset.externalFiles), '模板包含外部素材，未修改。');
    const media = new Map<string, string>();
    for (const asset of initial.assets) for (const relative of assetFiles(asset)) {
      const source = assetSourcePath(root, asset, relative);
      if (!media.has(source)) media.set(source, digest(await ordinaryBytes(source)));
      mediaReferences++;
      if (asset.id === backdropAssetId && relative === asset.path) assert.equal(media.get(source), backdropDigest, '原确认框图片已变更，未修改。');
    }
    const serialized = JSON.stringify(updated, null, 2) + '\n', validated = projectSchema.parse(JSON.parse(serialized));
    const { compileProject } = await import('../src/runtime/compiler');
    const errors = (project: Project) => compileProject(project).diagnostics.filter(issue => issue.severity === 'error');
    assert.deepEqual(errors(validated), errors(initial), '新确认框引入编译错误，未修改。');
    assert.deepEqual(withoutConfirmation(validated), withoutConfirmation(initial), '从磁盘重读将改变剧情、素材或其他界面，未修改。');
    after = digest(serialized);
    if (apply) {
      assert.deepEqual(await ordinaryBytes(file), original, '模板在检查期间已改变，未修改。');
      await noRecovery(file);
      backup = `${file}.before-confirmation-layout-${before}.json`;
      try {
        const handle = await fs.open(backup, 'wx');
        try { await handle.writeFile(original); await handle.sync(); } finally { await handle.close(); }
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error;
      }
      assert.deepEqual(await ordinaryBytes(backup), original, '原字节备份不匹配，未修改。');
      assert.deepEqual(await ordinaryBytes(file), original, '模板在备份期间已改变，未修改。');
      await noRecovery(file);
      await atomicWrite(file, serialized, false);
      assert.equal(digest(await ordinaryBytes(file)), after);
      for (const [source, hash] of media) assert.equal(digest(await ordinaryBytes(source)), hash, source);
    } else assert.deepEqual(await ordinaryBytes(file), original, '模板在检查期间已改变，预览无效。');
  }
  console.log(JSON.stringify({ file, applied: apply && !!updated, changed: !!updated, before, after, backup, mediaReferences, otherContentUnchanged: true }, null, 2));
}
