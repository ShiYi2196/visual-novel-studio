import test from 'node:test';
import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createProject, projectSchema, type Asset, type UiComponent } from '../src/core/model';
import { loadProject, parseProject } from '../src/desktop/project-store';
import { uiSkinAsset } from '../src/core/ui';
import { uiSkinData } from '../src/runtime/ui-runtime';
import { flowNodeAppearance } from '../src/core/flow-style';
import { repairTemplateFlowDraft, templateFlowSoftShadow } from '../src/core/template-repairs';

const fixture = () => {
  const project = createProject('历史流程图夹具');
  const style: NonNullable<UiComponent['style']> = {
    fontSize: 60, fontAssetId: 'ai_ui_3510f58115c3cc3c', textColor: '#ffffff', hoverTextColor: '#ffffff',
    outlineWidth: 1, outlineColor: '#000000', outlineOpacity: .2, shadowX: 0, shadowY: 0,
    shadowBlur: 14, shadowSpread: 4, shadowColor: '#000000', shadowOpacity: .9,
    captionParts: [{ fontAssetId: 'ai_ui_e1048c68ae7d4eb5', fontSize: 30 }, {}],
  };
  const skin = (idle: string): NonNullable<UiComponent['skin']> => ({
    idle, disabled: 'ai_ui_ae60f933b9c28da3', fit: 'stretch', hideText: false,
    brightness: { hover: 118 / 255, pressed: 200 / 255, selected: 1 },
  });
  project.assets = ['ai_ui_3510f58115c3cc3c', 'ai_ui_e1048c68ae7d4eb5', 'ai_ui_37adb4cb2b67d83f',
    'ai_ui_ae60f933b9c28da3', 'ai_ui_fd5ccd7009a7038d', 'ai_ui_469e3bdcacbe8fd1', 'ai_ui_b97c86336119f069', 'ai_ui_a441471ec430d257'].map<Asset>((id, index) => ({
    id, name: id, kind: index < 2 ? 'font' : 'image', path: `assets/${id}.${index < 2 ? 'ttf' : 'png'}`,
  }));
  project.ui.components.push({
    id: 'ai_flowchart_items', page: 'flowchart', kind: 'flowchart', text: '剧情流程图', x: 0, y: 0, width: 1, height: 1,
    style, skin: skin('ai_ui_37adb4cb2b67d83f'),
    list: { layout: 'flow', lockUnread: true, showProgress: false,
      flowEndSkin: skin('ai_ui_469e3bdcacbe8fd1'), flowChapterSkin: skin('ai_ui_b97c86336119f069'),
      flowScrollbar: { rect: { x: .3, y: .96, width: .38, height: .03 }, trackHeight: 5, thumbHeight: 31,
        thumb: { idle: 'ai_ui_a441471ec430d257', fit: 'nineSlice', borders: { left: 24, top: 0, right: 24, bottom: 0 } } } },
  });
  project.ui.flowStyles = [['ai_flow_main', 'ai_ui_37adb4cb2b67d83f'], ['ai_flow_memory', 'ai_ui_b97c86336119f069'], ['ai_flow_ending', 'ai_ui_469e3bdcacbe8fd1']].map(([id, idle]) => ({ id, name: id, skin: skin(idle), style: structuredClone(style) }));
  return projectSchema.parse(project);
};
test('legacy template flow repairs retain node type, locks, and source data', () => {
  const input = fixture(), flow = input.ui.components.find(item => item.id === 'ai_flowchart_items')!;
  for (const skin of [flow.skin!, flow.list!.flowEndSkin!, flow.list!.flowChapterSkin!]) {
    delete skin.brightness; skin.hover = skin.pressed = 'ai_ui_fd5ccd7009a7038d';
  }
  flow.style = {fontSize:28, textColor:'#242a26'};
  flow.list!.showProgress = true;
  const before = JSON.stringify(input), result = parseProject(input).project;
  assert.equal(JSON.stringify(input), before);
  const repaired = result.ui.components.find(item => item.id === flow.id)!;
  for (const [skin, old] of [[repaired.skin!, flow.skin!], [repaired.list!.flowEndSkin!, flow.list!.flowEndSkin!], [repaired.list!.flowChapterSkin!, flow.list!.flowChapterSkin!]]) {
    assert.equal(uiSkinAsset(skin, 'hover'), old.idle);
    assert.equal(skin.disabled, old.disabled);
    assert.equal(skin.brightness!.hover, 118 / 255);
    assert.equal(uiSkinData(result, skin).brightness, skin.brightness);
  }
  assert.equal(repaired.style!.hoverTextColor, '#ffffff');
  assert.equal(repaired.style!.fontAssetId, 'ai_ui_3510f58115c3cc3c');
  assert.equal(repaired.list!.showProgress, false);
  assert.equal(repaired.list!.lockUnread, true);
  assert.deepEqual(parseProject(result).project, result);
});
test('authored hover images and text colors survive template loading', () => {
  const input = fixture(), flow = input.ui.components.find(item => item.id === 'ai_flowchart_items')!;
  flow.skin!.hover = flow.skin!.pressed = 'my_hover'; delete flow.skin!.brightness;
  flow.style!.hoverTextColor = '#eeccaa';
  const result = parseProject(input).project.ui.components.find(item => item.id === flow.id)!;
  assert.deepEqual(result.skin, flow.skin);
  assert.deepEqual(result.style, flow.style);
  const { flowScrollbar: repairedScrollbar, ...layout } = result.list!;
  const { flowScrollbar: oldScrollbar, ...oldLayout } = flow.list!;
  assert.deepEqual(layout, oldLayout);
  assert.deepEqual({ ...repairedScrollbar, thumb: undefined }, { ...oldScrollbar, thumb: undefined });
  assert.equal(repairedScrollbar!.thumb!.fit, 'nineSlice');
  assert.deepEqual(repairedScrollbar!.thumb!.borders, { left: 24, top: 0, right: 24, bottom: 0 });
});

test('legacy stock shadows and scrollbar are repaired while authored replacements survive', () => {
  const input = fixture(), flow = input.ui.components.find(item => item.id === 'ai_flowchart_items')!;
  Object.assign(flow.style!, { outlineOpacity: .5, shadowX: 2, shadowY: 3, shadowBlur: undefined, shadowOpacity: .7 });
  Object.assign(flow.list!.flowScrollbar!.thumb!, { fit: 'stretch', borders: undefined });
  const result = parseProject(input).project.ui.components.find(item => item.id === flow.id)!;
  assert.deepEqual({ x: result.style!.shadowX, y: result.style!.shadowY, blur: result.style!.shadowBlur, opacity: result.style!.shadowOpacity }, { x: 0, y: 0, blur: 14, opacity: .9 });
  assert.equal(result.list!.flowScrollbar!.thumb!.fit, 'nineSlice');
  flow.style!.shadowBlur = 3;
  flow.list!.flowScrollbar!.thumb!.idle = 'authored_scrollbar';
  assert.deepEqual(parseProject(input).project.ui.components.find(item => item.id === flow.id), flow);
});

function faintFlowFixture() {
  const project = fixture(), flow = project.ui.components.find(item => item.id === 'ai_flowchart_items')!;
  for (const style of [flow.style!, ...project.ui.flowStyles!.map(item => item.style!)]) {
    Object.assign(style, { shadowBlur: 7, shadowOpacity: .4 });
    delete style.shadowSpread;
  }
  return { project, flow };
}

test('old faint flow backings are restored in the base and every stock shared style, without rewriting input', () => {
  const { project, flow } = faintFlowFixture();
  project.ui.flowStyles![0].style!.shadowSpread = 5;
  const input = JSON.stringify(project), parsed = parseProject(project).project;
  assert.equal(JSON.stringify(project), input);
  const restored = parsed.ui.components.find(item => item.id === flow.id)!;
  for (const node of [{}, ...parsed.ui.flowStyles!.map(style => ({ styleId: style.id }))]) {
    const look = flowNodeAppearance(parsed, restored, node);
    assert.equal(look.style!.shadowBlur, templateFlowSoftShadow.shadowBlur);
    assert.equal(look.style!.shadowOpacity, templateFlowSoftShadow.shadowOpacity);
    assert.equal(look.style!.shadowSpread, 'styleId' in node && node.styleId === 'ai_flow_main' ? 5 : 4);
    assert.deepEqual(look.style!.captionParts, flow.style!.captionParts);
  }
  assert.deepEqual(restored.list, flow.list);
  assert.deepEqual(parseProject(parsed).project, parsed);
});

test('flow backing migration leaves deliberate shadow, font and skin replacements intact', () => {
  const changes: ((style: NonNullable<UiComponent['style']>) => void)[] = [
    style => { style.shadowOpacity = 0; }, style => { style.shadowOpacity = .5; },
    style => { style.shadowBlur = 3; }, style => { style.shadowColor = '#112233'; },
    style => { style.shadowX = -2; }, style => { style.fontSize = 48; },
  ];
  for (const change of changes) {
    const { project, flow } = faintFlowFixture();
    change(flow.style!); project.ui.flowStyles!.forEach(preset => change(preset.style!));
    const parsed = parseProject(project).project;
    assert.deepEqual(parsed.ui.components.find(item => item.id === flow.id)!.style, flow.style);
    assert.deepEqual(parsed.ui.flowStyles, project.ui.flowStyles);
  }
  const { project, flow } = faintFlowFixture();
  flow.skin!.idle = 'authored_image';
  project.ui.flowStyles![0].skin!.idle = 'authored_image';
  project.ui.flowStyles![1].id = 'authored_style';
  project.ui.flowStyles![2].style!.shadowSpread = 0;
  const parsed = parseProject(project).project;
  assert.deepEqual(parsed.ui.components.find(item => item.id === flow.id)!.style, flow.style);
  assert.deepEqual(parsed.ui.flowStyles!.slice(0, 2), project.ui.flowStyles!.slice(0, 2));
  assert.equal(parsed.ui.flowStyles![2].style!.shadowSpread, 0, 'an explicit zero spread survives');
});

test('recovery drafts retain authored offsets and disabled shadows without resurrecting unchanged faint backings', () => {
  const { project, flow } = faintFlowFixture(), draft = structuredClone(project);
  const edited = draft.ui.components.find(item => item.id === flow.id)!;
  edited.style!.shadowY = -.5; edited.style!.captionParts = [{}, {}]; edited.x = .25;
  draft.ui.flowStyles![0].style!.shadowSpread = 5;
  draft.ui.flowStyles![2].style!.shadowOpacity = 0;
  const before = JSON.stringify({ project, draft }), repaired = repairTemplateFlowDraft(project, draft);
  const result = repaired.ui.components.find(item => item.id === flow.id)!;
  assert.equal(result.style!.shadowOpacity, .9); assert.equal(result.style!.shadowBlur, 14);
  assert.equal(result.style!.shadowY, -.5); assert.equal(result.x, .25);
  assert.deepEqual(result.style!.captionParts, [{}, {}]);
  assert.equal(repaired.ui.flowStyles![0].style!.shadowSpread, 5);
  assert.equal(repaired.ui.flowStyles![1].style!.shadowOpacity, .9);
  assert.equal(repaired.ui.flowStyles![2].style!.shadowOpacity, 0);
  assert.equal(JSON.stringify({ project, draft }), before);
});

test('opening an old template adds its font without rewriting the project or replacing files', async () => {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'vns-flow-font-'));
  try {
    const input = fixture(), flow = input.ui.components.find(item => item.id === 'ai_flowchart_items')!;
    const font = input.assets.find(item => item.id === 'ai_ui_3510f58115c3cc3c')!;
    input.assets = input.assets.filter(item => item.id !== font.id);
    flow.style = {fontSize:28, textColor:'#242a26'}; flow.list!.showProgress = true;
    const file = path.join(directory, 'project.vns.json'), data = JSON.stringify(input);
    await fs.writeFile(file, data);
    const template = path.join(directory, 'source'), source = createProject('旧字体兼容来源');
    source.assets = [font];
    await fs.mkdir(path.dirname(path.join(template, font.path)), { recursive: true });
    await fs.writeFile(path.join(template, font.path), 'legacy font bytes');
    await fs.writeFile(path.join(template, 'project.vns.json'), JSON.stringify(source));
    const loaded = await loadProject(file, template);
    assert.equal(loaded.project.ui.components.find(item => item.id === flow.id)!.style!.fontAssetId, font.id);
    assert.equal(await fs.readFile(file, 'utf8'), data);
    assert.deepEqual(await fs.readFile(path.join(directory, font.path)), await fs.readFile(path.join(template, font.path)));
    await fs.writeFile(path.join(directory, font.path), 'authored file');
    const conflicted = await loadProject(file, template);
    assert.match(conflicted.compatibilityNotice!, /目标路径已被其他文件使用/);
    assert.equal(conflicted.project.assets.some(asset => asset.id === font.id), false);
    assert.equal(await fs.readFile(path.join(directory, font.path), 'utf8'), 'authored file');
  } finally { await fs.rm(directory, {recursive:true, force:true}); }
});
