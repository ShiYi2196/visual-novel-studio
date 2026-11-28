import assert from 'node:assert/strict';
import test from 'node:test';
import { buildExtension, shareableFlowStyles } from '../src/core/extension-authoring';
import { createProject, type Asset, type Project, type StoryNode } from '../src/core/model';
import { flowEdgeUnlocked, storyFlowLayout } from '../src/core/story-flow';
import { storyMenuEntries } from '../src/core/story-menu';
import { applyHungryLambFlow } from '../scripts/lib/hungry-lamb-flow';
import type { HungryLambAssetLoader } from '../scripts/lib/hungry-lamb-source';

function routeProject() {
  const project = createProject('原创路线测试');
  project.width = 1920;
  project.height = 1080;
  const camp = 'scene_cliff_camp';
  project.chapters = [{ id: 'trip', name: '城外' }];
  project.scenes = [{ id: 'road', chapterId: 'trip', name: '夜路' }, { id: camp, chapterId: 'trip', name: '篝火' }];
  project.entryId = 'entrance';
  const passage = (id: string, name: string, sceneId: string, next: string): StoryNode => ({ id, kind: 'passage', name, x: 0, y: 0, sceneId, next,
    lines: [{ id: `${id}_line`, text: name + '。', actions: [] }] });
  project.nodes = [
    { kind: 'start', id: 'entrance', name: '开始', sceneId: 'road', x: 0, y: 0, next: 'walk' },
    passage('walk', '夜行', 'road', 'arrival'), passage('arrival', '停步', camp, 'question'),
    { kind: 'choice', id: 'question', name: '决定', sceneId: camp, x: 0, y: 0, prompt: '做什么？', choices: [
      { id: 'first', text: '添火', target: 'fire' }, { id: 'second', text: '递水', target: 'water' },
    ] },
    passage('fire', '火星', camp, 'dawn'), passage('water', '水囊', camp, 'dawn'), passage('dawn', '天亮', camp, 'end'),
    { kind: 'end', id: 'end', name: '结束', sceneId: camp, x: 0, y: 0 },
  ];
  project.ui.components.push({ id: 'gallery_entry', page: 'gallery', kind: 'button', action: 'music', name: '音乐', text: '音乐', x: 0, y: 0, width: .12, height: .08 });
  project.ui.pages = { gallery: { layout: 'custom', background: '#123456' } };
  return project;
}

function sourceFixture(project: Project) {
  const sources = new Map<string, Asset>();
  const load: HungryLambAssetLoader = async (root, relative, category) => {
    const key = `${root}/${relative}`, existing = sources.get(key);
    if (existing) return existing;
    const name = relative.split('/').at(-1)!;
    const asset: Asset = { id: `sample_${sources.size}`, name, category, path: 'assets/' + name, kind: category === 'font' ? 'font' : category === 'sound' ? 'audio' : 'image' };
    project.assets.push(asset);
    sources.set(key, asset);
    return asset;
  };
  return { sources, load };
}

test('记忆梳理使用本篇真实分支、汇合、重玩底景和已到达记录，不将原作章节或截图作为内容', async () => {
  const project = routeProject(), gallery = structuredClone(project.ui.components[0]), story = structuredClone(project.nodes);
  const { sources, load } = sourceFixture(project);
  await applyHungryLambFlow(project, load);
  const map = project.ui.components.find(component => component.id === 'hl_flow_routes')!;
  const entries = storyMenuEntries(project, 'flowchart');
  assert.deepEqual(entries.map(entry => [entry.id, entry.name]), [['entrance', '城外'], ['arrival', '篝火'], ['fire', '火星'], ['water', '水囊'], ['dawn', '天亮']]);
  assert.deepEqual(project.nodes.map(({ flowchart, ...node }) => node), story);
  assert.deepEqual(project.ui.components.filter(component => component.page === 'gallery'), [gallery]);
  assert.equal(project.ui.pages?.gallery?.background, '#123456');
  assert.equal(project.ui.pages?.flowchart?.layout, 'custom');
  assert.deepEqual([map.kind, map.list?.layout, map.list?.flowDirection, map.list?.lockUnread, map.list?.confirmJump, map.list?.showProgress], ['flowchart', 'flow', 'horizontal', true, true, true]);
  const graph = storyFlowLayout(project, map);
  assert.ok(graph.width > project.width);
  assert.deepEqual(graph.edges.map(edge => `${edge.from}:${edge.to}`).sort(), ['entrance:arrival', 'arrival:fire', 'arrival:water', 'fire:dawn', 'water:dawn'].sort());
  const seen = new Set(['entrance', 'walk', 'arrival', 'question', 'fire', 'dawn', 'end']);
  assert.deepEqual(graph.edges.map(edge => [edge.from, edge.to, flowEdgeUnlocked(edge, id => seen.has(id))]).filter(([, , unlocked]) => !unlocked), [['arrival', 'water', false], ['water', 'dawn', false]]);
  const sprite = (key: string) => sources.get(`sprites/PlotAndDialogue/${key}.png`)!.id;
  assert.equal(map.skin?.idle, sprite('flowchart_data_bg_L'));
  assert.equal(map.skin?.disabled, sprite('flowchart_data_lock_bg'));
  assert.equal(project.ui.flowStyles?.find(style => style.id === entries[2].styleId)?.skin?.idle, sprite('flowchart_data_bg_S'));
  assert.equal(project.ui.flowStyles?.find(style => style.id === entries[4].styleId)?.skin?.idle, sprite('flowchart_data_bg_NE'));
  assert.equal(project.ui.components.find(component => component.id === 'hl_flow_title')?.text, '记忆梳理');
  assert.equal(project.ui.components.find(component => component.id === 'hl_flow_back')?.action, 'return');
  assert.equal([...sources.keys()].some(source => /(?:UI_PlotMap|flowchart_data_title)/.test(source)), false);
  assert.deepEqual(project.scenes[1].entryActions, [{ kind: 'background', assetId: sources.get('project/Assets/Resources/starveling/texture/bg/山崖篝火夜.png')!.id, transition: 'none' }]);
  const generated = structuredClone(project);
  await applyHungryLambFlow(project, load);
  assert.deepEqual(project, generated);
});

test('再次生成不覆盖作者的可见性和场景入场画面；缺素材时不替换页面或改动剧本', async () => {
  const project = routeProject();
  const branch = project.nodes.find(node => node.id === 'water')!;
  branch.flowchart = { visible: false };
  project.scenes[1].entryActions = [{ kind: 'background', assetId: 'my_camp', transition: 'dissolve' }];
  const { sources, load } = sourceFixture(project);
  const before = structuredClone({ ui: project.ui, scenes: project.scenes, nodes: project.nodes });
  await assert.rejects(applyHungryLambFlow(project, (root, relative, category) => {
    if (relative.endsWith('plotmap_progressbar_bg.png')) throw new Error('缺少滑轨');
    return load(root, relative, category);
  }), /缺少滑轨/);
  assert.deepEqual({ ui: project.ui, scenes: project.scenes, nodes: project.nodes }, before);
  await applyHungryLambFlow(project, load);
  assert.deepEqual(branch.flowchart, { visible: false });
  assert.deepEqual(project.scenes[1].entryActions, before.scenes[1].entryActions);
  assert.equal(sources.has('project/Assets/Resources/starveling/texture/bg/山崖篝火夜.png'), false);
});

test('空白作品可逐项导出无媒体的分支和结局外观，不需要样例剧情为其占位', async () => {
  const project = createProject('空白结构包'), before = structuredClone(project.nodes);
  const omitted: HungryLambAssetLoader = async () => ({ id: 'hl_omitted_art', kind: 'image', name: '', path: '' });
  await applyHungryLambFlow(project, omitted);
  const offered = shareableFlowStyles(project);
  assert.deepEqual(offered, [{ id: 'hl_flow_branch_style', name: '记忆梳理 · 分支' }, { id: 'hl_flow_ending_style', name: '记忆梳理 · 结局' }]);
  assert.deepEqual(project.nodes, before);
  const surfaces = new Set<string>();
  for (const { id } of offered) {
    const built = buildExtension(project, { pages: [], blueprints: [], flowStyles: [id] }, {
      id: 'test.lamb-route', name: '路线外观', author: '测试', description: '独立外观', license: '测试', version: '1.0.0',
    }, {});
    assert.deepEqual(built.problems, []);
    assert.ok(built.project && built.manifest);
    assert.deepEqual(built.manifest.provides.map(item => item.id), [id]);
    assert.deepEqual(built.project.assets, []);
    assert.deepEqual(built.manifest.files, []);
    const styles = built.project.ui.flowStyles;
    assert.equal(styles?.length, 1);
    const [preset] = styles!;
    assert.equal(preset.id, id);
    assert.equal(preset.skin?.hideText, false);
    assert.equal(preset.skin?.idle, undefined);
    assert.ok(preset.style?.textColor && preset.style.background && preset.style.borderColor && preset.style.borderWidth);
    assert.notEqual(preset.style.textColor, preset.style.background);
    assert.notEqual(preset.style.hoverBackground, preset.style.background);
    surfaces.add(preset.style.background);
    assert.ok(built.project.nodes.every(node => !node.flowchart && (node.kind !== 'passage' || node.lines.every(line => !line.text))));
  }
  assert.equal(surfaces.size, 2);
});
