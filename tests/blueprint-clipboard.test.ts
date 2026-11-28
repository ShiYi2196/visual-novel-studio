import test from 'node:test';
import assert from 'node:assert/strict';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph } from '../src/core/blueprint';
import { captureBlueprintFragment, parseBlueprintFragment, pasteBlueprintFragment, serializeBlueprintFragment, type BlueprintFragment } from '../src/core/blueprint-clipboard';
import { createProject, type BlueprintGraph } from '../src/core/model';
import { mutateProject } from '../src/core/project-mutation';

function fixture() {
  const project = createProject('不会发送这个作品名称'), graph = createBlueprintGraph('function', '不会发送这个蓝图名称');
  const entry = graph.nodes[0], delay = blueprintNodeDefaults('delay'), numeric = blueprintNodeDefaults('literal'), tail = blueprintNodeDefaults('return');
  delay.id = 'delay'; delay.x = 300.5; delay.y = -8; delay.name = '等待“山雨”'; delay.properties.seconds = 0; delay.collapsed = true;
  numeric.id = 'number'; numeric.x = -15.75; numeric.y = 15; numeric.pins[0].dataType = 'number'; numeric.properties.value = 1.25;
  graph.uiPageId = 'ui:say'; graph.nodes.push(delay, numeric, tail);
  assert.equal(connectBlueprintPins(graph, entry.id, 'exec', delay.id, 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(graph, numeric.id, 'value', delay.id, 'seconds'), undefined);
  assert.equal(connectBlueprintPins(graph, delay.id, 'exec_out', tail.id, 'exec_in'), undefined);
  project.blueprints = [graph];
  const capture = (ids = [delay.id, numeric.id]) => captureBlueprintFragment(project, graph, ids);
  return { project, graph, entry, delay, numeric, tail, capture };
}

test('片段是独立的带版本 JSON，只带选中节点与内部连线', () => {
  const { project, graph, entry, delay, numeric, tail, capture } = fixture();
  const fragment = capture([numeric.id, entry.id, delay.id]);
  assert.deepEqual(fragment.nodes, [delay, numeric]); assert.deepEqual(fragment.links, [graph.links[1]]);
  assert.deepEqual(fragment.source, { projectId: project.id, graphId: graph.id, pageId: 'ui:say' });
  assert.equal(fragment.omittedEntry, true); assert.equal(fragment.boundaryLinks, 2);
  const text = serializeBlueprintFragment(fragment);
  for (const excluded of [entry.id, tail.id, project.name, graph.name, project.scenes[0].id]) assert.ok(!text.includes(excluded));
  assert.equal(JSON.parse(text).format, 'vns.blueprint-fragment'); assert.equal(JSON.parse(text).version, 1);
  for (const wrapped of [text, '\uFEFF ' + text + ' \n', '```JSON\r\n' + text + '\r\n```', '```\n' + text + '\n```']) assert.deepEqual(parseBlueprintFragment(wrapped), fragment);
  delay.properties.seconds = 10; numeric.pins[0].name = '修改原件'; graph.links[1].fromPinId = 'changed';
  assert.equal(fragment.nodes[0].properties.seconds, 0); assert.notEqual(fragment.nodes[1].pins[0].name, '修改原件'); assert.equal(fragment.links[0].fromPinId, 'value');
});

test('空选择、只选系统入口、已消失节点及时间轴资源都明确拒绝；控件事件仍可分享', () => {
  const { graph, entry, delay, capture } = fixture();
  assert.throws(() => capture([]), /选中/); assert.throws(() => capture([entry.id]), /事件开始/);
  assert.throws(() => capture([delay.id, 'missing']), /重新选择/);
  const timer = blueprintNodeDefaults('eventTimer'); graph.nodes.push(timer);
  const event = capture([timer.id]); assert.deepEqual(event.nodes, [timer]); assert.equal(event.omittedEntry, false);
  for (const flags of [{ timelineComponent: true }, { timeline: { tracks: [], clips: [] } }, { visualComposition: true }, { compositionContainer: true }]) {
    const target = { ...graph, ...flags }; assert.throws(() => pasteBlueprintFragment(target, event, { x: 0, y: 0 }), /时间轴/);
  }
  graph.timelineComponent = true; assert.throws(() => capture([timer.id]), /时间轴/);
});

test('旧变量只在发出的片段中记入源作品的保存方式，标量不升级格式，缺少声明时不猜', () => {
  const { project, graph, capture } = fixture();
  project.variables.push({ id: 'in_save', name: '剧情分数', type: 'number', initial: 712, persistent: false }, { id: 'in_profile', name: '本机标题', type: 'string', initial: '不分享的初值', persistent: true });
  const reader = blueprintNodeDefaults('getVariable'), writer = blueprintNodeDefaults('setVariable'), missing = blueprintNodeDefaults('getVariable'), local = blueprintNodeDefaults('getVariable');
  reader.properties.variableId = 'in_save'; writer.properties = { variableId: 'in_profile', scope: '' }; missing.properties.variableId = 'removed'; local.properties = { scope: 'call', variableId: 'in_save' };
  graph.nodes.push(reader, writer, missing, local);
  const before = structuredClone(project), fragment = capture([reader.id, writer.id, missing.id, local.id]);
  assert.deepEqual(project, before); assert.equal(fragment.version, 1); assert.ok(!('assetVariableKinds' in fragment));
  assert.deepEqual(fragment.nodes.map(node => node.properties.scope), ['project', 'player', undefined, 'call']);
  assert.doesNotMatch(serializeBlueprintFragment(fragment), /不分享的初值|"initial":/);
  assert.deepEqual(parseBlueprintFragment(serializeBlueprintFragment(fragment)), fragment);
});

test('素材变量片段按值引脚携带来源声明的媒体种类，未解析的 v1 片段仍然可读', () => {
  const { project, graph, capture } = fixture();
  project.variables.push({ id: 'music', name: '背景音乐', type: 'asset', assetKind: 'audio', initial: 'private_music_asset', persistent: true },
    { id: 'portrait', name: '当前立绘', type: 'asset', initial: '', persistent: false });
  const reader = blueprintNodeDefaults('getVariable'), writer = blueprintNodeDefaults('setVariable'), portrait = blueprintNodeDefaults('getVariable'), missing = blueprintNodeDefaults('getVariable'), stale = blueprintNodeDefaults('getVariable');
  reader.properties.variableId = writer.properties.variableId = 'music'; portrait.properties.variableId = 'portrait'; missing.properties.variableId = 'missing_asset_var'; stale.properties.variableId = 'music';
  for (const node of [reader, writer, portrait, missing]) node.pins.find(pin => pin.id === 'value')!.dataType = 'asset';
  graph.nodes.push(reader, writer, portrait, missing, stale);
  const source = structuredClone(project), fragment = capture([reader.id, writer.id, portrait.id, missing.id, stale.id]);
  assert.equal(fragment.version, 2);
  assert.deepEqual({ ...fragment.assetVariableKinds }, { [reader.id]: 'audio', [writer.id]: 'audio', [portrait.id]: 'image' });
  const text = serializeBlueprintFragment(fragment);
  assert.doesNotMatch(text, /private_music_asset/); assert.deepEqual(parseBlueprintFragment(text), fragment);
  assert.deepEqual(project, source);
  const target = createBlueprintGraph('function', '接收'); pasteBlueprintFragment(target, fragment, { x: 0, y: 0 });
  assert.ok(!JSON.stringify(target).includes('assetVariableKinds'));
  const { assetVariableKinds: _, ...base } = fragment;
  const older = parseBlueprintFragment(JSON.stringify({ ...base, version: 1 }));
  assert.equal(older.version, 1); assert.ok(!('assetVariableKinds' in older)); assert.deepEqual(older.nodes, fragment.nodes);
  assert.equal(capture([missing.id, stale.id]).version, 1);
});

test('素材变量元数据不能虚构节点、写入 v1 或给错误作用域和引脚附加种类', () => {
  const { project, graph, delay, capture } = fixture(), reader = blueprintNodeDefaults('getVariable');
  project.variables.push({ id: 'movie', name: '影片', type: 'asset', assetKind: 'video', initial: '', persistent: false });
  reader.properties.variableId = 'movie'; reader.pins[0].dataType = 'asset'; graph.nodes.push(reader);
  const fragment = capture([reader.id, delay.id]); assert.equal(fragment.version, 2);
  assert.equal(fragment.assetVariableKinds[reader.id], 'video');
  const encoded = (changes: Record<string, unknown>) => JSON.stringify({ ...fragment, ...changes });
  for (const changes of [{ version: 1 }, { version: 3 }, { assetVariableKinds: undefined }, { assetVariableKinds: {} }, { assetVariableKinds: [] },
    { assetVariableKinds: { [reader.id]: 'script' } }, { assetVariableKinds: { [delay.id]: 'image' } }, { assetVariableKinds: { missing_node: 'video' } },
    { unexpected: 'extra' }]) assert.throws(() => parseBlueprintFragment(encoded(changes)));
  const shared = fragment.nodes.find(node => node.id === reader.id)!;
  for (const changes of [{ properties: { ...shared.properties, scope: 'call' } }, { properties: { ...shared.properties, variableId: '' } },
    { pins: [{ ...shared.pins[0], dataType: 'string' }] }, { pins: [{ ...shared.pins[0], direction: 'input' }] }]) {
    assert.throws(() => parseBlueprintFragment(encoded({ nodes: [delay, { ...shared, ...changes }] })), /素材变量/);
  }
});

test('独立音乐轨和角色动画使用新版片段；首轨和旧节点不提高要求', () => {
  const { project, graph, capture } = fixture();
  const music = blueprintNodeDefaults('playMusic'), volume = blueprintNodeDefaults('setMusicVolume'), show = blueprintNodeDefaults('showCharacter');
  const saved = blueprintNodeDefaults('savedAction'), command = blueprintNodeDefaults('sceneAction'), reader = blueprintNodeDefaults('getVariable');
  music.properties.track = 1;
  show.properties.actorMotion = 'false';
  saved.properties.action = JSON.stringify({ kind: 'stopMusic', track: 2, fade: 0 });
  command.properties.command = '@停止音乐：0，轨道=2';
  project.variables.push({ id: 'score', name: '曲目', type: 'asset', assetKind: 'audio', initial: '', persistent: false });
  reader.properties.variableId = 'score'; reader.pins.find(pin => pin.id === 'value')!.dataType = 'asset';
  graph.nodes.push(music, volume, show, saved, command, reader);

  assert.equal(capture([music.id]).version, 1);
  assert.equal(capture([music.id, reader.id]).version, 2);
  music.properties.track = 2;
  for (const node of [music, volume, show, saved, command]) {
    const fragment = capture([node.id]);
    assert.equal(fragment.version, 3);
    assert.ok(!('assetVariableKinds' in fragment));
    assert.deepEqual(parseBlueprintFragment(serializeBlueprintFragment(fragment)), fragment);
  }
  const mixed = capture([music.id, reader.id]);
  assert.equal(mixed.version, 3);
  assert.equal(mixed.assetVariableKinds?.[reader.id], 'audio');
  assert.deepEqual(parseBlueprintFragment(serializeBlueprintFragment(mixed)), mixed);
});

test('跨图连续粘贴保持相对位置、稳定引脚与值；不复用任何节点、连线或可变对象', () => {
  const { graph, capture } = fixture(), target = createBlueprintGraph('ui', '朋友的蓝图'), oldEntry = target.nodes[0];
  const fragment = capture(), snapshot = structuredClone(fragment);
  const first = pasteBlueprintFragment(target, fragment, { x: -42, y: 20 }), second = pasteBlueprintFragment(target, fragment, { x: 12, y: 200 });
  const newIds = [...first.nodeIds, ...second.nodeIds, ...first.linkIds, ...second.linkIds];
  assert.equal(new Set(newIds).size, 6); assert.ok(newIds.every(id => ![...graph.nodes, ...graph.links].some(item => item.id === id)));
  assert.equal(target.nodes[0], oldEntry); assert.deepEqual(fragment, snapshot);
  const delay = target.nodes.find(node => node.id === first.nodeIds[0])!, numeric = target.nodes.find(node => node.id === first.nodeIds[1])!;
  assert.deepEqual([delay.x, delay.y, numeric.x, numeric.y], [274.25, 20, -42, 43]);
  assert.deepEqual({ ...delay, id: snapshot.nodes[0].id, x: snapshot.nodes[0].x, y: snapshot.nodes[0].y }, snapshot.nodes[0]);
  assert.deepEqual(target.links[0], { ...snapshot.links[0], id: first.linkIds[0], fromNodeId: numeric.id, toNodeId: delay.id });
  assert.deepEqual(target.links[1], { ...snapshot.links[0], id: second.linkIds[0], fromNodeId: second.nodeIds[1], toNodeId: second.nodeIds[0] });
  numeric.pins[0].name = '仅修改第一次粘贴的副本'; delay.properties.seconds = 15;
  assert.deepEqual(fragment, snapshot); assert.deepEqual(target.nodes[4].pins, snapshot.nodes[1].pins); assert.deepEqual(target.nodes[3].properties, snapshot.nodes[0].properties);
});

test('在编辑器的工程事务中复制粘贴，不修改原始工程快照或选区', () => {
  const { project, graph, delay, numeric } = fixture(), before = structuredClone(project);
  const after = mutateProject(project, draft => {
    const target = draft.blueprints[0], fragment = captureBlueprintFragment(draft, target, [delay.id, numeric.id]);
    pasteBlueprintFragment(target, fragment, { x: 10, y: 10 });
  });
  assert.deepEqual(project, before); assert.equal(after.blueprints[0].nodes.length, graph.nodes.length + 2);
  assert.equal(after.blueprints[0].links.length, graph.links.length + 1); assert.equal(after.scenes, project.scenes);
});

test('错误版本、未知字段、截断文本、超长消息及异常标识不会被当作可执行代码或吞掉字段', () => {
  const { capture } = fixture(), fragment = capture(), text = serializeBlueprintFragment(fragment);
  for (const value of ['普通聊天内容', text.slice(0, -4), '```json\n' + text, '````\n' + text + '\n````', text + '\n' + text]) assert.throws(() => parseBlueprintFragment(value));
  assert.throws(() => parseBlueprintFragment(' '.repeat(1_048_641)), /过长/);
  const tooLarge = structuredClone(fragment); tooLarge.nodes[0].properties.notes = '中'.repeat(1_048_576);
  assert.throws(() => serializeBlueprintFragment(tooLarge), /过长/);
  const unsafe: unknown[] = [
    { ...fragment, version: 2 }, { ...fragment, timeline: {} }, { ...fragment, assets: [] }, { ...fragment, nodes: [] },
    { ...fragment, nodes: [{ ...fragment.nodes[0], type: 'unknownType' }] }, { ...fragment, nodes: [{ ...fragment.nodes[0], pins: undefined }] },
    { ...fragment, nodes: [{ ...fragment.nodes[0], pageOpening: { wait: true, unexpected: true } }] },
    { ...fragment, nodes: [{ ...fragment.nodes[0], pins: [{ ...fragment.nodes[0].pins[0], unstable: true }] }] },
    { ...fragment, nodes: [{ ...fragment.nodes[0], id: 'constructor' }] },
    { ...fragment, nodes: [{ ...fragment.nodes[0], properties: JSON.parse('{"__proto__":"不能写入"}') }] },
    { ...fragment, referenceNames: { 'wrong.key': '不能写入' } }, { ...fragment, referenceNames: { 'delay:assetId': '长'.repeat(121) } },
  ];
  for (const value of unsafe) assert.throws(() => parseBlueprintFragment(JSON.stringify(value)));
  const names = { 'delay:assetId': '原作背景' }; assert.deepEqual(parseBlueprintFragment(JSON.stringify({ ...fragment, referenceNames: names })).referenceNames, names);
});

test('损坏的拓扑、非法数量或位置，均不会向现有蓝图写入一部分节点', () => {
  const { graph, entry, capture } = fixture(), original = capture();
  const bad: ((fragment: BlueprintFragment) => void)[] = [
    fragment => { fragment.nodes.push(entry); }, fragment => { fragment.nodes[1].id = fragment.nodes[0].id; },
    fragment => { fragment.nodes[1].pins.push(fragment.nodes[1].pins[0]); }, fragment => { fragment.links[0].fromNodeId = 'outside'; },
    fragment => { fragment.links[0].toPinId = 'gone'; }, fragment => { fragment.links[0].toPinId = 'exec_out'; },
    fragment => { fragment.nodes[1].pins[0].dataType = 'string'; }, fragment => { fragment.links.push(fragment.links[0]); },
    fragment => { fragment.links.push({ ...fragment.links[0], id: 'other_link' }); },
    fragment => { fragment.nodes[0].x = 1e308; fragment.nodes[1].x = -1e308; },
  ];
  const before = structuredClone(graph);
  for (const invalidate of bad) {
    const value = structuredClone(original); invalidate(value);
    assert.throws(() => pasteBlueprintFragment(graph, value, { x: 4, y: 1 })); assert.deepEqual(graph, before);
  }
  assert.throws(() => pasteBlueprintFragment(graph, original, { x: NaN, y: 0 }), /位置/); assert.deepEqual(graph, before);
  const rejectFull = (target: BlueprintGraph) => {
    const source = structuredClone(target);
    assert.throws(() => pasteBlueprintFragment(target, original, { x: 1, y: 1 }), /上限/); assert.deepEqual(target, source);
  };
  rejectFull({ ...graph, nodes: Array.from({ length: 511 }, (_, index) => ({ ...entry, id: `node_${index}` })) });
  rejectFull({ ...graph, links: Array.from({ length: 2048 }, (_, index) => ({ ...graph.links[0], id: `wire_${index}` })) });
});

test('执行循环按入口判定：门控可接回自己的重置，不可接回产生该输出的入口', () => {
  const { project, graph } = fixture();
  const gate = blueprintNodeDefaults('gate'); graph.nodes.push(gate);
  assert.equal(connectBlueprintPins(graph, gate.id, 'exec_out', gate.id, 'reset'), undefined);
  const fragment = captureBlueprintFragment(project, graph, [gate.id]), target = createBlueprintGraph('function', '目标');
  const { nodeIds } = pasteBlueprintFragment(target, fragment, { x: 80, y: 100 });
  assert.equal(target.links[0].fromNodeId, nodeIds[0]); assert.equal(target.links[0].toNodeId, nodeIds[0]);
  fragment.links[0].toPinId = 'exec_in'; assert.throws(() => serializeBlueprintFragment(fragment), /执行线形成了循环/);
  const math = blueprintNodeDefaults('math'); graph.nodes.push(math);
  const broken = captureBlueprintFragment(project, graph, [math.id]);
  broken.links.push({ id: 'loop', fromNodeId: math.id, fromPinId: 'result', toNodeId: math.id, toPinId: 'a' });
  assert.throws(() => serializeBlueprintFragment(broken), /数据线互相依赖/);
});
