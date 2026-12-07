import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, uiComponentSchema, type BlueprintGraph, type BlueprintNode, type Project } from '../src/core/model';
import { blueprintNodeDefaults, blueprintPin, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { createBlueprintAssetNode } from '../src/core/blueprint-asset-node';
import { captureBlueprintFragment, parseBlueprintFragment, pasteBlueprintFragment, serializeBlueprintFragment } from '../src/core/blueprint-clipboard';
import { blueprintFragmentReferenceNames, blueprintFragmentWarnings } from '../src/core/blueprint-clipboard-references';
import { stageObjectId, stageObjectNodeTypes } from '../src/core/stage-object-schema';
import { createVisualObject } from '../src/core/visual-object';

function fixture() {
  const project = createProject(), graph = createBlueprintGraph('function', '试验图');
  project.blueprints.push(graph);
  return { project, graph };
}
function capture(project: Project, graph: BlueprintGraph, ...nodes: BlueprintNode[]) {
  graph.nodes.push(...nodes);
  return captureBlueprintFragment(project, graph, nodes.map(node => node.id));
}

function stageVisual(project: Project, instanceId: string, name: string) {
  const passage = project.nodes.find(node => node.kind === 'passage'); assert.ok(passage?.kind === 'passage');
  passage.lines[0].actions.push({ ...createVisualObject('solid'), instanceId, name });
  return { kind: 'visual' as const, instanceId };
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

test('显式跨阶段、通用和独立角色片段均按来源声明比较，不靠调用位置猜测', () => {
  const source = fixture(), target = fixture();
  const actor: Project['characters'][number] = { id: 'actor', name: '演员', color: '#ffffff', expressions: [], actorMotions: [
    { id: 'rise', name: 'rise', phase: 'exit', duration: 1, amount: 1, curves: {} },
    { id: 'nod', name: '点头', phase: 'any', duration: 1, amount: 1, curves: {} },
  ] };
  source.project.characters.push(actor); target.project.characters.push(structuredClone(actor));
  const show = blueprintNodeDefaults('showCharacter'), other = blueprintNodeDefaults('showCharacter'), clip = blueprintNodeDefaults('savedAction');
  show.properties = { characterId: actor.id, actorMotion: JSON.stringify({ id: 'rise' }) };
  other.properties = { characterId: actor.id, actorMotion: JSON.stringify({ id: 'nod' }) };
  clip.properties.action = JSON.stringify({ kind: 'playActorMotion', characterId: actor.id, motion: { source: 'preset', id: 'rise' }, wait: false });
  const copied = parseBlueprintFragment(serializeBlueprintFragment(capture(source.project, source.graph, show, other, clip)));
  assert.equal(copied.referenceNames?.[show.id + ':actorMotion:exit'], 'rise');
  assert.equal(copied.referenceNames?.[other.id + ':actorMotion:any'], '点头');
  const inspect = () => blueprintFragmentWarnings(target.project, target.graph, copied).join('\n');
  assert.doesNotMatch(inspect(), /不存在|重播/);
  const definitions = target.project.characters.find(character => character.id === actor.id)!.actorMotions!;
  definitions.forEach(motion => { motion.phase = 'enter'; });
  assert.match(inspect(), /入场动画.*rise.*重播/); assert.match(inspect(), /入场动画.*点头.*重播/);
  const isolated = captureBlueprintFragment(source.project, source.graph, [clip.id]);
  assert.equal(isolated.version, 3); assert.doesNotMatch(blueprintFragmentWarnings(target.project, target.graph, isolated).join('\n'), /入场动画|离场动画|重播/);
  definitions.length = 0;
  assert.match(blueprintFragmentWarnings(target.project, target.graph, isolated).join('\n'), /角色动画.*rise.*不存在/);
  assert.doesNotMatch(JSON.stringify(copied), /curves/);
});

test('舞台对象片段文本只带生效的身份与名称，跨作品不按同名重绑', () => {
  const source = fixture(), target = fixture();
  const lantern = stageVisual(source.project, 'lantern', '岸边灯塔'), unused = stageVisual(source.project, 'backup', '备用雾灯');
  const lanternId = stageObjectId(lantern), actor = { kind: 'actor' as const, characterId: 'guide', instanceId: '2' }, actorId = stageObjectId(actor);
  source.project.characters.push({ id: actor.characterId, name: '引航员', color: '#ffffff', expressions: [] });
  const passage = source.project.nodes.find(node => node.kind === 'passage'); assert.ok(passage?.kind === 'passage');
  passage.lines[0].actions.push({ kind: 'show', characterId: actor.characterId, expressionId: '', instanceId: actor.instanceId, x: .5, y: .9, scale: 1, layer: 1, transition: 'none' });
  const get = blueprintNodeDefaults('getStageObject'), read = blueprintNodeDefaults('getStageObjectProperty'), hide = blueprintNodeDefaults('hideStageObject');
  const literal = blueprintNodeDefaults('literal'), text = blueprintNodeDefaults('literal');
  get.properties.stageObjectId = actorId; read.pins.find(pin => pin.id === 'object')!.defaultValue = lanternId; hide.properties.object = stageObjectId(unused);
  literal.pins[0].dataType = 'stageObject'; literal.properties.value = lanternId; text.pins[0].dataType = 'string'; text.properties.value = stageObjectId(unused);
  const selected = [get, read, hide, literal, text]; source.graph.nodes.push(...selected);
  assert.equal(connectBlueprintPins(source.graph, get.id, 'object', hide.id, 'object'), undefined);
  const fragment = parseBlueprintFragment(serializeBlueprintFragment(captureBlueprintFragment(source.project, source.graph, selected.map(node => node.id))));
  assert.deepEqual(fragment.referenceNames, { [get.id + ':stageObjectId']: '引航员', [read.id + ':pin_object']: '岸边灯塔', [literal.id + ':pin_value']: '岸边灯塔' });
  assert.deepEqual(blueprintFragmentWarnings(source.project, source.graph, fragment), []);
  assert.deepEqual(blueprintFragmentReferenceNames(source.project, source.graph, [hide]), { [hide.id + ':pin_object']: '备用雾灯' });
  stageVisual(target.project, 'another_lantern', '岸边灯塔');
  const missing = blueprintFragmentWarnings(target.project, target.graph, fragment).join('\n');
  assert.match(missing, /舞台对象.*岸边灯塔.*stage:visual:lantern.*不存在/);
  assert.match(missing, /舞台对象.*引航员.*stage:actor:actor-number:guide:2.*不存在/);
  assert.doesNotMatch(missing, /备用雾灯|stage:visual:backup/);
  stageVisual(target.project, 'lantern', '目标烽火');
  const before = JSON.stringify([source.project, target.project, fragment]);
  const warnings = blueprintFragmentWarnings(target.project, target.graph, fragment).join('\n');
  assert.match(warnings, /岸边灯塔.*stage:visual:lantern.*对应「目标烽火」/);
  assert.equal(JSON.stringify([source.project, target.project, fragment]), before);
  const pasted = pasteBlueprintFragment(target.graph, fragment, { x: 30, y: 40 });
  const pastedGet = target.graph.nodes.find(node => node.id === pasted.nodeIds[0]), pastedRead = target.graph.nodes.find(node => node.id === pasted.nodeIds[1]);
  assert.equal(pastedGet?.properties.stageObjectId, actorId); assert.equal(pastedRead?.pins.find(pin => pin.id === 'object')?.defaultValue, lanternId);
  assert.equal(target.graph.links.find(link => link.id === pasted.linkIds[0])?.fromNodeId, pastedGet?.id);
});

test('同工程跨图按实际小游戏配置检查舞台身份，普通函数不假定有小游戏会话', () => {
  const { project, graph } = fixture(), lantern = stageVisual(project, 'beacon', '港口信标'), lanternId = stageObjectId(lantern);
  graph.kind = 'minigame';
  const page = createBlueprintGraph('ui', '港口界面'), otherGame = createBlueprintGraph('minigame', '林地小游戏'), ordinary = createBlueprintGraph('function', '普通函数');
  page.uiPageId = 'harbor_page'; project.blueprints.push(page, otherGame, ordinary);
  project.ui.customPages.push({ id: 'harbor_page', name: '港口', modal: true, components: [] }, { id: 'wood_page', name: '林地', modal: true, components: [] });
  project.minigames.push({ id: 'harbor', name: '入港', mode: 'blueprint', blueprintId: graph.id, uiPageId: 'harbor_page', stageObjects: [{ target: lantern, components: [] }] },
    { id: 'wood', name: '寻林', mode: 'blueprint', blueprintId: otherGame.id, uiPageId: 'wood_page' });
  const probes = stageObjectNodeTypes.map(type => blueprintNodeDefaults(type));
  const get = probes.find(node => node.type === 'getStageObject')!, current = probes.find(node => node.type === 'getCurrentStageObject')!;
  get.properties.stageObjectId = lanternId; probes.find(node => node.type === 'setStageObjectProperty')!.properties.object = lanternId;
  const fragment = capture(project, graph, ...probes, blueprintNodeDefaults('finishMinigame'));
  assert.deepEqual(blueprintFragmentWarnings(project, graph, fragment), []);
  const shared = blueprintFragmentWarnings(project, page, fragment);
  assert.equal(shared.length, 1); assert.ok(shared[0].includes(current.name)); assert.match(shared[0], /舞台组件回调/);
  const other = blueprintFragmentWarnings(project, otherGame, fragment).join('\n');
  assert.match(other, /目标小游戏「寻林」未配置舞台对象「港口信标」/);
  assert.doesNotMatch(other, /在目标中不存在/);
  const unscoped = blueprintFragmentWarnings(project, ordinary, fragment);
  for (const node of fragment.nodes) assert.ok(unscoped.some(message => message.startsWith(`「${node.name}」`) && message.includes('小游戏会话')), node.name);
  assert.ok(unscoped.some(message => message.startsWith(`「${current.name}」`) && message.includes('舞台组件回调')));
  const otherFunction = createBlueprintGraph('function', '无绑定函数'); project.blueprints.push(otherFunction);
  const fragmentWithoutBinding = capture(project, ordinary, blueprintNodeDefaults('hideStageObject'));
  assert.match(blueprintFragmentWarnings(project, otherFunction, fragmentWithoutBinding).join('\n'), /小游戏会话/);
  project.minigames[1].stageObjects = [{ target: lantern, components: [] }];
  assert.doesNotMatch(blueprintFragmentWarnings(project, otherGame, fragment).join('\n'), /未配置|不存在/);
});
