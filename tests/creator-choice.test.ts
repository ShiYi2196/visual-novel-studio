import assert from 'node:assert/strict';
import test from 'node:test';
import { creatorChoiceProblem, insertCreatorChoice, readCreatorChoice, updateCreatorChoice, type CreatorChoice, type DirectCreatorChoice } from '../src/core/creator-choice';
import { createProject, newNode, projectSchema, type Project, type StoryNode, type VariableValue } from '../src/core/model';
import { changeParameterSetDefaults, storyParametersId } from '../src/core/parameter-sets';
import { createStoryGroup } from '../src/core/story-groups';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { previewStoryPath } from '../src/core/ui-story-preview';
import { validateProject } from '../src/core/validate';
import { ProjectEditHistory } from '../src/renderer/project-edit-history';

const input: CreatorChoice = {
  prompt: '带上雨伞吗？', options: ['带上', '留在门口'], bridge: '雨落了下来。', results: ['两人撑开了伞。', '两人跑到屋檐下。'],
};

const revision: CreatorChoice = {
  prompt: '带哪件行李？', options: ['背包', '提箱'], bridge: '忽然，雨落了下来。', results: ['背包湿了。', '箱子挡住了雨。'],
};

function fixture() {
  const project = createProject('雨天');
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage');
  const after = newNode('passage', passage.sceneId);
  assert.ok(after.kind === 'passage');
  passage.lines[0].text = '准备出门。';
  after.lines[0].text = '抵达车站。';
  after.next = passage.next;
  passage.next = after.id;
  project.nodes.splice(project.nodes.indexOf(passage) + 1, 0, after);
  return { project, passage, after };
}

function find<Kind extends StoryNode['kind']>(project: Project, id: string | undefined, kind: Kind) {
  const node = project.nodes.find(item => item.id === id);
  assert.ok(node?.kind === kind);
  return node as Extract<StoryNode, { kind: Kind }>;
}

function inserted() {
  const { project, passage, after } = fixture();
  const choiceId = insertCreatorChoice(project, passage.id, input);
  const choice = find(project, choiceId, 'choice');
  const left = find(project, choice.choices[0].target, 'set');
  const right = find(project, choice.choices[1].target, 'set');
  const bridge = find(project, left.next, 'passage');
  const check = find(project, bridge.next, 'condition');
  const yes = find(project, check.yes, 'passage');
  const no = find(project, check.no, 'passage');
  return { project, passage, after, choice, left, right, bridge, check, yes, no };
}

function directInput(count: number): DirectCreatorChoice {
  return {
    mode: 'direct', prompt: '走哪个出口？', bridge: '',
    options: Array.from({ length: count }, (_, index) => `${index + 1} 号出口`),
    results: Array.from({ length: count }, (_, index) => `我走向了 ${index + 1} 号出口。`),
  };
}

function directInserted(count = 3) {
  const { project, passage, after } = fixture();
  const content = directInput(count);
  const choice = find(project, insertCreatorChoice(project, passage.id, content), 'choice');
  const replies = choice.choices.map(option => find(project, option.target, 'passage'));
  return { project, passage, after, choice, replies, content };
}

function play(project: Project, passageId: string, position: number) {
  const events: VariableValue[] = [];
  const variables = Object.fromEntries(project.variables.map(variable => [variable.id, variable.initial]));
  const route = previewStoryPath(project, passageId, 'ui:say', 'ui:choice', {
    variables,
    write(id, value) { variables[id] = value; events.push(value); return true; },
    actions: function* () {},
  });
  let step = route.next();
  while (!step.done) {
    const beat = step.value;
    assert.ok(beat.kind === 'storyBeat');
    events.push(beat.text ?? '');
    const choice = beat.pageId === 'ui:choice' ? find(project, beat.nodeId, 'choice') : undefined;
    step = route.next(choice ? `${choice.id}:${choice.choices[position].id}` : undefined);
  }
  assert.equal(step.value, 'ended');
  return events;
}

test('两条真实预演路线先写入选择，共用一句旁白，再分别回应并回到原后续', () => {
  const { project, passage, after, choice, left, right, bridge, yes, no } = inserted();
  assert.equal(passage.next, choice.id);
  assert.notEqual(left.id, right.id);
  assert.equal(left.variableId, right.variableId);
  assert.equal(right.next, bridge.id);
  assert.equal(bridge.name, '选择 1 · 共同旁白');
  assert.equal(yes.name, '选择 1 · 选项一回应');
  assert.equal(no.name, '选择 1 · 选项二回应');
  assert.equal(yes.next, after.id);
  assert.equal(no.next, after.id);
  assert.deepEqual(readCreatorChoice(project, choice.id), input);
  assert.deepEqual(play(project, passage.id, 0), ['准备出门。', input.prompt, true, input.bridge, input.results[0], '抵达车站。']);
  assert.deepEqual(play(project, passage.id, 1), ['准备出门。', input.prompt, false, input.bridge, input.results[1], '抵达车站。']);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
});

test('一次工程提交保留原节点、嵌套分组与其他出口过渡，撤销重做涵盖新增参数', () => {
  const { project, passage, after } = fixture();
  const sceneId = passage.sceneId;
  const inner = createStoryGroup(project, { sceneId, name: '内层', nodeIds: [passage.id], groupIds: [] });
  createStoryGroup(project, { sceneId, name: '外层', nodeIds: [], groupIds: [inner.id] });
  project.nodes[0].transitions = { next: { mode: 'none' } };
  after.transitions = { next: { mode: 'dissolve', duration: 0.4 } };
  changeParameterSetDefaults(project, storyParametersId, { persistent: true, resetWithSettings: true });
  const history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  let choiceId = '';
  history.commit('添加选择', draft => { choiceId = insertCreatorChoice(draft, passage.id, input); });
  const edited = history.project;
  assert.equal(edited.entryId, project.entryId);
  assert.equal(edited.nodes[0], project.nodes[0]);
  assert.equal(find(edited, after.id, 'passage'), after);
  assert.deepEqual(find(edited, passage.id, 'passage'), { ...passage, next: choiceId });
  const created = edited.nodes.filter(node => !project.nodes.some(original => original.id === node.id));
  assert.equal(created.length, 7);
  assert.ok(created.every(node => node.sceneId === sceneId));
  assert.deepEqual(edited.storyGroups, [{ ...inner, nodeIds: [passage.id, ...created.map(node => node.id)] }, project.storyGroups![1]]);
  assert.equal(edited.variables.length, 1);
  assert.equal(edited.variables[0].persistent, false);
  assert.equal(edited.variables[0].resetWithSettings, false);
  history.undo();
  assert.equal(history.project, project);
  assert.equal(history.project.variables.length, 0);
  assert.equal(history.canUndo, false);
  history.redo();
  assert.deepEqual(readCreatorChoice(history.project, choiceId), input);
});

test('同一处再次插入不复用参数，也不覆盖上一次的选择', () => {
  const { project, passage, choice, left } = inserted();
  const nextId = insertCreatorChoice(project, passage.id, revision);
  const next = find(project, nextId, 'choice');
  assert.equal(next.name, '选择 2');
  assert.equal(new Set(project.variables.map(item => item.name)).size, 2);
  assert.notEqual(find(project, next.choices[0].target, 'set').variableId, left.variableId);
  assert.deepEqual(readCreatorChoice(project, nextId), revision);
  assert.deepEqual(readCreatorChoice(project, choice.id), input);
  assert.deepEqual(play(project, passage.id, 1), ['准备出门。', revision.prompt, false, revision.bridge, revision.results[1], input.prompt, false, input.bridge, input.results[1], '抵达车站。']);
});

test('按选项连线与实际数值判断读写，不依赖命名、坐标、节点排列或满足出口顺序', () => {
  const { project, passage, choice, left, right, check, bridge, yes, no } = inserted();
  project.nodes.reverse();
  for (const node of project.nodes) Object.assign(node, { name: '同名', x: 0, y: 0 });
  Object.assign(project.variables[0], { name: '线索', type: 'number', initial: 0 });
  left.value = 5; right.value = 1;
  check.condition = { kind: 'compare', variableId: left.variableId, operator: 'gte', value: 3 };
  choice.choices.reverse();
  choice.transitions = { [choice.choices[0].id]: { mode: 'none' } };
  no.transitions = { next: { mode: 'dissolve', duration: 0.2 } };
  bridge.lines[0].textSpans = [{ start: 0, end: 1, style: { bold: true } }];
  yes.lines[0].actions.push({ kind: 'pause', seconds: 0.25 });
  project.assets.push({ id: 'voice', name: '录音', kind: 'audio', path: 'assets/voice.ogg' });
  no.lines[0].voiceId = 'voice';
  assert.deepEqual(readCreatorChoice(project, choice.id), { ...input, options: [...input.options].reverse(), results: [...input.results].reverse() });
  const expected = structuredClone(project);
  const expectedChoice = find(expected, choice.id, 'choice');
  expectedChoice.prompt = revision.prompt;
  expectedChoice.choices.forEach((option, index) => { option.text = revision.options[index]; });
  const expectedBridge = find(expected, bridge.id, 'passage').lines[0];
  expectedBridge.text = revision.bridge;
  expectedBridge.textSpans = [{ start: 3, end: 4, style: { bold: true } }];
  find(expected, no.id, 'passage').lines[0].text = revision.results[0];
  find(expected, yes.id, 'passage').lines[0].text = revision.results[1];
  updateCreatorChoice(project, choice.id, revision);
  assert.deepEqual(project, expected);
  assert.deepEqual(readCreatorChoice(project, choice.id), revision);
  assert.deepEqual(play(project, passage.id, 0), ['准备出门。', revision.prompt, 1, revision.bridge, revision.results[0], '抵达车站。']);
});

test('正式文本序列化与解析往返保留连线、标识、文案及两条路线', () => {
  const { project, passage, choice, bridge } = inserted();
  const content: CreatorChoice = { ...revision, options: ['前往 -> 车站', '等一下'], bridge: '门牌写着 A // B。' };
  updateCreatorChoice(project, choice.id, content);
  bridge.lines[0].actions.push({ kind: 'pause', seconds: 0.5 });
  const saved = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  const source = projectToText(saved);
  const restored = applyTextScript(saved, source);
  assert.deepEqual(restored.issues, []);
  assert.deepEqual(restored.project.nodes, saved.nodes);
  assert.equal(projectToText(restored.project), source);
  assert.deepEqual(readCreatorChoice(restored.project, choice.id), content);
  for (const position of [0, 1]) assert.deepEqual(play(restored.project, passage.id, position), play(project, passage.id, position));
});

test('空白、重复、多行或可能吞掉后续剧本的问题均在写入前拒绝', () => {
  const { project, passage, choice } = inserted();
  const before = structuredClone(project);
  const invalid: CreatorChoice[] = [
    { ...input, prompt: ' ' }, { ...input, prompt: '问题/*' }, { ...input, options: ['甲', ' 甲 '] },
    { ...input, bridge: '两句\n旁白' }, { ...input, results: ['结果', '结果'] }, { ...input, results: ['好', ''] },
  ];
  for (const value of invalid) {
    assert.throws(() => insertCreatorChoice(project, passage.id, value));
    assert.deepEqual(project, before);
    assert.throws(() => updateCreatorChoice(project, choice.id, value));
    assert.deepEqual(project, before);
  }
});

test('来源无合适出口、含出场过渡、属于控制块或独立演出时给出相同的拒绝理由', () => {
  function reject(project: Project, id: string) {
    const before = structuredClone(project);
    const problem = creatorChoiceProblem(project, id);
    assert.ok(problem);
    assert.throws(() => insertCreatorChoice(project, id, input), { message: problem });
    assert.deepEqual(project, before);
  }
  const { project, passage, after } = fixture();
  assert.equal(creatorChoiceProblem(project, passage.id), undefined);
  reject(project, 'missing');
  reject(project, project.entryId);
  for (const next of [undefined, 'missing', passage.id, project.entryId]) {
    passage.next = next;
    reject(project, passage.id);
  }
  passage.next = after.id;
  passage.transitions = { next: { mode: 'none' } };
  reject(project, passage.id);
  delete passage.transitions;
  passage.lines[0].silent = true;
  reject(project, passage.id);
  const block = applyTextScript(createProject(), '@设置：状态 = 1\n@条件：状态 >= 1\n@满足：{\n旁白：分支中。\n}\n旁白：汇合。\n@返回标题界面');
  assert.deepEqual(block.issues, []);
  const condition = block.project.nodes.find(node => node.kind === 'condition');
  assert.ok(condition?.kind === 'condition' && condition.textBlock);
  reject(block.project, condition.textBlock.branches[0].entryId);
  reject(block.project, condition.textBlock.endId);
});

test('选项附带条件、写入或汇合被改接、回应被共享等复杂结构不识别也不改写', () => {
  const changes: ((parts: ReturnType<typeof inserted>) => void)[] = [
    ({ choice, check }) => { choice.choices[0].condition = check.condition; },
    ({ left }) => { left.operation = 'add'; },
    ({ right, check }) => { right.when = check.condition; },
    ({ right }) => { right.variableId = 'other'; },
    ({ right, left }) => { right.value = left.value; },
    ({ left, after }) => { left.next = after.id; },
    ({ bridge }) => { bridge.lines[0].speakerId = 'actor'; },
    ({ check }) => { check.no = check.yes; },
    ({ yes }) => { yes.lines[0].silent = true; },
    ({ no }) => { no.lines.push({ id: 'extra', text: '多了一句。', actions: [] }); },
    ({ no, passage }) => { no.next = passage.id; },
    ({ yes, no, choice }) => { yes.next = no.next = choice.id; },
    ({ after, no }) => { after.next = no.id; },
  ];
  for (const change of changes) {
    const parts = inserted();
    change(parts);
    const { project, choice } = parts;
    const before = structuredClone(project);
    assert.equal(readCreatorChoice(project, choice.id), undefined);
    assert.throws(() => updateCreatorChoice(project, choice.id, revision), /剧情图/);
    assert.deepEqual(project, before);
  }
});

test('直接分支的 2～6 个选项各走独立普通段落，只播放对应回应并接回原后文', () => {
  for (const count of [2, 3, 4, 5, 6]) {
    const { project, passage, after, choice, replies, content } = directInserted(count);
    assert.equal(passage.next, choice.id);
    assert.equal(choice.choices.length, count);
    assert.equal(new Set(choice.choices.map(option => option.id)).size, count);
    assert.equal(new Set(replies.map(reply => reply.id)).size, count);
    assert.deepEqual(project.nodes.map(node => node.kind), ['start', 'passage', 'choice', ...Array(count).fill('passage'), 'passage', 'end']);
    assert.deepEqual(project.variables, []);
    assert.equal(project.parameterSets, undefined);
    assert.deepEqual(readCreatorChoice(project, choice.id), content);
    for (const [index, reply] of replies.entries()) {
      assert.equal(reply.next, after.id);
      assert.deepEqual(reply.lines, [{ id: reply.lines[0].id, text: content.results[index], actions: [] }]);
      assert.deepEqual(play(project, passage.id, index), ['准备出门。', content.prompt, content.results[index], '抵达车站。']);
    }
    assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  }
});

test('在复杂选择前插入直接分支，只改原段落出口，不复用或覆盖原选择和参数', () => {
  const { project, passage, choice, check } = inserted();
  choice.choices[0].condition = check.condition;
  assert.equal(readCreatorChoice(project, choice.id), undefined);
  const before = structuredClone(project);
  const content = directInput(3);
  const added = find(project, insertCreatorChoice(project, passage.id, content), 'choice');
  assert.equal(added.name, '选择 2');
  assert.equal(passage.next, added.id);
  assert.deepEqual(readCreatorChoice(project, added.id), content);
  for (const option of added.choices) assert.equal(find(project, option.target, 'passage').next, choice.id);
  const originalIds = new Set(before.nodes.map(node => node.id));
  find(before, passage.id, 'passage').next = added.id;
  assert.deepEqual({ ...project, nodes: project.nodes.filter(node => originalIds.has(node.id)) }, before);
});

test('直接分支接到原结尾并沿用剧情组，添加与再次编辑各自一步撤销、重做', () => {
  const { project, after } = fixture();
  const ending = find(project, after.next, 'end');
  const group = createStoryGroup(project, { sceneId: after.sceneId, name: '车站', nodeIds: [after.id], groupIds: [] });
  changeParameterSetDefaults(project, storyParametersId, { persistent: true, resetWithSettings: true });
  const history = new ProjectEditHistory(project, { allow: () => true, reset() {} }, () => {});
  const content = directInput(6);
  let choiceId = '';
  history.commit('在本段后添加选择', draft => { choiceId = insertCreatorChoice(draft, after.id, content); }, { separate: true });
  const added = history.project;
  const choice = find(added, choiceId, 'choice');
  const replies = choice.choices.map(option => find(added, option.target, 'passage'));
  assert.deepEqual(find(added, after.id, 'passage'), { ...after, next: choiceId });
  assert.equal(find(added, ending.id, 'end'), ending);
  assert.ok(replies.every(reply => reply.next === ending.id && reply.sceneId === after.sceneId));
  assert.deepEqual(added.storyGroups, [{ ...group, nodeIds: [after.id, choiceId, ...replies.map(reply => reply.id)] }]);
  assert.equal(added.variables, project.variables);
  assert.equal(added.parameterSets, project.parameterSets);
  const edited = { ...content, prompt: '从哪里离开车站？' };
  history.commit('修改玩家选择', draft => updateCreatorChoice(draft, choiceId, edited, content), { separate: true });
  assert.deepEqual(readCreatorChoice(history.project, choiceId), edited);
  history.undo();
  assert.equal(history.project, added);
  history.undo();
  assert.equal(history.project, project);
  assert.equal(history.canUndo, false);
  history.redo();
  assert.equal(history.project, added);
  history.redo();
  assert.deepEqual(readCreatorChoice(history.project, choiceId), edited);
});

test('直接分支跟随选项连线修改文字，不覆盖节点身份、过渡、演出、配音与文字标记', () => {
  const { project, passage, choice, replies, content } = directInserted();
  project.nodes.reverse();
  choice.choices.reverse();
  choice.transitions = { [choice.choices[1].id]: { mode: 'none' } };
  replies[0].name = '我重新命名的段落';
  replies[0].x = 177;
  replies[0].transitions = { next: { mode: 'dissolve', duration: 0.4 } };
  replies[0].lines[0].textSpans = [{ start: 0, end: 1, style: { bold: true } }];
  replies[0].lines[0].textPauses = [{ at: 1, seconds: 0.2 }];
  replies[2].lines[0].actions.push({ kind: 'pause', seconds: 0.25 });
  project.assets.push({ id: 'voice', name: '录音', kind: 'audio', path: 'assets/voice.ogg' });
  replies[2].lines[0].voiceId = 'voice';
  const initial = readCreatorChoice(project, choice.id);
  assert.ok(initial?.mode === 'direct');
  assert.deepEqual(initial, { ...content, options: [...content.options].reverse(), results: [...content.results].reverse() });
  const edited = { ...initial, prompt: '往哪里走？', options: ['右边', '中间', '左边'], results: ['我往右转。', initial.results[1], `随后，${initial.results[2]}`] };
  const expected = structuredClone(project);
  const expectedChoice = find(expected, choice.id, 'choice');
  expectedChoice.prompt = edited.prompt;
  expectedChoice.choices.forEach((option, index) => { option.text = edited.options[index]; });
  find(expected, replies[2].id, 'passage').lines[0].text = edited.results[0];
  const marked = find(expected, replies[0].id, 'passage').lines[0];
  marked.text = edited.results[2];
  marked.textSpans = [{ start: 3, end: 4, style: { bold: true } }];
  marked.textPauses = [{ at: 4, seconds: 0.2 }];
  updateCreatorChoice(project, choice.id, edited, initial);
  assert.deepEqual(project, expected);
  assert.deepEqual(readCreatorChoice(project, choice.id), edited);
  assert.deepEqual(play(project, passage.id, 2), ['准备出门。', edited.prompt, edited.results[2], '抵达车站。']);
});

test('直接分支经工程保存和文本往返仍保留六条连线和可编辑的文案', () => {
  const { project, passage, choice, content } = directInserted(6);
  content.options[4] = '前往 A -> 站台';
  content.results[5] = '站牌上写着 A // B。';
  updateCreatorChoice(project, choice.id, content);
  const saved = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  const source = projectToText(saved);
  const restored = applyTextScript(saved, source);
  assert.deepEqual(restored.issues, []);
  assert.deepEqual(restored.project.nodes, saved.nodes);
  assert.deepEqual(readCreatorChoice(restored.project, choice.id), content);
  assert.deepEqual(restored.project.variables, []);
  for (const index of content.options.keys()) assert.deepEqual(play(restored.project, passage.id, index), play(saved, passage.id, index));
});

test('直接分支拒绝越界数量、缺失、重复与非法文案，创建和修改失败都不写工程', () => {
  const { project, passage, choice, content } = directInserted();
  const before = structuredClone(project);
  const invalid: DirectCreatorChoice[] = [
    directInput(1), directInput(7), { ...content, results: ['甲', '乙'] }, { ...content, prompt: '问题 /*' },
    { ...content, options: ['甲', '乙', ' 甲 '] }, { ...content, results: ['回应', '不同', '回应'] },
    { ...content, results: ['甲', '乙', ' '] }, { ...content, options: ['甲', '乙', '丙\n丁'] },
  ];
  for (const value of invalid) {
    assert.throws(() => insertCreatorChoice(project, passage.id, value));
    assert.throws(() => updateCreatorChoice(project, choice.id, value));
    assert.deepEqual(project, before);
  }
});

test('已生成的分支不允许改数量、互换模式或用过期草稿覆盖新内容', () => {
  const { project, choice, replies, content } = directInserted(2);
  replies[1].lines[0].text = '我在模块里另写了一句。';
  const before = structuredClone(project);
  assert.throws(() => updateCreatorChoice(project, choice.id, directInput(3)), /只能修改文字/);
  assert.throws(() => updateCreatorChoice(project, choice.id, input), /只能修改文字/);
  assert.throws(() => updateCreatorChoice(project, choice.id, { ...content, prompt: '换个问题？' }, content), /重新打开/);
  assert.deepEqual(project, before);
  const expanded = directInserted(3);
  expanded.replies[2].lines[0].actions.push({ kind: 'pause', seconds: 1 });
  const withAction = structuredClone(expanded.project);
  assert.throws(() => updateCreatorChoice(expanded.project, expanded.choice.id, content), /只能修改文字/);
  assert.deepEqual(expanded.project, withAction);
  const remembered = inserted();
  const original = structuredClone(remembered.project);
  assert.throws(() => updateCreatorChoice(remembered.project, remembered.choice.id, content), /只能修改文字/);
  assert.deepEqual(remembered.project, original);
});

test('直接分支排除条件、重复目标、改接、共享入口及被其他操作引用的回应', () => {
  const changes: ((parts: ReturnType<typeof directInserted>) => void)[] = [
    ({ choice }) => { choice.choices[2].condition = { kind: 'all', conditions: [] }; },
    ({ choice }) => { choice.choices[2].id = choice.choices[0].id; },
    ({ choice }) => { choice.choices[2].target = choice.choices[0].target; },
    ({ choice }) => { delete choice.choices[2].target; },
    ({ replies }) => { replies[1].lines[0].speakerId = 'actor'; },
    ({ replies }) => { replies[1].lines[0].silent = true; },
    ({ replies }) => { replies[2].lines.push({ id: 'extra', text: '我补写的第二句。', actions: [] }); },
    ({ replies }) => { replies[2].sceneId = 'other'; },
    ({ replies, passage }) => { replies[2].storyOwnerId = passage.id; },
    ({ replies, passage }) => { replies[2].next = passage.id; },
    ({ replies, choice }) => { for (const reply of replies) reply.next = choice.id; },
    ({ replies }) => { for (const reply of replies) reply.next = replies[1].id; },
    ({ replies }) => { for (const reply of replies) delete reply.next; },
    ({ project, replies }) => { project.entryId = replies[1].id; },
    ({ after, replies }) => { after.next = replies[2].id; },
    ({ after, choice }) => { after.next = choice.id; },
    ({ project, replies }) => {
      project.ui.clickPlans = [{ version: 1, id: 'recall', name: '回忆', steps: [{ id: 'read', kind: 'playStory', nodeId: replies[2].id, mode: 'call' }] }];
    },
  ];
  for (const change of changes) {
    const parts = directInserted();
    change(parts);
    const { project, choice, content } = parts;
    const before = structuredClone(project);
    assert.equal(readCreatorChoice(project, choice.id), undefined);
    assert.throws(() => updateCreatorChoice(project, choice.id, { ...content, prompt: '不要写回' }), /剧情图/);
    assert.deepEqual(project, before);
  }
});
