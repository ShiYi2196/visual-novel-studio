import assert from 'node:assert/strict';
import test from 'node:test';
import { buildExtension, draftExtension, extensionSelectionSchema, shareableFlowStyles } from '../src/core/extension-authoring';
import { packageContents } from '../src/core/extension-package';
import { projectExtensionsSchema } from '../src/core/extension-state';
import { extensionThemeIds, extensionThemeNames, readThemeSetting, validThemeNumber } from '../src/core/extension-theme';
import { extensionResourceModified, planExtension } from '../src/core/extensions';
import { createProject, effectiveUiTheme, type Project } from '../src/core/model';
import { applyTextScript } from '../src/core/text-script';
import { validateProject } from '../src/core/validate';
import { adopt, control, expectCandidate, install, packageSource, restore, sha256 } from './helpers/extension-packages';

const metadata = { id: 'book.appearance', name: '书页外观', version: '1.0.0', author: '作者', license: '测试使用' };
const heightId = extensionThemeIds.dialogueHeight, opacityId = extensionThemeIds.dialogueOpacity;
const styleId = 'paper_style', stylePackageId = 'book.flow';
const styleSelection = { pages: [], blueprints: [], flowStyles: [styleId] };

function numericSource(version = '1.0.0', height = .4, opacity = 0, id = metadata.id) {
  const project = createProject('作者的对白外观');
  project.ui.dialogueHeight = height; project.ui.dialogueOpacity = opacity;
  return packageSource(id, version, project, [
    { kind: 'theme', slot: 'dialogueHeight', id: heightId, name: extensionThemeNames.dialogueHeight },
    { kind: 'theme', slot: 'dialogueOpacity', id: opacityId, name: extensionThemeNames.dialogueOpacity },
  ]);
}

function styleAuthor(name = '纸页框', fontSize = 30) {
  const project = createProject('节点外观作者');
  project.assets = [
    { id: 'frame', name: '纸页', kind: 'image', path: 'assets/frame.png', width: 200, height: 90 },
    { id: 'font', name: '主字', kind: 'font', path: 'assets/font.ttf' },
    { id: 'small_font', name: '小字', kind: 'font', path: 'assets/small.otf' },
    { id: 'private', name: '只在作者作品中使用', kind: 'image', path: 'assets/private.png' },
  ];
  project.ui.flowStyles = [{ id: styleId, name, skin: { idle: 'frame', selected: 'frame', fit: 'nineSlice', borders: { left: 5, right: 5, top: 5, bottom: 5 } },
    style: { fontAssetId: 'font', fontSize, opacity: .8, captionParts: [{ fontAssetId: 'small_font', fontSize: 16, gap: 0 }, { fontSize: 30 }] } }];
  project.chapters[0].flowchart = { styleId };
  return project;
}

function styleSource(version = '1.0.0', name = '纸页框', fontSize = 30, change: (project: Project) => void = () => undefined) {
  const project = styleAuthor(name, fontSize); change(project);
  return packageSource(stylePackageId, version, project, [{ kind: 'flowStyle', id: styleId, name }]);
}

function record(project: Project, id = stylePackageId) { return project.extensions!.installed.find(item => item.id === id)!; }
function liveStyle(project: Project) { return project.ui.flowStyles!.find(item => item.id === record(project).idMap[styleId])!; }

test('对白高度与不透明度可不带素材独立分享，零不透明度保留，采用来源始终是基础主题', () => {
  const author = styleAuthor(); author.ui.dialogueHeight = .41; author.ui.dialogueOpacity = 0;
  author.ui.instances = [{ id: 'night', name: '夜间', components: [], parameters: { dialogueHeight: .6, dialogueOpacity: .9 } }];
  author.ui.activeInstanceId = 'night';
  for (const slot of ['dialogueHeight', 'dialogueOpacity'] as const) {
    const selection = { pages: [], blueprints: [], themes: [slot] };
    assert.equal(extensionSelectionSchema.safeParse(selection).success, true);
    const built = buildExtension(author, selection, metadata, {});
    assert.deepEqual(built.problems, []); assert.ok(built.project && built.manifest);
    assert.deepEqual(built.manifest.provides, [{ kind: 'theme', slot, id: extensionThemeIds[slot], name: extensionThemeNames[slot] }]);
    assert.deepEqual(built.manifest.files, []); assert.deepEqual(built.project.assets, []); assert.equal(built.project.ui.instances, undefined);
    assert.deepEqual(readThemeSetting(built.project.ui, slot), { value: author.ui[slot] });
    const remainder = structuredClone(built.project.ui), defaults = createProject().ui;
    remainder[slot] = defaults[slot]; assert.deepEqual(remainder, defaults);
  }
  for (const value of [undefined, -1, 0, 1.1, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(validThemeNumber('dialogueHeight', value), false);
  for (const value of [undefined, -1, 1.1, Number.NaN, Number.POSITIVE_INFINITY]) assert.equal(validThemeNumber('dialogueOpacity', value), false);
  assert.equal(validThemeNumber('dialogueHeight', 1), true); assert.equal(validThemeNumber('dialogueOpacity', 0), true);
  author.ui.dialogueHeight = 0;
  assert.match(draftExtension(author, { pages: [], blueprints: [], themes: ['dialogueHeight'] }, metadata).problems.join(), /大于 0/);
});

test('数值主题安装不改变页面，逐项采用、方案覆盖、切换来源和恢复互不串值', () => {
  const work = createProject(); work.ui.dialogueHeight = .25; work.ui.dialogueOpacity = .8;
  work.ui.instances = [{ id: 'night', name: '夜', components: [], parameters: { dialogueHeight: .6 } }]; work.ui.activeInstanceId = 'night';
  const installed = expectCandidate(install(work, numericSource()));
  assert.deepEqual(installed.ui, work.ui); assert.equal(installed.schemaVersion, 8);
  const planned = planExtension(installed, { kind: 'adopt', packageId: metadata.id, resourceId: heightId });
  assert.match(planned.impacts.join(), /当前界面方案单独指定了对白框高度/);
  const height = expectCandidate(planned), both = adopt(height, metadata.id, opacityId);
  assert.equal(height.ui.dialogueOpacity, .8); assert.equal(both.ui.dialogueHeight, .4); assert.equal(both.ui.dialogueOpacity, 0);
  assert.equal(effectiveUiTheme(both.ui).dialogueHeight, .6);
  assert.deepEqual(both.nodes, work.nodes); assert.deepEqual(both.ui.instances, work.ui.instances);
  const otherId = 'book.other', more = expectCandidate(install(both, numericSource('1.0.0', .5, .9, otherId)));
  more.ui.dialogueHeight = .35;
  const swapped = adopt(more, otherId, heightId), restored = restore(swapped, otherId, heightId);
  assert.equal(swapped.ui.dialogueHeight, .5); assert.equal(restored.ui.dialogueHeight, .25); assert.equal(restored.ui.dialogueOpacity, 0);
  assert.equal(adopt(restored, metadata.id, heightId).ui.dialogueHeight, .35);
  const original = restore(restore(both, metadata.id, heightId), metadata.id, opacityId);
  assert.deepEqual(original.ui, work.ui);
});

test('数值主题更新保留本地修改，显式替换和解除关联可保留当前值', () => {
  const work = createProject(), first = adopt(expectCandidate(install(work, numericSource())), metadata.id, heightId);
  first.ui.dialogueHeight = .33;
  const update = numericSource('2.0.0', .5, 1), saved = expectCandidate(install(first, update));
  assert.equal(saved.ui.dialogueHeight, .33); assert.equal(record(saved, metadata.id).resources.find(item => item.id === heightId)?.baselineVersion, '1.0.0');
  const revised = expectCandidate(install(saved, update, { useIncoming: [heightId] }));
  assert.equal(revised.ui.dialogueHeight, .5); assert.equal(extensionResourceModified(revised, metadata.id, heightId), false);
  assert.equal(restore(revised, metadata.id, heightId).ui.dialogueHeight, work.ui.dialogueHeight);
  const detached = expectCandidate(planExtension(revised, { kind: 'detach', packageId: metadata.id }));
  assert.equal(detached.ui.dialogueHeight, .5); assert.equal(detached.ui.dialogueOpacity, work.ui.dialogueOpacity);
  const reshared = draftExtension(revised, { pages: [], blueprints: [], themes: ['dialogueHeight'] }, metadata);
  assert.deepEqual(reshared.problems, []);
  assert.ok(reshared.contents?.resources.find(item => item.kind === 'theme')?.sources?.some(source => source.id === metadata.id && source.version === '2.0.0'));
});

test('数值主题三份记录必须有有效值且不得携带素材字段', () => {
  const project = adopt(expectCandidate(install(createProject(), numericSource())), metadata.id, heightId);
  for (const location of ['baseline', 'local', 'previous'] as const) for (const value of [{}, { value: 0 }, { value: 1.01 }, { value: .3, assetId: 'unexpected' }, { value: .3, future: true }]) {
    const altered = structuredClone(project.extensions!);
    const theme = altered.installed[0].resources.find(item => item.id === heightId)!;
    assert.ok(theme.kind === 'theme'); Object.assign(theme, { [location]: value });
    assert.equal(projectExtensionsSchema.safeParse(altered).success, false, `${location}: ${JSON.stringify(value)}`);
  }
});

test('独立节点外观只带图片与多段字体，接收方重映射身份，不携带原作剧情分配', () => {
  const author = styleAuthor(), before = structuredClone(author);
  const built = buildExtension(author, styleSelection, { ...metadata, id: stylePackageId }, {
    'assets/frame.png': sha256('frame'), 'assets/font.ttf': sha256('font'), 'assets/small.otf': sha256('small'),
  });
  assert.deepEqual(built.problems, []); assert.ok(built.project && built.manifest);
  assert.deepEqual(built.project.assets.map(item => item.id).sort(), ['font', 'frame', 'small_font']);
  assert.deepEqual(built.project.ui.flowStyles, author.ui.flowStyles); assert.equal(built.manifest.files.length, 3);
  assert.ok(![...built.project.chapters, ...built.project.scenes, ...built.project.nodes].some(item => item.flowchart?.styleId));
  assert.deepEqual(author, before);
  const source = { project: built.project, manifest: { ...built.manifest, project: sha256(JSON.stringify(built.project)) } };
  const work = createProject(), installed = expectCandidate(install(work, source)), map = record(installed).idMap, style = liveStyle(installed);
  assert.equal(style.id, map[styleId]); assert.equal(style.skin?.idle, map.frame); assert.equal(style.style?.fontAssetId, map.font);
  assert.equal(style.style?.captionParts?.[0].fontAssetId, map.small_font); assert.equal(style.style?.captionParts?.[0].gap, 0);
  assert.deepEqual(installed.chapters, work.chapters); assert.deepEqual(installed.scenes, work.scenes); assert.deepEqual(installed.nodes, work.nodes);
  assert.equal(extensionResourceModified(installed, stylePackageId, styleId), false); assert.equal(installed.schemaVersion, 8);
  assert.deepEqual(shareableFlowStyles(installed), [{ id: style.id, name: style.name }]);
  const detached = expectCandidate(planExtension(installed, { kind: 'detach', packageId: stylePackageId }));
  assert.deepEqual(detached.ui.flowStyles, installed.ui.flowStyles);
  assert.deepEqual(shareableFlowStyles(detached), [{ id: style.id, name: style.name }]);
  assert.ok(detached.extensions?.credits?.some(credit => credit.resourceIds.includes(style.id)));
});

test('页面预设自动依赖不放开原作剧情引用，独立预设仍可分享', () => {
  const author = styleAuthor(), nodeId = author.nodes[1].id;
  author.ui.components = [control('flow', 'flowchart', 'flowchart', { list: { flowContent: { mode: 'custom', custom: {
    entries: [{ nodeId, owner: { kind: 'node', id: nodeId }, name: '原作入口', styleId }],
  } } } })];
  author.ui.pages = { flowchart: { layout: 'custom' } };
  const manifest = packageSource('book.page', '1.0.0', author, [{ kind: 'page', id: 'flow_page', name: '剧情图', slot: 'flowchart' }]);
  const contents = packageContents(manifest);
  assert.ok(contents.resources.some(item => item.kind === 'flowStyle' && item.id === styleId));
  assert.match(contents.problems.join(), /剧情节点/);
  assert.deepEqual(draftExtension(author, styleSelection, metadata).problems, []);
  author.ui.flowStyles = [];
  assert.match(draftExtension(author, { pages: ['flowchart'], blueprints: [] }, metadata).problems.join(), /节点外观预设.*不存在/);
});

test('同名长预设不覆盖作品预设，自动别名跨更新稳定，不能误报本地修改', () => {
  const name = '框'.repeat(120), work = createProject();
  work.ui.flowStyles = [{ id: 'own_style', name, style: { fontSize: 20 } }];
  const installed = expectCandidate(install(work, styleSource('1.0.0', name))), alias = liveStyle(installed).name;
  assert.equal(alias.length, 120); assert.equal(alias, '框'.repeat(118) + ' 2');
  assert.deepEqual(installed.ui.flowStyles?.[0], work.ui.flowStyles[0]);
  assert.equal(extensionResourceModified(installed, stylePackageId, styleId), false);
  const updated = expectCandidate(install(installed, styleSource('2.0.0', name, 42)));
  assert.equal(liveStyle(updated).name, alias); assert.equal(liveStyle(updated).style?.fontSize, 42);
  assert.equal(record(updated).resources.find(item => item.id === styleId)?.baselineVersion, '2.0.0');
  assert.equal(extensionResourceModified(updated, stylePackageId, styleId), false);
});

test('预设本地改稿默认保留，明确采用新版后再次与新基准一致', () => {
  const installed = expectCandidate(install(createProject(), styleSource())); liveStyle(installed).style!.fontSize = 55;
  const update = styleSource('2.0.0', '纸页框', 40), saved = expectCandidate(install(installed, update));
  assert.equal(liveStyle(saved).style?.fontSize, 55); assert.equal(record(saved).resources.find(item => item.id === styleId)?.baselineVersion, '1.0.0');
  assert.equal(extensionResourceModified(saved, stylePackageId, styleId), true);
  const replaced = expectCandidate(install(saved, update, { useIncoming: [styleId] }));
  assert.equal(liveStyle(replaced).style?.fontSize, 40); assert.equal(extensionResourceModified(replaced, stylePackageId, styleId), false);
});

test('保留本地预设时，同编号图片更换文件或尺寸不能悄悄改变外观', () => {
  for (const change of [(project: Project) => { project.assets[0].path = 'assets/new.png'; }, (project: Project) => { project.assets[0].width = 400; }]) {
    const installed = expectCandidate(install(createProject(), styleSource())); liveStyle(installed).style!.fontSize = 55;
    const before = structuredClone(installed), source = styleSource('2.0.0', '纸页框', 40, change);
    const refused = install(installed, source);
    assert.equal(refused.canApply, false); assert.match(refused.problems.join(), /需保留的节点外观预设.*同时选择替换/); assert.deepEqual(installed, before);
    const replaced = expectCandidate(install(installed, source, { useIncoming: [styleId] }));
    assert.equal(liveStyle(replaced).style?.fontSize, 40);
    const asset = replaced.assets.find(item => item.id === record(replaced).idMap.frame)!;
    assert.equal(asset.width, source.project.assets[0].width);
  }
});

test('预设更名同步文字剧本中的名称引用并保持正文，使用中的预设不能移除', () => {
  const installed = expectCandidate(install(createProject(), styleSource())), id = liveStyle(installed).id;
  installed.scriptText = { format: 'vns-text-1', content: '#章节(样式=纸页框):开场\n旁白：纸页框' };
  const removed = planExtension(installed, { kind: 'remove', packageId: stylePackageId });
  assert.equal(removed.canApply, false); assert.match(removed.problems.join(), /节点外观预设仍被/);
  const updated = expectCandidate(install(installed, styleSource('2.0.0', '新纸页框')));
  assert.ok(updated.scriptText!.content.includes(`新纸页框【${id}】`)); assert.ok(updated.scriptText!.content.endsWith('旁白：纸页框'));
  assert.deepEqual(applyTextScript(updated, updated.scriptText!.content).issues, []);
  const parsed = applyTextScript(updated, updated.scriptText!.content).project;
  assert.equal(parsed.chapters[0].flowchart?.styleId, id);
  delete parsed.scriptText;
  assert.match(planExtension(parsed, { kind: 'remove', packageId: stylePackageId }).problems.join(), /节点外观预设仍被/);
});

test('未使用的预设可完整移除；新版撤走被使用的预设时整体拒绝', () => {
  const work = createProject(), installed = expectCandidate(install(work, styleSource()));
  const removed = expectCandidate(planExtension(installed, { kind: 'remove', packageId: stylePackageId }));
  assert.deepEqual({ ...removed, schemaVersion: work.schemaVersion }, work);
  installed.chapters[0].flowchart = { styleId: liveStyle(installed).id };
  const updatedSource = numericSource('2.0.0', .4, 0, stylePackageId), before = structuredClone(installed);
  assert.match(install(installed, updatedSource).problems.join(), /节点外观预设仍被/); assert.deepEqual(installed, before);
});

test('预设错类素材给出明确原因，托管预设可再分享并保留来源，未知基准字段不能静默丢弃', () => {
  const author = styleAuthor(); author.assets[0].kind = 'audio';
  assert.match(draftExtension(author, styleSelection, metadata).problems.join(), /需要图片素材/);
  const installed = expectCandidate(install(createProject(), styleSource()));
  const reshared = draftExtension(installed, { ...styleSelection, flowStyles: [liveStyle(installed).id] }, metadata);
  assert.deepEqual(reshared.problems, []);
  assert.ok(reshared.contents?.resources.find(item => item.kind === 'flowStyle')?.sources?.some(source => source.id === stylePackageId));
  assert.equal(extensionSelectionSchema.safeParse({ ...styleSelection, flowStyles: [styleId, styleId] }).success, false);
  const state = installed.extensions!, resource = record(installed).resources.find(item => item.id === styleId)!;
  assert.ok(resource.kind === 'flowStyle');
  for (const baseline of [
    { ...resource.baseline, future: true },
    { ...resource.baseline, skin: { ...resource.baseline.skin, future: true } },
    { ...resource.baseline, style: { ...resource.baseline.style, future: true } },
    { ...resource.baseline, style: { captionParts: [{ future: true }] } },
  ]) {
    const altered = { ...state, installed: [{ ...record(installed), resources: record(installed).resources.map(item => item.id === styleId ? { ...item, baseline } : item) }] };
    assert.equal(projectExtensionsSchema.safeParse(altered).success, false);
  }
  installed.assets = installed.assets.filter(item => item.id !== record(installed).idMap.frame);
  assert.ok(validateProject(installed).some(issue => /节点外观预设.*基准.*图片素材.*已不在/.test(issue.message)));
});

test('节点外观预设库达到上限时完整拒绝安装，原有预设和素材不变', () => {
  const work = createProject(); work.ui.flowStyles = Array.from({ length: 128 }, (_, index) => ({ id: `style_${index}`, name: `外观 ${index}` }));
  const before = structuredClone(work), planned = install(work, styleSource());
  assert.equal(planned.canApply, false); assert.match(planned.problems.join(), /已达 128/); assert.deepEqual(work, before);
});
