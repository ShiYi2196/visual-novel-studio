import assert from 'node:assert/strict';
import test from 'node:test';
import { blueprintPin, createBlueprintGraph } from '../src/core/blueprint';
import { blueprintFromPerformance, performanceFromText, rawSavedBlueprintAction } from '../src/core/blueprint-authoring';
import { blueprintCommandReference, renameBlueprint } from '../src/core/blueprint-names';
import { actionSchema, createProject, type BlueprintValue, type Project } from '../src/core/model';
import { objectActionEventProjectFormat, objectEventInputsProjectFormat } from '../src/core/project-format';
import { currentScriptText } from '../src/core/script-text';
import { applyTextScript, linePerformanceText, projectToText, textCommandAction } from '../src/core/text-script';

function firstPassage(project: Project) {
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage);
  return passage;
}

function fixture(inputs?: Record<string, BlueprintValue>) {
  const project = createProject('对象事件文本');
  const passage = firstPassage(project), line = passage.lines[0];
  const graph = createBlueprintGraph('function', '记录线索');
  graph.id = 'record_note';
  graph.callName = '留痕';
  graph.exposedInputs = [
    blueprintPin('count', '次数', 'input', 'number', 5),
    blueprintPin('enabled', '启用', 'input', 'boolean', true),
    blueprintPin('hint', '提示', 'input', 'string', '尚未发现'),
    blueprintPin('cover', '封面', 'input', 'asset'),
    blueprintPin('actor', '调查人', 'input', 'character'),
    blueprintPin('pose', '位置', 'input', 'uiTransform'),
  ];
  project.assets.push({ id: 'note_art', name: '纸条，正面', kind: 'image', path: 'note.png' });
  project.characters.push({ id: 'visitor', name: '旅人', color: '#ffcc88', expressions: [] });
  project.blueprints.push(graph);
  line.text = '窗边有一张纸条。';
  const command = { kind: 'hideVisual' as const, instanceId: 'note' };
  line.actions = [{ ...command, afterBlueprintId: graph.id, ...(inputs && { afterBlueprintInputs: inputs }) }];
  const rows = () => linePerformanceText(project, passage, line);
  return { project, passage, line, command, graph, rows };
}

test('无参事件保持原写法，逐条区分默认值和显式零、关、空串', () => {
  const { project, graph, line, rows } = fixture();
  assert.deepEqual(rows(), ['@隐藏对象：note', '@对象事件：记录线索【record_note】']);
  const original = applyTextScript(project, projectToText(project));
  assert.deepEqual(original.issues, []);
  assert.equal(original.project.schemaVersion, objectActionEventProjectFormat);
  assert.deepEqual(firstPassage(original.project).lines[0].actions, line.actions);
  const inputs = { count: 0, enabled: false, hint: '' };
  line.actions.push({ kind: 'hideVisual', instanceId: 'other', afterBlueprintId: graph.id, afterBlueprintInputs: inputs });
  const event = rows()[3];
  assert.equal(event, '@对象事件：记录线索【record_note】，次数【count】=0，启用【enabled】=否，提示【hint】=""');
  const source = projectToText(project);
  graph.exposedInputs[0].defaultValue = 9;
  const parsed = applyTextScript(project, source);
  assert.deepEqual(parsed.issues, []);
  assert.equal(parsed.project.schemaVersion, objectEventInputsProjectFormat);
  assert.deepEqual(firstPassage(parsed.project).lines[0].actions, line.actions);
  assert.deepEqual(parsed.sourceMap.filter(item => item.lineId === line.id && item.actionCount !== undefined).map(item => item.actionCount), [1, 1, 2, 2]);
  const reset = applyTextScript(project, source.replace(event, '@对象事件：留痕'));
  assert.deepEqual(reset.issues, []);
  assert.ok(!Object.hasOwn(firstPassage(reset.project).lines[0].actions[1], 'afterBlueprintInputs'));
});

test('命名参数复用普通蓝图的标点、引号、字典和资源解析，封装只传本次填写的值', () => {
  const { project, command, graph, rows } = fixture();
  const inputs = { count: 0, enabled: false, hint: ' 先看，后读；提示="纸条" // 正面\n下一行 ', cover: 'note_art', actor: 'visitor', pose: { x: .5, opacity: 0 } };
  const parameters = `次数＝0；启用=false，提示=${JSON.stringify(inputs.hint)},封面="纸条，正面"，调查人=旅人，位置={"x":0.5,"opacity":0}`;
  const selection = `${rows()[0]}\n@对象事件:留痕，${parameters} // 保留标点`;
  assert.deepEqual(textCommandAction(project, `@留痕：${parameters}`, true), { kind: 'blueprint', blueprintId: graph.id, inputs });
  const actions = performanceFromText(project, selection);
  assert.deepEqual(actions, [{ ...command, afterBlueprintId: graph.id, afterBlueprintInputs: inputs }]);
  const parsed = applyTextScript(project, projectToText(project).replace(rows().join('\n'), selection));
  assert.deepEqual(parsed.issues, []);
  const passage = firstPassage(parsed.project);
  assert.deepEqual(passage.lines[0].actions, actions);
  const rewritten = linePerformanceText(parsed.project, passage, passage.lines[0]);
  assert.equal(rewritten.length, 2);
  assert.match(rewritten[1], /封面【cover】="纸条，正面【note_art】"，调查人【actor】=旅人【visitor】/);
  assert.deepEqual(performanceFromText(parsed.project, rewritten.join('\n')), actions);
  const wrapped = blueprintFromPerformance(project, actions);
  assert.deepEqual(wrapped.nodes.map(node => node.type), ['event', 'savedAction', 'callFunction']);
  assert.deepEqual(rawSavedBlueprintAction(wrapped.nodes[1]), command);
  assert.deepEqual(wrapped.nodes[2].properties, { graphId: graph.id, arg_count: 0, arg_enabled: false, arg_hint: inputs.hint, arg_cover: 'note_art', arg_actor: 'visitor', arg_pose: inputs.pose });
  const partial = performanceFromText(project, `${rows()[0]}\n@对象事件：记录线索，{"次数":0,"enabled":false,"hint":""}`);
  assert.deepEqual(blueprintFromPerformance(project, partial).nodes[2].properties, { graphId: graph.id, arg_count: 0, arg_enabled: false, arg_hint: '' });
});

test('事件改名只更新调用目标，末尾的资源引用、参数内容和同名对白不受影响', () => {
  const { project, graph, line, rows } = fixture({ hint: '记录线索，确认', actor: 'visitor' });
  const event = rows()[1];
  const other = createBlueprintGraph('function', '另一个事件');
  project.blueprints.push(other);
  assert.equal(blueprintCommandReference(project.blueprints, event)?.id, graph.id);
  assert.equal(blueprintCommandReference(project.blueprints, `@动作：@对象事件：留痕；提示=另一张图【${other.id}】`)?.id, graph.id);
  assert.equal(blueprintCommandReference(project.blueprints, `旁白：${event}`), undefined);
  const source = projectToText(project);
  project.scriptText = currentScriptText(source.replace(event, `${event} // 记录线索`));
  project.effects.push({ id: 'old_call', name: '旧称', commands: ['@对象事件：留痕，次数=0', '旁白：记录线索'] });
  renameBlueprint(project, graph.id, { name: '保存发现', callName: '收集' });
  assert.equal(project.scriptText.content, source.replace(event, `${event.replace('记录线索【', '保存发现【')} // 记录线索`));
  assert.deepEqual(project.effects.pop()?.commands, ['@对象事件：保存发现【record_note】，次数=0', '旁白：记录线索']);
  graph.exposedInputs[2].name = '说明，原文';
  project.characters[0].name = '旅客';
  const parsed = applyTextScript(project, project.scriptText.content);
  assert.deepEqual(parsed.issues, []);
  assert.deepEqual(firstPassage(parsed.project).lines[0].actions, line.actions);
  assert.match(rows()[1], /旅客【visitor】/);
  assert.deepEqual(performanceFromText(project, rows().join('\n')), line.actions);
});

test('引用后文的场景和段落时按完整剧本解析，图名和输入名中的分隔符不拆参', () => {
  const { project, passage, graph, line, command, rows } = fixture();
  graph.name = '记录，线索';
  graph.exposedInputs.push(blueprintPin('place', '地点', 'input', 'scene'), blueprintPin('target', '目的地；段落', 'input', 'story'));
  const scene = { ...project.scenes[0], id: 'platform', name: '站台' };
  const later = { ...passage, id: 'depart', name: '发车', sceneId: scene.id, lines: [{ id: 'last_line', text: '列车开走了。', actions: [] }] };
  project.scenes.push(scene);
  project.nodes.push(later);
  passage.next = later.id;
  const inputs = { place: scene.id, target: later.id };
  line.actions = [{ ...command, afterBlueprintId: graph.id, afterBlueprintInputs: inputs }];
  const event = rows()[1];
  assert.equal(blueprintCommandReference(project.blueprints, event)?.id, graph.id);
  assert.deepEqual(performanceFromText(project, rows().join('\n')), line.actions);
  const source = projectToText(project);
  for (const directive of [event, '@对象事件：留痕，地点=站台，target=发车']) {
    const parsed = applyTextScript(project, source.replace(event, directive));
    assert.deepEqual(parsed.issues, []);
    assert.deepEqual(firstPassage(parsed.project).lines[0].actions, line.actions);
  }
});

test('失效图、已删输入、失效资源、缺值和类型错误均定位在事件行并拒绝封装', () => {
  const { project, graph, rows } = fixture();
  const [command, event] = rows();
  const source = projectToText(project);
  const sourceLine = source.split('\n').indexOf(event) + 1;
  const before = structuredClone(project);
  for (const invalid of ['记录线索【deleted】，次数=1', '留痕，次数【removed】=1', '留痕，封面=旧图【missing】', '留痕，调查人=旅人【gone】', '留痕，提示=', '留痕，次数=否', '留痕，次数=1，count=2', '留痕，位置={"opacity":2}', '留痕，{"count":1,"次数":2}', '留痕，{"count":1,"count":2}']) {
    const directive = `@对象事件：${invalid}`;
    const parsed = applyTextScript(project, source.replace(event, directive));
    assert.ok(parsed.issues.some(issue => issue.severity === 'error' && issue.sourceLine === sourceLine && issue.message.includes('对象事件')), invalid);
    assert.throws(() => performanceFromText(project, `${command}\n${directive}`));
  }
  assert.deepEqual(project, before);
  graph.exposedInputs[4].required = true;
  assert.throws(() => performanceFromText(project, `${command}\n${event}`), /调查人/);
  assert.throws(() => performanceFromText(project, `${command}\n\n${event}，调查人=旅人`), /对象事件/);
  assert.doesNotThrow(() => performanceFromText(project, `${command}\n${event}，调查人=旅人`));
});

test('复杂演出与不能无损表示的文字沿用快照，原行与已保存快照都能独立封装', () => {
  const inputs = { hint: '保留字面量【note_art】', enabled: false, count: 0 };
  const { project, graph, line, rows } = fixture(inputs);
  assert.match(rows()[0], /^@演出实例：/);
  const motion = actionSchema.parse({ kind: 'animate', characterId: 'visitor', wait: false, repeat: true,
    keyframes: [{ x: .3, y: 1, scale: 1, rotation: 0, opacity: 1, duration: .5, easing: 'ease' }], afterBlueprintId: graph.id, afterBlueprintInputs: { hint: '', enabled: false } });
  line.actions.push(motion);
  const [snapshot] = rows();
  assert.match(snapshot, /^@演出实例：.* 使用【txt_performance_/);
  assert.deepEqual(performanceFromText(project, snapshot), line.actions);
  assert.equal(project.effects.length, 0);
  const source = projectToText(project);
  const parsed = applyTextScript(project, source);
  assert.deepEqual(parsed.issues, []);
  assert.deepEqual(firstPassage(parsed.project).lines[0].actions, line.actions);
  firstPassage(parsed.project).lines[0].actions = [];
  const actions = performanceFromText(parsed.project, snapshot);
  assert.deepEqual(actions, line.actions);
  const wrapped = blueprintFromPerformance(parsed.project, actions);
  assert.deepEqual(wrapped.nodes.filter(node => node.type === 'callFunction').map(node => node.properties), [
    { graphId: graph.id, arg_hint: inputs.hint, arg_enabled: false, arg_count: 0 },
    { graphId: graph.id, arg_hint: '', arg_enabled: false },
  ]);
  const restored = applyTextScript(parsed.project, source);
  assert.deepEqual(restored.issues, []);
  assert.deepEqual(firstPassage(restored.project).lines[0].actions, line.actions);
});

test('删除输入再添加同名输入，原值留在快照里供修复，不改绑也不封装', () => {
  const { project, line, graph, rows } = fixture({ count: 0 });
  const [command, event] = rows();
  graph.exposedInputs[0] = blueprintPin('different_count', '次数', 'input', 'number', 7);
  assert.throws(() => performanceFromText(project, `${command}\n${event}`), /参数/);
  const [snapshot] = rows();
  assert.match(snapshot, /^@演出实例：/);
  const parsed = applyTextScript(project, projectToText(project));
  assert.ok(parsed.issues.some(issue => issue.severity === 'error' && issue.message.includes('对象事件')));
  assert.deepEqual(firstPassage(parsed.project).lines[0].actions, line.actions);
  assert.throws(() => performanceFromText(parsed.project, snapshot), /移除/);
});
