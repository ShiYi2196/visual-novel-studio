import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProject, type Asset, type StoryNode } from '../src/core/model';
import { applyStoryAssetDrop, storyAssetLine, storyAssetOptions, storyAssetTextRows, writeStoryAssetDrop } from '../src/core/story-asset-drop';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { foldTextDocument, textSections } from '../src/core/text-folding';
import { performanceTextDocument } from '../src/core/text-performance';
import { defaultShowCharacter } from '../src/core/character-presets';
import { currentScriptText } from '../src/core/script-text';
import { blueprintNodeDefaults, createBlueprintGraph } from '../src/core/blueprint';
import { linePreviewSnapshot } from '../src/core/line-preview';

const first = { nodeId: 'drop_passage', lineId: 'drop_first' };
const second = { nodeId: 'drop_passage', lineId: 'drop_second' };
const asset = (id: string, name: string, kind: Asset['kind'], category: Asset['category']): Asset => ({ id, name, kind, category, path: `assets/${id}.${kind === 'audio' ? 'wav' : 'png'}` });

function fixture() {
  const project = createProject('资源拖入台词');
  project.assets = [asset('old_voice', '原配音', 'audio', 'voice'), asset('new_voice', '新配音', 'audio', 'voice'), asset('noise', '风声', 'audio', 'sound'),
    asset('theme', '曲子', 'audio', 'bgm'), asset('old_bg', '旧场景', 'image', 'scene'), asset('new_bg', '新场景', 'image', 'scene'),
    asset('neutral', '常态', 'image', 'portrait'), asset('smile', '微笑', 'image', 'portrait'), asset('overlay', '覆盖', 'image', 'other')];
  project.characters = [{ id: 'keeper', name: '守灯人', color: '#754dcc', expressions: [{ id: 'neutral', name: '平静', assetId: 'neutral' }, { id: 'smile', name: '微笑', assetId: 'smile' }] }];
  const passage: Extract<StoryNode, { kind: 'passage' }> = { id: first.nodeId, kind: 'passage', name: '岛上', sceneId: project.scenes[0].id, x: 40, y: 20, lines: [
    { id: first.lineId, text: '同一句\n续行', speakerId: 'keeper', voiceId: 'old_voice', actions: [] },
    { id: second.lineId, text: '同一句\n续行', speakerId: 'keeper', actions: [{ kind: 'pause', seconds: .4 }] },
  ] };
  project.nodes = [passage]; project.entryId = passage.id;
  return { project, passage };
}

test('draft placement uses mapped line identity, including repeated multi-line dialogue and folded rows', () => {
  const { project } = fixture();
  const source = projectToText(project);
  const parsed = applyTextScript(project, source);
  const document = performanceTextDocument(project, source, true);
  const mapped = storyAssetTextRows(parsed, document);
  const duplicateRows = document.text.split('\n').flatMap((row, index) => row.includes('同一句') ? [index + 1] : []);
  assert.deepEqual(duplicateRows.map(row => mapped.get(row)?.lineId), [first.lineId, second.lineId]);
  assert.equal(mapped.get(duplicateRows[1] + 1)?.lineId, second.lineId);
  const passage = textSections(document.text).find(section => section.name === '岛上');
  assert.ok(passage);
  const folded = foldTextDocument(document, new Set([passage.key]));
  assert.ok([...storyAssetTextRows(parsed, folded).values()].every(location => location.nodeId !== first.nodeId));
});

test('targeted voice edit keeps unsaved words, existing actions and neighboring identical line identity', () => {
  const { project } = fixture();
  const source = projectToText(project).replace('守灯人：同一句', '守灯人：草稿中的词');
  project.scriptText = currentScriptText(source);
  const edited = writeStoryAssetDrop(applyTextScript(project, source), source, second, 'new_voice', { kind: 'voice' });
  assert.ok(edited);
  assert.equal(storyAssetLine(edited.project, first)?.voiceId, 'old_voice');
  assert.equal(storyAssetLine(edited.project, second)?.voiceId, 'new_voice');
  assert.deepEqual(storyAssetLine(edited.project, second)?.actions, [{ kind: 'pause', seconds: .4 }]);
  assert.equal(edited.source.replace(/@配音：新配音【new_voice】\n/, ''), source);
  assert.equal(project.scriptText.content, source);
});

test('asset arguments preserve BOM, CRLF, aliases, indentation, comments and quoted dialogue syntax', () => {
  const { project, passage } = fixture();
  passage.lines[1].actions.push({ kind: 'background', assetId: 'old_bg', transition: 'fade', duration: 1.2, wait: false });
  passage.lines[1].voiceId = 'old_voice';
  passage.lines[1].text = ' 同一句\n续行 ';
  const authored = '  ／ background : 素材＝旧场景 , 转场=淡入淡出，时长=1.20，等待完成=否  ';
  const source = '\uFEFF' + projectToText(project).replace(/@背景：旧场景[^\n]*/, authored + '\n  // 保持在两条指令之间')
    .replace(/(@配音：原配音【old_voice】)(?![\s\S]*@配音)/, '  / 配音 : 配音素材 = 原配音【old_voice】  ').replace(/\n/g, '\r\n');
  assert.match(source, /@局部文字语法：带引号/);
  const background = writeStoryAssetDrop(applyTextScript(project, source), source, second, 'new_bg', { kind: 'background' });
  assert.ok(background);
  assert.equal(background.source, source.replace(authored, authored.replace('旧场景', '新场景【new_bg】')));
  const voice = writeStoryAssetDrop(background, background.source, second, 'new_voice', { kind: 'voice' });
  assert.ok(voice);
  assert.equal(voice.source, background.source.replace(' / 配音 : 配音素材 = 原配音【old_voice】', ' / 配音 : 配音素材 = 新配音【new_voice】'));
  assert.equal(storyAssetLine(voice.project, second)?.text, ' 同一句\n续行 ');
  assert.equal(storyAssetLine(voice.project, first)?.voiceId, 'old_voice');
});

test('an opaque authored performance snapshot remains intact and local commands follow it', () => {
  const { project, passage } = fixture();
  const snapshotId = 'snapshot_existing';
  passage.lines[1].voiceId = 'old_voice';
  const pause = passage.lines[1].actions[0];
  const background = { kind: 'background', assetId: 'old_bg', transition: 'none' } as const;
  project.effects.push({ id: snapshotId, name: '快照演出', commands: [], actions: [background, pause] });
  const snapshot = `@演出实例：重复句【${second.lineId}】 使用【${snapshotId}】`;
  const source = projectToText(project).replace('@等待：0.4', snapshot + '\n// 用户保留的行');
  const parsed = applyTextScript(project, source);
  const edited = writeStoryAssetDrop(parsed, source, second, 'new_bg', { kind: 'background' });
  assert.ok(edited);
  assert.ok(edited.source.includes(snapshot + '\n// 用户保留的行'));
  assert.equal(edited.source.replace('@背景：新场景，转场=无\n', ''), source);
  assert.deepEqual(edited.project.effects, project.effects);
  assert.deepEqual(storyAssetLine(edited.project, second)?.actions, [background, pause, { ...background, assetId: 'new_bg' }]);
});

test('images default by intent and do not silently bind a portrait to the wrong character', () => {
  const { project, passage } = fixture();
  passage.lines[1].actions.push(defaultShowCharacter({ characterId: 'keeper', expressionId: 'neutral', instanceId: '2', x: .25, layer: 15, presetId: 'left' }));
  assert.equal(storyAssetOptions(project, second, 'new_bg')[0].use.kind, 'background');
  assert.equal(storyAssetOptions(project, second, 'overlay')[0].use.kind, 'overlay');
  const replacement = storyAssetOptions(project, second, 'smile')[0].use;
  assert.deepEqual(replacement, { kind: 'portrait', characterId: 'keeper', expressionId: 'smile', actorId: 'actor-number:keeper:2' });
  applyStoryAssetDrop(project, second, 'smile', replacement);
  assert.deepEqual(passage.lines[1].actions[1], defaultShowCharacter({ characterId: 'keeper', expressionId: 'smile', instanceId: '2', x: .25, layer: 15, presetId: 'left' }));
  applyStoryAssetDrop(project, second, 'overlay', { kind: 'overlay' });
  const showing = passage.lines[1].actions.at(-1);
  assert.ok(showing?.kind === 'visual' && showing.content === 'image' && showing.assetId === 'overlay' && showing.lifetime === 'line');
  assert.throws(() => applyStoryAssetDrop(project, second, 'overlay', replacement), /不再是所选角色的表情/);
  assert.equal(passage.lines[0].actions.length, 0);
});

test('background replaces only the active authored background and keeps the transition and following actor', () => {
  const { project, passage } = fixture();
  const show = defaultShowCharacter({ characterId: 'keeper', expressionId: 'neutral' });
  passage.lines[1].actions.push({ kind: 'background', assetId: 'old_bg', transition: 'fade', duration: 1.2, wait: false }, show);
  applyStoryAssetDrop(project, second, 'new_bg', { kind: 'background' });
  assert.deepEqual(passage.lines[1].actions, [{ kind: 'pause', seconds: .4 }, { kind: 'background', assetId: 'new_bg', transition: 'fade', duration: 1.2, wait: false }, show]);
});

test('local background wins after shared blueprints without editing calls or other rows', () => {
  for (const includeDirect of [true, false]) {
    const { project, passage } = fixture();
    const graph = createBlueprintGraph('effect', '共享海岸');
    const node = blueprintNodeDefaults('showBackground');
    node.properties.assetId = 'old_bg';
    graph.nodes.push(node);
    graph.links.push({ id: 'background_link', fromNodeId: graph.nodes[0].id, fromPinId: 'exec', toNodeId: node.id, toPinId: 'exec_in' });
    project.blueprints.push(graph);
    const call = { kind: 'blueprint', blueprintId: graph.id } as const;
    passage.lines[0].actions = [call];
    passage.lines[1].actions = [...(includeDirect ? [{ kind: 'background' as const, assetId: 'overlay', transition: 'none' as const }] : []), call, call,
      defaultShowCharacter({ characterId: 'keeper', expressionId: 'neutral' })];
    const source = projectToText(project);
    const parsed = applyTextScript(project, source);
    assert.equal(linePreviewSnapshot(parsed.project, second).after.backgroundId, 'old_bg');
    const edited = writeStoryAssetDrop(parsed, source, second, 'new_bg', { kind: 'background' });
    assert.ok(edited);
    assert.equal(edited.source.replace('@背景：新场景\n', ''), source);
    assert.deepEqual(edited.project.blueprints, project.blueprints);
    assert.deepEqual(storyAssetLine(edited.project, first), storyAssetLine(parsed.project, first));
    assert.equal(linePreviewSnapshot(edited.project, first).after.backgroundId, 'old_bg');
    const snapshot = linePreviewSnapshot(edited.project, second);
    assert.equal(snapshot.after.backgroundId, 'new_bg');
    assert.equal([...snapshot.after.actors.values()][0]?.characterId, 'keeper');
  }
});

test('sound appends and music replaces only the chosen track, preserving its mix settings', () => {
  const { project, passage } = fixture();
  const trackOne = { kind: 'music', assetId: 'noise', loop: true, fade: 0 } as const;
  const trackTwo = { kind: 'music', assetId: 'noise', loop: false, fade: .8, track: 2 } as const;
  passage.lines[1].actions.push(trackOne, trackTwo);
  assert.equal(storyAssetOptions(project, second, 'theme')[0].use.kind, 'music');
  applyStoryAssetDrop(project, second, 'theme', { kind: 'music', track: 2 });
  assert.deepEqual(passage.lines[1].actions.slice(1), [trackOne, { ...trackTwo, assetId: 'theme' }]);
  applyStoryAssetDrop(project, second, 'noise', { kind: 'sound' });
  assert.deepEqual(passage.lines[1].actions.at(-1), { kind: 'sound', assetId: 'noise' });
  assert.throws(() => applyStoryAssetDrop(project, second, 'theme', { kind: 'music', track: 1.5 }), /整数/);
  const source = projectToText(project).replace(/@背景音乐：曲子 不循环[^\n]+/, '  @music: 淡入=.8, 曲子 不循环 ; track = 2  ');
  const edited = writeStoryAssetDrop(applyTextScript(project, source), source, second, 'theme', { kind: 'music', track: 4 });
  assert.ok(edited);
  assert.deepEqual(storyAssetLine(edited.project, second)?.actions.at(-1), { kind: 'music', assetId: 'theme', loop: true, fade: 0, track: 4 });
  const replaced = writeStoryAssetDrop(edited, edited.source, second, 'noise', { kind: 'music', track: 2 });
  assert.ok(replaced);
  assert.equal(replaced.source, edited.source.replace('淡入=.8, 曲子 不循环', '淡入=.8, 风声【noise】 不循环'));
});

test('missing resources and stale line identities reject without changing the project', () => {
  const { project } = fixture(), before = structuredClone(project);
  assert.throws(() => applyStoryAssetDrop(project, second, 'other_work', { kind: 'voice' }), /找不到适用素材/);
  assert.throws(() => applyStoryAssetDrop(project, { ...second, lineId: 'deleted' }, 'new_voice', { kind: 'voice' }), /目标台词已改变/);
  assert.deepEqual(project, before);
  const source = projectToText(project);
  assert.equal(writeStoryAssetDrop(applyTextScript(project, source), source, first, 'old_voice', { kind: 'voice' }), undefined);
});
