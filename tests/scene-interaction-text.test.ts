import assert from 'node:assert/strict';
import test from 'node:test';
import { applyInvestigationScene, makeInvestigationSceneDraft } from '../src/core/investigation-scene';
import { createProject } from '../src/core/model';
import { textAssistance } from '../src/core/text-completion';
import { refreshTextReferenceNames, textDocument } from '../src/core/text-document';
import { applyTextScript, projectToText } from '../src/core/text-script';

function sceneFixture(required = false) {
  const project = createProject('场景交互调用');
  const preset = applyInvestigationScene(project, makeInvestigationSceneDraft('信号室的夜潮'));
  project.ui.pageInterfaces![preset.pageId].inputs.push(
    { id: 'note_story', name: '便签剧情', direction: 'input', dataType: 'story', required },
    { id: 'note_text', name: '补充内容', direction: 'input', dataType: 'string', required: false },
  );
  project.gamePresets!.push({ id: 'ordinary_preset', name: '普通玩法', pageId: preset.pageId });
  return { project, preset };
}

const sceneText = `# 段落：进门【arrive】
旁白：门开了。
@场景交互：信号室的夜潮，便签剧情=便签里的真相，补充内容="如实写下【note_scene】"
旁白：对讲机响了。
旁白：夜色渐浓。
# 段落：便签里的真相【note_scene】
旁白：昨天的记录就在这里。`;

test('场景交互调用默认续接下一段，段落实参以稳定编号往返', () => {
  const { project, preset } = sceneFixture(true);
  const parsed = applyTextScript(project, sceneText);
  assert.deepEqual(parsed.issues, []);
  const call = parsed.project.nodes.find(node => node.kind === 'minigame');
  const arrival = parsed.project.nodes.find(node => node.id === 'arrive');
  const after = parsed.project.nodes.find(node => node.kind === 'passage' && node.lines.some(line => line.text === '对讲机响了。'));
  assert.ok(call?.kind === 'minigame' && arrival?.kind === 'passage' && after?.kind === 'passage');
  assert.equal(arrival.next, call.id);
  assert.equal(call.presetId, preset.id);
  assert.deepEqual(call.presetInputs, { note_story: 'note_scene', note_text: '如实写下【note_scene】' });
  assert.deepEqual([call.success, call.failure, call.cancel], [after.id, after.id, after.id]);
  assert.deepEqual(after.lines.map(line => line.text), ['对讲机响了。', '夜色渐浓。']);

  const written = projectToText(parsed.project);
  assert.match(written, /@场景交互：信号室的夜潮【[^】]+】，便签剧情【note_story】=便签里的真相【note_scene】/);
  assert.doesNotMatch(written, /@玩法(?:预设|成功|失败|取消)/);
  const projected = textDocument(written, [], { project: parsed.project }).text;
  assert.match(projected, /@场景交互：信号室的夜潮，便签剧情=便签里的真相，补充内容="如实写下【note_scene】"/);
  const roundTrip = applyTextScript(parsed.project, written);
  assert.deepEqual(roundTrip.issues, []);
  assert.deepEqual(roundTrip.project.nodes.find(node => node.id === call.id), call);

  parsed.project.gamePresets!.find(item => item.id === preset.id)!.name = '信号室，风暴之夜';
  parsed.project.nodes.find(node => node.id === 'note_scene')!.name = '新的便签，真相';
  const renamed = refreshTextReferenceNames(parsed.project, written);
  assert.match(renamed, /@场景交互："信号室，风暴之夜【[^】]+】"，便签剧情【note_story】="新的便签，真相【note_scene】"/);
  assert.match(renamed, /补充内容【note_text】="如实写下【note_scene】"/);
  assert.deepEqual(applyTextScript(parsed.project, renamed).issues, []);
});

test('场景补全、同名引用和未填写的段落输入给出明确结果', () => {
  const { project, preset } = sceneFixture(true);
  const simple = '@场景交互：';
  const candidates = textAssistance(project, simple, simple.length, true)?.items ?? [];
  assert.ok(candidates.some(item => item.id === preset.id));
  assert.ok(candidates.every(item => item.id !== 'ordinary_preset'));
  const check = (source: string, message: RegExp) => assert.match(applyTextScript(project, source).issues.map(issue => issue.message).join(), message);
  check(sceneText.replace('信号室的夜潮', '普通玩法'), /场景交互不存在或名称有歧义/);
  check(sceneText.replace('，便签剧情=便签里的真相', ''), /缺少页面输入.*便签剧情/);
  check(sceneText.replace('便签剧情=便签里的真相', '便签剧情=进门【missing_story】'), /剧情段落不存在或名称有歧义/);
  check(`${sceneText}\n# 段落：便签里的真相【other_note】\n旁白：重名。`, /剧情段落不存在或名称有歧义/);

  project.gamePresets!.push({ ...preset, id: 'same_name' });
  check(sceneText, /场景交互不存在或名称有歧义/);
  const stable = sceneText.replace('信号室的夜潮', `信号室的夜潮【${preset.id}】`).replace('便签剧情=便签里的真相', '便签剧情=便签里的真相【note_scene】');
  const parsed = applyTextScript(project, `${stable}\n# 段落：便签里的真相【other_note】\n旁白：重名。`);
  assert.deepEqual(parsed.issues, []);
  const chooseStory = `@场景交互：信号室的夜潮【${preset.id}】，便签剧情=便签`;
  const destinations = textAssistance(parsed.project, chooseStory, chooseStory.length, true)?.items ?? [];
  assert.ok(destinations.some(item => item.insertText === '便签里的真相【note_scene】'));
  assert.ok(destinations.some(item => item.insertText === '便签里的真相【other_note】'));
});

test('场景统一跳转可略过后续段落，断开的旧出口和分歧旧出口无损保留', () => {
  const { project } = sceneFixture();
  const source = `# 段落：调用【call_scene】
@场景交互：信号室的夜潮
@跳转："后来，切换方式：说明【far】"
# 段落：下一段【near】
旁白：未走这段。
# 段落：后来【far】
旁白：抵达。`;
  const parsed = applyTextScript(project, source);
  assert.deepEqual(parsed.issues, []);
  const call = parsed.project.nodes.find(node => node.id === 'call_scene');
  assert.ok(call?.kind === 'minigame');
  assert.deepEqual([call.success, call.failure, call.cancel], ['far', 'far', 'far']);
  const shared = projectToText(parsed.project);
  assert.match(shared, /@场景交互[^\n]*\n@剧本跳转：后来【far】/);
  const sharedAgain = applyTextScript(parsed.project, shared);
  assert.deepEqual(sharedAgain.issues, []);
  assert.deepEqual(sharedAgain.project.nodes.find(node => node.id === call.id), call);

  call.transitions = { success: { mode: 'dissolve', duration: .25 }, failure: { mode: 'color', outDuration: .2, hold: .1, inDuration: .3, color: '#000000' }, cancel: { mode: 'none' } };
  const withTransitions = projectToText(parsed.project);
  assert.match(withTransitions, /@场景交互/);
  const transitionsAgain = applyTextScript(parsed.project, withTransitions);
  assert.deepEqual(transitionsAgain.issues, []);
  assert.deepEqual(transitionsAgain.project.nodes.find(node => node.id === call.id), call);
  delete call.transitions;

  delete call.success; delete call.failure; delete call.cancel;
  const disconnected = projectToText(parsed.project);
  assert.match(disconnected, /@场景交互[^\n]*\n@剧本跳转：无/);
  const disconnectedAgain = applyTextScript(parsed.project, disconnected);
  assert.deepEqual(disconnectedAgain.issues, []);
  assert.deepEqual(disconnectedAgain.project.nodes.find(node => node.id === call.id), call);

  call.success = 'near'; call.failure = 'far';
  call.transitions = { success: { mode: 'dissolve', duration: .25 } };
  const legacy = projectToText(parsed.project);
  assert.match(legacy, /@玩法预设：信号室的夜潮/);
  assert.match(legacy, /@玩法成功：下一段【near】/);
  assert.match(legacy, /@玩法失败：后来【far】/);
  assert.doesNotMatch(legacy, /@玩法取消/);
  const legacyAgain = applyTextScript(parsed.project, legacy);
  assert.deepEqual(legacyAgain.issues, []);
  assert.deepEqual(legacyAgain.project.nodes.find(node => node.id === call.id), call);
});
