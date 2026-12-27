import assert from 'node:assert/strict';
import test from 'node:test';
import { projectSchema, type Project } from '../src/core/model';
import { updateUiButtonClickPlan } from '../src/core/ui-click-steps-authoring';
import { validateProject } from '../src/core/validate';
import { compileGodotStory } from '../src/runtime/godot-story';
import { pageStoryFixture } from './fixtures/godot-page-story';

function compile(project: Project) {
  const before = structuredClone(project);
  const { book, diagnostics, warnings } = compileGodotStory(project, {}, 'page-story');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(warnings, []);
  assert.deepEqual(project, before);
  return book;
}

test('按钮按顺序写入和读取上一步结果，条件音效只收集候选资源', () => {
  const { project, plan } = pageStoryFixture();
  project.variables.push({ id: 'marked', name: '已标记', type: 'boolean', initial: false, persistent: false },
    { id: 'mark', name: '批注', type: 'string', initial: '', persistent: false },
    { id: 'tone', name: '选用提示声', type: 'asset', assetKind: 'audio', initial: '', persistent: false });
  for (const id of ['ding', 'unused']) project.assets.push({ id, name: id, path: `assets/${id}.wav`, kind: 'audio', category: 'sound' });
  const selection = { version: 1, type: 'asset', base: { kind: 'select',
    condition: { kind: 'stepOutput', stepId: 'check', outputId: 'value' },
    whenTrue: { kind: 'resource', resource: 'asset', id: 'bell' }, whenFalse: { kind: 'resource', resource: 'asset', id: 'ding' },
  } } as const;
  updateUiButtonClickPlan(project, plan.pageId, plan.buttons.read, click => {
    click.steps = [
      { id: 'check', kind: 'setVariable', variableId: 'marked', value: { version: 1, type: 'boolean', base: { kind: 'literal', value: true } } },
      { id: 'note', kind: 'setVariable', variableId: 'mark', value: { version: 1, type: 'string', base: {
        kind: 'select', condition: selection.base.condition, whenTrue: { kind: 'literal', value: '收到' }, whenFalse: { kind: 'literal', value: '待查' },
      } } },
      { id: 'choose', kind: 'setVariable', variableId: 'tone', value: selection },
      { id: 'play', kind: 'sound', asset: selection },
      { id: 'muted', kind: 'sound', enabled: false, asset: { version: 1, type: 'asset', base: { kind: 'resource', resource: 'asset', id: 'unused' } } },
    ];
  });
  const { book, media, diagnostics, warnings } = compileGodotStory(project, {}, 'button-actions');
  assert.deepEqual(diagnostics, []);
  assert.deepEqual(warnings, []);
  const call = book.nodes[plan.callId];
  assert.ok(call?.kind === 'gamePage');
  const steps = call.page.layers.find(layer => layer.id === plan.buttons.read)?.button?.clickPlan?.steps;
  assert.deepEqual(steps?.map(step => step.kind), ['setVariable', 'setVariable', 'setVariable', 'sound']);
  assert.ok(steps?.[1].kind === 'setVariable');
  assert.equal(steps[1].value.initial, '收到');
  assert.ok(steps[2].kind === 'setVariable');
  assert.deepEqual(steps[2].assetIds, ['bell', 'ding']);
  assert.deepEqual([...media.keys()].filter(id => ['bell', 'ding', 'unused'].includes(id)).sort(), ['bell', 'ding']);
});

test('无效音效、条件中混入图片、只读和类型不符的参数均定位到原按钮，不登记失效步骤的音效', () => {
  for (const fault of ['missing', 'image', 'readonly', 'type']) {
    const { project, plan } = pageStoryFixture();
    project.assets.push({ id: 'other', name: '备选声音', kind: 'audio', category: 'sound', path: 'assets/other.wav' });
    project.variables.push({ id: 'owner', name: '信件署名', type: 'string', initial: '', persistent: false });
    updateUiButtonClickPlan(project, plan.pageId, plan.buttons.read, click => {
      click.steps = [
        { id: 'chime', kind: 'sound', asset: { version: 1, type: 'asset', base: { kind: 'select',
          condition: { kind: 'literal', value: true }, whenTrue: { kind: 'resource', resource: 'asset', id: 'bell' },
          whenFalse: { kind: 'resource', resource: 'asset', id: 'other' },
        } } },
        { id: 'sign', kind: 'setVariable', variableId: 'owner', value: { version: 1, type: 'string', base: { kind: 'literal', value: '信使' } } },
      ];
    });
    if (fault === 'missing') project.assets = project.assets.filter(asset => asset.id !== 'other');
    if (fault === 'image') Object.assign(project.assets.find(asset => asset.id === 'other')!, { kind: 'image', category: 'background', path: 'assets/other.png' });
    if (fault === 'readonly') project.variables.find(item => item.id === 'owner')!.source = 'speaker';
    if (fault === 'type') Object.assign(project.variables.find(item => item.id === 'owner')!, { type: 'number', initial: 0 });
    const { diagnostics, media } = compileGodotStory(project, {}, 'bad-button');
    assert.ok(diagnostics.some(issue => issue.nodeId === plan.callId && issue.message.includes(plan.buttons.read)), JSON.stringify({ fault, diagnostics }));
    assert.equal(media.has('bell'), false);
    assert.equal(media.has('other'), false);
  }
});

test('普通玩法预设收集按钮和蓝图间接进入的剧情、嵌套调用与选择分支，独立编译指定对白页', () => {
  const { project, plan } = pageStoryFixture();
  const book = compile(project);
  const call = book.nodes[plan.callId];
  assert.ok(call?.kind === 'gamePage');
  assert.equal(call.page.pageId, plan.pageId);
  const playbacks = call.page.playbacks;
  assert.ok(playbacks);
  assert.equal(playbacks.length, 4);
  assert.deepEqual(Object.fromEntries(playbacks.map(play => [play.target, [play.mode, play.unified, play.dialoguePageId]])), {
    letter: ['call', false, plan.dialoguePageId],
    receipt: ['call', true, plan.dialoguePageId],
    forecast: ['call', true, undefined],
    departure: ['jump', true, undefined],
  });
  for (const node of project.nodes) {
    if (node.kind === 'minigame') continue;
    const compiled = book.nodes[node.id];
    assert.equal(compiled?.kind, node.kind, node.name);
    if (node.kind === 'passage') assert.deepEqual(compiled?.lines?.map(line => line.text), node.lines.map(line => line.text));
  }
  const ordinary = book.ui.dialogue;
  const letter = book.ui.dialogues?.[plan.dialoguePageId];
  assert.ok(ordinary && letter);
  assert.equal(ordinary.pageId, 'ui:say');
  assert.equal(letter.pageId, plan.dialoguePageId);
  assert.ok(ordinary.layers.some(layer => layer.text === plan.markers.ordinary));
  assert.ok(letter.layers.some(layer => layer.text === plan.markers.letter));
  assert.ok(letter.layers.some(layer => layer.binding === 'dialogue'));
});

test('同一预设的两次调用分别解析点击步骤和直连 getPageInput 的剧情位置', () => {
  const { project, plan } = pageStoryFixture();
  const first = project.nodes.find(node => node.id === plan.callId);
  assert.ok(first?.kind === 'minigame');
  const second = { ...first, id: 'second_delivery', name: '再次查阅邮件', presetInputs: { report: 'postscript' } };
  first.success = second.id;
  project.nodes.push(second);
  updateUiButtonClickPlan(project, plan.pageId, plan.buttons.read, click => {
    click.steps = [{
      id: 'read_report', kind: 'playStory', mode: 'call', dialoguePageId: plan.dialoguePageId,
      target: { version: 1, type: 'story', base: { kind: 'pageInput', pageId: plan.pageId, parameterId: 'report' } },
    }];
  });
  const parsed = projectSchema.parse(project);
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
  const book = compile(parsed);
  for (const [callId, target] of [[first.id, 'forecast'], [second.id, 'postscript']]) {
    const call = book.nodes[callId];
    assert.ok(call?.kind === 'gamePage' && call.page.playbacks);
    const calls = call.page.playbacks.filter(play => play.mode === 'call' && play.target !== 'receipt');
    assert.deepEqual(calls.map(play => play.target), [target, target]);
    assert.equal(calls.find(play => !play.unified)?.dialoguePageId, plan.dialoguePageId);
    assert.ok(calls.some(play => play.unified && !play.dialoguePageId));
    assert.equal(book.nodes[target]?.kind, 'passage');
  }
});
