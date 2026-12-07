import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, effectiveUiComponents, projectSchema } from '../src/core/model';
import { projectDraftSchema } from '../src/core/project-draft-schema';
import { gameRuntimeProjectFormat, pageAndBindingFormat, withAuthorWorkflowFormat } from '../src/core/project-format';
import { projectReferences, projectShape, rewriteReferences } from '../src/core/project-references';
import { mergeResourceShare, planResourceShare } from '../src/core/resource-share';
import { addUiObjectPageMedia, insertUiObject } from '../src/core/ui-objects';
import { addUiSystemPresenter } from '../src/core/ui-system-presenter-authoring';
import { projectUiObjectComponents } from '../src/core/ui-object-projection';
import { uiPropertyApplies } from '../src/core/ui-properties';
import { dialogueIndicatorDefinition, dialogueIndicatorForTarget, dialogueIndicatorSetting, uiPageMediaAssetProblems, uiPageMediaProblems } from '../src/core/ui-page-media';
import { validateProject } from '../src/core/validate';
import { compileProject } from '../src/runtime/compiler';
import { adopt, expectCandidate, install, packageSource, sayPage } from './helpers/extension-packages';

function fixture() {
  const project = createProject('页面媒体组件');
  project.assets = [
    { id: 'theme_music', name: '标题曲', kind: 'audio', path: 'assets/title.ogg' },
    { id: 'old_music', name: '旧曲', kind: 'audio', path: 'assets/old.ogg' },
    { id: 'cue_image', name: '继续', kind: 'image', path: 'assets/continue.png', width: 24, height: 12 },
    { id: 'old_image', name: '旧图标', kind: 'image', path: 'assets/old.png', width: 10, height: 10 },
  ];
  project.ui.components = [];
  project.ui.pages = { say: { layout: 'custom' } };
  const title = insertUiObject(project, 'ui:main', undefined, { name: '标题逻辑' });
  const words = insertUiObject(project, 'ui:say', 'text', { name: '台词', x: .1, y: .7, width: .8, height: .2 });
  const text = project.ui.components.find(component => component.objectId === words.id)!;
  const logic = insertUiObject(project, 'ui:say', undefined, { name: '对白逻辑' });
  logic.controller = { version: 1, routes: [{ kind: 'text', binding: 'dialogue', targetId: text.id }] };
  project.schemaVersion = 14;
  return { project, title, words, text, logic };
}

test('继续提示只有实际使用才升级格式，草稿和正式保存保留完整字段', () => {
  const { project, logic, text } = fixture();
  const old = structuredClone(project);
  assert.equal(pageAndBindingFormat(project), 14);
  const cue = addUiObjectPageMedia(project, 'ui:say', logic.id, 'indicator');
  Object.assign(cue.dialogueIndicator!, { targetId: text.id, assetId: 'cue_image', width: 28 });
  assert.equal(project.schemaVersion, 20);
  assert.equal(pageAndBindingFormat(project), 20);
  for (const schema of [projectSchema, projectDraftSchema]) {
    const saved = schema.parse(project);
    assert.deepEqual(saved.ui.components.find(component => component.id === cue.id)?.dialogueIndicator, cue.dialogueIndicator);
    assert.equal(schema.safeParse({ ...project, schemaVersion: 19 }).success, false);
    assert.equal(schema.parse(old).schemaVersion, old.schemaVersion);
  }
});

test('继续提示组件明确留空隐藏，不会回落作品级图片设置', () => {
  const { project, logic, text } = fixture();
  project.ui.continueIndicatorId = 'old_image'; project.ui.continueIndicatorWidth = 17;
  const before = structuredClone(project);
  assert.deepEqual(dialogueIndicatorSetting(project), { assetId: 'old_image', width: 17 });
  assert.deepEqual(project, before);
  const cue = addUiObjectPageMedia(project, 'ui:say', logic.id, 'indicator');
  cue.dialogueIndicator!.targetId = text.id;
  assert.equal(dialogueIndicatorSetting(project).assetId, undefined);
  cue.dialogueIndicator!.assetId = 'cue_image';
  assert.equal(dialogueIndicatorSetting(project, text.id).assetId, 'cue_image');
  assert.equal(dialogueIndicatorForTarget(project).assetId, undefined);
  assert.equal(dialogueIndicatorForTarget(project, text.id).assetId, 'cue_image');
  assert.equal(dialogueIndicatorSetting(project, 'unrelated').assetId, undefined);
  logic.controller!.routes = [];
  assert.equal(dialogueIndicatorSetting(project).assetId, undefined);
  project.ui.components = project.ui.components.filter(component => component.id !== cue.id);
  assert.equal(dialogueIndicatorSetting(project).assetId, 'old_image');
});

test('继续提示是对象成员，不能配置无效面板外观或添加两份', () => {
  const { project, logic, text } = fixture();
  const cue = addUiObjectPageMedia(project, 'ui:say', logic.id, 'indicator');
  cue.dialogueIndicator!.targetId = text.id;
  const before = structuredClone(project);
  assert.throws(() => addUiObjectPageMedia(project, 'ui:say', logic.id, 'indicator'), /已有/);
  assert.throws(() => insertUiObject(project, 'ui:main', undefined, { dialogueIndicator: cue.dialogueIndicator }), /先创建空对象/);
  assert.deepEqual(project, before);
  for (const media of [cue]) {
    assert.equal(uiPropertyApplies(media, 'background'), false);
    assert.equal(uiPropertyApplies(media, 'visible'), media === cue);
    assert.equal(uiPropertyApplies(media, 'active'), true);
    assert.equal(uiPropertyApplies(media, 'enabled'), false);
    const projected = projectUiObjectComponents(project.ui.components).find(component => component.id === media.id)!;
    assert.equal(projected.width, 0); assert.equal(projected.height, 0);
  }
  assert.deepEqual(uiPageMediaProblems(project.ui.components), []);
  project.ui.components.push({ ...cue, id: 'duplicate_indicator' });
  assert.ok(uiPageMediaProblems(project.ui.components).some(problem => /只能有一个/.test(problem.message)));
});

test('附件形态、同页目标及素材类型有明确诊断，不会静默指向错误控件', () => {
  const { project, title, logic } = fixture();
  const cue = addUiObjectPageMedia(project, 'ui:say', logic.id, 'indicator');
  cue.dialogueIndicator!.targetId = title.id;
  cue.dialogueIndicator!.assetId = 'theme_music';
  assert.ok(uiPageMediaProblems(project.ui.components).some(problem => /同页对象上的文字/.test(problem.message)));
  assert.ok(validateProject(project).some(problem => problem.severity === 'error' && /素材/.test(problem.message)));
  delete cue.objectId;
  assert.equal(projectSchema.safeParse(project).success, false);
  assert.equal(projectDraftSchema.safeParse(project).success, false);
});

test('继承方案禁止另一份冲突媒体，覆盖原组件仍保持一个来源', () => {
  const { project, logic } = fixture();
  project.ui.instances = [{ id: 'derived', name: '另一方案', components: [] }];
  project.ui.activeInstanceId = 'derived';
  const cue = addUiObjectPageMedia(project, 'ui:say', logic.id, 'indicator');
  project.ui.activeInstanceId = undefined;
  const before = structuredClone(project);
  assert.throws(() => addUiObjectPageMedia(project, 'ui:say', logic.id, 'indicator'), /另一方案/);
  assert.deepEqual(project, before);
  project.ui.activeInstanceId = 'derived';
  assert.equal(effectiveUiComponents(project.ui).find(component => component.dialogueIndicator)?.id, cue.id);
});

test('复制和扩展采用重映射媒体及目标，项目引用表不遗漏组件内部身份', () => {
  const { project, logic, text } = fixture();
  const cue = addUiObjectPageMedia(project, 'ui:say', logic.id, 'indicator');
  cue.dialogueIndicator = { version: 1, assetId: 'cue_image', targetId: text.id, width: 30 };
  const references = projectReferences(project);
  assert.ok(references.some(reference => reference.kind === 'component' && reference.id === text.id && reference.path.includes('dialogueIndicator')));
  assert.ok(references.some(reference => reference.kind === 'asset' && reference.id === 'cue_image' && reference.path.includes('dialogueIndicator')));
  const renamed = rewriteReferences(structuredClone(project), projectShape, reference => reference.id === text.id ? 'remapped_text' : reference.id === 'cue_image' ? 'remapped_cue' : undefined);
  assert.deepEqual(renamed.ui.components.find(component => component.id === cue.id)?.dialogueIndicator, { version: 1, assetId: 'remapped_cue', targetId: 'remapped_text', width: 30 });
  project.ui.components = project.ui.components.filter(component => component.page === 'say');
  const source = packageSource('test.page.media', '1.0.0', project, [sayPage()]);
  const installed = expectCandidate(install(createProject('接收方'), source));
  const applied = adopt(installed, source.manifest.id, 'say_page');
  const members = effectiveUiComponents(applied.ui), imported = members.find(component => component.dialogueIndicator)!;
  assert.notEqual(imported.dialogueIndicator!.targetId, text.id);
  assert.ok(members.some(component => component.id === imported.dialogueIndicator!.targetId && component.objectId));
  assert.equal(dialogueIndicatorSetting(applied).assetId, imported.dialogueIndicator!.assetId);
  assert.deepEqual(uiPageMediaProblems(members), []);
});

test('编译使用组件媒体并排除虚假面板，未接线及留空均不回落旧图标', () => {
  const { project, logic, text } = fixture();
  project.ui.continueIndicatorId = 'old_image';
  const cue = addUiObjectPageMedia(project, 'ui:say', logic.id, 'indicator');
  cue.dialogueIndicator = { version: 1, targetId: text.id, assetId: 'cue_image', width: 30 };
  const compiled = compileProject(project);
  assert.deepEqual(compiled.diagnostics.filter(problem => problem.severity === 'error'), []);
  assert.doesNotMatch(compiled.files['game/options.rpy'], /vn_main_menu_music/);
  assert.doesNotMatch(compiled.files['game/story.rpy'], /ctc=Transform/);
  assert.match(compiled.files['game/screens.rpy'], /vn_ui_bound_display\("[^"]+", what\) id "what" vn_line_style True vn_component_ctc \(Transform\("assets\/continue\.png", xysize=\(30, 15\), fit="contain"\) if vn_ui_component_visual\("[^"]+"\) and vn_ui_route_text\("[^"]+"\) == "dialogue" else None\)/);
  assert.doesNotMatch(compiled.files['game/screens.rpy'], /vn_dialogue_text what id "what"[^\n]+vn_component_ctc/);
  assert.doesNotMatch(compiled.files['game/screens.rpy'], new RegExp('screen vn_components_say_component_' + cue.id));
  cue.dialogueIndicator!.assetId = undefined;
  assert.doesNotMatch(compileProject(project).files['game/story.rpy'], /ctc=Transform/);
  assert.doesNotMatch(compileProject(project).files['game/screens.rpy'], /vn_component_ctc \(?Transform/);
  cue.dialogueIndicator!.assetId = 'cue_image';
  project.ui.disabledPages = ['say'];
  const disabled = compileProject(project);
  assert.doesNotMatch(disabled.files['game/story.rpy'], /ctc=Transform/);
  assert.doesNotMatch(disabled.files['game/screens.rpy'], /vn_component_ctc \(?Transform/);
});

function parameterIndicatorFixture() {
  const { project, logic, text } = fixture();
  project.parameterSets = [{ id: 'dialogue_assets', name: '对白素材', kind: 'story' }];
  project.variables.push({ id: 'continue_picture', name: '句末图标', type: 'asset', initial: 'cue_image', parameterSetId: 'dialogue_assets', persistent: false });
  project.ui.continueIndicatorId = 'old_image';
  const cue = addUiObjectPageMedia(project, 'ui:say', logic.id, 'indicator');
  cue.dialogueIndicator = { version: 1, targetId: text.id, parameterId: 'continue_picture', width: 30 };
  return { project: withAuthorWorkflowFormat(project), cue, text };
}

test('对白继续图标读取普通图片参数的当前值，空值及无效来源隐藏并保留明确诊断', () => {
  const { project, text, cue } = parameterIndicatorFixture();
  assert.equal(project.schemaVersion, gameRuntimeProjectFormat);
  assert.equal(pageAndBindingFormat(project), gameRuntimeProjectFormat);
  assert.equal(projectSchema.safeParse({ ...project, schemaVersion: gameRuntimeProjectFormat - 1 }).success, false);
  assert.deepEqual(projectDraftSchema.parse(project).ui.components.find(component => component.id === cue.id)?.dialogueIndicator, cue.dialogueIndicator);
  assert.deepEqual(dialogueIndicatorDefinition(project, text.id), cue.dialogueIndicator);
  assert.equal(dialogueIndicatorSetting(project, text.id).assetId, 'cue_image');
  const currentAsset = (value: string) => dialogueIndicatorForTarget(project, text.id, undefined, 'ui:say', { continue_picture: value }).assetId;
  assert.equal(currentAsset('old_image'), 'old_image');
  assert.equal(currentAsset(''), undefined);
  assert.equal(currentAsset('theme_music'), undefined);
  assert.equal(currentAsset('missing_image'), undefined);

  cue.dialogueIndicator!.assetId = 'old_image';
  assert.equal(projectDraftSchema.safeParse(project).success, false);
  delete cue.dialogueIndicator!.assetId;
  project.variables[0].assetKind = 'audio';
  assert.equal(dialogueIndicatorSetting(project, text.id).assetId, undefined);
  assert.match(uiPageMediaAssetProblems(project).find(problem => problem.ui.componentId === cue.id)!.message, /必须是图片参数/);
  project.variables = [];
  assert.match(uiPageMediaAssetProblems(project).find(problem => problem.ui.componentId === cue.id)!.message, /图片参数已不存在/);
});

test('对白图标参数随界面分享其必要依赖，导入同时重映射参数、目标和图片', () => {
  const { project, text } = parameterIndicatorFixture();
  const paramRef = projectReferences(project).find(reference => reference.kind === 'variable' && reference.id === 'continue_picture' && reference.path.includes('dialogueIndicator'));
  assert.equal(paramRef?.role, 'use');
  assert.ok(!paramRef?.writes);
  const plan = planResourceShare(project, ['ui-page:ui:say']);
  assert.deepEqual(plan.problems, []);
  assert.ok(plan.data);
  assert.deepEqual(plan.data.body.variables?.map(parameter => parameter.id), ['continue_picture']);
  assert.ok(plan.data.body.assets?.some(asset => asset.id === 'cue_image'));
  const target = createProject('接收方');
  target.variables.push({ id: 'continue_picture', name: '旧参数', type: 'number', initial: 0, persistent: false });
  target.assets.push({ id: 'cue_image', name: '右侧已用图片', kind: 'image', path: 'assets/existing.png' });
  const merged = mergeResourceShare(target, plan.data, { replaceSystemPages: true }).project;
  const imported = merged.ui.components.find(component => component.dialogueIndicator)?.dialogueIndicator;
  assert.ok(imported?.parameterId);
  assert.notEqual(imported.parameterId, 'continue_picture');
  assert.notEqual(imported.targetId, text.id);
  const variable = merged.variables.find(parameter => parameter.id === imported.parameterId);
  assert.ok(variable);
  assert.notEqual(variable.initial, 'cue_image');
  assert.equal(dialogueIndicatorForTarget(merged, imported.targetId).assetId, variable.initial);
});

test('生成对白继续提示保留参数引用，Ren’Py 在当前交互读取图片', () => {
  const { project } = parameterIndicatorFixture();
  const compiled = compileProject(project);
  assert.deepEqual(compiled.diagnostics.filter(problem => problem.severity === 'error'), []);
  assert.match(compiled.files['game/screens.rpy'], /vn_component_ctc \(vn_ui_dialogue_indicator\("continue_picture", 30\) if vn_ui_component_visual/);
  assert.match(compiled.files['game/00-vn-ui.rpy'], /value = vn_parameter_get\(parameter_id\)/);
});

test('自定义页按同页页面 ID 解析继续提示，普通页面也可编辑但不取得剧情会话', () => {
  const project = createProject('自定义对白媒体');
  const pageId = 'custom_say_media';
  project.ui.customPages.push({ id: pageId, name: '自定义对白', components: [], modal: true });
  const host = insertUiObject(project, pageId, undefined, { name: '对白宿主', x: 0, y: 0, width: 1, height: 1 });
  const wordsRoot = insertUiObject(project, pageId, 'text', { name: '对白文字', x: .1, y: .7, width: .8, height: .2 });
  const words = project.ui.customPages.find(page => page.id === pageId)!.components.find(component => component.objectId === wordsRoot.id)!;
  host.controller = { version: 1, routes: [{ kind: 'text', binding: 'dialogue', targetId: words.id }] };
  addUiSystemPresenter(project, pageId, host.id, 'say', false);
  const media = addUiObjectPageMedia(project, pageId, host.id, 'indicator');
  media.dialogueIndicator = { version: 1, targetId: words.id, assetId: 'cue_image', width: 24 };
  project.assets.push({ id: 'cue_image', name: '提示', kind: 'image', path: 'cue.png', width: 24, height: 12 });
  assert.equal(dialogueIndicatorSetting(project, words.id, undefined, pageId).assetId, 'cue_image');
  assert.equal(dialogueIndicatorForTarget(project, words.id, undefined, pageId).assetId, 'cue_image');
  assert.deepEqual(uiPageMediaProblems(project.ui.customPages[0]!.components), []);
  assert.equal(projectSchema.safeParse(project).success, true);

  const ordinary = 'custom_plain_media';
  project.ui.customPages.push({ id: ordinary, name: '普通页', components: [], modal: true });
  const ordinaryRoot = insertUiObject(project, ordinary);
  const ordinaryMedia = addUiObjectPageMedia(project, ordinary, ordinaryRoot.id, 'indicator');
  assert.equal(ordinaryMedia.dialogueIndicator?.version, 1);
  assert.deepEqual(uiPageMediaProblems(project.ui.customPages.find(page => page.id === ordinary)!.components), []);
});
