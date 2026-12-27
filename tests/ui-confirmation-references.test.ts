import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintNodeDefaults, createBlueprintGraph, synchronizeBlueprintNodeValuePins, synchronizeBlueprintSignatures } from '../src/core/blueprint';
import { captureBlueprintFragment, parseBlueprintFragment, serializeBlueprintFragment } from '../src/core/blueprint-clipboard';
import { blueprintFragmentWarnings } from '../src/core/blueprint-clipboard-references';
import { buildExtension, type ExtensionMetadata } from '../src/core/extension-authoring';
import { packageContents, placePackage, selfContainedPage } from '../src/core/extension-package';
import { createConfirmationPage, removeCustomUiPage } from '../src/core/game-flow';
import { createAuthoringProject, createProject, projectSchema, type Project, type UiComponent, type UiPageParameter } from '../src/core/model';
import { projectIdentities, projectReferences, projectShape, referenceContext, rewriteReferences } from '../src/core/project-references';
import { captureUiSelection, pasteUiSelection } from '../src/core/ui-component-clipboard';
import { dataDialogActions, defaultConfirmationPageId } from '../src/core/ui-confirmation';
import { systemConfirmationProblems } from '../src/core/ui-confirmation-validation';
import { addUiObjectComponent, insertUiObject, uiObjectRemovalProblem } from '../src/core/ui-objects';
import { uiPageInterface } from '../src/core/ui-page-interface';
import { uiPageUsages } from '../src/core/ui-page-usages';
import { createUiPrefab, instantiateUiPrefab } from '../src/core/ui-prefab';
import { adopt, expectCandidate, install, restore, sha256 } from './helpers/extension-packages';

const input = (id: string, dataType: UiPageParameter['dataType']): UiPageParameter => ({ id, name: id, direction: 'input', dataType, required: false });
const metadata: ExtensionMetadata = { id: 'sample.confirmations', name: '确认示例', version: '1.0.0', author: '作者', license: '允许使用' };

function addLauncher(project: Project, confirmBeforeClick: NonNullable<UiComponent['confirmBeforeClick']>) {
  const root = insertUiObject(project, 'ui:main', undefined, { name: '确认入口' });
  return addUiObjectComponent(project, 'ui:main', root.id, 'button', { action: 'start', confirmBeforeClick });
}

function sample() {
  const project = createProject('确认引用'), { page, windowRootId } = createConfirmationPage(project, '购买确认');
  const definition = project.ui.pageInterfaces![page.id];
  definition.inputs.push(input('icon', 'asset'), input('target', 'component'), input('copy', 'string'), input('geometry', 'uiTransform'), input('destination', 'ui'));
  definition.outputs.push({ ...input('chosen', 'component'), direction: 'output', defaultValue: windowRootId });
  page.dialogMotion = { preset: 'scale', duration: .2, windowId: windowRootId };
  page.components.find(component => component.id === windowRootId)!.transformInput = { pageId: page.id, parameterId: 'geometry' };
  project.assets.push({ id: 'cover', name: '确认图标', kind: 'image', path: 'assets/cover.png' });
  const launcher = addLauncher(project, { pageId: page.id, inputs: {
    icon: 'cover', target: windowRootId, copy: 'cover', geometry: { x: .17, rotation: 24 }, destination: 'load',
  } });
  project.ui.pages = { main: { layout: 'custom' } };
  project.ui.confirmation = { routes: { loadSave: { enabled: false, pageId: page.id, message: 'cover' } } };
  const graph = createBlueprintGraph('function', '确认调用'), node = blueprintNodeDefaults('confirmMessage');
  node.properties = { pageId: page.id, message: 'cover', arg_icon: 'cover', arg_target: windowRootId, arg_copy: 'cover', arg_geometry: { x: .2 }, arg_destination: 'load' };
  project.blueprints.push(graph); graph.nodes.push(node);
  synchronizeBlueprintSignatures(project);
  return { project, page, windowRootId, definition, launcher, graph, node };
}

test('确认框引用按目标接口类型改写，并保留同名文案、系统菜单别名和数字字典', () => {
  const { project, page, graph, node, windowRootId, launcher } = sample();
  node.pins.find(pin => pin.id === 'arg_copy')!.dataType = 'asset';
  node.pins.find(pin => pin.id === 'arg_copy')!.defaultValue = 'cover';
  node.pins = node.pins.filter(pin => pin.id !== 'arg_icon');
  const refs = projectReferences(project).filter(found => found.role === 'use');
  assert.equal(refs.filter(found => found.kind === 'asset' && found.id === 'cover').length, 2);
  assert.equal(refs.some(found => found.kind === 'customPage' && found.id === 'load'), false);
  assert.ok(refs.some(found => found.kind === 'customPage' && found.path.join('.') === 'ui.confirmation.routes.loadSave.pageId'));
  assert.ok(refs.some(found => found.kind === 'component' && found.path.at(-2) === 'dialogMotion' && found.id === windowRootId));
  const context = referenceContext(projectIdentities(project), project.variables, project);
  const rewritten = rewriteReferences(project, projectShape, found => ['asset', 'customPage', 'component'].includes(found.kind) ? `new_${found.id}` : undefined, context);
  const button = rewritten.ui.components.find(component => component.id === `new_${launcher.id}`)!;
  assert.equal(button.objectId, `new_${launcher.objectId}`);
  assert.deepEqual(button.confirmBeforeClick, { pageId: `new_${page.id}`, inputs: { icon: 'new_cover', target: `new_${windowRootId}`, copy: 'cover', geometry: { x: .17, rotation: 24 }, destination: 'load' } });
  assert.equal(rewritten.ui.confirmation?.routes?.loadSave?.message, 'cover');
  assert.equal(rewritten.ui.confirmation?.routes?.loadSave?.pageId, `new_${page.id}`);
  const call = rewritten.blueprints.find(item => item.id === graph.id)!.nodes.find(item => item.id === node.id)!;
  assert.equal(call.properties.arg_icon, 'new_cover');
  assert.equal(call.properties.arg_copy, 'cover');
  assert.equal(call.pins.find(pin => pin.id === 'arg_copy')?.defaultValue, 'cover');
  assert.equal(call.pins.find(pin => pin.id === 'out_chosen')?.defaultValue, `new_${windowRootId}`);
  assert.equal(rewritten.ui.customPages[0].components.find(component => component.id === `new_${windowRootId}`)?.transformInput?.pageId, `new_${page.id}`);
});

test('读档确认未配置时保留原生用法，有配置但未写开关时计为启用', () => {
  const project = createProject(), { page } = createConfirmationPage(project, '读取确认');
  const usage = (pageId: string) => uiPageUsages(project, pageId).find(use => use.key === 'system:confirmation:loadSave');
  const native = usage(defaultConfirmationPageId);
  assert.ok(native?.system);
  assert.equal(native.inactive, false);
  assert.match(native.label, /沿用系统：标题直接读档，游戏中询问/);

  project.ui.confirmation = { routes: { loadSave: { message: '读取存档吗？' } } };
  assert.equal(usage(defaultConfirmationPageId)?.label, '系统确认 · 读取存档');
  project.ui.confirmation = { routes: { loadSave: { pageId: page.id } } };
  const configured = usage(page.id);
  assert.ok(configured?.system);
  assert.equal(configured.inactive, false);
  assert.equal(usage(defaultConfirmationPageId), undefined);
});

test('关闭的系统确认路由仍保护其目标页，清除引用后可删除', () => {
  const project = createProject(), { page } = createConfirmationPage(project, '读取确认');
  project.ui.confirmation = { routes: { loadSave: { enabled: false, pageId: page.id } } };
  assert.ok(uiPageUsages(project, page.id).some(use => use.key === 'system:confirmation:loadSave' && use.inactive));
  const before = structuredClone(project);
  assert.throws(() => removeCustomUiPage(project, page.id), /系统确认「读取存档」仍引用此页面/);
  assert.deepEqual(project, before);
  delete project.ui.confirmation;
  removeCustomUiPage(project, page.id);
  assert.equal(project.ui.customPages.length, 0);
});

test('停用的按钮仍保护二次确认的目标页，解除二次确认后可删除', () => {
  const project = createProject(), { page } = createConfirmationPage(project, '按钮确认');
  const launcher = addLauncher(project, { pageId: page.id });
  launcher.active = false;
  assert.ok(uiPageUsages(project, page.id).some(use => use.key === `base:${launcher.id}:confirm` && use.inactive));
  const before = structuredClone(project);
  assert.throws(() => removeCustomUiPage(project, page.id), /按钮的执行前二次确认仍引用此页面/);
  assert.deepEqual(project, before);
  delete launcher.confirmBeforeClick;
  removeCustomUiPage(project, page.id);
  assert.equal(project.ui.customPages.length, 0);
});

test('未连线的蓝图确认框节点仍保护目标页，移除节点后可删除', () => {
  const project = createProject(), { page } = createConfirmationPage(project, '蓝图确认');
  const graph = createBlueprintGraph('function', '确认调用'), node = blueprintNodeDefaults('confirmMessage');
  node.properties.pageId = page.id;
  project.blueprints.push(graph);
  graph.nodes.push(node);
  synchronizeBlueprintNodeValuePins(project, graph, node);
  assert.ok(uiPageUsages(project, page.id).some(use => use.graphId === graph.id && use.nodeId === node.id && use.reference));
  const before = structuredClone(project);
  assert.throws(() => removeCustomUiPage(project, page.id), /蓝图「确认调用」的确认框节点仍引用此页面/);
  assert.deepEqual(project, before);
  graph.nodes = graph.nodes.filter(item => item !== node);
  removeCustomUiPage(project, page.id);
  assert.equal(project.ui.customPages.length, 0);
});

test('损坏的关闭确认路由只给警告，已启用的路由给错误', () => {
  const project = createProject(), pageId = 'missing_confirmation';
  project.ui.confirmation = { routes: { loadSave: { enabled: false, pageId }, quit: { enabled: true, pageId } } };
  assert.deepEqual(systemConfirmationProblems(project).map(issue => [issue.severity, issue.message.split('：')[0]]), [
    ['error', '系统确认「退出游戏」'], ['warning', '系统确认「读取存档」（已关闭）'],
  ]);
});

test('蓝图片段能分享变换值；跨作品核对确认页、动态参数和实际资源，不携带页面定义', () => {
  const { project, graph, node, page } = sample(), target = createProject('另一作品'), targetGraph = createBlueprintGraph('function', '接收');
  target.blueprints.push(targetGraph);
  const fragment = parseBlueprintFragment(serializeBlueprintFragment(captureBlueprintFragment(project, graph, [node.id])));
  assert.equal(fragment.version, 4);
  assert.deepEqual(fragment.nodes[0].properties.arg_geometry, { x: .2 });
  assert.equal(fragment.referenceNames?.[node.id + ':pin_arg_icon'], '确认图标');
  assert.equal(fragment.referenceNames?.[node.id + ':pin_arg_copy'], undefined);
  assert.doesNotMatch(JSON.stringify(fragment), /assets\/cover.png|全屏遮罩/);
  assert.match(blueprintFragmentWarnings(target, targetGraph, fragment).join('\n'), /页面.*购买确认.*不存在[\s\S]*页面、素材和接口不会随蓝图片段复制/);
  target.ui.customPages.push(structuredClone(page));
  target.ui.pageInterfaces = { [page.id]: { version: 1, inputs: [input('icon', 'string')], outputs: [] } };
  assert.match(blueprintFragmentWarnings(target, targetGraph, fragment).join('\n'), /参数「icon」不存在或类型不同/);
});

test('分享外部入口会闭包携带自定义确认页，并重映射其控件、素材、窗口及类型化调用值', () => {
  const { project, page, graph, node, windowRootId, launcher } = sample();
  const selection = { pages: ['main' as const], blueprints: [graph.id] };
  const built = buildExtension(project, selection, metadata, { 'assets/cover.png': sha256('图标') });
  assert.deepEqual(built.problems, []);
  const serialized = JSON.stringify(built.project), source = { manifest: { ...built.manifest!, project: sha256(serialized) }, project: projectSchema.parse(JSON.parse(serialized)) };
  const contents = packageContents(source);
  assert.deepEqual(contents.problems, []);
  assert.equal(contents.resources.filter(resource => resource.kind === 'gamePage').length, 1);
  assert.equal(source.project.ui.confirmation, undefined);
  const idFor = (key: string) => 'placed_' + key.replaceAll('/', '_'), placed = placePackage(source, contents, { idFor, variables: new Map() });
  const placedPage = placed.find(resource => resource.kind === 'gamePage'), main = placed.find(resource => resource.kind === 'page'), module = placed.find(resource => resource.kind === 'blueprint');
  assert.ok(placedPage?.kind === 'gamePage' && main?.kind === 'page' && module?.kind === 'blueprint');
  const window = idFor(`${page.id}/control/${windowRootId}`);
  assert.equal(placedPage.baseline.page.dialogMotion?.windowId, window);
  assert.equal(placedPage.baseline.page.components.find(component => component.id === window)?.transformInput?.pageId, idFor(page.id));
  assert.deepEqual(placedPage.baseline.pageInterface?.confirmationAdapter, { version: 1, messageInputId: 'message' });
  assert.deepEqual(placedPage.baseline.pageInterface?.outputs.map(port => [port.id, port.defaultValue]), [['chosen', window]]);
  const placedButton = main.baseline.components.find(component => component.id === idFor(`page_main/control/${launcher.id}`))!;
  assert.equal(placedButton.objectId, idFor(`page_main/control/${launcher.objectId}`));
  assert.deepEqual(placedButton.confirmBeforeClick, { pageId: idFor(page.id), inputs: { icon: idFor('cover'), target: window, copy: 'cover', geometry: { x: .17, rotation: 24 }, destination: 'load' } });
  const call = module.baseline.nodes.find(item => item.id === idFor(`${graph.id}/node/${node.id}`))!;
  assert.equal(call.properties.arg_icon, idFor('cover'));
  assert.equal(call.properties.arg_target, window);
  assert.equal(call.pins.find(pin => pin.id === 'out_chosen')?.defaultValue, window);
});

test('整页扩展携带预制体实例还原记录的确认页和图标，不把提示文字的接口键当成外部资源', () => {
  const project = createProject('预制体还原确认'), { page } = createConfirmationPage(project, '购买确认');
  project.ui.pageInterfaces![page.id].inputs.push(input('icon', 'asset'));
  project.assets.push({ id: 'snapshot_icon', name: '旧确认图标', kind: 'image', path: 'assets/snapshot.png' });
  const launcher = addLauncher(project, {
    pageId: page.id, inputs: { message: '保留原来的确认？', icon: 'snapshot_icon' },
  });
  project.ui.pages = { main: { layout: 'custom' } };
  const prefab = createUiPrefab(project, 'ui:main', [launcher.id], '确认按钮');
  const rootId = instantiateUiPrefab(project, prefab.id, 'ui:main', {});
  const instance = project.ui.prefabInstances!.find(item => item.rootId === rootId)!;
  const template = prefab.components.find(item => item.kind === 'button')!;
  const placedButton = project.ui.components.find(item => item.id === instance.ids[template.id])!;
  assert.equal(placedButton.objectId, rootId);
  launcher.confirmBeforeClick = { inputs: { message: '使用默认确认？' } };
  placedButton.confirmBeforeClick = structuredClone(launcher.confirmBeforeClick);
  template.confirmBeforeClick = structuredClone(launcher.confirmBeforeClick);
  prefab.revision++;

  const built = buildExtension(project, { pages: ['main'], blueprints: [] }, metadata, { 'assets/snapshot.png': sha256('旧图标') });
  assert.deepEqual(built.problems, []);
  const source = { manifest: { ...built.manifest!, project: sha256(JSON.stringify(built.project)) }, project: built.project! };
  const contents = packageContents(source);
  assert.deepEqual(contents.problems, []);
  const ids = new Map<string, string>();
  const idFor = (key: string) => { if (!ids.has(key)) ids.set(key, `imported_${ids.size}`); return ids.get(key)!; };
  const placed = placePackage(source, contents, { idFor, variables: new Map() });
  assert.ok(placed.some(resource => resource.kind === 'gamePage' && resource.projectId === idFor(page.id)));
  assert.ok(placed.some(resource => resource.kind === 'asset' && resource.projectId === idFor('snapshot_icon')));
  const main = placed.find(resource => resource.kind === 'page' && resource.slot === 'main');
  assert.ok(main?.kind === 'page');
  const imported = main.baseline.prefabInstances![0];
  assert.equal(imported.rootId, idFor(`page_main/control/${rootId}`));
  const savedButton = imported.baseline.components.find(item => item.kind === 'button')!;
  assert.equal(savedButton.objectId, imported.baseline.rootId);
  assert.deepEqual(main.baseline.components.find(item => item.id === imported.ids[savedButton.id])?.confirmBeforeClick, launcher.confirmBeforeClick);
  assert.deepEqual(savedButton.confirmBeforeClick, {
    pageId: idFor(page.id), inputs: { message: '保留原来的确认？', icon: idFor('snapshot_icon') },
  });
});

test('旧式默认确认节点可单独分享；同工程跨页粘贴保留属性、结果和整卡关联保护', () => {
  const { project, graph, node, page, windowRootId } = sample();
  node.properties = { message: '继续？' };
  synchronizeBlueprintNodeValuePins(project, graph, node);
  node.pins = node.pins.filter(pin => pin.id !== 'out_confirmed');
  const built = buildExtension(project, { pages: [], blueprints: [graph.id] }, metadata, {});
  assert.deepEqual(built.problems, []);
  assert.equal(built.project?.ui.customPages.length, 0);
  const clip = captureUiSelection(project, page.id, [windowRootId]);
  const before = structuredClone(project);
  assert.throws(() => pasteUiSelection(project, clip, 'ui:main'), /属性来源依赖原页面/);
  assert.deepEqual(project, before);
  for (const component of page.components) delete component.propertyControls;
  const withoutTextSource = captureUiSelection(project, page.id, [windowRootId]);
  assert.ok(withoutTextSource.events.some(event => event.nodes.some(node => node.type === 'finishDataDialog')));
  const beforeResultPaste = structuredClone(project);
  assert.throws(() => pasteUiSelection(project, withoutTextSource, 'ui:main'), /提交结果必须属于当前弹窗页面/);
  assert.deepEqual(project, beforeResultPaste);
  withoutTextSource.events = [];
  const beforeTransformPaste = structuredClone(project);
  assert.throws(() => pasteUiSelection(project, withoutTextSource, 'ui:main'), /位置与大小的整卡关联/);
  assert.deepEqual(project, beforeTransformPaste);
  assert.match(uiObjectRemovalProblem(project, windowRootId) ?? '', /仍引用/);
});

test('新工程的系统确认页分享时保留组件来源、可编辑接口和结果动作，不填充旧固定输出或外观', () => {
  const project = createAuthoringProject('原生确认');
  project.ui.background = '#765432';
  const content = selfContainedPage(project, undefined, 'messageBox');
  assert.equal(content.settings.background, undefined);
  assert.equal(content.settings.dialogMotion, undefined);
  assert.ok(content.components.some(component => component.name === '弹窗窗口' && component.objectRoot && !component.controller));
  assert.ok(content.components.some(component => component.propertyControls?.text?.stack?.base.kind === 'pageInput'
    && component.propertyControls.text.stack.base.parameterId === 'message'));
  assert.deepEqual(content.pageInterface?.inputs.map(port => port.id), ['message']);
  assert.deepEqual(content.pageInterface?.outputs, []);
  assert.deepEqual(content.pageInterface?.confirmationAdapter, { version: 1, messageInputId: 'message' });
  assert.deepEqual(content.pageInterface?.dialogActions?.map(action => [action.id, action.role]), [['confirm', 'accept'], ['cancel', 'cancel']]);
  const built = buildExtension(project, { pages: ['messageBox'], blueprints: [] }, metadata, {});
  assert.deepEqual(built.problems, []);
});

test('恢复扩展确认页移除未用端口，有保留调用时保持可编辑映射，无保留调用时恢复旧基础契约', () => {
  const project = createAuthoringProject();
  project.ui.pageInterfaces!['ui:messageBox'].inputs.push(input('title', 'string'), input('unused', 'string'));
  const built = buildExtension(project, { pages: ['messageBox'], blueprints: [] }, metadata, {});
  assert.deepEqual(built.problems, []);
  const serialized = JSON.stringify(built.project), source = { manifest: { ...built.manifest!, project: sha256(serialized) }, project: projectSchema.parse(JSON.parse(serialized)) };
  const before = expectCandidate(install(createProject(), source));
  const pageId = 'page_messagebox', adopted = adopt(before, source.manifest.id, pageId);
  const legacyRestored = restore(adopted, source.manifest.id, pageId);
  assert.equal(legacyRestored.ui.pageInterfaces, undefined);
  assert.deepEqual(uiPageInterface(legacyRestored, 'ui:messageBox')?.inputs.map(port => port.id), ['message']);
  assert.deepEqual(uiPageInterface(legacyRestored, 'ui:messageBox')?.outputs.map(port => port.id), ['confirmed']);
  addLauncher(adopted, { inputs: { title: '检查' } });
  const restored = restore(adopted, source.manifest.id, pageId);
  assert.deepEqual(uiPageInterface(restored, 'ui:messageBox')?.inputs.map(port => port.id), ['message', 'title']);
  assert.deepEqual(uiPageInterface(restored, 'ui:messageBox')?.outputs, []);
  assert.deepEqual(uiPageInterface(restored, 'ui:messageBox')?.confirmationAdapter, { version: 1, messageInputId: 'message' });
  assert.deepEqual(dataDialogActions(restored, 'ui:messageBox').map(action => [action.id, action.role]), [['confirm', 'accept'], ['cancel', 'cancel']]);
});
