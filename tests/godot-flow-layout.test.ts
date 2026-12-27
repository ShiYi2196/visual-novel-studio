import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject, projectSchema, type PassageNode, type Project, type UiComponent } from '../src/core/model';
import { playerFlowViews } from '../src/core/player-flow-content';
import { pageAndBindingFormat } from '../src/core/project-format';
import { godotFlowLayout } from '../src/runtime/godot-flow-layout';

function fixture() {
  const project = createProject('潮汐');
  const sceneId = project.scenes[0].id;
  const base = (id: string) => ({ id, name: '内部名称' + id, sceneId, x: 0, y: 0 });
  const passage = (id: string, name: string, next: string): PassageNode => ({
    ...base(id), kind: 'passage', next, flowchart: { visible: true, name },
    lines: [{ id: `${id}_line`, text: '保密对白', actions: [] }],
  });
  project.chapters[0].name = '内部章节';
  project.chapters[0].flowchart = { name: '序章｜出航' };
  project.entryId = 'start';
  project.nodes = [
    { ...base('start'), kind: 'start', next: 'fork' },
    { ...base('fork'), kind: 'choice', prompt: '保密提问', choices: [
      { id: 'go_west', text: '保密选项一', target: 'west' }, { id: 'go_east', text: '保密选项二', target: 'east' },
    ] },
    passage('east', '东岸', 'finish'), passage('west', '西岸', 'finish'),
    { ...base('finish'), kind: 'end', flowchart: { visible: true, name: '归港' } },
  ];
  const component: UiComponent = {
    id: 'map', kind: 'flowchart', page: 'flowchart', text: '内部控件文字', x: .125, y: .1, width: .75, height: .75,
    list: { layout: 'flow' },
  };
  project.ui.components = [component];
  return { project, component, base, passage };
}

function assets(project: Project, images: string[], fonts: string[] = []) {
  project.assets = [
    ...images.map(id => ({ id, name: id, kind: 'image' as const, path: `assets/${id}.png` })),
    ...fonts.map(id => ({ id, name: id, kind: 'font' as const, path: `assets/${id}.ttf` })),
  ];
}

function compile(project: Project) {
  const source = projectSchema.parse({ ...project, schemaVersion: pageAndBindingFormat(project) });
  const original = structuredClone(source);
  const component = source.ui.components[0] ?? source.ui.customPages[0].components[0];
  const media: string[] = [];
  const graph = godotFlowLayout(source, component, (id, kind) => media.push(`${kind}:${id}`));
  assert.ok(graph);
  assert.deepEqual(source, original);
  const json = JSON.stringify(graph);
  assert.deepEqual(JSON.parse(json), graph);
  assert.doesNotMatch(json, /:null\b|内部|保密|fork|go_west|go_east|_line|assets\//);
  assert.doesNotMatch(json, /"(locations|callLocations|nodeIds|paths|via|label|chapter|kind|title|action|styleId|owner|targetId|sourceEntryId)":/);
  assert.equal(new Set(media).size, media.length);
  return { graph, media: media.sort() };
}

test('横向分支图使用组件内像素视口，略过隐藏选择并保留分支与汇合', () => {
  const { graph, media } = compile(fixture().project);
  assert.deepEqual(media, []);
  assert.deepEqual(graph.viewport, { x: 16, y: 0, width: 904, height: 472 });
  assert.deepEqual(graph.scrollbar, { x: 16, y: 480, width: 904, height: 16 });
  assert.deepEqual([graph.vertical, graph.verticalBar, graph.controls, graph.showProgress], [false, true, true, false]);
  assert.deepEqual([graph.lockUnread, graph.lockedNode, graph.lockedLine, graph.lockedCaption], [false, 'show', 'show', '未到达']);
  assert.deepEqual(graph.line, { width: 4, color: '#8c7963' });
  assert.equal(graph.appearances.length, 1);
  assert.deepEqual(graph.views.map(view => view.id), ['']);
  const [root] = graph.views;
  assert.deepEqual([root.width, root.height], [1370, 506]);
  assert.deepEqual(root.nodes[0], { id: 'start', name: '序章 出航', parts: ['序章', '出航'], x: 60, y: 213, width: 350, height: 80, appearance: 0 });
  assert.deepEqual(root.edges.map(edge => `${edge.from}>${edge.to}`).sort(), ['east>finish', 'start>east', 'start>west', 'west>finish']);
  assert.deepEqual(root.edges.find(edge => edge.to === 'west'), {
    from: 'start', to: 'west', points: [[410, 253], [460, 253], [460, 83], [510, 83]], endpoints: [{ from: 'start', to: 'west' }],
  });
});

test('纵向布局按手动位置重算曲线与边界，保留滚动条、标记、空锁定标题和连线纹理', () => {
  const { project, component } = fixture();
  assets(project, ['track', 'thumb', 'held', 'marker', 'across', 'down']);
  component.list = {
    layout: 'flow', flowDirection: 'vertical', itemWidth: 150, itemHeight: 50, gapX: 30, gapY: 70,
    flowViewport: { x: .125, y: .25, width: .75, height: .5 }, flowShowVerticalScrollbar: false, flowShowControls: false,
    showProgress: true, lockUnread: true, flowLockedLine: 'dim', flowLockedCaption: '',
    flowPositions: { east: { x: 2000, y: 1111 }, fork: { x: 9000, y: 9000 } },
    flowLineStyle: 'curve', flowLineWidth: 6, flowLineColor: '#123456', flowLineAssetId: 'across', flowVerticalLineAssetId: 'down',
    flowScrollbar: { rect: { x: .25, y: .875, width: .5, height: .0625 }, trackId: 'track', trackHeight: 3, thumbHeight: 28,
      thumb: { idle: 'thumb', pressed: 'held', fit: 'contain', brightness: { idle: .8, disabled: undefined } } },
    flowCurrentMarker: { assetId: 'marker', rect: { x: -.1, y: 0, width: 1.2, height: 1 } },
  };
  const { graph, media } = compile(project);
  assert.deepEqual(graph.viewport, { x: 120, y: 135, width: 720, height: 270 });
  assert.deepEqual(graph.scrollbar, { x: 240, y: 472.5, width: 480, height: 33.75 });
  assert.deepEqual(graph.scrollStyle, JSON.parse(JSON.stringify(component.list.flowScrollbar)));
  assert.deepEqual(graph.marker, component.list.flowCurrentMarker);
  assert.deepEqual(graph.line, { width: 6, color: '#123456', assetId: 'across', verticalAssetId: 'down' });
  assert.deepEqual([graph.vertical, graph.verticalBar, graph.controls, graph.showProgress], [true, false, false, true]);
  assert.deepEqual([graph.lockUnread, graph.lockedLine, graph.lockedCaption], [true, 'dim', '']);
  assert.deepEqual(media, ['image:across', 'image:down', 'image:held', 'image:marker', 'image:thumb', 'image:track']);
  const [root] = graph.views;
  assert.deepEqual([root.width, root.height], [2210, 1221]);
  assert.equal(root.nodes.find(node => node.id === 'west')!.y, 180);
  const curve = root.edges.find(edge => edge.to === 'east')!;
  assert.ok(curve.points.length > 4);
  assert.deepEqual(curve.points.at(-1), [2075, 1111]);
});

test('页面主题、节点预设和章节与结局底图各按编辑器优先级应用，只登记使用的素材', () => {
  const { project, component, passage } = fixture();
  assets(project, ['paper', 'hover', 'ink', 'locked', 'chapter', 'ending', 'unused'], ['global', 'local', 'book', 'number', 'unused_font']);
  component.page = 'custom';
  component.style = { opacity: .4, playerOpacity: true, borderWidth: 3, letterSpacing: 1, hoverTextColor: '#aabbcc',
    selectedTextColor: '#ffeedd', disabledTextColor: '#cccccc', background: '#121212', pressedBackground: '#343434' };
  component.skin = { idle: 'paper', hover: 'hover', fit: 'nineSlice', borders: { left: 5, right: 5, top: 6, bottom: 6 } };
  component.list = { layout: 'flow', lockUnread: true, flowChapterSkin: { idle: 'chapter' }, flowEndSkin: { idle: 'ending', hideText: true } };
  project.ui.components = [];
  project.ui.fontAssetId = 'global';
  project.ui.customPages = [{ id: 'atlas', name: '航海日志', modal: true, components: [component],
    appearance: { fontAssetId: 'local', fontSize: 31, textColor: '#abcdef', accent: '#445566' } }];
  project.ui.flowStyles = [
    { id: 'intro', name: '内部预设', skin: { idle: 'ink', disabled: 'locked', fit: 'cover' }, style: {
      fontAssetId: 'book', fontSize: 36, opacity: .85, captionParts: [{ fontAssetId: 'unused_font' },
        { fontAssetId: 'number', fontSize: 20, gap: 0 }, { color: '#abcdef', letterSpacing: 2 }],
    } },
    { id: 'unused_style', name: '内部备用', skin: { idle: 'unused' } },
  ];
  project.chapters[0].flowchart!.styleId = 'intro';
  project.nodes[3] = { ...passage('west', '西岸', 'finish'), lines: [{ id: 'west_line', text: '', silent: true,
    actions: [{ kind: 'chapter', title: '保密章节', subtitle: '', duration: 1 }] }] };
  const { graph, media } = compile(project);
  const look = (id: string) => graph.appearances[graph.views[0].nodes.find(node => node.id === id)!.appearance];
  const ordinary = look('east');
  assert.deepEqual([ordinary.style.fontAssetId, ordinary.style.fontSize, ordinary.style.textColor, ordinary.style.align], ['local', 31, '#abcdef', 'center']);
  assert.deepEqual([ordinary.style.opacity, ordinary.style.playerOpacity, ordinary.style.borderColor], [1, false, '#445566']);
  assert.deepEqual(ordinary.colors, { idle: '#abcdef', hover: '#aabbcc', pressed: '#aabbcc', selected: '#ffeedd', disabled: '#cccccc' });
  assert.deepEqual(ordinary.fills, { idle: '#121212', hover: '#121212', pressed: '#343434', selected: '#445566', disabled: '#22282a' });
  assert.deepEqual(ordinary.skin.borders, component.skin.borders);
  assert.equal(ordinary.skin.pressed, 'hover');
  assert.ok(!Object.hasOwn(ordinary.skin, 'disabled'));
  const intro = look('start');
  assert.deepEqual([intro.style.fontAssetId, intro.style.fontSize, intro.style.letterSpacing, intro.style.opacity], ['book', 36, 1, .85]);
  assert.deepEqual(intro.style.captionParts, project.ui.flowStyles[0].style!.captionParts);
  assert.deepEqual([intro.skin.idle, intro.skin.disabled, intro.skin.fit], ['ink', 'locked', 'cover']);
  assert.equal(look('west').skin.idle, 'chapter');
  assert.equal(look('finish').skin.idle, 'ending');
  assert.deepEqual(media, ['font:book', 'font:local', 'font:number', 'image:chapter', 'image:ending', 'image:hover', 'image:ink', 'image:locked', 'image:paper']);
});

test('分段标题保留阴影颜色、扩展、柔化和偏移，节点预设可单独关闭阴影', () => {
  const { project, component } = fixture();
  component.style = { shadowColor: '#12345680', shadowX: -5.5, shadowY: 2, shadowOpacity: .9, shadowBlur: 14, shadowSpread: 4,
    outlineWidth: 1, outlineOpacity: .2, captionParts: [{ fontSize: 20 }, { fontSize: 30 }] };
  project.ui.flowStyles = [{ id: 'flat', name: '不显示阴影', style: { shadowOpacity: 0 } }];
  project.nodes.find(node => node.id === 'east')!.flowchart!.styleId = 'flat';
  const { graph } = compile(project);
  const style = (id: string) => graph.appearances[graph.views[0].nodes.find(node => node.id === id)!.appearance].style;
  const base = style('start');
  assert.deepEqual([base.shadowColor, base.shadowX, base.shadowY, base.shadowOpacity, base.shadowBlur, base.shadowSpread], ['#12345680', -5.5, 2, .9, 14, 4]);
  assert.deepEqual(base.captionParts, component.style.captionParts);
  assert.deepEqual([style('east').shadowOpacity, style('east').outlineWidth, style('east').outlineOpacity], [0, 1, .2]);
});

test('折叠分组保留独立坐标和每对真实解锁端点，展开组不额外导出子图', () => {
  const { project, component } = fixture();
  component.list = { layout: 'flow', lockUnread: true, flowLockedNode: 'hide', flowLockedLine: 'hide',
    flowContent: { mode: 'custom', custom: {
      entries: [{ nodeId: 'start', name: '启程' }, { nodeId: 'east', name: '甲', action: 'replay' },
        { nodeId: 'west', name: '乙', action: 'inspect' }, { nodeId: 'finish', name: '终点' }],
      groups: [
        { id: 'banks', name: '两岸', nodeIds: ['east', 'west'], position: { x: 600, y: 300 }, positions: { east: { x: 35, y: 45 } } },
        { id: 'expanded', name: '内部展开组', nodeIds: ['finish'], collapsed: false },
      ],
    } } };
  const { graph } = compile(project);
  assert.deepEqual([graph.lockUnread, graph.lockedNode, graph.lockedLine], [true, 'hide', 'hide']);
  assert.deepEqual(graph.views.map(view => view.id), ['', 'banks']);
  const [root, group] = graph.views;
  const card = root.nodes.find(node => node.id === 'banks')!;
  assert.deepEqual([card.x, card.y, card.viewId, card.memberIds], [600, 300, 'banks', ['east', 'west']]);
  assert.deepEqual(root.edges.find(edge => edge.from === 'banks')!.endpoints, [{ from: 'east', to: 'finish' }, { from: 'west', to: 'finish' }]);
  assert.deepEqual(group.nodes.map(node => node.name), ['甲', '乙']);
  assert.deepEqual(group.nodes.map(node => !!node.inspect), [false, true]);
  assert.deepEqual([group.nodes[0].x, group.nodes[0].y], [35, 45]);
  assert.deepEqual(group.edges, []);
});

test('两次调用共用正文和内层分组，调用点、标题解锁和后继保持独立', () => {
  const { project, component, base, passage } = fixture();
  project.nodes = [
    { ...base('start'), kind: 'start', next: 'first' },
    { ...base('first'), kind: 'call', target: 'letter', next: 'east' }, passage('east', '东岸', 'second'),
    { ...base('second'), kind: 'call', target: 'letter', next: 'finish' }, { ...base('finish'), kind: 'end' },
    passage('letter', '保密原题', 'tail'), passage('tail', '保密原题', 'leave'), { ...base('leave'), kind: 'return' },
  ];
  const bodyId = 'call-body:letter', groupId = 'group-view:call-body:letter:letters';
  component.list = { layout: 'flow', lockUnread: true, flowContent: { mode: 'custom', custom: {
    entries: [{ nodeId: 'start', name: '启程' }, { nodeId: 'east', name: '中途' }, { nodeId: 'finish', name: '终点' },
      { nodeId: 'letter', name: '寄｜书' }, { nodeId: 'tail', name: '落款' }],
    positions: { 'call:first': { x: 100, y: 200 }, 'call:second': { x: 900, y: 500 } },
    groups: [{ id: 'letters', name: '书信', nodeIds: ['letter', 'tail'] }],
    views: { [bodyId]: { [groupId]: { x: 80, y: 90 } }, [groupId]: { letter: { x: 40, y: 50 } } },
  } } };
  const { graph } = compile(project);
  assert.deepEqual(graph.views.map(view => view.id), ['', bodyId, groupId]);
  const [root, body, group] = graph.views;
  const cards = root.nodes.filter(node => node.viewId === bodyId);
  assert.deepEqual(cards.map(node => node.callId), ['first', 'second']);
  assert.deepEqual(cards.map(node => [node.id, node.memberIds, node.captionId, node.x, node.y]), [
    ['call:first', ['first'], 'letter', 100, 200], ['call:second', ['second'], 'letter', 900, 500],
  ]);
  assert.deepEqual(cards[0].parts, ['寄', '书']);
  assert.deepEqual(root.edges.filter(edge => edge.from.startsWith('call:')).map(edge => [edge.to, edge.endpoints]), [
    ['east', [{ from: 'first', to: 'east' }]], ['finish', [{ from: 'second', to: 'finish' }]],
  ]);
  assert.deepEqual(body.nodes.map(node => [node.viewId, node.x, node.y]), [[groupId, 80, 90]]);
  assert.deepEqual([group.nodes[0].id, group.nodes[0].x, group.nodes[0].y], ['letter', 40, 50]);
  assert.deepEqual(group.edges.map(edge => [edge.from, edge.to]), [['letter', 'tail']]);
  assert.equal(graph.appearances.length, 1);
});

test('复用调用方筛过的投影，按实际组件尺寸计算视口并保留投影原值', () => {
  const { project, component } = fixture();
  const projection = playerFlowViews(project, component);
  projection.root.edges = projection.root.edges.filter(edge => edge.to !== 'west');
  const original = structuredClone(projection);
  const frame = { ...component, width: 800 / project.width, height: 400 / project.height };
  const graph = godotFlowLayout(project, frame, () => assert.fail('不应登记素材'), projection);
  assert.ok(graph);
  assert.deepEqual(graph.viewport, { x: 16, y: 0, width: 744, height: 332 });
  assert.deepEqual(graph.views[0].edges.filter(edge => edge.from === 'start').map(edge => edge.to), ['east']);
  assert.deepEqual(projection, original);
});

test('目录模式和空自定义图跳过布局与素材登记', () => {
  const { project, component } = fixture();
  assets(project, ['paper']);
  component.skin = { idle: 'paper' };
  const unexpected = () => assert.fail('不应登记素材');
  component.list = { layout: 'grid' };
  assert.equal(godotFlowLayout(project, component, unexpected), undefined);
  component.list = { layout: 'flow', flowContent: { mode: 'custom', custom: { entries: [] } } };
  assert.equal(godotFlowLayout(project, component, unexpected), undefined);
});
