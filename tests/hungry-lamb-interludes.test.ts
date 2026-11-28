import assert from 'node:assert/strict';
import test from 'node:test';
import { applyHungryLambInterludes, hungryLambChapterId, hungryLambScreenTextId } from '../scripts/lib/hungry-lamb-interludes';
import type { HungryLambAssetLoader } from '../scripts/lib/hungry-lamb-source';
import { draftExtension } from '../src/core/extension-authoring';
import { createProject, type Asset, type Project, type UiComponent, type VariableValue } from '../src/core/model';
import { expandPreviewActions, previewActionContext } from '../src/core/preview-actions';
import { projectGraphs } from '../src/core/project-resources';
import { visualPhasePose } from '../src/core/visual-transitions';

const structure: HungryLambAssetLoader = async () => ({ id: 'omitted_asset', name: '', path: '', kind: 'image' });

function chapterFrame(project: Project, inputs: Record<string, VariableValue>) {
  const context = previewActionContext(project);
  const actions = expandPreviewActions(project, [{ kind: 'blueprint', blueprintId: hungryLambChapterId, inputs }], context);
  assert.ok(!context.incomplete);
  const frame = actions.find(action => action.kind === 'visual');
  assert.ok(frame?.children);
  return { frame, children: frame.children, tail: actions.at(-1) };
}

test('可选演出不修改主菜单、章节页、剧情与流程；名单保留作者的文字，退出只返回调用处', async () => {
  const project = createProject('自己的作品');
  const menu: UiComponent = { id: 'own_start', kind: 'button', page: 'main', action: 'start', text: '开场', x: 0, y: 0, width: 1, height: 1 };
  project.ui.components.push(menu, { ...menu, id: 'own_credits', kind: 'staffRoll', page: 'staff', action: undefined, text: '制作\n\n排版　海青\n校对　北舟' });
  project.ui.pages = { chapterTitle: { layout: 'native', background: '#102030' } };
  const source = structuredClone(project);
  await applyHungryLambInterludes(project, structure);
  assert.deepEqual([project.entryId, project.nodes, project.chapters, project.scenes, project.gameFlow], [source.entryId, source.nodes, source.chapters, source.scenes, source.gameFlow]);
  assert.deepEqual(project.ui.components.filter(part => part.page === 'main'), [menu]);
  assert.deepEqual(project.ui.pages?.chapterTitle, source.ui.pages?.chapterTitle);
  assert.equal(project.ui.components.some(part => part.page === 'chapterTitle'), false);
  assert.equal(project.ui.pages?.staff?.layout, 'custom');
  const staff = project.ui.components.filter(part => part.page === 'staff');
  assert.equal(staff.find(part => part.kind === 'staffRoll')?.text, '制作\n\n排版　海青\n校对　北舟');
  assert.deepEqual(staff.filter(part => part.action).map(part => part.action), ['return']);
  const back = staff.find(part => part.action === 'return')!;
  assert.deepEqual([back.x, back.y, back.width, back.height], [(1920 - 262.07) / 1920, 108 / 1080, 262.07 / 1920, 75.854 / 1080]);
  const once = structuredClone(project);
  await assert.rejects(applyHungryLambInterludes(project, structure), /不覆盖/);
  assert.deepEqual(project, once);
});

test('章节演出可独立导出，标题、说明、调用方背景和时长实际传到可编辑时间轴', async () => {
  const project = createProject();
  await applyHungryLambInterludes(project, structure);
  const graphs = projectGraphs(project);
  assert.deepEqual(graphs.map(graph => graph.id), [hungryLambChapterId, hungryLambScreenTextId]);
  assert.ok(graphs[0].timeline?.tailNodeId);
  assert.equal(graphs[0].nodes.some(node => node.type === 'showChapter'), false);
  assert.deepEqual(graphs[0].exposedInputs.map(pin => pin.id), ['title', 'subtitle', 'background', 'duration']);
  assert.ok(!JSON.stringify(project).includes('omitted_asset'));
  const draft = draftExtension(project, { pages: ['staff'], blueprints: [hungryLambChapterId, hungryLambScreenTextId] },
    { id: 'test.lamb-interlude', version: '1.0.0', name: '可选演出', author: '测试', license: '测试许可' });
  assert.deepEqual(draft.problems, []);
  assert.ok(!draft.contents!.resources.some(resource => resource.kind === 'asset'));
  const empty = chapterFrame(project, {});
  assert.deepEqual(empty.children.filter(part => part.content === 'text').map(part => part.text), ['章节标题', '']);
  project.assets.push({ id: 'my_background', name: '河湾', kind: 'image', path: 'assets/my-background.png' });
  const { frame, children, tail } = chapterFrame(project, { title: '风起河湾', subtitle: '冬月初四', background: 'my_background', duration: 8 });
  assert.equal(frame.duration, 8);
  assert.ok(children.every(part => part.duration === 8));
  assert.deepEqual(children.filter(part => part.content === 'text').map(part => part.text), ['风起河湾', '冬月初四']);
  assert.equal(children.find(part => part.name === '章节背景')?.assetId, 'my_background');
  const title = children.find(part => part.name === '章节名')!;
  assert.equal(title.width, 336 * 1.99 / 1920);
  assert.equal(title.curves?.x?.[0].value, (823 - 336 * 1.99 / 2) / 1920);
  assert.equal(title.curves?.x?.at(-1)?.value, (960 - 336 * 1.99 / 2) / 1920);
  assert.equal(tail?.kind === 'pause' && tail.seconds, 8);
});

test('本机只取章节背景、遮罩底纹和字体，不载入剧情题字、原名单或原曲', async () => {
  const project = createProject();
  const requested: string[] = [];
  await applyHungryLambInterludes(project, async (root, relative, category) => {
    assert.equal(root, 'project'); requested.push(relative);
    const asset: Asset = { id: `interlude_media_${requested.length}`, name: relative, path: `assets/${relative.split('/').at(-1)}`,
      kind: category === 'font' ? 'font' : 'image', category };
    project.assets.push(asset); return asset;
  });
  assert.deepEqual(requested, ['Assets/Resources/title/chapterbg/BG_Liang_0.png', 'Assets/Resources/title/titlebg/TitleBG_Liang.png',
    'Assets/Texture2D/chapter_img_mask2.png', 'Assets/Font/SourceHanSerifSC-SemiBold_1.otf', 'Assets/Font/ChillKai_Big5.ttf']);
  const { children } = chapterFrame(project, {});
  assert.equal(children.find(part => part.name === '章节背景')?.assetId, 'interlude_media_1');
  const band = children.find(part => part.name === '题签底纹');
  assert.deepEqual([band?.assetId, band?.maskAssetId], ['interlude_media_2', 'interlude_media_3']);
  assert.ok(children.filter(part => part.content === 'text').every(part => part.fontAssetId === 'interlude_media_4'));
  assert.equal(projectGraphs(project).find(graph => graph.id === hungryLambScreenTextId)?.exposedInputs.find(pin => pin.id === 'font')?.defaultValue, 'interlude_media_5');
});

test('屏幕文字只叠加作者文字；颜色、字号、字体和三段独立秒数实际决定显示与剧情等待', async () => {
  const project = createProject();
  await applyHungryLambInterludes(project, structure);
  project.assets.push({ kind: 'font', id: 'own_font', name: '自选字体', path: 'assets/own.ttf' });
  const graph = projectGraphs(project).find(item => item.id === hungryLambScreenTextId)!;
  assert.ok(graph.timeline);
  assert.deepEqual(graph.exposedInputs.map(pin => pin.id), ['text', 'color', 'font_size', 'font', 'fade_in', 'hold', 'fade_out']);
  function show(inputs: Record<string, VariableValue>) {
    const context = previewActionContext(project);
    const actions = expandPreviewActions(project, [{ kind: 'blueprint', blueprintId: graph.id, inputs }], context);
    assert.ok(!context.incomplete);
    assert.deepEqual(actions.map(action => action.kind), ['visual', 'pause']);
    const [visual, tail] = actions; assert.ok(visual.kind === 'visual' && visual.content === 'text' && tail.kind === 'pause');
    return { visual, elapsed: tail.seconds };
  }
  const defaults = show({});
  assert.deepEqual([defaults.visual.color, defaults.visual.fontSize, defaults.visual.visualTransitions?.enter?.duration,
    defaults.visual.visualTransitions?.exit?.duration, defaults.elapsed], ['#ffffff', 72, 2, 2, 5]);
  for (const [color, fontSize, fadeIn, hold, fadeOut] of [
    ['#ffffff', 64, 3, 2, 3], ['#000000', 216, 3, 2, 3], ['#ffffff', 72, 2, 1, 2]
  ] as const) {
    const { visual, elapsed } = show({ color, font_size: fontSize, fade_in: fadeIn, hold, fade_out: fadeOut });
    const duration = fadeIn + hold + fadeOut;
    assert.deepEqual([visual.color, visual.fontSize, visual.visualTransitions?.enter?.duration, visual.visualTransitions?.exit?.duration,
      visual.duration, elapsed], [color, fontSize, fadeIn, fadeOut, duration, duration]);
  }
  const { visual, elapsed } = show({ text: '风向已变\n写于河湾', color: '#223344', font_size: 89, font: 'own_font', fade_in: .5, hold: 1.25, fade_out: .25 });
  assert.deepEqual([visual.text, visual.color, visual.fontSize, visual.fontAssetId], ['风向已变\n写于河湾', '#223344', 89, 'own_font']);
  assert.deepEqual([visual.width, visual.height, visual.textAlign, visual.textVerticalAlign], [1, 546.2963 / 1080, 'center', 'center']);
  assert.deepEqual([visual.duration, elapsed], [2, 2]);
  assert.deepEqual([.25, 1, 1.875].map(at => visualPhasePose(visual, at).opacity), [.5, 1, .5]);
  const noFade = show({ fade_in: 0, fade_out: 0, hold: 3 });
  assert.deepEqual([noFade.elapsed, noFade.visual.visualTransitions?.enter?.duration, noFade.visual.visualTransitions?.exit?.duration], [3, 0, 0]);
});
