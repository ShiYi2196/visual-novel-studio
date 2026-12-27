import assert from 'node:assert/strict';
import test from 'node:test';
import { explorationProject } from '../scripts/lib/godot-exploration-fixture';
import { projectSchema, targets, type Project } from '../src/core/model';
import { explorationProblems } from '../src/core/scene-exploration';
import { textCommandLinks } from '../src/core/text-command-navigation';
import { textAssistance } from '../src/core/text-completion';
import { editTextDocument, refreshTextReferenceNames, textDocument } from '../src/core/text-document';
import { applyTextScript, projectToText } from '../src/core/text-script';

function exploration(project: Project, id = 'sail') {
  const node = project.nodes.find(item => item.id === id);
  assert.ok(node?.kind === 'exploration');
  return node;
}

const bay = `# 小章节：海湾【bay】
# 段落：出航【sail】
@自由探索`;

test('手写探索出口按触发区保留端口，支持调序、跨场景探索和普通剧情', () => {
  const project = explorationProject('linked');
  const source = `${bay}
@探索出口：目标=海岛【island】，触发区=东码头，名称="登岛，继续探索"
@探索出口：北码头，码头送货
# 小章节：海岛【island】
# 段落：岛上漫步【walk】
@自由探索
@探索出口：灯塔拱门，抵达灯塔，进入灯塔
# 段落：抵达灯塔【arrival】
旁白：灯塔亮了。
# 小章节：码头【quay】
# 段落：码头送货【legacy】
旁白：货船靠岸。`;
  const parsed = applyTextScript(project, source);
  assert.deepEqual(parsed.issues, []);
  assert.deepEqual(exploration(parsed.project).exits, [
    { id: 'to_island', name: '登岛，继续探索', objectId: 'east', target: 'walk' },
    { id: 'shortcut', name: '北码头', objectId: 'north', target: 'legacy' },
  ]);
  assert.deepEqual(targets(exploration(parsed.project, 'walk')), [{ port: 'enter_tower', target: 'arrival' }]);
  const document = textDocument(source, parsed.sourceMap, { project: parsed.project });
  const links = textCommandLinks(document, parsed);
  assert.deepEqual(links.map(link => [document.text.slice(link.start, link.end), link.targetLine]), [
    ['海岛', 6], ['码头送货', 13], ['抵达灯塔', 10],
  ]);
});

test('探索出口名称、目标、触发区和连线过渡通过文字往返，改名后沿用稳定标识', () => {
  const project = explorationProject('linked');
  const sail = exploration(project);
  sail.exits[0].name = '直达，码头';
  sail.transitions = { shortcut: { mode: 'dissolve', duration: 0.4 } };
  const source = projectToText(project);
  assert.match(source, /@自由探索\n@探索出口：触发区=北码头【north】，目标=码头送货【legacy】，名称="直达，码头【shortcut】"/);
  assert.match(source, /@连线过渡：模块=自由探索【sail】，出口="直达，码头【shortcut】"/);
  const visible = textDocument(source, [], { project }).text;
  assert.match(visible, /@探索出口：触发区=北码头，目标=码头送货，名称="直达，码头"/);
  const trigger = project.scenes[0].objects!.find(object => object.id === 'east')!;
  trigger.name = '东岸，登船处';
  exploration(project, 'walk').name = '海岛漫步';
  const refreshed = refreshTextReferenceNames(project, source);
  assert.match(refreshed, /触发区="东岸，登船处【east】"，目标=海岛漫步【walk】，名称=前往海岛【to_island】/);
  const missing = '@探索出口：触发区=旧名【east】，目标=待修复【east】，名称=同标识的出口【east】';
  assert.equal(refreshTextReferenceNames(project, missing),
    '@探索出口：触发区="东岸，登船处【east】"，目标=待修复【east】，名称=同标识的出口【east】');
  const parsed = applyTextScript(project, refreshed);
  assert.deepEqual(parsed.issues, []);
  const stored = projectSchema.parse(parsed.project);
  assert.deepEqual(exploration(stored), sail);
  assert.deepEqual(exploration(stored, 'walk'), exploration(project, 'walk'));
});

test('在文字编辑器中为出口改名并更换触发区，保留同一端口的目标和过渡', () => {
  const project = explorationProject('linked');
  const sail = exploration(project);
  sail.transitions = { to_island: { mode: 'none' } };
  const document = textDocument(projectToText(project), [], { project });
  const label = document.text.indexOf('前往海岛');
  assert.ok(label >= 0);
  const renamed = editTextDocument(document, { start: label, end: label + '前往海岛'.length, text: '登岛' });
  assert.match(renamed, /名称=登岛【to_island】/);
  const edited = textDocument(renamed, [], { project });
  const trigger = edited.text.indexOf('东码头');
  assert.ok(trigger >= 0);
  const rebound = editTextDocument(edited, { start: trigger, end: trigger + '东码头'.length, text: '浮标' });
  const parsed = applyTextScript(project, rebound);
  assert.deepEqual(parsed.issues, []);
  const updated = exploration(parsed.project);
  assert.deepEqual(updated.exits[1], { id: 'to_island', name: '登岛', objectId: 'buoy', target: 'walk' });
  assert.deepEqual(updated.transitions, sail.transitions);
});

test('复用探索节点为每条出口重新分配端口，过渡随端口复制', () => {
  const project = explorationProject('linked');
  const sail = exploration(project);
  sail.transitions = { shortcut: { mode: 'dissolve', duration: 0.2 } };
  const source = projectToText(project).replace('# 小章节：海岛【island】',
    '@节点标记：再次出航【again】\n@复用节点：自由探索【sail】\n\n# 小章节：海岛【island】');
  const parsed = applyTextScript(project, source);
  assert.deepEqual(parsed.issues, []);
  const copy = exploration(parsed.project, 'again');
  assert.deepEqual(exploration(parsed.project), sail);
  assert.equal(new Set([...sail.exits, ...copy.exits].map(exit => exit.id)).size, 4);
  assert.deepEqual(copy.exits.map((exit, index) => ({ ...exit, id: sail.exits[index].id })), sail.exits);
  assert.deepEqual(copy.transitions, { [copy.exits[0].id]: sail.transitions.shortcut });
});

test('无出口的自由探索可以持续停留，手写和导出都只产生开始和探索节点', () => {
  const project = explorationProject('free');
  for (const source of [bay, projectToText(project)]) {
    const parsed = applyTextScript(project, source);
    assert.deepEqual(parsed.issues, []);
    assert.equal(parsed.project.schemaVersion, 59);
    assert.deepEqual(parsed.project.nodes.map(node => node.kind), ['start', 'exploration']);
    assert.deepEqual(targets(parsed.project.nodes[0]), [{ port: 'next', target: 'sail' }]);
    const sail = exploration(parsed.project);
    assert.deepEqual(sail.exits, []);
    assert.deepEqual(explorationProblems(parsed.project, sail), []);
  }
});

test('未接线出口可以保存为文字草稿，重读保留端口和过渡并提示缺少后续', () => {
  const project = explorationProject('linked');
  const sail = exploration(project);
  delete sail.exits[0].target;
  sail.transitions = { shortcut: { mode: 'none' } };
  const source = projectToText(project);
  assert.match(source, /@探索出口：触发区=北码头【north】，目标=无，名称=直达码头【shortcut】/);
  const parsed = applyTextScript(project, source);
  assert.deepEqual(parsed.issues, []);
  const draft = exploration(parsed.project);
  assert.deepEqual(draft, sail);
  assert.match(explorationProblems(parsed.project, draft).join(), /直达码头.*尚未连接后续剧情/);
  assert.equal(projectToText(parsed.project), source);
});

test('探索指令补全按当前小章节筛选触发区，目标和过渡出口插入稳定标识', () => {
  const project = explorationProject('linked');
  const items = (source: string) => textAssistance(project, source, source.length, true)?.items ?? [];
  assert.ok(items('@自由').some(item => item.insertText === '@自由探索'));
  assert.ok(items('@探索').some(item => item.insertText === '@探索出口：'));
  const source = `${bay}\n// # 小章节：海岛【island】\n@探索出口：触发区=`;
  assert.deepEqual(items(source).filter(item => item.kind === '触发区').map(item => item.id).sort(), ['buoy', 'east', 'north']);
  assert.ok(items(source + '东码头，目标=').some(item => item.insertText === '岛上漫步【walk】'));
  assert.ok(items('@连线过渡：模块=自由探索【sail】，出口=').some(item => item.insertText === '前往海岛【to_island】'));
});

test('探索语法错误指向出错行，拒绝重复触发区、重复端口和不存在的目标', () => {
  const project = explorationProject('linked');
  const check = (source: string, line: number, message: RegExp) => {
    const { issues } = applyTextScript(project, source);
    assert.ok(issues.some(issue => issue.severity === 'error' && issue.sourceLine === line && message.test(issue.message)), JSON.stringify(issues));
  };
  check('@探索出口：浮标，出航', 1, /写在 @自由探索 后面/);
  check(bay + '：出航', 3, /段落标题/);
  check(bay + '\n@探索出口：目标=出航', 4, /需要本场景的触发区/);
  check(bay + '\n@探索出口：浮标', 4, /指定后续剧情/);
  check(bay + '\n@探索出口：小船，出航', 4, /触发区不存在或名称有歧义/);
  check(bay + '\n@探索出口：浮标【boat】，出航', 4, /本场景的触发区/);
  check(bay + '\n@探索出口：浮标【arch】，出航', 4, /本场景的触发区/);
  check(bay + '\n@探索出口：浮标【missing】，出航', 4, /本场景的触发区/);
  check(bay + '\n@探索出口：北码头，失踪的港口', 4, /找不到跳转目标/);
  check(bay + '\n@探索出口：浮标，出航\n@探索出口：浮标【buoy】，出航', 5, /重复使用触发区/);
  check(bay + '\n@探索出口：浮标，出航，绕行【loop】\n@探索出口：东码头，出航，返航【loop】', 5, /端口标识重复/);
});

test('同名触发区要求显式标识，新增出口经重读保持生成的端口', () => {
  const project = explorationProject('linked');
  const objects = project.scenes[0].objects!;
  objects.find(object => object.id === 'north')!.name = '浮标';
  const ambiguous = applyTextScript(project, bay + '\n@探索出口：浮标，出航');
  assert.ok(ambiguous.issues.some(issue => issue.sourceLine === 4 && issue.message.includes('歧义')));
  const source = bay + '\n@探索出口：浮标【buoy】，出航【sail】';
  const parsed = applyTextScript(project, source);
  assert.deepEqual(parsed.issues, []);
  const [exit] = exploration(parsed.project).exits;
  assert.ok(exit.id);
  assert.equal(exit.objectId, 'buoy');
  assert.equal(exit.target, 'sail');
  const spaced = source.replace('@探索出口：', '@探索出口 ');
  assert.match(textDocument(spaced).text, /@探索出口 浮标，出航$/);
  for (const script of [source, spaced, projectToText(parsed.project)]) {
    const reopened = applyTextScript(parsed.project, script);
    assert.deepEqual(reopened.issues, []);
    assert.deepEqual(exploration(reopened.project).exits, [exit]);
  }
});

test('第 33 条探索出口报错，前 32 条仍保留各自的触发区和端口', () => {
  const project = explorationProject('free');
  const commands = [bay];
  for (let index = 1; index <= 33; index++) {
    const objectId = 'zone_' + index;
    const triggerVariableId = 'active_' + index;
    const name = '航标' + index;
    project.variables.push({ id: triggerVariableId, name: '位于' + name, type: 'boolean', initial: false, persistent: false });
    project.scenes[0].objects!.push({ id: objectId, name, x: 100 + index * 30, y: 500, overrides: { collision: 'trigger', triggerVariableId } });
    commands.push('@探索出口：' + name + '，出航');
  }
  const parsed = applyTextScript(project, commands.join('\n'));
  assert.deepEqual(parsed.issues.map(issue => issue.sourceLine), [36]);
  assert.match(parsed.issues[0].message, /最多.*32.*出口/);
  const sail = exploration(parsed.project);
  assert.equal(sail.exits.length, 32);
  assert.equal(new Set(sail.exits.map(exit => exit.id)).size, 32);
  assert.deepEqual(explorationProblems(parsed.project, sail), []);
});
