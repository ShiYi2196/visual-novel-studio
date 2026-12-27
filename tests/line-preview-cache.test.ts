import { createShowCharacterFixture } from '../scripts/lib/show-character-fixture';
import { directGameDataFixture } from '../scripts/lib/direct-game-data-fixture';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createProject, projectSchema, type Project } from '../src/core/model';
import { createLinePreviewReader } from '../src/core/line-preview-cache';
import { linePreviewSnapshot } from '../src/core/line-preview';
import { applyTextScript } from '../src/core/text-script';
import { validateProject } from '../src/core/validate';

function comparableSnapshot(snapshot: ReturnType<typeof linePreviewSnapshot>) {
  const keys = ['speaker', 'hasSpeaker', 'dialogue', 'scene', 'chapter', 'skipping', 'autoForward'] as const;
  return { ...snapshot, context: { ...snapshot.context,
    gameData: snapshot.context.gameData && Object.fromEntries(keys.map(key => [key, snapshot.context.gameData!(key)])),
  } };
}

function fixture() {
  const base = createProject();
  base.assets.push({ id: 'bg', name: '城门', kind: 'image', path: 'bg.png' });
  base.blueprints.push(createShowCharacterFixture());
  return applyTextScript(base, '# 段落：正文【passage】\n@对白标记：first\n@背景：城门【bg】\n旁白：前一行。\n@对白标记：second\n@镜头：0.1，0.2，1.2，0，0，匀速，否\n旁白：正在编辑的台词。').project;
}
const selection = { nodeId: 'passage', lineId: 'second' };
test('相邻段落复用对白标记时，保留对白只刷新对应段落的文字', () => {
  const project = fixture(), first = project.nodes.find(n => n.id === 'passage');
  assert.ok(first?.kind === 'passage');
  project.nodes.push({ ...structuredClone(first), id: 'other', lines: [{ ...structuredClone(first.lines[0]), text: '另一个段落。' }] });
  const read = createLinePreviewReader();
  read(project, selection);
  const next = editDialogue(project, 0, '正确段落的新对白。');
  assert.equal(read(next, selection).before.dialogue?.text, '正确段落的新对白。');
  assert.deepEqual(comparableSnapshot(read(next, selection)), comparableSnapshot(linePreviewSnapshot(next, selection)));
});
function editDialogue(project: Project, index: number, text: string) {
  const next = structuredClone(project), node = next.nodes.find(node => node.id === 'passage');
  assert.equal(node?.kind, 'passage');
  if (node?.kind === 'passage') node.lines[index].text = text;
  next.scriptText = { format: 'vns-text-1', content: 'changed source' };
  return next;
}

test('纯对白编辑复用舞台推演，但返回当前全文和配音所在的对白对象', () => {
  const project = fixture(), read = createLinePreviewReader();
  const initial = read(project, selection);
  const next = editDialogue(project, 1, '新台词。');
  const updated = read(next, selection);
  assert.equal(updated.before, initial.before);
  assert.equal(updated.after.actors, initial.after.actors);
  assert.equal(updated.actions, initial.actions);
  assert.equal(updated.line?.text, '新台词。');
  assert.equal(updated.context.gameData?.('dialogue'), '新台词。');
  assert.equal(initial.context.gameData?.('dialogue'), '正在编辑的台词。');
  assert.notEqual(updated.context, initial.context);
  assert.notEqual(updated.context.variables, initial.context.variables);
  assert.deepEqual(comparableSnapshot(updated), comparableSnapshot(linePreviewSnapshot(next, selection)));
  assert.equal(read(next, selection), updated);
  const prior = read(editDialogue(next, 0, '前文改写。'), selection);
  assert.equal(prior.after.actors, initial.after.actors);
  assert.equal(prior.before.dialogue?.text, '前文改写。');
  assert.equal(initial.after.dialogue?.text, '正在编辑的台词。');
  assert.equal(initial.line?.text, '正在编辑的台词。');
});

test('文字样式、局部标记和停顿更新对白引用但复用舞台状态', () => {
  const project = fixture(), read = createLinePreviewReader();
  const initial = read(project, selection), next = structuredClone(project);
  const node = next.nodes.find(node => node.id === selection.nodeId);
  assert.ok(node?.kind === 'passage');
  if (node?.kind !== 'passage') return;
  const [prior, current] = node.lines;
  prior.textPresentation = { italic: true, sizeScale: 1.1 };
  prior.textSpans = [{ start: 0, end: 2, style: { bold: true } }];
  prior.textPauses = [{ at: 1, seconds: 0.25 }];
  current.text = '更新过样式和标记的当前台词。';
  current.textPresentation = { color: '#ff0000', speed: 'instant' };
  current.textSpans = [{ start: 0, end: 2, style: { italic: true } }];
  current.textPauses = [{ at: 2, seconds: 0.5 }];

  const updated = read(next, selection);
  assert.equal(updated.before.actors, initial.before.actors);
  assert.equal(updated.after.actors, initial.after.actors);
  assert.equal(updated.actions, initial.actions);
  assert.equal(updated.line, current);
  assert.equal(updated.before.dialogue, prior);
  assert.equal(updated.after.dialogue, current);
  assert.deepEqual(comparableSnapshot(updated), comparableSnapshot(linePreviewSnapshot(next, selection)));

  const undone = read(project, selection);
  assert.equal(undone.line, initial.line);
  assert.equal(undone.after.dialogue, initial.after.dialogue);
  assert.deepEqual(comparableSnapshot(undone), comparableSnapshot(linePreviewSnapshot(project, selection)));
});

test('转换前的嵌套对白引用也刷新为当前工程对象', () => {
  const project = fixture(), node = project.nodes.find(node => node.id === selection.nodeId);
  assert.ok(node?.kind === 'passage');
  if (node?.kind !== 'passage') return;
  node.lines.push({ ...structuredClone(node.lines[1]), id: 'third', text: '最后一行。' });
  node.lines[1].actions.push({ kind: 'background', assetId: 'bg', transition: 'fade', duration: 5, wait: false });
  const selected = { nodeId: node.id, lineId: 'third' };
  const read = createLinePreviewReader(), initial = read(project, selected);
  assert.equal(initial.before.transitionMotion?.before.dialogue, node.lines[0]);

  const next = structuredClone(project), nextNode = next.nodes.find(item => item.id === node.id);
  assert.ok(nextNode?.kind === 'passage');
  if (nextNode?.kind !== 'passage') return;
  nextNode.lines[0].text = '递归转换里的前文已经修改。';
  next.scriptText = { format: 'vns-text-1', content: 'changed source' };
  const updated = read(next, selected);
  assert.equal(updated.before.transitionMotion?.before.dialogue, nextNode.lines[0]);
  assert.deepEqual(comparableSnapshot(updated), comparableSnapshot(linePreviewSnapshot(next, selected)));
});

test('演出、场景、角色、蓝图和参数变化使舞台缓存失效', () => {
  const project = fixture();
  const changes: ((next: Project) => void)[] = [
    next => { const node = next.nodes.find(node => node.id === 'passage'); if (node?.kind === 'passage') node.lines[0].actions = []; },
    next => { const node = next.nodes.find(node => node.id === 'passage'); if (node?.kind === 'passage') node.lines[1].speakerId = 'new_speaker'; },
    next => { const node = next.nodes.find(node => node.id === 'passage'); if (node?.kind === 'passage') node.lines[1].silent = true; },
    next => { const node = next.nodes.find(node => node.id === 'passage'); if (node?.kind === 'passage') node.lines[1].id = 'replacement'; },
    next => { const node = next.nodes.find(node => node.id === 'passage'); if (node?.kind === 'passage') node.lines.reverse(); },
    next => { const node = next.nodes.find(node => node.id === 'passage'); if (node?.kind === 'passage') Object.assign(node.lines[1], { futureLineField: true }); },
    next => { next.scenes[0].name += '改'; },
    next => { next.characters.push({ id: 'new_speaker', name: '新人', color: '#ffffff', expressions: [] }); },
    next => { next.variables.push({ id: 'flag', name: '开关', type: 'boolean', initial: true, persistent: false }); },
    next => { next.assets[0].path = 'changed.png'; },
    next => { next.blueprints = []; },
    next => { next.nodes.reverse(); },
    next => { Object.assign(next, { futureStageField: true }); },
  ];
  for (const change of changes) {
    const read = createLinePreviewReader(), initial = read(project, selection), next = structuredClone(project);
    change(next);
    assert.notEqual(JSON.stringify(next), JSON.stringify(project));
    const updated = read(next, selection);
    assert.notEqual(updated.after, initial.after);
    assert.deepEqual(comparableSnapshot(updated), comparableSnapshot(linePreviewSnapshot(next, selection)));
  }
});

test('不同对白、截断的演出与路径选择各自计算，不把显示文字字段一概忽略', () => {
  const project = fixture(), read = createLinePreviewReader();
  const full = read(project, selection), partial = read(project, selection, 0);
  assert.notEqual(partial.after, full.after);
  assert.deepEqual(comparableSnapshot(partial), comparableSnapshot(linePreviewSnapshot(project, selection, 0)));
  assert.equal(read(project, selection).after, full.after);
  const first = read(project, { ...selection, lineId: 'first' });
  assert.notEqual(first.after, full.after);
  const alternate = { ...selection, routeChoices: { absent: 'branch' } };
  assert.deepEqual(comparableSnapshot(read(project, alternate)), comparableSnapshot(linePreviewSnapshot(project, alternate)));
  const next = structuredClone(project);
  next.nodes.push({ id: 'end', name: '结束', kind: 'end', sceneId: next.scenes[0].id, x: 0, y: 0 });
  const end = read(next, selection);
  const changed = structuredClone(next);
  const node = changed.nodes.at(-1)!;
  if (node.kind === 'end') node.name = '改后的返回节点';
  assert.notEqual(read(changed, selection).after, end.after);
});

test('静默行编辑前文只刷新舞台引用，不复活已经清空的游戏对白', () => {
  const project = fixture(), node = project.nodes.find(item => item.id === selection.nodeId);
  assert.ok(node?.kind === 'passage');
  node.lines.push({ id: 'silent', silent: true, text: '', actions: [] });
  const selected = { nodeId: node.id, lineId: 'silent' };
  const read = createLinePreviewReader(), initial = read(project, selected);
  assert.equal(initial.context.gameData?.('dialogue'), '');
  const next = editDialogue(project, 1, '静默演出前的改写对白。');
  const updated = read(next, selected);
  assert.equal(updated.after.dialogue?.text, '静默演出前的改写对白。');
  assert.equal(updated.after.actors, initial.after.actors);
  assert.equal(updated.actions, initial.actions);
  assert.equal(updated.context, initial.context);
  assert.equal(updated.context.gameData?.('dialogue'), '');
  assert.equal(updated.context.gameData?.('hasSpeaker'), false);
  assert.equal(initial.after.dialogue?.text, '正在编辑的台词。');
  assert.deepEqual(comparableSnapshot(updated), comparableSnapshot(linePreviewSnapshot(next, selected)));
});

test('蓝图读取上一句对白时，修改前文重新推演参数和条件路径', () => {
  const project = directGameDataFixture();
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage?.kind === 'passage');
  const endId = passage.next;
  passage.lines[1].actions = [{ kind: 'blueprint', blueprintId: 'qa_read_game_data' }];
  passage.next = 'qa_condition';
  project.assets.push(...['qa_bg_yes', 'qa_bg_no'].map(id => ({ id, name: id, kind: 'image' as const, path: `assets/${id}.png` })));
  project.nodes.push(
    { id: 'qa_condition', kind: 'condition', name: '按读取的对白分支', sceneId: passage.sceneId, x: 0, y: 0,
      condition: { kind: 'compare', variableId: 'qa_read_result', operator: 'eq', value: '直接读取第一句。' }, yes: 'qa_yes', no: 'qa_no' },
    ...['qa_yes', 'qa_no'].map(id => ({ id, kind: 'passage' as const, name: id, sceneId: passage.sceneId, x: 0, y: 0, next: 'qa_merge',
      lines: [{ id: `${id}_line`, text: id, actions: [{ kind: 'background' as const, assetId: id === 'qa_yes' ? 'qa_bg_yes' : 'qa_bg_no', transition: 'none' as const }] }] })),
    { id: 'qa_merge', kind: 'passage', name: '分支汇合', sceneId: passage.sceneId, x: 0, y: 0, next: endId,
      lines: [{ id: 'qa_merge_line', text: '两条分支都到这里。', actions: [] }] },
  );
  assert.equal(projectSchema.safeParse(project).success, true);
  assert.deepEqual(validateProject(project).filter(issue => issue.severity === 'error'), []);
  const selected = { nodeId: 'qa_merge', lineId: 'qa_merge_line' };
  const read = createLinePreviewReader(), initial = read(project, selected);
  assert.equal(initial.context.incomplete, false);
  assert.equal(initial.context.variables.qa_read_result, '直接读取第一句。');
  assert.equal(initial.after.backgroundId, 'qa_bg_yes');
  const next = structuredClone(project), nextPassage = next.nodes.find(node => node.id === passage.id);
  assert.ok(nextPassage?.kind === 'passage');
  nextPassage.lines[0].text = '改写第一句后走另一条路。';
  const updated = read(next, selected);
  assert.notEqual(updated.after, initial.after);
  assert.equal(updated.context.incomplete, false);
  assert.equal(updated.context.variables.qa_read_result, '改写第一句后走另一条路。');
  assert.equal(updated.after.backgroundId, 'qa_bg_no');
  assert.equal(initial.context.variables.qa_read_result, '直接读取第一句。');
  assert.equal(initial.after.backgroundId, 'qa_bg_yes');
  assert.deepEqual(comparableSnapshot(updated), comparableSnapshot(linePreviewSnapshot(next, selected)));
});
