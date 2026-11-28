import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, effectiveUiComponents, projectSchema } from '../src/core/model';
import { projectDraftSchema } from '../src/core/project-draft-schema';
import { pageAndBindingFormat } from '../src/core/project-format';
import { projectReferences, projectShape, rewriteReferences } from '../src/core/project-references';
import { addUiObjectPageMedia, insertUiObject } from '../src/core/ui-objects';
import { projectUiObjectComponents } from '../src/core/ui-object-projection';
import { uiPropertyApplies } from '../src/core/ui-properties';
import { adoptLegacyUiPageMedia } from '../src/core/ui-page-media-authoring';
import { dialogueIndicatorForTarget, dialogueIndicatorSetting, pageAudioSetting, uiPageMediaProblems } from '../src/core/ui-page-media';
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

test('页面媒体只有实际使用才升级格式，草稿和正式保存保留完整字段', () => {
  const { project, title } = fixture();
  const old = structuredClone(project);
  assert.equal(pageAndBindingFormat(project), 14);
  const audio = addUiObjectPageMedia(project, 'ui:main', title.id, 'audio');
  Object.assign(audio.pageAudio!, { assetId: 'theme_music', volume: .6, loop: false, fadeIn: .8, fadeOut: .2, onClose: 'stop' });
  assert.equal(project.schemaVersion, 20);
  assert.equal(pageAndBindingFormat(project), 20);
  for (const schema of [projectSchema, projectDraftSchema]) {
    const saved = schema.parse(project);
    assert.deepEqual(saved.ui.components.find(component => component.id === audio.id)?.pageAudio, audio.pageAudio);
    assert.equal(schema.safeParse({ ...project, schemaVersion: 19 }).success, false);
    assert.equal(schema.parse(old).schemaVersion, old.schemaVersion);
  }
});

test('新组件覆盖旧媒体，明确留空静音和隐藏；删除新组件才恢复兼容值', () => {
  const { project, title, logic, text } = fixture();
  project.ui.menuMusicId = 'old_music'; project.ui.menuMusicFade = 1.2;
  project.ui.continueIndicatorId = 'old_image'; project.ui.continueIndicatorWidth = 17;
  const before = structuredClone(project);
  assert.equal(pageAudioSetting(project, 'ui:main')?.setting.assetId, 'old_music');
  assert.deepEqual(dialogueIndicatorSetting(project), { assetId: 'old_image', width: 17 });
  assert.deepEqual(project, before);
  const audio = addUiObjectPageMedia(project, 'ui:main', title.id, 'audio');
  const cue = addUiObjectPageMedia(project, 'ui:say', logic.id, 'indicator');
  cue.dialogueIndicator!.targetId = text.id;
  assert.equal(pageAudioSetting(project, 'ui:main')?.setting.assetId, undefined);
  assert.equal(dialogueIndicatorSetting(project).assetId, undefined);
  audio.pageAudio!.assetId = 'theme_music'; cue.dialogueIndicator!.assetId = 'cue_image';
  assert.equal(pageAudioSetting(project, 'ui:main')?.setting.assetId, 'theme_music');
  assert.equal(dialogueIndicatorSetting(project, text.id).assetId, 'cue_image');
  assert.equal(dialogueIndicatorForTarget(project).assetId, undefined);
  assert.equal(dialogueIndicatorForTarget(project, text.id).assetId, 'cue_image');
  assert.equal(dialogueIndicatorSetting(project, 'unrelated').assetId, undefined);
  logic.controller!.routes = [];
  assert.equal(dialogueIndicatorSetting(project).assetId, undefined);
  project.ui.components = project.ui.components.filter(component => component.id !== audio.id && component.id !== cue.id);
  assert.equal(pageAudioSetting(project, 'ui:main')?.setting.assetId, 'old_music');
  assert.equal(dialogueIndicatorSetting(project).assetId, 'old_image');
});

test('页面媒体是非绘制的对象成员，不能配置无效面板外观或添加两份', () => {
  const { project, title, logic, text } = fixture();
  const audio = addUiObjectPageMedia(project, 'ui:main', title.id, 'audio');
  const cue = addUiObjectPageMedia(project, 'ui:say', logic.id, 'indicator');
  cue.dialogueIndicator!.targetId = text.id;
  const before = structuredClone(project);
  assert.throws(() => addUiObjectPageMedia(project, 'ui:main', title.id, 'audio'), /已有/);
  assert.throws(() => addUiObjectPageMedia(project, 'ui:main', title.id, 'indicator'), /对话/);
  assert.throws(() => insertUiObject(project, 'ui:main', undefined, { pageAudio: audio.pageAudio }), /先创建空对象/);
  assert.deepEqual(project, before);
  for (const media of [audio, cue]) {
    assert.equal(uiPropertyApplies(media, 'background'), false);
    assert.equal(uiPropertyApplies(media, 'visible'), media === cue);
    assert.equal(uiPropertyApplies(media, 'active'), true);
    assert.equal(uiPropertyApplies(media, 'enabled'), false);
    const projected = projectUiObjectComponents(project.ui.components).find(component => component.id === media.id)!;
    assert.equal(projected.width, 0); assert.equal(projected.height, 0);
  }
  assert.deepEqual(uiPageMediaProblems(project.ui.components), []);
  project.ui.components.push({ ...audio, id: 'duplicate_music' });
  assert.ok(uiPageMediaProblems(project.ui.components).some(problem => /只能有一个/.test(problem.message)));
});

test('附件形态、同页目标及素材类型有明确诊断，不会静默指向错误控件', () => {
  const { project, title, logic } = fixture();
  const audio = addUiObjectPageMedia(project, 'ui:main', title.id, 'audio');
  audio.pageAudio!.assetId = 'cue_image';
  const cue = addUiObjectPageMedia(project, 'ui:say', logic.id, 'indicator');
  cue.dialogueIndicator!.targetId = title.id;
  assert.ok(uiPageMediaProblems(project.ui.components).some(problem => /同页对象上的文字/.test(problem.message)));
  assert.ok(validateProject(project).some(problem => problem.severity === 'error' && /素材/.test(problem.message)));
  delete audio.objectId;
  assert.equal(projectSchema.safeParse(project).success, false);
  assert.equal(projectDraftSchema.safeParse(project).success, false);
});

test('继承方案禁止另一份冲突媒体，覆盖原组件仍保持一个来源', () => {
  const { project, title } = fixture();
  project.ui.instances = [{ id: 'derived', name: '另一方案', components: [] }];
  project.ui.activeInstanceId = 'derived';
  const audio = addUiObjectPageMedia(project, 'ui:main', title.id, 'audio');
  project.ui.activeInstanceId = undefined;
  const before = structuredClone(project);
  assert.throws(() => addUiObjectPageMedia(project, 'ui:main', title.id, 'audio'), /另一方案/);
  assert.deepEqual(project, before);
  project.ui.activeInstanceId = 'derived';
  assert.equal(pageAudioSetting(project, 'ui:main')?.componentId, audio.id);
});

test('旧配置主动转入组件只改变当前方案，缺少台词接线时整次转换不写入', () => {
  const { project, text } = fixture();
  project.ui.menuMusicId = 'old_music'; project.ui.continueIndicatorId = 'old_image';
  project.ui.instances = [{ id: 'derived', name: '当前方案', components: [] }]; project.ui.activeInstanceId = 'derived';
  const original = structuredClone(project.ui.components);
  adoptLegacyUiPageMedia(project, 'audio'); adoptLegacyUiPageMedia(project, 'indicator');
  assert.equal(pageAudioSetting(project, 'ui:main')?.setting.assetId, 'old_music');
  assert.equal(dialogueIndicatorSetting(project).assetId, 'old_image');
  assert.equal(effectiveUiComponents(project.ui).find(component => component.dialogueIndicator)?.dialogueIndicator?.targetId, text.id);
  assert.deepEqual(project.ui.components, original);
  project.ui.activeInstanceId = undefined;
  assert.equal(pageAudioSetting(project, 'ui:main')?.componentId, undefined);
  project.ui.components = [];
  const before = structuredClone(project);
  assert.throws(() => adoptLegacyUiPageMedia(project, 'indicator'), /台词目标/);
  assert.deepEqual(project, before);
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
  const { project, title, logic, text } = fixture();
  project.ui.menuMusicId = 'old_music'; project.ui.continueIndicatorId = 'old_image';
  const audio = addUiObjectPageMedia(project, 'ui:main', title.id, 'audio');
  audio.pageAudio!.assetId = 'theme_music'; audio.pageAudio!.fadeIn = .7;
  const cue = addUiObjectPageMedia(project, 'ui:say', logic.id, 'indicator');
  cue.dialogueIndicator = { version: 1, targetId: text.id, assetId: 'cue_image', width: 30 };
  const compiled = compileProject(project);
  assert.deepEqual(compiled.diagnostics.filter(problem => problem.severity === 'error'), []);
  assert.match(compiled.files['game/options.rpy'], /define vn_main_menu_music = "assets\/title\.ogg"/);
  assert.match(compiled.files['game/options.rpy'], /vn_main_menu_music_fadein = 0\.7/);
  assert.doesNotMatch(compiled.files['game/story.rpy'], /ctc=Transform/);
  assert.match(compiled.files['game/screens.rpy'], /vn_ui_bound_display\("[^"]+", what\) id "what" vn_line_style True vn_component_ctc \(Transform\("assets\/continue\.png", xysize=\(30, 15\), fit="contain"\) if vn_ui_component_visual\("[^"]+"\) and vn_ui_route_text\("[^"]+"\) == "dialogue" else None\)/);
  assert.doesNotMatch(compiled.files['game/screens.rpy'], /vn_dialogue_text what id "what"[^\n]+vn_component_ctc/);
  assert.doesNotMatch(compiled.files['game/screens.rpy'], new RegExp('screen vn_components_main_component_' + audio.id));
  cue.dialogueIndicator!.assetId = undefined;
  assert.doesNotMatch(compileProject(project).files['game/story.rpy'], /ctc=Transform/);
  assert.doesNotMatch(compileProject(project).files['game/screens.rpy'], /vn_component_ctc \(?Transform/);
  cue.dialogueIndicator!.assetId = 'cue_image';
  project.ui.disabledPages = ['say'];
  const disabled = compileProject(project);
  assert.doesNotMatch(disabled.files['game/story.rpy'], /ctc=Transform/);
  assert.doesNotMatch(disabled.files['game/screens.rpy'], /vn_component_ctc \(?Transform/);
});
