import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, uiComponentSchema, type BlueprintGraph, type BlueprintNode, type Project } from '../src/core/model';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { createBlueprintAssetNode } from '../src/core/blueprint-asset-node';
import { captureBlueprintFragment } from '../src/core/blueprint-clipboard';
import { blueprintFragmentReferenceNames, blueprintFragmentWarnings } from '../src/core/blueprint-clipboard-references';

function fixture() {
  const project = createProject(), graph = createBlueprintGraph('function', '试验图');
  project.blueprints.push(graph);
  return { project, graph };
}
function capture(project: Project, graph: BlueprintGraph, ...nodes: BlueprintNode[]) {
  graph.nodes.push(...nodes);
  return captureBlueprintFragment(project, graph, nodes.map(node => node.id));
}

test('普通文字、表达式和系统菜单别名均不当成外部资源', () => {
  const source = fixture(), target = fixture();
  const comment = blueprintNodeDefaults('comment'), literal = blueprintNodeDefaults('literal'), menu = blueprintNodeDefaults('uiAction');
  comment.properties.text = 'asset_portrait，角色甲'; literal.properties.value = 'missing_asset'; menu.properties.screen = 'save';
  const fragment = capture(source.project, source.graph, comment, literal, menu);
  assert.deepEqual(blueprintFragmentWarnings(target.project, target.graph, fragment), []);
});

test('打开页面使用页面目录，自定义页面即使与系统菜单别名同标识也不跳过检查', () => {
  const source = fixture(), target = fixture(), open = blueprintNodeDefaults('showUiPage');
  open.properties.pageId = 'save';
  const fragment = capture(source.project, source.graph, open);
  assert.match(blueprintFragmentWarnings(target.project, target.graph, fragment).join('\n'), /页面.*save.*不存在/);
});

test('仅带实际使用的显示名，不包含无关资源、文件路径或原作品的变量值', () => {
  const { project, graph } = fixture();
  project.assets.push({ id: 'sound', name: '木门开启', kind: 'audio', category: 'sound', path: 'assets/private.ogg' }, { id: 'unused', name: '未选中私有音乐', kind: 'audio', category: 'bgm', path: 'unused.ogg' });
  project.variables.push({ id: 'quest', name: '任务进度', type: 'string', initial: '剧透初始值', persistent: false });
  const play = blueprintNodeDefaults('playSound'), read = blueprintNodeDefaults('getVariable');
  play.properties.assetId = 'sound'; read.properties = { scope: 'project', variableId: 'quest' };
  const fragment = capture(project, graph, play, read);
  assert.deepEqual(Object.values(fragment.referenceNames ?? {}).sort(), ['任务进度', '木门开启'].sort());
  assert.doesNotMatch(JSON.stringify(fragment), /private\.ogg|未选中私有音乐|剧透初始值/);
  assert.deepEqual(blueprintFragmentWarnings(project, graph, fragment), []);
});

test('按标识查询且不修改任何工程：同名缺失与异工程同标识都提醒', () => {
  const source = fixture(), target = fixture();
  source.project.variables.push({ id: 'quest', name: '任务进度', type: 'number', initial: 0, persistent: true });
  target.project.variables.push({ id: 'another', name: '任务进度', type: 'number', initial: 3, persistent: true });
  target.project.assets.push({ id: 'sound', name: '另一声门响', kind: 'image', category: 'scene', path: 'scene.png' });
  source.project.assets.push({ id: 'sound', name: '木门开启', kind: 'audio', category: 'sound', path: 'door.ogg' });
  const read = blueprintNodeDefaults('getVariable'); read.properties = { variableId: 'quest', scope: 'player' };
  const fragment = capture(source.project, source.graph, read, createBlueprintAssetNode(source.project.assets[0])!);
  const before = JSON.stringify({ source, target, fragment });
  let warnings = blueprintFragmentWarnings(target.project, target.graph, fragment).join('\n');
  assert.match(warnings, /本机变量.*任务进度.*quest.*不存在/);
  assert.match(warnings, /木门开启.*sound.*另一声门响/);
  assert.match(warnings, /不是所需的音频素材/);
  assert.equal(JSON.stringify({ source, target, fragment }), before);
  target.project.variables.push({ id: 'quest', name: '错误作用域', type: 'number', initial: 0, persistent: false });
  warnings = blueprintFragmentWarnings(target.project, target.graph, fragment).join('\n');
  assert.match(warnings, /本机变量.*quest.*不存在/);
});

test('同工程跨图检查局部变量、接口和类型；同页共享变量不误报', () => {
  const { project, graph } = fixture(), target = createBlueprintGraph('ui', '第二张图'); project.blueprints.push(target);
  graph.uiPageId = target.uiPageId = 'ui:preferences';
  graph.localVariables = [{ id: 'total', name: '总次数', type: 'number', initial: 0 }];
  target.localVariables = [{ id: 'total', name: '本图开关', type: 'boolean', initial: false }];
  project.ui.pageVariables = { 'ui:preferences': [{ id: 'page_count', name: '本页计数', type: 'number', initial: 0 }] };
  graph.exposedInputs = [blueprintPin('height', '高度', 'input', 'number')];
  graph.exposedOutputs = [blueprintPin('width', '宽度', 'output', 'number')];
  const local = blueprintNodeDefaults('getVariable'), page = blueprintNodeDefaults('setVariable'), input = blueprintNodeDefaults('getInput'), output = blueprintNodeDefaults('setOutput');
  local.properties = { variableId: 'total', scope: 'call' }; local.pins[0].dataType = 'number';
  page.properties = { variableId: 'page_count', scope: 'page', pageId: 'ui:preferences' };
  input.properties.inputId = 'height'; output.properties.outputId = 'width';
  const fragment = capture(project, graph, local, page, input, output);
  assert.deepEqual(blueprintFragmentWarnings(project, graph, fragment), []);
  const warnings = blueprintFragmentWarnings(project, target, fragment).join('\n');
  assert.match(warnings, /局部变量.*总次数.*本图开关/); assert.match(warnings, /需要数值.*开关/);
  assert.match(warnings, /蓝图输入.*高度.*不存在/); assert.match(warnings, /蓝图输出.*宽度.*不存在/);
  assert.doesNotMatch(warnings, /本页计数|页面变量/);
});

test('片段的内部连线优先，不发送未使用的备用资源名；跨出选区的连线不覆盖备用值', () => {
  const { project, graph } = fixture();
  project.assets.push({ id: 'first', name: '真正音效', kind: 'audio', category: 'sound', path: 'first.ogg' }, { id: 'backup', name: '备用音效', kind: 'audio', category: 'sound', path: 'backup.ogg' });
  const literal = createBlueprintAssetNode(project.assets[0])!, play = blueprintNodeDefaults('playSound'); play.properties.assetId = 'backup';
  graph.nodes.push(play, literal); assert.equal(connectBlueprintPins(graph, literal.id, 'value', play.id, 'assetId'), undefined);
  assert.deepEqual(Object.values(blueprintFragmentReferenceNames(project, graph, [literal, play])), ['真正音效']);
  assert.deepEqual(Object.values(blueprintFragmentReferenceNames(project, graph, [play])), ['备用音效']);
});

test('控件查找限定目标页面，重复事件和页面接口均可核对', () => {
  const { project, graph } = fixture(), target = createBlueprintGraph('ui', '另一页'); project.blueprints.push(target);
  graph.uiPageId = 'ui:main'; target.uiPageId = 'ui:preferences';
  project.ui.components.push(uiComponentSchema.parse({ id: 'button', page: 'main', name: '开始按钮', kind: 'button', x: 0, y: 0, width: 50, height: 40 }));
  project.ui.pageInterfaces = { 'ui:main': { version: 1, inputs: [], outputs: [{ id: 'choice', name: '所选路线', direction: 'output', dataType: 'string', required: false }] } };
  const event = blueprintNodeDefaults('eventClick'), output = blueprintNodeDefaults('getPageOutput');
  event.properties.componentId = 'button'; output.properties.parameterId = 'choice';
  const fragment = capture(project, graph, event, output);
  assert.match(blueprintFragmentWarnings(project, graph, fragment).join('\n'), /相同条件的事件/);
  const warnings = blueprintFragmentWarnings(project, target, fragment).join('\n');
  assert.match(warnings, /控件.*开始按钮.*不存在/); assert.match(warnings, /页面结果.*所选路线.*不存在/);
});

test('嵌套时间轴只报告引用；保存的演出和指令提示不代替真正的依赖包', () => {
  const source = fixture(), target = fixture(), timeline = createBlueprintGraph('effect', '风铃演出'); timeline.timelineComponent = true;
  source.project.timelinePresets = [timeline];
  const call = blueprintNodeDefaults('callFunction'), action = blueprintNodeDefaults('savedAction'), command = blueprintNodeDefaults('sceneAction');
  call.properties.graphId = timeline.id; action.properties.action = JSON.stringify({ kind: 'blueprint', blueprintId: timeline.id, inputs: { volume: .5 } }); command.properties.command = '@演出：风铃';
  const fragment = capture(source.project, source.graph, call, action, command);
  assert.deepEqual(blueprintFragmentWarnings(source.project, source.graph, fragment), []);
  const warnings = blueprintFragmentWarnings(target.project, target.graph, fragment).join('\n');
  assert.match(warnings, /蓝图或时间轴.*风铃演出.*不存在/); assert.match(warnings, /保存的演出.*内部引用/); assert.match(warnings, /请核对指令/);
});

test('跨项目片段核对角色实际拥有的入离场动画而不复制定义', () => {
  const source = fixture(), target = fixture();
  const drop = { id: 'drop', name: '从天而降', phase: 'enter' as const, duration: 1, amount: 1, curves: { y: [{ at: 0, value: -.8, easing: 'linear' as const }] } };
  const actor = { id: 'actor', name: '演员', color: '#ffffff', expressions: [], actorMotions: [drop] };
  source.project.characters.push(actor);
  target.project.characters.push({ ...actor, actorMotions: [{ ...drop, name: '另一动作', phase: 'exit' }] });
  const show = blueprintNodeDefaults('showCharacter'), hide = blueprintNodeDefaults('hideCharacter');
  show.properties.characterId = hide.properties.characterId = actor.id;
  show.properties.actorMotion = '{"id":"drop","amount":0.5}';
  hide.properties.actorMotion = 'false';
  const fragment = capture(source.project, source.graph, show, hide);
  assert.equal(fragment.referenceNames?.[show.id + ':actorMotion'], '从天而降');
  assert.doesNotMatch(JSON.stringify(fragment), /curves/);
  assert.deepEqual(blueprintFragmentWarnings(source.project, source.graph, fragment), []);
  const warnings = blueprintFragmentWarnings(target.project, target.graph, fragment).join('\n');
  assert.match(warnings, /入场动画.*从天而降.*不存在/);
  assert.doesNotMatch(warnings, /离场动画/);
});
