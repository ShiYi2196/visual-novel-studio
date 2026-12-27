import assert from 'node:assert/strict';
import test from 'node:test';
import { insertCreatorInteraction } from '../src/core/creator-interaction';
import { removeGamePreset, saveGamePreset } from '../src/core/game-presets';
import { applyInvestigationScene, makeInvestigationSceneDraft } from '../src/core/investigation-scene';
import { createAuthoringProject, createProject, type Project } from '../src/core/model';
import { presetCommandItems, textAssistance } from '../src/core/text-completion';
import { applyTextDocumentEdit, textDocument } from '../src/core/text-document';
import { beginTextParameterDraft, confirmTextParameterDraft } from '../src/core/text-parameter-draft';
import { applyTextScript, presetArgumentReference } from '../src/core/text-script';
import { expectCandidate, install, packageSource } from './helpers/extension-packages';

const exits = ['玩法成功', '玩法失败', '玩法取消'];
const commands = ['玩法预设', '场景交互', '玩法结果', ...exits];

function suggestions(project: Project, source: string, caret = source.length) {
  const assistance = textAssistance(project, source, caret, true);
  assert.ok(assistance);
  return assistance.items;
}

function commandNames(project: Project, source: string, caret = source.length) {
  return suggestions(project, source, caret).filter(item => item.kind === '指令' && commands.includes(item.label)).map(item => item.label);
}

function withGame() {
  const project = createProject();
  project.ui.customPages.push({ id: 'puzzle', name: '拼图页', modal: true, components: [] });
  project.ui.pageInterfaces = { puzzle: {
    version: 1, inputs: [{ id: 'size', name: '尺寸', direction: 'input', dataType: 'number', required: false }],
    outputs: [
      { id: 'score', name: '得分', direction: 'output', dataType: 'number', required: false, defaultValue: 0 },
      { id: 'seconds', name: '耗时', direction: 'output', dataType: 'number', required: false, defaultValue: 0 },
    ],
  } };
  saveGamePreset(project, { id: 'tiles', name: '拼图', pageId: 'puzzle' });
  return project;
}

test('空白作品和普通剧情热区隐藏扩展指令，保留手工帮助、复用和热区出口', () => {
  const project = createAuthoringProject('空白作品');
  for (const source of ['', '@', '/', '／', '@场景', '@玩法', 'cjjh', '@wfys', '@满足：@玩法']) {
    assert.deepEqual(commandNames(project, source), [], source);
  }
  for (const name of commands) {
    const source = `@${name}：`;
    const help = textAssistance(project, source, source.length);
    assert.equal(help?.signature?.name, name);
    assert.ok(help?.signature?.parameters[0].detail);
  }
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const id = insertCreatorInteraction(project, passage.id);
  const interaction = project.nodes.find(node => node.id === id);
  assert.ok(interaction?.kind === 'interaction');
  assert.deepEqual(commandNames(project, '@'), []);
  assert.deepEqual(presetCommandItems(project, { source: '/', start: 0, end: 1 }), []);
  assert.ok(suggestions(project, '@复用节点：').some(item => item.id === id));
  const ports = suggestions(project, `@连线过渡：模块=${id}，出口=`);
  for (const hotspot of interaction.hotspots) assert.ok(ports.some(item => item.id === hotspot.id));
  assert.match(applyTextScript(project, '@场景交互：不存在').issues.map(issue => issue.message).join(), /场景交互不存在/);
});

test('场景和普通预设按可用资源各自推荐，名称、共用页面和残留页面不改变类别', () => {
  const project = createProject();
  const scene = applyInvestigationScene(project, makeInvestigationSceneDraft('雨后，花园'));
  assert.deepEqual(commandNames(project, '@'), ['场景交互']);
  assert.deepEqual(commandNames(project, 'cjjh'), ['场景交互']);
  saveGamePreset(project, { id: 'form', name: '场景交互', pageId: scene.pageId });
  assert.deepEqual(commandNames(project, '@'), ['玩法预设', '场景交互']);
  const candidates = (source: string) => suggestions(project, source).filter(item => item.kind !== '参数名').map(item => item.insertText);
  assert.deepEqual(candidates('@场景交互：'), [presetArgumentReference(scene.name, scene.id)]);
  assert.deepEqual(candidates('@玩法预设：'), ['场景交互【form】']);
  removeGamePreset(project, scene.id);
  assert.deepEqual(commandNames(project, '@'), ['玩法预设']);
  assert.deepEqual(candidates('@场景交互：'), []);
  project.ui.customPages = [];
  assert.deepEqual(commandNames(project, '@'), []);
  assert.deepEqual(candidates('@玩法预设：'), []);
});

test('扩展安装后的场景补全使用接收作品重映射的编号，旧编号保留缺失诊断', () => {
  const author = createProject();
  const scene = applyInvestigationScene(author, makeInvestigationSceneDraft('小镇广场'));
  const pack = packageSource('tests.plaza', '1.0.0', author, [{ kind: 'gamePreset', id: scene.id, name: scene.name }]);
  const project = expectCandidate(install(createProject(), pack));
  const receivedId = project.extensions!.installed[0].idMap[scene.id];
  assert.notEqual(receivedId, scene.id);
  const command = '@场景交互：';
  const item = suggestions(project, command).find(candidate => candidate.id === receivedId)!;
  assert.equal(item.insertText, presetArgumentReference(scene.name, receivedId));
  const parsed = applyTextScript(project, `${command}${item.insertText}\n旁白：回来了。`);
  assert.deepEqual(parsed.issues, []);
  assert.ok(parsed.project.nodes.some(node => node.kind === 'minigame' && node.presetId === receivedId));
  const missing = command + presetArgumentReference(scene.name, scene.id);
  assert.deepEqual(commandNames(project, `${missing}\n@玩法`), []);
  assert.match(applyTextScript(project, missing).issues.map(issue => issue.message).join(), /场景交互不存在/);
});

test('只为当前调用推荐可绑定结果和未填出口，空行与注释可跨越，正文和新调用截断上下文', () => {
  const project = withGame();
  const call = '／玩法预设：预设=拼图，尺寸=4';
  assert.deepEqual(commandNames(project, '@玩法'), ['玩法预设']);
  const before = `${call} // 说明\r\n\r\n/* @玩法取消：无 */\r\n@玩法成功：无\r\n@玩法`;
  const source = `${before}\r\n@玩法失败：无`;
  assert.deepEqual(commandNames(project, source, before.length), ['玩法预设', '玩法结果', '玩法取消']);
  const palette = source.replace('@玩法\r\n', '/\r\n');
  const start = before.lastIndexOf('@');
  assert.deepEqual(presetCommandItems(project, { source: palette, start, end: start + 1 }).map(item => item.label), commandNames(project, source, before.length));
  const inline = `${call}\n旁白：结束。/`;
  assert.deepEqual(presetCommandItems(project, { source: inline, start: inline.length - 1, end: inline.length }).map(item => item.label), ['玩法预设']);
  for (const boundary of ['# 段落：下文', '旁白：@玩法预设：拼图', '@跳转：无', '@等待：1', '@玩法预设：缺失', '@玩法预设："未完成']) {
    assert.deepEqual(commandNames(project, `${call}\n${boundary}\n@玩法`), ['玩法预设'], boundary);
  }
  assert.deepEqual(commandNames(project, `/*\n${call}\n*/\n@玩法`), ['玩法预设']);
  project.ui.pageInterfaces!.puzzle.outputs = [];
  assert.deepEqual(commandNames(project, '/玩法预设 拼图\n@玩法'), ['玩法预设', ...exits]);
});

test('场景调用只推荐结果，已有分歧出口的玩法写法保留输入、结果和出口帮助', () => {
  const project = createProject();
  const scene = applyInvestigationScene(project, makeInvestigationSceneDraft('林间小径'));
  project.ui.pageInterfaces![scene.pageId].inputs.push({ id: 'weather', name: '天气', direction: 'input', dataType: 'string', required: false });
  const reference = presetArgumentReference(scene.name, scene.id);
  assert.deepEqual(commandNames(project, `@场景交互：场景=${reference}\n@玩法`), ['玩法结果']);
  assert.deepEqual(commandNames(project, `@玩法预设：${reference}\n@玩法`), ['玩法结果', ...exits]);
  assert.ok(suggestions(project, `@玩法预设：${reference}，天`).some(item => item.insertText === '天气【weather】='));
  const invalid = applyTextScript(project, `@场景交互：${reference}\n@玩法失败：无`);
  assert.match(invalid.issues.map(issue => issue.message).join(), /仅用于 @玩法预设/);
});

test('同名预设沿用原文稳定编号，结果草稿只列同类型可写参数并保留引用', () => {
  const project = withGame();
  project.ui.customPages.push({ id: 'plain', name: '普通页面', modal: true, components: [] });
  saveGamePreset(project, { id: 'other', name: '拼图', pageId: 'plain' });
  project.variables.push(
    { id: 'points', name: '总分', type: 'number', initial: 0, persistent: false },
    { id: 'time', name: '用时', type: 'number', initial: 0, persistent: false },
    { id: 'title', name: '标题', type: 'string', initial: '', persistent: false },
    { id: 'count', name: '图片数量', type: 'number', initial: 0, source: 'galleryVariantCount', persistent: false },
  );
  assert.deepEqual(commandNames(project, '@玩法预设：拼图\n@玩法'), ['玩法预设']);
  assert.deepEqual(commandNames(project, '@玩法预设：拼图【other】\n@玩法'), ['玩法预设', ...exits]);
  const line = '@玩法结果：';
  const source = `@玩法预设：拼图【tiles】\n@玩法结果：得分【score】=总分【points】\n${line}`;
  const context = { source, start: source.lastIndexOf(line), end: source.length };
  const document = textDocument(source, [], { project });
  const caret = document.text.length;
  const help = textAssistance(project, document.text, caret, true, line, context)!;
  assert.deepEqual(help.items.map(item => item.insertText), ['耗时【seconds】=']);
  const draft = beginTextParameterDraft(project, document.text, caret, help, help.items[0], line, context)!;
  assert.deepEqual(draft.assistance.items.map(item => item.insertText), ['用时【time】']);
  const edit = confirmTextParameterDraft(draft, document.text, draft.assistance.items[0])!;
  const edited = applyTextDocumentEdit(document, { start: edit.replaceStart!, end: edit.replaceEnd!, text: edit.insertText });
  assert.equal(edited.source, `${source}耗时【seconds】=用时【time】`);
  assert.deepEqual(commandNames(project, `${edited.source}\n@玩法`), ['玩法预设', ...exits]);
  const inline = '@玩法预设：拼图【tiles】\n@玩法结果：得分=总分，耗时=';
  assert.deepEqual(suggestions(project, inline).map(item => item.id), ['time']);
  project.ui.pageInterfaces!.puzzle.outputs[0].name = 'seconds';
  project.variables[0].name = 'time';
  const named = '@玩法预设：拼图【tiles】\n@玩法结果：seconds=time\n@玩法结果：';
  assert.deepEqual(suggestions(project, named).map(item => item.insertText), ['seconds【score】=']);
  assert.deepEqual(suggestions(project, `${named}seconds【score】=`).map(item => item.id), ['points']);
});
