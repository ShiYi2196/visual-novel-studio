import assert from 'node:assert/strict';
import test from 'node:test';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createElement, type ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { createProject, type Project, type UiComponent } from '../src/core/model';
import { projectUiObjectComponents } from '../src/core/ui-object-projection';
import { uiInspectorButtonBehaviorSearchLabels, uiInspectorMemberSearch, uiInspectorSearchLabels, uiInspectorSoundSearchLabels, uiInspectorTextSearchLabels, type UiInspectorSearchGroup } from '../src/core/ui-inspector-search';
import { uiInspectorContentTitle, uiInspectorTextProperties, uiInspectorUsesTextSection } from '../src/core/ui-inspector-content';
import { uiInspectorSearchMatches } from '../src/core/ui-inspector-session';
import { uiInspectorMemberDescription } from '../src/core/ui-inspector-sections';
import { uiInspectorPartMatch } from '../src/core/ui-inspector-collection';
import { uiComponentKinds } from '../src/core/ui-component-catalog';
import { collectionSupports } from '../src/core/ui-collection-layout';
import { actionAdd, actionSlotsFixture, mountActionSlots } from './fixtures/ui-action-slots';

function component(kind: UiComponent['kind'], values: Partial<UiComponent> = {}): UiComponent {
  const identity = kind === 'panel'
    ? { id: 'owner', objectRoot: true as const, width: .2, height: .1 }
    : { id: 'control', objectId: 'owner', width: 1, height: 1 };
  return { ...identity, kind, page: 'main', text: '', x: 0, y: 0, ...values };
}

function projectedText() {
  const title = component('text');
  const peers = [component('panel'), component('button', { id: 'click' }), title];
  return projectUiObjectComponents(peers).find(item => item.id === title.id)!;
}
const groups: readonly UiInspectorSearchGroup[] = ['layout', 'visibility', 'content', 'appearance', 'interaction', 'collection-layout', 'children', 'bindings'];

type GroupRenderer = typeof import('../src/renderer/UiPropertyGroup') & typeof import('../src/renderer/UiInspectorContext');
let groupRendererPromise: Promise<GroupRenderer> | undefined;
type MemberRenderer = typeof import('../src/renderer/UiInlineObjectCards') & typeof import('../src/renderer/UiInspectorContext') & typeof import('../src/renderer/UiPropertyControl') & typeof import('../src/renderer/UiObjectComponents') & typeof import('../src/renderer/UiInspectorInteraction');
let memberRendererPromise: Promise<MemberRenderer> | undefined;

/** The real JSX and contexts share one in-memory bundle; no temporary files. */
function groupRenderer() {
  return groupRendererPromise ??= build({
    stdin: {
      contents: "export { UiPropertyGroup } from './src/renderer/UiPropertyGroup'; export { UiInspectorProvider, UiInspectorSearchScope } from './src/renderer/UiInspectorContext';",
      resolveDir: fileURLToPath(new URL('..', import.meta.url)), loader: 'ts',
    },
    bundle: true, write: false, platform: 'node', format: 'cjs', packages: 'external',
    loader: { '.css': 'empty' }, logLevel: 'silent',
  }).then(result => {
    const module = { exports: {} as GroupRenderer };
    new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
    return module.exports;
  });
}

function memberRenderer() {
  return memberRendererPromise ??= build({
    stdin: {
      contents: `
        export { UiInlineObjectCards } from './src/renderer/UiInlineObjectCards';
        export { UiInspectorProvider } from './src/renderer/UiInspectorContext';
        export { UiPropertyControlProvider } from './src/renderer/UiPropertyControl';
        export { UiObjectButtonBehaviors } from './src/renderer/UiObjectComponents';
        export { UiInspectorInteraction } from './src/renderer/UiInspectorInteraction';`,
      resolveDir: fileURLToPath(new URL('..', import.meta.url)), loader: 'ts',
    },
    bundle: true, write: false, platform: 'node', format: 'cjs',
    external: ['react', 'react/*', 'react-dom', 'react-dom/*'],
    loader: { '.css': 'empty' }, logLevel: 'silent',
  }).then(result => {
    const module = { exports: {} as MemberRenderer };
    new Function('module', 'exports', 'require', result.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
    return module.exports;
  });
}

const refuseEdits = () => { throw new Error('搜索不得修改工程'); };

function memberSearchMarkup(api: MemberRenderer, project: Project, root: UiComponent, query: string) {
  const fields = createElement(api.UiInlineObjectCards, {
    project, root, peers: project.ui.components, pageId: 'ui:main', query, memberLabels: new Map(),
    commit: refuseEdits, makeMemberCommit: () => refuseEdits, makeMemberEdit: () => refuseEdits,
    disabled: false, assetUrl: () => undefined, state: 'idle', controllerTitle: '页面控制器',
    arrangeEnabled: false, scrollEnabled: false, repeatEnabled: false,
    onEnableArrange: refuseEdits, onEnableScroll: refuseEdits, onEnableRepeat: refuseEdits,
  });
  return renderToStaticMarkup(createElement(api.UiInspectorProvider, { taskKey: 'member-search', query, children: fields }));
}

function interactionSearchMarkup(api: MemberRenderer, project: Project, target: UiComponent, query: string) {
  const props = { project, component: target, pageId: 'ui:main', edit: refuseEdits };
  const fields = target.kind === 'button'
    ? createElement(api.UiObjectButtonBehaviors, props)
    : createElement(api.UiInspectorInteraction, { ...props, commit: refuseEdits, assetUrl: () => undefined, includeVisibility: false });
  const controlled = createElement(api.UiPropertyControlProvider, { project, component: target, pageId: 'ui:main', commit: refuseEdits, children: fields });
  return renderToStaticMarkup(createElement(api.UiInspectorProvider, { taskKey: 'interaction-search', query, children: controlled }));
}

function groupState(markup: string, id: string) {
  const opening = [...markup.matchAll(/<details\b[^>]*>/g)].find(match => match[0].includes(`data-ui-inspector-group="${id}"`))?.[0];
  assert.ok(opening, `未挂载分组：${id}`);
  return { hidden: /\bhidden=""/.test(opening), open: /\bopen=""/.test(opening), matched: opening.includes('data-search-match="true"') };
}

function assertSoundBrowsers(markup: string, mode: 'inherit' | 'silent', context = '') {
  const fields = [...markup.matchAll(/<span\b[^>]*data-ui-sound-field="([^"]+)"[^>]*data-ui-sound-mode="([^"]+)"/g)];
  assert.deepEqual(fields.map(match => ({ label: match[1], mode: match[2] })), [
    { label: '点击时', mode }, { label: '鼠标移入时', mode },
  ], `${context}: 两种音效触发与当前选择`);
  const buttons = [...markup.matchAll(/<button\b[^>]*>/g)].map(match => match[0]);
  for (const label of ['点击时', '鼠标移入时']) {
    const button = buttons.find(opening => opening.includes(`aria-label="浏览${label}"`));
    assert.ok(button, `${context}: ${label}素材浏览入口`);
    assert.ok(button.includes('aria-haspopup="dialog"'), `${context}: ${label}打开素材浏览器`);
    assert.equal(/\bdisabled=""/.test(button), false, `${context}: ${label}允许配置`);
  }
}

function searchTree(api: GroupRenderer, query: string, mode: 'all' | 'title' = 'title') {
  const group = (id: string, title: string, searchKeywords: string, children: ReactNode, extra: Partial<Parameters<typeof api.UiPropertyGroup>[0]> = {}) => createElement(api.UiPropertyGroup, { key: id, id, title, searchKeywords, children, ...extra });
  const nested = group('font-deep', '逐段设置', '第 2 段字体 第 2 段字号', '字体字段');
  const advanced = group('font-advanced', '字间距', '字符留白', '字间距字段');
  const font = group('font', '文字字体', '字体 字号 第 2 段字体 第 2 段字号 字符留白', [nested, advanced]);
  const skin = group('skin', '节点底图', '普通图片 悬停图片', '图片字段', { defaultOpen: true });
  const frame = group('frame', '边框与圆角', '边框宽度 圆角', '边框字段');
  const effects = group('effects', '文字阴影', '阴影颜色 阴影柔化', '阴影字段');
  const parent = group('flow-style', '节点样式', '字体 字号 第 2 段字体 第 2 段字号 字符留白 普通图片 悬停图片 边框宽度 圆角 阴影颜色 阴影柔化', [font, skin, frame, effects], { searchChildren: mode, searchGroupNames: ['节点外观'], summary: '字体来自页面' });
  return renderToStaticMarkup(createElement(api.UiInspectorProvider, { taskKey: 'search-regression', query, children: parent }));
}

test('真实分组的精确搜索仅展开相关子组，聚合匹配与摘要不扩散', async () => {
  const api = await groupRenderer();
  const markup = searchTree(api, '字体');
  assert.deepEqual(groupState(markup, 'flow-style'), { hidden: false, open: true, matched: true });
  assert.deepEqual(groupState(markup, 'font'), { hidden: false, open: true, matched: true });
  assert.deepEqual(groupState(markup, 'font-deep'), { hidden: false, open: true, matched: true });
  for (const id of ['skin', 'frame', 'effects']) assert.equal(groupState(markup, id).hidden, true, id);
  const summary = searchTree(api, '页面');
  assert.equal(groupState(summary, 'flow-style').hidden, false);
  for (const id of ['font', 'skin', 'frame', 'effects']) assert.equal(groupState(summary, id).hidden, true, id);
});

test('真实分组明确组名和别名搜索展开整个子树，精确字段搜索穿过未打开的祖先', async () => {
  const api = await groupRenderer();
  for (const query of ['节点样式', '节点外观']) {
    const markup = searchTree(api, query);
    for (const id of ['flow-style', 'font', 'font-deep', 'font-advanced', 'skin', 'frame', 'effects']) assert.deepEqual(groupState(markup, id), { hidden: false, open: true, matched: true }, `${query}: ${id}`);
  }
  const deep = searchTree(api, '第 2 段字号');
  for (const id of ['flow-style', 'font', 'font-deep']) assert.equal(groupState(deep, id).open, true, id);
  for (const id of ['font-advanced', 'skin', 'frame', 'effects']) assert.equal(groupState(deep, id).hidden, true, id);
});

test('真实分组继承精确策略但默认保留旧祖先索引，搜索后恢复各组原来的折叠状态', async () => {
  const api = await groupRenderer();
  const legacyGroup = createElement(api.UiPropertyGroup, { id: 'legacy', title: '子对象', searchKeywords: '横向初始位置', children: createElement(api.UiPropertyGroup, { id: 'legacy-scroll', title: '裁剪与滚动', searchKeywords: '横向 纵向 位置', children: '初始位置字段' }) });
  const markup = renderToStaticMarkup(createElement(api.UiInspectorProvider, { taskKey: 'legacy-regression', query: '横向初始位置', children: legacyGroup }));
  assert.equal(groupState(markup, 'legacy-scroll').open, true);
  searchTree(api, '字体');
  const cleared = searchTree(api, '');
  assert.deepEqual(groupState(cleared, 'flow-style'), { hidden: false, open: false, matched: false });
  // lazy parents remain closed; this separate non-lazy tree lets React render
  // each descendant's own saved/default preference after the search is cleared.
  const reopened = renderToStaticMarkup(createElement(api.UiInspectorProvider, { taskKey: 'search-regression', query: '', children: createElement(api.UiPropertyGroup, { id: 'flow-style', title: '节点样式', lazy: false, children: [
    createElement(api.UiPropertyGroup, { key: 'font', id: 'font', title: '文字字体', children: '字体字段' }),
    createElement(api.UiPropertyGroup, { key: 'skin', id: 'skin', title: '节点底图', defaultOpen: true, children: '图片字段' }),
  ] }) }));
  assert.equal(groupState(reopened, 'font').open, false);
  assert.equal(groupState(reopened, 'skin').open, true);
});

test('搜索完整中文标签可跨过未挂载的外层组', () => {
  const project = createProject(), root = component('panel'), text = component('text');
  for (const name of ['父对象', '控件整体旋转', '横向附加偏移']) assert.equal(uiInspectorSearchMatches(name, uiInspectorSearchLabels(project, root, 'layout')), true, name);
  for (const name of ['容器滚动方向', '横向初始位置']) assert.equal(uiInspectorSearchMatches(name, uiInspectorSearchLabels(project, root, 'children')), true, name);
  for (const name of ['阴影柔化', '阴影扩展', '文字对齐', '描边不透明度']) assert.equal(uiInspectorSearchMatches(name, uiInspectorSearchLabels(project, text, 'content')), true, name);
  const image = component('image', { style: { imageFit: 'nineSlice' } });
  for (const name of ['四角', '切片', '源图像素']) assert.equal(uiInspectorSearchMatches(name, uiInspectorSearchLabels(project, image, 'content')), true, name);
});

test('按实际输入能力归组，滑条尺寸不混入输入框或范围组', () => {
  const project = createProject();
  project.variables.push({ id: 'name_input', name: '姓名', type: 'string', initial: '', persistent: false });
  const slider = component('preference', { page: 'preferences', preference: 'musicVolume' });
  const input = component('preference', { parameterId: 'name_input' });
  assert.equal(uiInspectorSearchMatches('滑条尺寸', uiInspectorSearchLabels(project, slider, 'appearance')), true);
  assert.equal(uiInspectorSearchMatches('滑条尺寸', uiInspectorSearchLabels(project, slider, 'content')), false);
  assert.equal(uiInspectorSearchMatches('滑条尺寸', uiInspectorSearchLabels(project, input, 'appearance')), false);
  assert.equal(uiInspectorSearchMatches('输入最大长度', uiInspectorSearchLabels(project, input, 'content')), true);
  assert.equal(uiInspectorSearchMatches('控件范围下限', uiInspectorSearchLabels(project, slider, 'content')), true);
  assert.equal(uiInspectorSearchMatches('反向滑条', uiInspectorSearchLabels(project, slider, 'interaction')), true);
  assert.equal(uiInspectorSearchMatches('骨骼动画名称', uiInspectorSearchLabels(project, component('spine'), 'content')), true);
  assert.equal(uiInspectorSearchMatches('名单文字', uiInspectorSearchLabels(project, component('staffRoll'), 'content')), true);
});

test('普通文字不索引系统内容选项；只有已保存的旧绑定能查到相应名称', () => {
  const project = createProject();
  for (const page of ['main', 'say', 'messageBox', 'custom'] as const) {
    const labels = uiInspectorSearchLabels(project, component('text', { page }), 'content');
    for (const name of ['文字内容', '固定文字', '字体']) assert.ok(uiInspectorSearchMatches(name, labels), name);
    for (const name of ['文字来源', '默认文字来源', '当前对白', '当前说话人', '确认提示', '按钮悬停提示', '作品名称', '小游戏标题', '解除旧绑定']) {
      assert.equal(uiInspectorSearchMatches(name, labels), false, name);
    }
  }
  const legacy = uiInspectorTextSearchLabels(project, component('text', { page: 'say', binding: 'dialogue' }));
  for (const name of ['当前对白', '解除旧绑定']) assert.ok(uiInspectorSearchMatches(name, legacy), name);
  for (const name of ['文字来源', '当前说话人', '固定文字']) assert.equal(uiInspectorSearchMatches(name, legacy), false, name);
});

test('能力过滤不把字体显示给进度条，也保留暂不适用设置的查找入口', () => {
  const project = createProject(), progress = component('progress');
  assert.equal(uiInspectorSearchMatches('字体', uiInspectorSearchLabels(project, progress, 'appearance')), false);
  assert.equal(uiInspectorSearchMatches('鼠标经过图片', uiInspectorSearchLabels(project, projectedText(), 'appearance')), false);
  assert.equal(uiInspectorSearchMatches('外观预览状态', uiInspectorSearchLabels(project, component('text'), 'appearance')), false);
  const invalid = component('preference', { parameterId: 'deleted', controlRange: { min: 0, max: 100, step: 1 }, slider: { trackHeight: 12 } });
  assert.equal(uiInspectorSearchMatches('恢复绑定源范围', uiInspectorSearchLabels(project, invalid, 'content')), true);
  assert.equal(uiInspectorSearchMatches('已保存滑条外观', uiInspectorSearchLabels(project, invalid, 'appearance')), true);
  assert.equal(uiInspectorSearchMatches('滑块宽度', uiInspectorSearchLabels(project, invalid, 'appearance')), false);
});

test('部件和未知控件保留对应范围，搜索目录读取不修改工程', () => {
  const project = createProject(), saved = JSON.stringify(project), slots = component('saveSlots');
  assert.equal(uiInspectorSearchMatches('对白摘要字体', uiInspectorSearchLabels(project, slots, 'appearance')), true);
  assert.equal(uiInspectorSearchMatches('自定义缩略图位置', uiInspectorSearchLabels(project, slots, 'appearance')), true);
  assert.equal(uiInspectorSearchMatches('条目默认外观', uiInspectorSearchLabels(project, slots, 'appearance')), true);
  assert.equal(uiInspectorSearchMatches('每页行数', uiInspectorSearchLabels(project, slots, 'collection-layout')), true);
  assert.equal(uiInspectorSearchMatches('输入焦点', uiInspectorSearchLabels(project, slots, 'content')), false);
  const future = { ...component('panel'), kind: 'futureControl' as UiComponent['kind'] };
  assert.equal(uiInspectorSearchMatches('父对象', uiInspectorSearchLabels(project, future, 'layout')), true);
  assert.equal(JSON.stringify(project), saved);
});

test('当前对象布局和子对象容器功能分别可查，原有父级与高级变换不丢失', () => {
  const project = createProject(), panel = component('panel');
  const layout = uiInspectorSearchLabels(project, panel, 'layout'), children = uiInspectorSearchLabels(project, panel, 'children');
  for (const property of ['x', 'y', 'width', 'height', 'layer', 'layoutOrder', 'layoutRotation', 'scaleX', 'scaleY', 'anchorX', 'anchorY', 'pivotX', 'pivotY']) {
    assert.ok(layout.includes(property), property);
    assert.equal(children.includes(property), false, property);
  }
  for (const name of ['父对象', '相对父对象外框', '子对象放置位置', '跟随父级按钮状态']) {
    assert.equal(uiInspectorSearchMatches(name, layout), true, name);
    assert.equal(uiInspectorSearchMatches(name, children), false, name);
  }
  for (const property of ['layoutFlow', 'childGap', 'paddingLeft', 'paddingRight', 'paddingTop', 'paddingBottom', 'clipChildren', 'scrollMode', 'scrollX', 'scrollY']) {
    assert.ok(children.includes(property), property);
    assert.equal(layout.includes(property), false, property);
  }
  for (const name of ['子对象间距', '内边距', '容器滚动方向', '横向初始位置', '查看滚动范围', '添加子文字', '复制组件及子对象']) {
    assert.equal(uiInspectorSearchMatches(name, children), true, name);
    assert.equal(uiInspectorSearchMatches(name, layout), false, name);
  }
});

test('整体透明度与显示条件属于通用显示组，描边阴影透明度属于文字', () => {
  const project = createProject();
  for (const kind of ['button', 'text', 'saveSlots', 'flowchart'] as const) {
    const target = component(kind, { page: 'say' });
    for (const name of ['控件不透明度', '显示条件', '应用显示条件', '清除显示条件', '始终显示', '跟随玩家对话框透明度']) {
      const matches = groups.filter(group => uiInspectorSearchMatches(name, uiInspectorSearchLabels(project, target, group)));
      assert.deepEqual(matches, ['visibility'], `${kind}: ${name}`);
    }
  }
  for (const [target, name] of [[component('flowchart'), '整图不透明度'], [component('saveSlots'), '整个列表不透明度']] as const) {
    assert.deepEqual(groups.filter(group => uiInspectorSearchMatches(name, uiInspectorSearchLabels(project, target, group))), ['visibility']);
  }
  const text = component('text');
  assert.equal(uiInspectorSearchMatches('描边不透明度', uiInspectorSearchLabels(project, text, 'content')), true);
  assert.equal(uiInspectorSearchMatches('阴影不透明度', uiInspectorSearchLabels(project, text, 'content')), true);
  assert.equal(uiInspectorSearchMatches('阴影不透明度', uiInspectorSearchLabels(project, text, 'visibility')), false);
  assert.equal(uiInspectorSearchMatches('显示事件蓝图', uiInspectorSearchLabels(project, text, 'interaction')), false);
  assert.equal(uiInspectorSearchMatches('显示事件蓝图', uiInspectorSearchLabels(project, text, 'visibility')), false);
  const button = component('button');
  for (const name of ['enabledWhen', 'selectedWhen', '应用可操作条件', '清除选中状态条件']) {
    assert.deepEqual(groups.filter(group => uiInspectorSearchMatches(name, uiInspectorSearchLabels(project, button, group))), ['interaction'], name);
  }
});

test('属性联动独立于内容来源，控件范围和素材参数继续在内容中查找', () => {
  const project = createProject(), slider = component('preference', { preference: 'musicVolume' });
  for (const name of ['属性跟随参数', '参数绑定', '属性联动', '解除联动', '联动参数', '新建参数并联动']) {
    assert.deepEqual(groups.filter(group => uiInspectorSearchMatches(name, uiInspectorSearchLabels(project, slider, group))), ['bindings'], name);
  }
  for (const name of ['parameterId', '值来源', '绑定设置或参数', '控件范围下限', '控件数值范围', '恢复绑定源范围', '在参数集中查看']) {
    assert.deepEqual(groups.filter(group => uiInspectorSearchMatches(name, uiInspectorSearchLabels(project, slider, group))), ['content'], name);
  }
  const image = component('image', { assetParameterId: 'asset_parameter' });
  const video = component('video', { assetParameterId: 'asset_parameter' });
  for (const [target, names] of [
    [image, ['默认图片', '旧素材参数', '解除旧素材关联', '按下图标']],
    [video, ['视频来源', '素材绑定', '素材参数', '参数为空时显示']],
  ] as const) {
    for (const query of [...names, 'assetParameterId', '查看来源参数']) assert.deepEqual(groups.filter(group => uiInspectorSearchMatches(query, uiInspectorSearchLabels(project, target, group))), ['content'], query);
  }
  assert.equal(uiInspectorSearchMatches('图片来源', uiInspectorSearchLabels(project, image, 'content')), false);
});

test('集合排列从整控件几何中拆出，不把内部部件或容器字段混进列表排列', () => {
  const project = createProject(), save = component('saveSlots'), history = component('historyList'), choice = component('choiceList');
  for (const name of ['每行数量', '每页行数', '横向间距', '手动存档页数']) {
    assert.deepEqual(groups.filter(group => uiInspectorSearchMatches(name, uiInspectorSearchLabels(project, save, group))), ['collection-layout'], name);
  }
  const collection = uiInspectorSearchLabels(project, save, 'collection-layout');
  for (const name of ['横向位置', '控件整体旋转', '子对象间距', '父对象', '条目宽度', '条目高度', '分页位置', '对白摘要字体', '自定义缩略图位置']) assert.equal(uiInspectorSearchMatches(name, collection), false, name);
  for (const [target, name] of [
    [save, '条目宽度'], [save, '条目高度'], [save, '分页位置'], [save, '自定义存档日期位置'], [save, '存档日期字号'],
    [history, '姓名列宽度'], [history, '历史行最小高度'], [history, '历史行上下留白'], [history, '重播与收藏按钮大小'],
    [component('galleryGrid'), '最多同时显示页码'], [component('galleryGrid'), '页码按钮宽度'],
  ] as const) assert.deepEqual(groups.filter(group => uiInspectorSearchMatches(name, uiInspectorSearchLabels(project, target, group))), ['appearance'], name);
  assert.equal(uiInspectorSearchMatches('姓名／按钮间距', uiInspectorSearchLabels(project, history, 'collection-layout')), true);
  assert.equal(uiInspectorSearchMatches('条目宽度', uiInspectorSearchLabels(project, history, 'collection-layout')), false);
  assert.equal(uiInspectorSearchMatches('条目高度', uiInspectorSearchLabels(project, choice, 'appearance')), true);
  assert.equal(uiInspectorSearchMatches('每行数量', uiInspectorSearchLabels(project, choice, 'collection-layout')), false);
  assert.deepEqual(uiInspectorSearchLabels(project, component('panel'), 'collection-layout'), []);
});

test('列表标题、当前摘要、部件入口与编辑区共用描述，搜索不会创建列表默认值', () => {
  const project = createProject();
  for (const kind of uiComponentKinds.filter(kind => collectionSupports({ kind }))) {
    const list = component(kind);
    const before = structuredClone(list);
    const panel = uiInspectorMemberDescription(project, list);
    const search = uiInspectorMemberSearch(project, list, panel);
    assert.ok(panel.collection, kind);
    assert.equal(panel.sections.filter(section => section.defaultOpen).length, 1);
    for (const section of panel.sections) {
      assert.ok(section.editors.length, kind + section.title);
      assert.ok(search.labels.includes(section.title), kind + section.title);
      if (section.summary) assert.ok(search.labels.includes(section.summary), section.summary);
      const matches = panel.sections.filter(candidate => uiInspectorSearchMatches(section.title, search.sections.get(candidate.id)!));
      assert.deepEqual(matches.map(candidate => candidate.id), [section.id], kind + section.title);
    }
    const editors = panel.sections.flatMap(section => section.editors);
    assert.equal(new Set(editors).size, editors.length, kind);
    assert.equal(panel.sections.some(section => section.title === '列表交互'), kind !== 'choiceList', kind);
    assert.deepEqual(list, before);
  }
});

test('列表按浏览方式提供分页字段与部件，按真实开关显示从属设置', () => {
  const project = createProject();
  const list = component('voiceCollection', { list: { columns: 2 } });
  const scrolling = uiInspectorMemberDescription(project, list);
  const before = uiInspectorMemberSearch(project, list, scrolling);
  assert.equal(scrolling.summary, '2 列 · 滚动列表');
  for (const term of ['分页按钮', '每页行数', '删除收藏提示']) assert.equal(uiInspectorSearchMatches(term, before.labels), false, term);
  list.list = { ...list.list, rows: 4, voiceRemoveConfirm: true };
  const paged = uiInspectorMemberDescription(project, list);
  const after = uiInspectorMemberSearch(project, list, paged);
  assert.equal(paged.summary, '每页 2 列 × 4 行');
  for (const [term, section] of [['分页按钮', 'collection-appearance'], ['每页行数', 'collection-layout'], ['删除收藏提示', 'collection-interaction']]) {
    assert.deepEqual([...after.sections].filter(([, labels]) => uiInspectorSearchMatches(term, labels)).map(([id]) => id), [section], term);
  }
});

test('搜索部件字段可直接进入对应部件的位置或样式，多个部件匹配时保留选择', async () => {
  const api = await memberRenderer(), project = createProject(), root = component('panel');
  const save = component('saveSlots', { id: 'save' });
  project.ui.components = [root, save];
  const original = structuredClone(project);
  const { collection } = uiInspectorMemberDescription(project, save);
  assert.ok(collection);
  assert.deepEqual(uiInspectorPartMatch(save, collection, '自定义存档日期位置'), { part: 'date', reveal: 'layout' });
  assert.deepEqual(uiInspectorPartMatch(save, collection, '对白摘要字体'), { part: 'caption', reveal: 'appearance' });
  assert.equal(uiInspectorPartMatch(save, collection, '字号'), undefined);
  const markup = memberSearchMarkup(api, project, root, '对白摘要字体');
  assert.equal(groupState(markup, 'member-save-collection-appearance').open, true);
  assert.equal(groupState(markup, 'member-save-collection-common').hidden, true);
  assert.match(markup, /<option value="caption" selected="">对白摘要<\/option>/);
  assert.deepEqual(project, original);
});

test('从对象卡片搜索列表标题只打开对应栏目，共用外观与部件编辑入口平级', async () => {
  const api = await memberRenderer(), project = createProject();
  const host = component('panel');
  const chapter = component('chapterList', { id: 'chapters', name: '重温故事', list: { columns: 1, rows: 6 } });
  project.ui.components = [host, chapter, component('text', { id: 'caption', text: '目录' })];
  const before = structuredClone(project);
  const groups = ['content', 'layout', 'interaction', 'appearance', 'common'];
  for (const [query, section, field] of [
    ['列表内容', 'content', '显示已读和当前位置'], ['列表排列', 'layout', '章节列表浏览方式'],
    ['列表交互', 'interaction', '锁定未到达的剧情'], ['跳转前确认', 'interaction', '游戏中跳转前确认'],
    ['重温故事 点击音效', 'interaction', '浏览点击时'], ['条目与部件样式', 'appearance', '编辑列表部件'], ['条目默认外观', 'common', '字号'],
  ]) {
    const markup = memberSearchMarkup(api, project, host, query);
    assert.equal(groupState(markup, 'member-chapters').open, true, query);
    assert.equal(groupState(markup, 'member-caption').hidden, true, query);
    for (const group of groups) assert.equal(groupState(markup, 'member-chapters-collection-' + group).hidden, group !== section, query + group);
    assert.ok(markup.includes(field), query + field);
    assert.doesNotMatch(markup, /data-ui-inspector-group="interaction-more-chapters"|>条目排列<|>更多交互设置</);
  }
  const cleared = memberSearchMarkup(api, project, host, '');
  for (const group of groups) assert.equal(groupState(cleared, 'member-chapters-collection-' + group).open, group === 'content');
  assert.deepEqual(project, before);
});

test('图像、文字和点击的编辑入口随能力变化，保留值不冒充当前字段', async () => {
  const api = await memberRenderer(), project = createProject(), host = component('panel');
  const image = component('image', { id: 'picture', name: '头像', imageMode: 'color', assetId: 'portrait', skin: { hover: 'highlight' } });
  const text = component('text', { id: 'caption', name: '标题' });
  const click = component('button', { id: 'receiver', name: '返回', skin: { hideText: true }, buttonBehaviors: { sound: false, tooltip: false, shortcut: false },
    style: { background: '#00000000', hoverBackground: '#00000000', pressedBackground: '#00000000', selectedBackground: '#00000000', disabledBackground: '#00000000' } });
  project.ui.components = [host, image, text, click];
  const before = structuredClone(project);
  for (const query of ['默认图片', '图片缩放', '交互图标', '左右翻转', '图片加载成功时']) {
    const markup = memberSearchMarkup(api, project, host, query);
    assert.equal(groupState(markup, 'member-picture').hidden, true, query);
  }
  const color = memberSearchMarkup(api, project, host, '色块颜色');
  assert.match(color, /data-ui-design-field="background"/);
  assert.doesNotMatch(color, /data-ui-inspector-group="image-interaction-icons"/);
  const shadow = memberSearchMarkup(api, project, host, '标题 阴影柔化');
  assert.equal(groupState(shadow, 'appearance-text-effects').open, true);
  assert.equal(groupState(shadow, 'member-caption-visibility').hidden, true);
  assert.equal(groupState(shadow, 'member-caption-appearance').hidden, true);
  const shortcut = memberSearchMarkup(api, project, host, '启用快捷键');
  assert.equal(groupState(shortcut, 'interaction-more-receiver').open, true);
  assert.equal(groupState(shortcut, 'object-button-shortcut').open, true);
  assert.equal(groupState(shortcut, 'object-button-tooltip').hidden, true);
  assert.equal(groupState(shortcut, 'interaction-sounds').hidden, true);
  assert.doesNotMatch(shortcut, /member-receiver-(?:legacy-appearance|visibility)/);
  assert.deepEqual(project, before);
  image.imageMode = 'image';
  const picture = memberSearchMarkup(api, project, host, '按下图标');
  assert.equal(groupState(picture, 'image-interaction-icons').open, true);
  assert.equal(groupState(picture, 'member-picture-interaction').hidden, true);
  const event = memberSearchMarkup(api, project, host, '图片加载成功时');
  assert.equal(groupState(event, 'member-picture-interaction').open, true);
  assert.match(event, /aria-label="添加图片加载成功时事件"/);
});

test('点击卡片可通过步骤中的操作和参数名称查找，纯点击组件只显示自身能力', () => {
  const project = actionSlotsFixture();
  const button = project.ui.components.find(item => item.id === 'slot_blank')!;
  mountActionSlots(project, button, [actionAdd('add_total'), actionAdd('add_before', 'before')]);
  const before = structuredClone(project);
  const panel = uiInspectorMemberDescription(project, button);
  const search = uiInspectorMemberSearch(project, button, panel);
  assert.equal(panel.summary, '2 项点击操作');
  for (const term of ['修改作品参数', '执行次数', '请求次数', '更多交互设置']) {
    assert.equal(uiInspectorSearchMatches(term, search.labels), true, term);
    assert.deepEqual([...search.sections].filter(([, fields]) => uiInspectorSearchMatches(term, fields)).map(([id]) => id), ['interaction']);
  }
  assert.deepEqual(project, before);
});

test('接线接管值时隐藏原输入与条件索引，独立排版、外观和透明度仍能查找', () => {
  const project = createProject();
  const text = component('text', { text: '静态标题' });
  const panel = uiInspectorMemberDescription(project, text, { driven: ['text', 'visible'], source: '当前说话人', visibilitySource: '来自页面控制器' });
  const search = uiInspectorMemberSearch(project, text, panel);
  for (const term of ['固定文字', '静态标题', '显示条件']) assert.equal(uiInspectorSearchMatches(term, search.labels), false, term);
  for (const term of ['当前说话人', '文字排版', '字体', '控件不透明度', '来自页面控制器']) assert.equal(uiInspectorSearchMatches(term, search.labels), true, term);
  const progress = component('progress', { value: .5 });
  const linked = uiInspectorMemberDescription(project, progress, { driven: ['value'], source: '当前进度' });
  assert.equal(linked.fields.progress, false);
  const labels = uiInspectorMemberSearch(project, progress, linked).labels;
  assert.equal(uiInspectorSearchMatches('进度条初始值', labels), false);
  assert.equal(uiInspectorSearchMatches('填充颜色', labels), true);
});

test('已装文字的字体、对齐、颜色和效果统一在文字中查找，背景和图片仍可单独查找', () => {
  const project = createProject();
  for (const target of [component('button'), projectedText()]) {
    assert.equal(uiInspectorUsesTextSection(target), true);
    const content = uiInspectorSearchLabels(project, target, 'content'), appearance = uiInspectorSearchLabels(project, target, 'appearance');
    for (const property of uiInspectorTextProperties) {
      assert.ok(content.includes(property), `${target.kind}: ${property}`);
      assert.equal(appearance.includes(property), false, `${target.kind}: ${property}`);
    }
    for (const name of ['字体', '字号', '文字对齐', '居中', '鼠标经过文字颜色', '按住文字颜色', '开启文字颜色', '不可用文字颜色', '文字颜色状态', '阴影柔化', '描边不透明度', '恢复文字样式']) {
      assert.deepEqual(groups.filter(group => uiInspectorSearchMatches(name, uiInspectorSearchLabels(project, target, group))), ['content'], `${target.kind}: ${name}`);
    }
    for (const name of ['背景颜色', '圆角半径']) assert.equal(uiInspectorSearchMatches(name, appearance), true, `${target.kind}: ${name}`);
  }
  assert.equal(uiInspectorSearchMatches('普通图片', uiInspectorSearchLabels(project, component('button'), 'appearance')), true);
  const staff = component('staffRoll');
  assert.equal(uiInspectorContentTitle(staff), '文字');
  for (const name of ['名单文字', '字体', '字号', '文字颜色']) assert.deepEqual(groups.filter(group => uiInspectorSearchMatches(name, uiInspectorSearchLabels(project, staff, group))), ['content'], name);
});

test('移除标题的按钮不搜索隐藏文字及其参数，已保存关联保留修复入口', () => {
  const project = createProject();
  project.variables.push({ id: 'hidden_size', name: '隐藏标题字号来源', type: 'number', initial: 24, persistent: false });
  const hidden = component('button', { text: '恢复用标题', skin: { hideText: true }, style: { fontSize: 24, shadowBlur: 4 }, propertyControls: { fontSize: { mode: 'follow', parameterId: 'hidden_size' } } });
  const saved = JSON.stringify(hidden);
  assert.equal(uiInspectorContentTitle(hidden), undefined);
  assert.equal(uiInspectorUsesTextSection(hidden), false);
  assert.deepEqual(uiInspectorTextSearchLabels(project, hidden), []);
  assert.deepEqual(uiInspectorSearchLabels(project, hidden, 'content'), []);
  for (const name of ['字体', '字号', '文字颜色', '文字对齐', '文字效果', '文字描边', '文字阴影', '隐藏标题字号来源']) {
    assert.equal(uiInspectorSearchMatches(name, uiInspectorSearchLabels(project, hidden, 'appearance')), false, name);
  }
  assert.equal(uiInspectorSearchMatches('隐藏标题字号来源', uiInspectorSearchLabels(project, hidden, 'bindings')), true);
  assert.equal(uiInspectorSearchMatches('背景颜色', uiInspectorSearchLabels(project, hidden, 'appearance')), true);
  assert.equal(JSON.stringify(hidden), saved);
});

test('普通单状态文字不索引隐藏状态颜色，跟随父按钮的文字保留状态颜色和来源', () => {
  const project = createProject(), plain = component('text'), inherited = projectedText();
  for (const name of ['鼠标经过文字颜色', '按住文字颜色', '开启文字颜色', '不可用文字颜色', '文字颜色状态']) {
    assert.equal(uiInspectorSearchMatches(name, uiInspectorTextSearchLabels(project, plain)), false, name);
    assert.equal(uiInspectorSearchMatches(name, uiInspectorTextSearchLabels(project, inherited)), true, name);
  }
  project.variables.push({ id: 'title_color', name: '标题开启颜色来源', type: 'string', initial: '#abcdef', persistent: false });
  inherited.propertyControls = { selectedTextColor: { mode: 'sync', parameterId: 'title_color' } };
  for (const name of ['标题开启颜色来源', 'selectedTextColor', '同步', '与参数双向同步']) assert.equal(uiInspectorSearchMatches(name, uiInspectorTextSearchLabels(project, inherited)), true, name);
  assert.equal(uiInspectorSearchMatches('标题开启颜色来源', uiInspectorSearchLabels(project, inherited, 'appearance')), false);
  assert.equal(uiInspectorSearchMatches('标题开启颜色来源', uiInspectorSearchLabels(project, inherited, 'bindings')), true);
});

test('集合和系统组件的共用文字保持外观归属，标题组件索引自己的字段与来源', () => {
  const project = createProject();
  for (const kind of ['choiceList', 'saveSlots', 'historyList', 'preference', 'preferenceChoice', 'chapterTitle'] as const) {
    const target = component(kind, kind === 'preference' || kind === 'preferenceChoice' ? { preference: 'musicVolume' } : {});
    assert.equal(uiInspectorUsesTextSection(target), false, kind);
    for (const name of ['字体', '字号', '文字颜色']) {
      assert.equal(uiInspectorSearchMatches(name, uiInspectorSearchLabels(project, target, 'appearance')), true, `${kind}: ${name}`);
      assert.equal(uiInspectorSearchMatches(name, uiInspectorSearchLabels(project, target, 'content')), false, `${kind}: ${name}`);
    }
  }
  project.variables.push({ id: 'title_size', name: '本行字号来源', type: 'number', initial: 32, persistent: false });
  const root = component('panel');
  const title = component('text', { id: 'title', objectId: root.id, propertyControls: { fontSize: { mode: 'follow', parameterId: 'title_size' } } });
  const saved = JSON.stringify({ project, root, title });
  assert.deepEqual(uiInspectorTextSearchLabels(project, root), []);
  assert.deepEqual(uiInspectorTextSearchLabels(project, title), uiInspectorSearchLabels(project, title, 'content'));
  for (const name of ['字体', '字号', '文字对齐', '阴影柔化', '本行字号来源', '单向跟随参数']) assert.equal(uiInspectorSearchMatches(name, uiInspectorTextSearchLabels(project, title)), true, name);
  assert.equal(JSON.stringify({ project, root, title }), saved);
});

test('提示和按钮音效分别索引自身来源，音效归交互而文字栏目保持原有范围', () => {
  const project = createProject();
  project.variables.push(
    { id: 'tip_source', name: '按钮说明来源', type: 'string', initial: '按钮说明', persistent: false },
    { id: 'hover_source', name: '经过声音来源', type: 'asset', assetKind: 'audio', initial: '', persistent: false },
    { id: 'click_source', name: '激活声音来源', type: 'asset', assetKind: 'audio', initial: '', persistent: false },
    { id: 'size_source', name: '标题大小来源', type: 'number', initial: 24, persistent: false },
  );
  const target = component('button', { buttonBehaviors: { sound: true, tooltip: true, shortcut: true }, shortcut: 'enter', propertyControls: {
    tooltip: { mode: 'follow', parameterId: 'tip_source' }, hoverSound: { mode: 'follow', parameterId: 'hover_source' },
    clickSound: { mode: 'sync', parameterId: 'click_source' }, fontSize: { mode: 'follow', parameterId: 'size_source' },
  } });
  const saved = JSON.stringify({ project, target });
  const tooltip = uiInspectorButtonBehaviorSearchLabels(project, target, 'tooltip'), sound = uiInspectorSoundSearchLabels(project, target);
  for (const name of ['tooltip', '悬停提示', '按钮说明来源', '跟随', '单向跟随参数']) assert.equal(uiInspectorSearchMatches(name, tooltip), true, name);
  for (const name of ['hoverSound', 'clickSound', '按钮音效', '交互音效', '启用按钮音效', '点击时', '鼠标移入时', '悬停音效', '点击音效', '经过声音来源', '激活声音来源', '跟随', '同步', '与参数双向同步']) assert.equal(uiInspectorSearchMatches(name, sound), true, name);
  for (const name of ['经过声音来源', '激活声音来源', '标题大小来源', '快捷键']) assert.equal(uiInspectorSearchMatches(name, tooltip), false, name);
  for (const name of ['按钮说明来源', '标题大小来源', '快捷键']) assert.equal(uiInspectorSearchMatches(name, sound), false, name);
  for (const name of ['按钮说明来源', '经过声音来源', '激活声音来源']) {
    assert.equal(uiInspectorSearchMatches(name, uiInspectorSearchLabels(project, target, 'interaction')), name !== '按钮说明来源', name);
    assert.equal(uiInspectorSearchMatches(name, uiInspectorTextSearchLabels(project, target)), false, name);
    assert.equal(uiInspectorSearchMatches(name, uiInspectorSearchLabels(project, target, 'bindings')), true, name);
  }
  assert.deepEqual(uiInspectorButtonBehaviorSearchLabels(project, target, 'shortcut'), []);
  assert.equal(JSON.stringify({ project, target }), saved);
});

test('点击组件独立索引行为参数，卸下行为和无按钮对象不索引保留字段', () => {
  const project = createProject();
  project.variables.push(
    { id: 'parent_tip', name: '宿主提示来源', type: 'string', initial: '宿主', persistent: false },
    { id: 'child_tip', name: '点击层提示来源', type: 'string', initial: '点击层', persistent: false },
    { id: 'sibling_tip', name: '另一按钮提示来源', type: 'string', initial: '另一按钮', persistent: false },
  );
  const host = component('panel', { propertyControls: { tooltip: { mode: 'follow', parameterId: 'parent_tip' } } });
  const child = component('button', { id: 'click_part', objectId: host.id, skin: { hideText: true }, buttonBehaviors: { tooltip: true, sound: false }, propertyControls: { tooltip: { mode: 'sync', parameterId: 'child_tip' } } });
  const other = component('panel', { id: 'other_owner' });
  const sibling = component('button', { id: 'other_button', objectId: other.id, propertyControls: { tooltip: { mode: 'follow', parameterId: 'sibling_tip' } } });
  project.ui.components = [host, child, other, sibling];
  const labels = uiInspectorButtonBehaviorSearchLabels(project, child, 'tooltip');
  assert.equal(uiInspectorSearchMatches('点击层提示来源', labels), true);
  for (const name of ['宿主提示来源', '另一按钮提示来源']) assert.equal(uiInspectorSearchMatches(name, labels), false, name);
  assert.deepEqual(uiInspectorButtonBehaviorSearchLabels(project, host, 'tooltip'), []);
  child.buttonBehaviors!.tooltip = false;
  assert.deepEqual(uiInspectorButtonBehaviorSearchLabels(project, child, 'tooltip'), []);
  assert.equal(uiInspectorSearchMatches('点击层提示来源', uiInspectorSearchLabels(project, child, 'bindings')), true);
  child.propertyControls!.clickSound = { mode: 'follow', parameterId: 'child_tip' };
  assert.deepEqual(uiInspectorButtonBehaviorSearchLabels(project, child, 'sound'), []);
});

test('悬停提示恢复入口按默认值和来源显隐，丢失参数仍能在已装行为中查找', () => {
  const project = createProject();
  const target = component('button', { buttonBehaviors: { tooltip: true }, tooltip: '手填说明' });
  const restore = () => uiInspectorSearchMatches('恢复默认悬停提示', uiInspectorButtonBehaviorSearchLabels(project, target, 'tooltip'));
  assert.equal(restore(), true);
  target.propertyControls = { tooltip: { mode: 'follow', parameterId: 'deleted' } };
  assert.equal(restore(), false);
  assert.equal(uiInspectorSearchMatches('参数已删除', uiInspectorButtonBehaviorSearchLabels(project, target, 'tooltip')), true);
  delete target.propertyControls;
  delete target.tooltip;
  assert.equal(restore(), false);
  target.skin = { hideText: true };
  delete target.buttonBehaviors;
  assert.equal(uiInspectorSearchMatches('悬停提示', uiInspectorButtonBehaviorSearchLabels(project, target, 'tooltip')), true);
  assert.equal(restore(), false);
});

test('成员卡片按按钮自身的提示和音效参数展开对应字段，清空搜索恢复折叠', async () => {
  const api = await memberRenderer(), project = createProject();
  project.variables = [
    { id: 'tip_source', name: '精准提示来源', type: 'string', initial: '按钮说明', persistent: false },
    { id: 'hover_source', name: '精准经过声音来源', type: 'asset', assetKind: 'audio', initial: '', persistent: false },
    { id: 'click_source', name: '精准激活声音来源', type: 'asset', assetKind: 'audio', initial: '', persistent: false },
    { id: 'host_tip', name: '容器恢复数据来源', type: 'string', initial: '容器', persistent: false },
  ];
  const host = component('panel', { propertyControls: { tooltip: { mode: 'follow', parameterId: 'host_tip' } } });
  const target = component('button', { id: 'actual_button', skin: { hideText: true }, buttonBehaviors: { sound: true, tooltip: true, shortcut: false }, propertyControls: {
    tooltip: { mode: 'follow', parameterId: 'tip_source' }, hoverSound: { mode: 'follow', parameterId: 'hover_source' }, clickSound: { mode: 'sync', parameterId: 'click_source' },
  } });
  const title = component('text', { id: 'caption', text: '开始' });
  project.ui.components = [host, target, title];
  const saved = JSON.stringify(project);
  for (const [query, field, group] of [
    ['精准提示来源', '悬停提示', 'object-button-tooltip'],
    ['精准经过声音来源', '鼠标移入时', 'interaction-sounds'],
    ['精准激活声音来源', '点击时', 'interaction-sounds'],
  ]) {
    const markup = memberSearchMarkup(api, project, host, query);
    for (const id of [`member-${target.id}`, `interaction-more-${target.id}`, group]) {
      assert.deepEqual(groupState(markup, id), { hidden: false, open: true, matched: true }, `${query} ${id}`);
    }
    assert.equal(groupState(markup, `member-${title.id}`).hidden, true, query);
    assert.ok(markup.includes(`aria-label="${field}控制来源"`), query);
    assert.ok(markup.includes(query), query);
    assert.equal(markup.includes('容器恢复数据来源'), false, query);
  }
  const absent = memberSearchMarkup(api, project, host, '容器恢复数据来源');
  assert.equal(groupState(absent, `member-${target.id}`).hidden, true);
  const clear = memberSearchMarkup(api, project, host, '');
  assert.equal(groupState(clear, `interaction-more-${target.id}`).open, false);
  assert.equal(clear.includes('添加交互音效组件'), false);
  assert.equal(JSON.stringify(project), saved);
  target.buttonBehaviors!.tooltip = false;
  const removed = interactionSearchMarkup(api, project, target, '精准提示来源');
  assert.equal(groupState(removed, 'object-button-tooltip').hidden, true);
  assert.equal(removed.includes('aria-label="悬停提示控制来源"'), false);
});

test('点击组件只在提示恢复按钮可见时匹配恢复搜索词', async () => {
  const api = await memberRenderer(), project = createProject();
  const target = component('button', { skin: { hideText: true }, buttonBehaviors: { tooltip: true, sound: false, shortcut: false }, tooltip: '本项说明' });
  project.ui.components = [component('panel'), target];
  const query = '恢复默认悬停提示';
  let markup = interactionSearchMarkup(api, project, target, query);
  assert.deepEqual(groupState(markup, 'object-button-tooltip'), { hidden: false, open: true, matched: true });
  assert.ok(markup.includes(`>${query}</button>`));
  target.propertyControls = { tooltip: { mode: 'follow', parameterId: 'deleted' } };
  markup = interactionSearchMarkup(api, project, target, query);
  assert.equal(groupState(markup, 'object-button-tooltip').hidden, true);
  delete target.propertyControls;
  delete target.tooltip;
  markup = interactionSearchMarkup(api, project, target, query);
  assert.equal(groupState(markup, 'object-button-tooltip').hidden, true);
});

test('按钮音效索引保留旧称和实际触发名称，旧停用状态只暴露入口且无来源字段', () => {
  const project = createProject();
  project.variables.push({ id: 'retained_sound', name: '停用音效保留来源', type: 'asset', assetKind: 'audio', initial: '', persistent: false });
  const target = component('button', { buttonBehaviors: { sound: false }, propertyControls: { clickSound: { mode: 'sync', parameterId: 'retained_sound' } } });
  const saved = JSON.stringify({ project, target });
  const labels = uiInspectorSoundSearchLabels(project, target);
  for (const name of ['按钮音效', '交互音效', '启用按钮音效', '点击时', '鼠标移入时', '点击音效', '悬停音效', 'clickSound', 'hoverSound']) {
    assert.equal(uiInspectorSearchMatches(name, labels), true, name);
    assert.equal(uiInspectorSearchMatches(name, uiInspectorSearchLabels(project, target, 'interaction')), true, name);
  }
  for (const name of ['停用音效保留来源', '与参数双向同步', '控制来源', '使用页面默认音效', '不播放']) {
    assert.equal(uiInspectorSearchMatches(name, labels), false, name);
    assert.equal(uiInspectorSearchMatches(name, uiInspectorSearchLabels(project, target, 'interaction')), false, name);
  }
  assert.equal(uiInspectorSearchMatches('停用音效保留来源', uiInspectorSearchLabels(project, target, 'bindings')), true);
  assert.equal(JSON.stringify({ project, target }), saved);
});

test('按钮本地静音仍索引可配置触发字段和来源，缺省兼容状态也保持入口', () => {
  const project = createProject();
  project.variables.push({ id: 'silent_sound', name: '静音按钮触发来源', type: 'asset', assetKind: 'audio', initial: '', persistent: false });
  for (const explicit of [false, true]) {
    const target = component('button', { clickSoundId: null, hoverSoundId: null,
      ...(explicit ? { buttonBehaviors: { sound: true } } : {}),
      propertyControls: { clickSound: { mode: 'follow', parameterId: 'silent_sound' } } });
    const saved = JSON.stringify({ project, target });
    for (const name of ['启用按钮音效', '点击时', '鼠标移入时', '不播放', '使用页面默认音效', '静音按钮触发来源', '控制来源', '单向跟随参数']) {
      assert.equal(uiInspectorSearchMatches(name, uiInspectorSoundSearchLabels(project, target)), true, `${explicit}: ${name}`);
      assert.equal(uiInspectorSearchMatches(name, uiInspectorSearchLabels(project, target, 'interaction')), true, `${explicit}: ${name}`);
    }
    assert.equal(JSON.stringify({ project, target }), saved);
  }
});

test('没有点击能力的普通控件不索引音效恢复数据，原声音反馈列表保持可搜索', () => {
  const project = createProject();
  project.variables.push({ id: 'orphan_sound', name: '未装按钮的保留声音来源', type: 'asset', assetKind: 'audio', initial: '', persistent: false });
  for (const kind of ['panel', 'text', 'image', 'progress', 'preference'] as const) {
    const target = component(kind, { propertyControls: { clickSound: { mode: 'follow', parameterId: 'orphan_sound' } } });
    assert.deepEqual(uiInspectorSoundSearchLabels(project, target), [], kind);
    for (const name of ['按钮音效', '交互音效', '启用按钮音效', '点击音效', '悬停音效', '未装按钮的保留声音来源']) {
      assert.equal(uiInspectorSearchMatches(name, uiInspectorSearchLabels(project, target, 'interaction')), false, `${kind}: ${name}`);
    }
  }
  for (const kind of ['flowchart', 'chapterList', 'musicTrackList', 'voiceCollection', 'historyList'] as const) {
    const target = component(kind);
    for (const name of ['声音反馈', '悬停音效', '点击音效', '使用页面默认音效', '不播放']) {
      assert.equal(uiInspectorSearchMatches(name, uiInspectorSoundSearchLabels(project, target)), true, `${kind}: ${name}`);
      assert.equal(uiInspectorSearchMatches(name, uiInspectorSearchLabels(project, target, 'interaction')), true, `${kind}: ${name}`);
    }
    assert.equal(uiInspectorSearchMatches('按钮音效', uiInspectorSoundSearchLabels(project, target)), false, kind);
    assert.equal(uiInspectorSearchMatches('交互音效', uiInspectorSoundSearchLabels(project, target)), false, kind);
    assert.equal(uiInspectorSearchMatches('启用按钮音效', uiInspectorSoundSearchLabels(project, target)), false, kind);
  }
});

test('带图文的按钮成员可搜索文字、字体和状态图，纯点击组件省略图文编辑', async () => {
  const api = await memberRenderer(), project = createProject();
  const host = component('panel');
  const target = component('button', { text: '开始游戏', skin: { idle: 'normal', hover: 'highlight' } });
  project.assets.push(
    { id: 'normal', name: '普通', kind: 'image', path: 'assets/normal.png' },
    { id: 'highlight', name: '悬停', kind: 'image', path: 'assets/highlight.png' },
  );
  project.ui.components = [host, target];
  const saved = JSON.stringify(project);
  for (const query of ['文字', '字体', '普通图片']) {
    const markup = memberSearchMarkup(api, project, host, query);
    assert.deepEqual(groupState(markup, `member-${target.id}`), { hidden: false, open: true, matched: true });
    assert.match(markup, /<input[^>]*aria-label="文字"[^>]*value="开始游戏"/);
    assert.ok(markup.includes(`data-ui-text-style="${target.id}"`));
    assert.ok(markup.includes('data-ui-property="idleImage"'));
  }
  assert.equal(JSON.stringify(project), saved);
  target.skin = { hideText: true };
  target.style = { background: '#00000000', hoverBackground: '#00000000', pressedBackground: '#00000000', selectedBackground: '#00000000', disabledBackground: '#00000000' };
  const click = memberSearchMarkup(api, project, host, '点击动作');
  assert.equal(groupState(click, `member-${target.id}`).open, true);
  assert.doesNotMatch(click, /aria-label="文字"|data-ui-text-style=|data-ui-property="idleImage"/);
});

test('对象和子对象上的按钮可通过音效名称打开真实交互字段', async () => {
  const api = await memberRenderer();
  for (const nested of [false, true]) {
    const project = createProject(), parent = component('panel', { id: 'parent' });
    const host = component('panel', nested ? { parentId: parent.id } : {});
    const target = component('button', { id: 'sound_button', action: 'preferences', skin: { hideText: true }, buttonBehaviors: { sound: true, tooltip: false, shortcut: false } });
    project.ui.components = nested ? [parent, host, target] : [host, target];
    const saved = JSON.stringify(project);
    for (const query of ['按钮音效', '交互音效', '启用按钮音效', '点击音效', '悬停音效', '点击时', '鼠标移入时']) {
      const markup = memberSearchMarkup(api, project, host, query);
      for (const id of [`member-${target.id}`, `interaction-more-${target.id}`, 'interaction-sounds']) {
        assert.deepEqual(groupState(markup, id), { hidden: false, open: true, matched: true }, `${query} ${id}`);
      }
      assert.doesNotMatch(markup, /添加交互音效组件|移除交互音效组件|data-ui-inspector-group="interaction-click-order"/);
      assert.ok(markup.includes('aria-label="启用按钮音效"'), query);
      assertSoundBrowsers(markup, 'inherit', query);
    }
    assert.equal(JSON.stringify(project), saved);
  }
});

test('真实声音反馈列表保留音效名称搜索和两种触发设置', async () => {
  const api = await memberRenderer(), project = createProject();
  for (const kind of ['flowchart', 'chapterList', 'musicTrackList', 'voiceCollection', 'historyList'] as const) {
    const target = component(kind);
    project.ui.components = [component('panel'), target];
    const saved = JSON.stringify(project);
    for (const query of ['声音反馈', '悬停音效', '点击音效', '使用页面默认音效', '不播放']) {
      const markup = interactionSearchMarkup(api, project, target, query);
      assert.deepEqual(groupState(markup, 'interaction-sounds'), { hidden: false, open: true, matched: true }, `${kind}: ${query}`);
      assert.ok(markup.includes('>声音反馈</span>'), `${kind}: ${query}`);
      assert.equal(markup.includes('aria-label="启用按钮音效"'), false, `${kind}: ${query}`);
      assertSoundBrowsers(markup, 'inherit', `${kind}: ${query}`);
    }
    assert.equal(JSON.stringify(project), saved);
  }
});

test('真实静音按钮仍显示启用开关和可写触发字段', async () => {
  const api = await memberRenderer(), project = createProject(), host = component('panel');
  const target = component('button', { clickSoundId: null, hoverSoundId: null, buttonBehaviors: { sound: true, tooltip: false, shortcut: false } });
  project.ui.components = [host, target];
  const saved = JSON.stringify(project);
  const markup = memberSearchMarkup(api, project, host, '按钮音效');
  assert.deepEqual(groupState(markup, 'interaction-sounds'), { hidden: false, open: true, matched: true });
  assert.ok(markup.includes('aria-label="启用按钮音效"'));
  assert.ok(markup.includes('data-ui-property="clickSound"'));
  assert.ok(markup.includes('data-ui-property="hoverSound"'));
  assertSoundBrowsers(markup, 'silent');
  assert.equal(JSON.stringify(project), saved);
});

test('空对象省略按钮音效，停用音效的成员可搜索启用开关并隐藏触发字段', async () => {
  const api = await memberRenderer(), project = createProject();
  const host = component('panel');
  project.ui.components = [host];
  const absent = memberSearchMarkup(api, project, host, '交互音效');
  assert.equal(absent.includes('data-ui-object-component='), false);
  assert.equal(absent.includes('interaction-sounds'), false);
  const target = component('button', { id: 'disabled_sound_button', objectId: host.id, skin: { hideText: true },
    buttonBehaviors: { sound: false, tooltip: false, shortcut: false } });
  project.ui.components = [host, target];
  for (const query of ['交互音效', '按钮音效', '启用按钮音效', '点击时', '鼠标移入时']) {
    const markup = memberSearchMarkup(api, project, host, query);
    assert.ok(markup.includes(`data-ui-object-component="${target.id}"`), query);
    assert.deepEqual(groupState(markup, 'interaction-sounds'), { hidden: false, open: true, matched: true }, query);
    assert.ok(markup.includes('aria-label="启用按钮音效"'), query);
    assert.equal(markup.includes('data-ui-property="clickSound"'), false, query);
    assert.equal(markup.includes('data-ui-property="hoverSound"'), false, query);
    assert.equal(markup.includes('data-ui-sound-field='), false, query);
  }
});
