import assert from 'node:assert/strict';
import test from 'node:test';
import { gamePresetFieldWidgets, gamePresetLayoutSchema, usesExtendedGamePresetLayout, type GamePresetLayout, type GamePresetLayoutField, type GamePresetTableColumn } from '../src/core/game-preset-layout';
import { gamePresetCall, gamePresetHotspotRect, gamePresetProblem, parseGamePresetTableRows, saveGamePreset, serializeGamePresetTableRows, type GamePreset } from '../src/core/game-presets';
import { createProject, newNode, projectSchema, type UiPageParameter } from '../src/core/model';
import { pageAndBindingFormat } from '../src/core/project-format';
import { projectIdentities, projectReferences, projectShape, referenceContext, rewriteReferences } from '../src/core/project-references';
import { editorPluginCommandValues, editorPluginManifestSchema, editorPluginResultSchema } from '../src/core/editor-plugin-schema';
import { planEditorPluginEdits } from '../src/core/editor-plugin-edits';
import { buildExtension } from '../src/core/extension-authoring';
import { packageContents } from '../src/core/extension-package';
import { planExtension } from '../src/core/extensions';
import { validateProject } from '../src/core/validate';
import { compileProject } from '../src/runtime/compiler';
import { investigationPackage, investigationPageId, investigationPresetId, tideInvestigationAuthor } from '../scripts/lib/tide-archive-investigation';
import { editorPluginsManifest } from './fixtures/editor-plugins';
import { expectCandidate, packageSource, pageGraphOf, sha256 } from './helpers/extension-packages';

const columns: GamePresetTableColumn[] = [
  { key: 'title', label: '线索', type: 'text' }, { key: 'note', label: '记录', type: 'multiline' },
  { key: 'count', label: '数量', type: 'number' }, { key: 'checked', label: '已核对', type: 'boolean' },
  { key: 'category', label: '分类', type: 'select', options: [{ label: '物证', value: 'evidence' }] },
  { key: 'picture', label: '图片', type: 'asset', assetKind: 'image' }, { key: 'witness', label: '证人', type: 'character' },
];
const richLayout: GamePresetLayout = { title: '调查填写页', sections: [{ title: '现场', fields: [
  { inputId: 'title', widget: 'text', width: 'full' }, { inputId: 'note', widget: 'multiline' },
  { inputId: 'choice', widget: 'select', options: [{ label: '深入调查', value: 'deep' }], width: 'third' },
  { inputId: 'count', widget: 'select', options: [{ label: '一次', value: '1' }, { label: '两次', value: '2' }] },
  { inputId: 'horizontal', widget: 'slider', min: 0, max: 1, step: .001, unit: '比例', width: 'half' },
  { inputId: 'color', widget: 'color' }, { inputId: 'scene_image', widget: 'asset', assetKind: 'image' },
  { inputId: 'who', widget: 'character' }, { inputId: 'parameter', widget: 'variable' },
  { inputId: 'clues', widget: 'table', columns, visibleWhen: { inputId: 'enabled', equals: true } },
], canvas: { title: '现场调查区', backgroundInputId: 'scene_image', mode: 'rect', aspectRatio: 16 / 9, hotspots: [{ id: 'first', label: '第一物证', labelInputId: 'title', xInputId: 'horizontal', yInputId: 'vertical', widthInputId: 'region_width', heightInputId: 'region_height', color: '#71C0AB' }] } }] };

function fixture() {
  const project = createProject('富填写页样例');
  project.assets.push({ id: 'evidence_image', name: '现场照片', kind: 'image', path: 'assets/evidence.png' });
  project.characters.push({ id: 'witness_actor', name: '见证人', color: '#71C0AB', expressions: [] });
  project.variables.push({ id: 'investigation_score', name: '调查分数', type: 'number', initial: 0, persistent: false });
  project.ui.customPages.push({ id: 'rich_page', name: '调查现场', modal: true, components: [] });
  const parameter = (id: string, dataType: UiPageParameter['dataType']): UiPageParameter => ({ id, name: id, direction: 'input', dataType, required: false });
  project.ui.pageInterfaces = { rich_page: { version: 1, outputs: [], inputs: [
    ...['title', 'note', 'choice', 'color', 'parameter', 'clues'].map(id => parameter(id, 'string')),
    ...['horizontal', 'vertical', 'region_width', 'region_height', 'count'].map(id => parameter(id, 'number')),
    parameter('scene_image', 'asset'), parameter('who', 'character'), parameter('enabled', 'boolean'),
  ] } };
  const preset: GamePreset = { id: 'rich_case', name: '现场笔录', pageId: 'rich_page', editorLayout: structuredClone(richLayout), inputs: {
    title: '木盒', horizontal: .1, vertical: .2, region_width: .3, region_height: .2, enabled: false,
    scene_image: 'evidence_image', who: 'witness_actor', parameter: 'investigation_score',
    clues: serializeGamePresetTableRows([{ title: '潮位记录', note: '逐行\n核对', count: 2, checked: false, category: 'evidence', picture: 'evidence_image', witness: 'witness_actor' }]),
  } };
  return { project, preset };
}

test('富填写页接受全部控件、三种宽度、表格列与两种画布，并保留旧布局', () => {
  assert.deepEqual(gamePresetLayoutSchema.parse(richLayout), richLayout);
  assert.deepEqual(new Set(richLayout.sections.flatMap(section => section.fields.map(field => field.widget))), new Set(gamePresetFieldWidgets));
  assert.equal(usesExtendedGamePresetLayout(richLayout), true);
  assert.equal(usesExtendedGamePresetLayout({ title: '旧填写页', sections: [{ title: '记录', fields: [{ inputId: 'note', multiline: true }] }] }), false);
  const points = structuredClone(richLayout);
  points.sections[0].canvas = { mode: 'point', hotspots: [{ id: 'point', label: '标点', xInputId: 'horizontal', yInputId: 'vertical' }] };
  assert.equal(gamePresetLayoutSchema.safeParse(points).success, true);
  for (const assetKind of ['image', 'audio', 'video', 'font'] as const) {
    const layout = structuredClone(richLayout); layout.sections[0].fields.find(field => field.inputId === 'scene_image')!.assetKind = assetKind;
    assert.equal(gamePresetLayoutSchema.safeParse(layout).success, true);
  }
  for (const equals of ['deep', 2, false]) {
    const layout = structuredClone(richLayout); layout.sections[0].fields[0].visibleWhen = { inputId: 'enabled', equals };
    assert.equal(gamePresetLayoutSchema.safeParse(layout).success, true);
  }
});

test('富布局拒绝未知控件、空选项、空表格、重复列和无尺寸矩形', () => {
  const badFields = [
    { inputId: 'title', widget: 'iframe' }, { inputId: 'title', width: 'quarter' },
    { inputId: 'choice', widget: 'select', options: [] }, { inputId: 'clues', widget: 'table', columns: [] },
    { inputId: 'clues', widget: 'table', columns: [columns[0], columns[0]] },
    { inputId: 'horizontal', widget: 'slider', min: 1, max: 0 }, { inputId: 'horizontal', widget: 'slider', step: 0 },
    { inputId: 'title', visibleWhen: { inputId: 'enabled', equals: {} } },
  ];
  for (const field of badFields) assert.equal(gamePresetLayoutSchema.safeParse({ title: '无效布局', sections: [{ title: '字段', fields: [field] }] }).success, false);
  for (const patch of [{ aspectRatio: 0 }, { hotspots: [] }, { hotspots: [richLayout.sections[0].canvas!.hotspots[0], richLayout.sections[0].canvas!.hotspots[0]] }, { hotspots: [{ id: 'first', label: '物证', xInputId: 'horizontal', yInputId: 'vertical' }] }]) {
    const layout = structuredClone(richLayout); Object.assign(layout.sections[0].canvas!, patch);
    assert.equal(gamePresetLayoutSchema.safeParse(layout).success, false);
  }
});

test('填写页检查控件与端口类型及显隐、底图、标点引用兼容性', () => {
  const { project, preset } = fixture();
  assert.equal(gamePresetProblem(project, preset), undefined);
  const invalidFields: GamePresetLayoutField[] = [
    { inputId: 'title', widget: 'slider' }, { inputId: 'count', widget: 'table', columns },
    ...(['color', 'variable', 'multiline'] as const).map(widget => ({ inputId: 'count', widget })),
    { inputId: 'enabled', widget: 'select', options: [{ label: '开', value: 'true' }] },
    { inputId: 'title', widget: 'asset' }, { inputId: 'title', widget: 'character' },
    { inputId: 'title', visibleWhen: { inputId: 'missing', equals: true } },
    { inputId: 'count', widget: 'select', options: [{ label: '不是数字', value: 'two' }] },
    { inputId: 'clues', widget: 'table', columns: [{ key: 'category', label: '分类', type: 'select' }] },
  ];
  for (const field of invalidFields) assert.ok(gamePresetProblem(project, { ...preset, editorLayout: { title: '无效', sections: [{ title: '字段', fields: [field] }] } }));
  for (const backgroundInputId of ['title', 'missing']) {
    const next = structuredClone(preset); next.editorLayout!.sections[0].canvas!.backgroundInputId = backgroundInputId;
    assert.match(gamePresetProblem(project, next) ?? '', /底图/);
  }
  for (const key of ['xInputId', 'yInputId', 'widthInputId', 'heightInputId'] as const) for (const inputId of ['title', 'missing']) {
    const next = structuredClone(preset); next.editorLayout!.sections[0].canvas!.hotspots[0][key] = inputId;
    assert.match(gamePresetProblem(project, next) ?? '', /坐标与尺寸/);
  }
  const invalidLabel = structuredClone(preset); invalidLabel.editorLayout!.sections[0].canvas!.hotspots[0].labelInputId = 'count';
  assert.match(gamePresetProblem(project, invalidLabel) ?? '', /名称/);
});

test('结构化表格容错空值与旧字符串，保留额外标量列并清除危险键', () => {
  for (const raw of ['', undefined, null, '旧笔记', '{}', 'null', '[null, 1, "文字"]']) assert.deepEqual(parseGamePresetTableRows(raw, columns), []);
  const rows = parseGamePresetTableRows('[{"title":"纸条","extra":"保留","__proto__":{"polluted":true},"constructor":"坏值","checked":false,"count":0}]', columns);
  assert.equal(rows[0].extra, '保留'); assert.equal(rows[0].checked, false); assert.equal(rows[0].count, 0);
  assert.equal(Object.hasOwn(rows[0], '__proto__'), false); assert.equal(Object.hasOwn(rows[0], 'constructor'), false);
  assert.deepEqual(parseGamePresetTableRows(serializeGamePresetTableRows(rows), columns), rows);
  assert.throws(() => serializeGamePresetTableRows([{ note: '字'.repeat(32768) }]), /表格内容超过/);
});

test('画布坐标统一夹紧、取三位小数，矩形保留最小尺寸且不越界', () => {
  const hotspot = richLayout.sections[0].canvas!.hotspots[0];
  assert.deepEqual(gamePresetHotspotRect(hotspot, 'point', { horizontal: 1.2, vertical: -.1 }), { x: 1, y: 0, width: 0, height: 0 });
  assert.deepEqual(gamePresetHotspotRect(hotspot, 'rect', { horizontal: .95, vertical: 1, region_width: .2, region_height: 0 }), { x: .8, y: .96, width: .2, height: .04 });
  assert.deepEqual(gamePresetHotspotRect(hotspot, 'rect', { horizontal: .12345, vertical: .22222, region_width: 2, region_height: .11111 }), { x: 0, y: .222, width: 1, height: .111 });
});

test('仅使用富布局或长字符串时要求格式 21，旧预设保持格式 19', () => {
  const { project, preset } = fixture();
  saveGamePreset(project, { ...preset, inputs: { title: '旧值' }, editorLayout: undefined });
  assert.equal(project.schemaVersion, 19); assert.equal(pageAndBindingFormat(project), 19);
  saveGamePreset(project, preset);
  assert.equal(project.schemaVersion, 21); assert.equal(projectSchema.safeParse(project).success, true);
  assert.equal(projectSchema.safeParse({ ...project, schemaVersion: 20 }).success, false);
  const long = fixture();
  saveGamePreset(long.project, { ...long.preset, inputs: { title: '字'.repeat(5000) }, editorLayout: undefined });
  assert.equal(long.project.schemaVersion, 21);
  const legacy = fixture(); saveGamePreset(legacy.project, { ...legacy.preset, inputs: {}, editorLayout: undefined });
  const call = newNode('minigame', legacy.project.scenes[0].id); assert.ok(call.kind === 'minigame');
  Object.assign(call, { template: 'preset', presetId: legacy.preset.id, presetInputs: { title: '字'.repeat(5000) } }); legacy.project.nodes.push(call);
  assert.equal(pageAndBindingFormat(legacy.project), 21);
});

test('表格素材与角色、参数控件、条件及画布端口在预设和调用中完整重映射', () => {
  const { project, preset } = fixture(); saveGamePreset(project, preset);
  const call = newNode('minigame', project.scenes[0].id); assert.ok(call.kind === 'minigame');
  Object.assign(call, { template: 'preset', presetId: preset.id, presetInputs: { clues: preset.inputs!.clues, parameter: 'investigation_score' } }); project.nodes.push(call);
  const references = projectReferences(project);
  for (const [kind, id] of [['asset', 'evidence_image'], ['character', 'witness_actor'], ['variable', 'investigation_score']]) {
    assert.ok(references.some(reference => reference.role === 'use' && reference.kind === kind && reference.id === id && reference.path[0] === 'gamePresets'));
    assert.ok(references.some(reference => reference.role === 'use' && reference.kind === kind && reference.id === id && reference.path[0] === 'nodes'));
  }
  const mapping: Record<string, string> = { evidence_image: 'renamed_image', witness_actor: 'renamed_actor', investigation_score: 'renamed_score', enabled: 'renamed_enabled', horizontal: 'renamed_horizontal', title: 'renamed_title', rich_page: 'renamed_page', rich_case: 'renamed_case' };
  const rewritten = rewriteReferences(project, projectShape, reference => mapping[reference.id], referenceContext(projectIdentities(project), project.variables, project));
  const next = rewritten.gamePresets![0];
  assert.equal(next.id, 'renamed_case'); assert.equal(next.pageId, 'renamed_page'); assert.equal(next.inputs!.parameter, 'renamed_score');
  assert.equal(parseGamePresetTableRows(next.inputs!.clues, columns)[0].picture, 'renamed_image');
  assert.equal(parseGamePresetTableRows(next.inputs!.clues, columns)[0].witness, 'renamed_actor');
  assert.equal(next.editorLayout!.sections[0].canvas!.hotspots[0].xInputId, 'renamed_horizontal');
  assert.equal(next.editorLayout!.sections[0].fields.find(field => field.inputId === 'clues')!.visibleWhen!.inputId, 'renamed_enabled');
  const nextCall = rewritten.nodes.find(node => node.id === call.id); assert.ok(nextCall?.kind === 'minigame');
  assert.equal(nextCall.presetId, 'renamed_case'); assert.equal(nextCall.presetInputs!.parameter, 'renamed_score');
  assert.equal(parseGamePresetTableRows(nextCall.presetInputs!.clues, columns)[0].witness, 'renamed_actor');
});

test('扩展安装重映射表格图片与已声明参数，调用保留接收作品角色', () => {
  const { project, preset } = fixture();
  preset.inputs!.who = ''; preset.inputs!.clues = serializeGamePresetTableRows([{ title: '线索', picture: 'evidence_image', witness: '' }]);
  saveGamePreset(project, preset);
  pageGraphOf(project, 'read_score', '读取调查分数', [{ id: 'read_score_value', type: 'getVariable', properties: { scope: 'project', variableId: 'investigation_score' } }], [], preset.pageId);
  const metadata = { id: 'tests.rich-form', name: '富填写页', version: '1.0.0', author: '测试作者', license: '允许使用' };
  const built = buildExtension(project, { pages: [], blueprints: [], gamePresets: [preset.id] }, metadata, { 'assets/evidence.png': sha256('图片') });
  assert.deepEqual(built.problems, []); assert.ok(built.manifest && built.project);
  const recipient = createProject('接收作品'); recipient.characters.push({ id: 'recipient_actor', name: '本地证人', color: '#71C0AB', expressions: [] });
  recipient.variables.push({ id: 'recipient_score', name: '本地分数', type: 'number', initial: 0, persistent: false });
  const source = { project: built.project, manifest: { ...built.manifest, project: sha256(JSON.stringify(built.project)) } };
  const installed = expectCandidate(planExtension(recipient, { kind: 'install', packageId: metadata.id, bindings: { investigation_score: 'recipient_score' } }, source));
  const record = installed.extensions!.installed[0], imported = installed.gamePresets![0];
  assert.equal(imported.inputs!.parameter, 'recipient_score');
  assert.equal(parseGamePresetTableRows(imported.inputs!.clues, columns)[0].picture, record.idMap.evidence_image);
  assert.equal(imported.editorLayout!.sections[0].canvas!.backgroundInputId, 'scene_image');
  const call = newNode('minigame', installed.scenes[0].id); assert.ok(call.kind === 'minigame');
  Object.assign(call, { template: 'preset', presetId: imported.id, presetInputs: { who: 'recipient_actor', clues: serializeGamePresetTableRows([{ picture: record.idMap.evidence_image, witness: 'recipient_actor' }]) } });
  assert.equal(gamePresetCall(installed, call).inputs.who, 'recipient_actor');
  assert.equal(parseGamePresetTableRows(gamePresetCall(installed, call).inputs.clues, columns)[0].witness, 'recipient_actor');
  assert.equal(gamePresetProblem(installed, imported), undefined);
});

test('插件支持素材、角色、颜色参数且拒绝错误类型与无效色值', () => {
  const manifest = editorPluginsManifest();
  manifest.commands = [{ id: 'create_form', name: '创建调查', description: '', fields: [
    { id: 'scene', label: '现场底图', type: 'asset', assetKind: 'image', required: true },
    { id: 'who', label: '证人', type: 'character', defaultValue: '' }, { id: 'accent', label: '标点色', type: 'color', defaultValue: '#71C0AB' },
  ] }];
  assert.equal(editorPluginManifestSchema.safeParse(manifest).success, true);
  assert.deepEqual(editorPluginCommandValues(manifest, 'create_form', { scene: 'evidence_image', who: 'witness_actor' }), { scene: 'evidence_image', who: 'witness_actor', accent: '#71C0AB' });
  assert.throws(() => editorPluginCommandValues(manifest, 'create_form', { scene: 3 }), /类型/);
  assert.throws(() => editorPluginCommandValues(manifest, 'create_form', { scene: 'evidence_image', accent: '红色' }), /十六进制/);
  assert.throws(() => editorPluginCommandValues(manifest, 'create_form', { scene: '无效素材编号' }), /有效的素材/);
  assert.throws(() => editorPluginCommandValues(manifest, 'create_form', {}), /现场底图/);
});

test('只由参数控件使用的作品参数也必须成为扩展绑定并在安装时重映射', () => {
  const { project, preset } = fixture();
  preset.inputs = { parameter: 'investigation_score' }; saveGamePreset(project, preset);
  const metadata = { id: 'tests.rich-variable', name: '参数控件扩展', version: '1.0.0', author: '测试作者', license: '允许使用' };
  const built = buildExtension(project, { pages: [], blueprints: [], gamePresets: [preset.id] }, metadata, {});
  assert.deepEqual(built.problems, []); assert.ok(built.project && built.manifest);
  assert.ok(built.manifest.bindings.some(binding => binding.id === 'investigation_score'));
  const recipient = createProject('接收作品'); recipient.variables.push({ id: 'recipient_score', name: '本地分数', type: 'number', initial: 0, persistent: false });
  const source = { project: built.project, manifest: { ...built.manifest, project: sha256(JSON.stringify(built.project)) } };
  const installed = expectCandidate(planExtension(recipient, { kind: 'install', packageId: metadata.id, bindings: { investigation_score: 'recipient_score' } }, source));
  assert.equal(installed.gamePresets![0].inputs!.parameter, 'recipient_score');
});

test('插件保存富预设支持新增和更新，沿用核心校验且失败不改原工程', () => {
  const { project, preset } = fixture(), before = structuredClone(project);
  const result = editorPluginResultSchema.parse({ summary: '生成调查表', changes: [{ kind: 'saveGamePreset', preset }] });
  const plan = planEditorPluginEdits(project, result);
  assert.equal(plan.changed, true); assert.deepEqual(project, before);
  assert.deepEqual(plan.project.gamePresets![0], preset); assert.equal(plan.project.schemaVersion, 21);
  assert.match(plan.impacts.join(), /新增玩法预设/);
  assert.equal(planEditorPluginEdits(plan.project, result).changed, false);
  const updated = planEditorPluginEdits(plan.project, { summary: '更新', messages: [], changes: [{ kind: 'saveGamePreset', preset: { ...preset, name: '更新调查表' } }] });
  assert.equal(updated.project.gamePresets!.length, 1); assert.match(updated.impacts.join(), /更新玩法预设/);
  assert.throws(() => planEditorPluginEdits(project, { summary: '无效页面', messages: [], changes: [{ kind: 'saveGamePreset', preset: { ...preset, pageId: 'missing_page' } }] }), /自定义游戏页面/);
  assert.deepEqual(project, before);
});

test('插件不能覆盖已安装扩展提供的玩法预设', () => {
  const project = tideInvestigationAuthor();
  const source = packageSource(investigationPackage.id, investigationPackage.version, project, [{ kind: 'gamePreset', id: investigationPresetId, name: project.gamePresets![0].name }]);
  const installed = expectCandidate(planExtension(createProject(), { kind: 'install', packageId: investigationPackage.id }, source)), before = structuredClone(installed);
  assert.throws(() => planEditorPluginEdits(installed, { summary: '改写包内容', messages: [], changes: [{ kind: 'saveGamePreset', preset: { ...installed.gamePresets![0], name: '不能直接改写' } }] }), /扩展提供/);
  assert.deepEqual(installed, before);
});

test('潮痕档案 1.1.0 工程合法，底图和八项几何输入写入正确的组件与对象', () => {
  const project = tideInvestigationAuthor();
  assert.equal(investigationPackage.version, '1.1.0');
  assert.equal(projectSchema.safeParse(project).success, true);
  assert.equal(gamePresetProblem(project, project.gamePresets![0]), undefined);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const page = project.ui.customPages.find(item => item.id === investigationPageId)!, graph = project.blueprints.find(item => item.id === 'tide_field_notes')!;
  const bindings = [{ inputId: 'scene_image', property: 'image', target: 'tide_scene_image' }, ...['first', 'second'].flatMap(key => [['x', 'x'], ['y', 'y'], ['w', 'width'], ['h', 'height']].map(([suffix, property]) => ({ inputId: `${key}_${suffix}`, property, target: `tide_${key}_owner` })))];
  for (const binding of bindings) {
    const read = graph.nodes.find(node => node.type === 'getPageInput' && node.properties.parameterId === binding.inputId);
    const write = graph.nodes.find(node => node.type === 'setUiProperty' && node.properties.componentId === binding.target && node.properties.property === binding.property);
    assert.ok(read && write, binding.inputId);
    assert.ok(graph.links.some(link => link.fromNodeId === read.id && link.toNodeId === write.id && link.toPinId === 'value'));
  }
  assert.equal(page.components.find(component => component.id === 'tide_scene_image')!.style!.imageFit, 'stretch');
  assert.equal(project.gamePresets![0].editorLayout!.sections.find(section => section.canvas)!.canvas!.hotspots.length, 2);
  const source = packageSource(investigationPackage.id, investigationPackage.version, project, [{ kind: 'gamePreset', id: investigationPresetId, name: project.gamePresets![0].name }]);
  assert.deepEqual(packageContents(source).problems, []);
  const installed = expectCandidate(planExtension(createProject(), { kind: 'install', packageId: investigationPackage.id }, source));
  const call = newNode('minigame', installed.scenes[0].id); assert.ok(call.kind === 'minigame');
  const start = installed.nodes.find(node => node.id === installed.entryId); assert.ok(start?.kind === 'start');
  Object.assign(call, { template: 'preset', presetId: installed.gamePresets![0].id, success: start.next, cancel: start.next, failure: start.next, presetInputs: { first_x: .24, first_y: .3, first_w: .2, first_h: .15 } });
  start.next = call.id; installed.nodes.push(call);
  for (const candidate of [project, installed]) {
    const compiled = compileProject(candidate);
    assert.deepEqual(compiled.diagnostics.filter(issue => issue.severity === 'error'), []);
  }
  assert.match(compileProject(installed).files['game/story.rpy'], /"first_x": 0\.24/);
});
