import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProject, projectSchema } from '../src/core/model';
import { dialogueBatchLimit, dialogueBatchSize, insertDialogueBatch, planDialogueBatch, type DialogueBatchOptions } from '../src/core/passage-dialogue-batch';
import { mutateProject } from '../src/core/project-mutation';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { validateProject } from '../src/core/validate';

function setup(source: string) {
  const project = createProject();
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const options: DialogueBatchOptions = { source, assignments: new Map(), showPortraits: false };
  project.assets.push({ id: 'pic', name: '晴天', path: 'pic.png', kind: 'image' });
  project.characters.push({ id: 'hero', name: '阿宁', color: '#2288bb', expressions: [{ id: 'hello', name: '平静', assetId: 'pic' }] },
    { id: 'child', name: '小宁', color: '#2288bb', expressions: [], baseCharacterId: 'hero' });
  return { project, passage, options };
}

test('整段粘贴识别中英文冒号、方括号及继承立绘，复用起始空行并保留后续连接', () => {
  const { project, passage, options } = setup('阿宁： 你看！\r\n\r\n【小宁】我在听。\r旁白：很安静。\n阿宁:嗯。');
  options.showPortraits = true;
  const unchanged = structuredClone(project);
  const plan = planDialogueBatch(project, options);
  assert.deepEqual(plan.groups.map(group => [group.name, group.count]), [['阿宁', 2], ['小宁', 1]]);
  assert.deepEqual(plan.rows.map(row => row.showPortrait), [true, true, false, true]);
  const edited = mutateProject(project, draft => {
    assert.equal(insertDialogueBatch(draft, passage.id, undefined, options), passage.lines[0].id);
  });
  assert.deepEqual(project, unchanged);
  const after = edited.nodes.find(node => node.kind === 'passage')!;
  assert.equal(after.next, passage.next);
  assert.equal(new Set(after.lines.map(line => line.id)).size, 4);
  assert.deepEqual(after.lines.map(line => [line.text, line.speakerId, line.actions[0]?.kind]), [
    ['你看！', 'hero', 'show'], ['我在听。', 'child', 'show'], ['很安静。', undefined, undefined], ['嗯。', 'hero', 'show'],
  ]);
  projectSchema.parse(edited);
  assert.deepEqual(validateProject(edited).filter(issue => issue.severity === 'error'), []);
  const script = projectToText(edited);
  assert.equal(projectToText(applyTextScript(edited, script).project), script);
});

test('未知角色保留原文，显式新建同名只建一次，无图不加演出；改用现有角色和去掉称呼可单独指定', () => {
  const { project, passage, options } = setup('小满：早。\n【小满】你好啊！\n她：晚上见。\n风声：沙沙沙');
  options.showPortraits = true;
  const plan = planDialogueBatch(project, options);
  assert.deepEqual(plan.rows.map(row => row.text), options.source.split('\n'));
  assert.ok(plan.groups.every(group => group.canCreate && group.reason));
  options.assignments = new Map([[plan.groups[0].key, 'create'], [plan.groups[1].key, 'character:hero'], [plan.groups[2].key, 'narration']]);
  insertDialogueBatch(project, passage.id, undefined, options);
  assert.equal(project.characters.length, 3);
  const created = project.characters[2];
  assert.equal(created.name, '小满');
  assert.deepEqual(passage.lines.map(line => line.speakerId), [created.id, created.id, 'hero', undefined]);
  assert.deepEqual(passage.lines.map(line => line.text), ['早。', '你好啊！', '晚上见。', '沙沙沙']);
  assert.deepEqual(passage.lines.map(line => line.actions.length), [0, 0, 1, 0]);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
});

test('重名不猜测，带标识的引用保持原身份，过期的映射不会错绑同名角色', () => {
  const { project, passage, options } = setup('阿宁：再见。\n阿宁【hero】：我会回来的。');
  project.characters.push({ ...project.characters[0], id: 'another', expressions: [] });
  const { rows, groups } = planDialogueBatch(project, options);
  assert.equal(rows[0].speakerId, undefined);
  assert.equal(groups[0].canCreate, false);
  assert.equal(rows[1].speakerId, 'hero');
  const original = structuredClone(project);
  for (const assignment of ['create', 'character:absent'] as const) {
    options.assignments = new Map([[groups[0].key, assignment]]);
    assert.throws(() => insertDialogueBatch(project, passage.id, undefined, options), /角色/);
    assert.deepEqual(project, original);
  }
});

test('插入在指定句后，已有配音的空白行和后续纯演出不会被覆盖，指令、转义、网址与时间均为正文', () => {
  const { project, passage, options } = setup('12:30 到站\nhttps://example.com/path\n@跳转：别处\n# 第二章\nC:\\new\\room\n  带空格  \n：不署名\n〖停顿｜2〗');
  project.assets.push({ id: 'voice', kind: 'audio', name: '原配音', path: 'voice.wav' });
  const first = passage.lines[0];
  first.voiceId = 'voice';
  const last = { id: 'later', actions: [], text: '', silent: true };
  passage.lines.push(last);
  insertDialogueBatch(project, passage.id, first.id, options);
  assert.equal(passage.lines[0], first);
  assert.equal(passage.lines.at(-1), last);
  assert.deepEqual(passage.lines.slice(1, -1).map(line => line.text), options.source.split('\n'));
  assert.ok(passage.lines.slice(1, -1).every(line => !line.speakerId && !line.actions.length));
  const script = projectToText(project);
  const parsed = applyTextScript(project, script);
  assert.deepEqual(parsed.issues.filter(issue => issue.severity === 'error'), []);
  const restored = parsed.project.nodes.flatMap(node => node.kind === 'passage' ? node.lines : []);
  assert.deepEqual(restored.map(line => [line.id, line.text, line.voiceId, line.silent]), passage.lines.map(line => [line.id, line.text, line.voiceId, line.silent]));
});

test('不接受空白、超出限制、已删除插入点和独立演出；预览不生成持久身份，拒绝时不改变原件', () => {
  const { project, passage, options } = setup('你好');
  const original = structuredClone(project);
  for (const source of ['\n \t', '一\n'.repeat(dialogueBatchLimit + 1), '一'.repeat(dialogueBatchSize + 1), '错\0误']) {
    assert.throws(() => insertDialogueBatch(project, passage.id, undefined, { ...options, source }));
  }
  assert.throws(() => insertDialogueBatch(project, passage.id, 'absent', options), /插入位置/);
  assert.throws(() => insertDialogueBatch(project, project.entryId, undefined, options), /段落/);
  assert.deepEqual(project, original);
  passage.lines[0].silent = true;
  assert.throws(() => insertDialogueBatch(project, passage.id, undefined, options), /段落/);
  passage.lines = [];
  insertDialogueBatch(project, passage.id, undefined, options);
  assert.equal(passage.lines[0].text, '你好');
});
