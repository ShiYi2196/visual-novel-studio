import { validateProject } from '../src/core/validate';
import assert from 'node:assert/strict';
import test from 'node:test';
import { ensureAssetAssignments } from '../src/core/asset-library';
import { defaultShowCharacter } from '../src/core/character-presets';
import { createProject, newNode } from '../src/core/model';
import { interactionObjectProjectFormat } from '../src/core/project-format';
import { createVisualObject } from '../src/core/visual-object';

function fixture() {
  const project = createProject('剧情对象点击');
  project.width = 1000;
  project.height = 600;
  project.schemaVersion = interactionObjectProjectFormat;
  project.assets.push(
    { id: 'portrait', name: '立绘', kind: 'image', path: 'assets/portrait.png', width: 200, height: 300, visibleBounds: { x: 40, y: 30, width: 100, height: 240 } },
    { id: 'full', name: '全图', kind: 'image', path: 'assets/full.png', width: 200, height: 300 },
  );
  project.characters.push(
    { id: 'hero', name: '主角', color: '#ffffff', expressions: [{ id: 'normal', name: '日常', assetId: 'portrait' }, { id: 'other', name: '另一张', assetId: 'full' }] },
    { id: 'witness', name: '证人', color: '#ffffff', expressions: [{ id: 'witness_normal', name: '日常', assetId: 'full' }] },
  );
  project.variables.push({ id: 'unlocked', name: '已解锁', type: 'boolean', initial: true, persistent: false });
  const passage = project.nodes.find(node => node.kind === 'passage');
  assert.ok(passage);
  passage.lines[0].text = '去哪里？';
  passage.lines[0].actions = [
    defaultShowCharacter({ characterId: 'hero', expressionId: 'normal', lifetime: 'persistent' }),
    defaultShowCharacter({ characterId: 'hero', instanceId: '2', expressionId: 'normal', lifetime: 'persistent' }),
    defaultShowCharacter({ characterId: 'witness', expressionId: 'witness_normal', lifetime: 'persistent' }),
    { ...createVisualObject('solid'), instanceId: 'alley_visual', width: .1, height: .2, persistent: true },
  ];
  const interaction = newNode('interaction', passage.sceneId);
  assert.ok(interaction.kind === 'interaction');
  const area = { x: .1, y: .2, width: .3, height: .4, target: passage.next };
  interaction.hotspots = [
    { ...area, id: 'talk', name: '交谈', objectTarget: { kind: 'actor', characterId: 'hero', instanceId: '2' }, characterId: 'witness', condition: { kind: 'compare', variableId: 'unlocked', operator: 'eq', value: true } },
    { ...area, id: 'alley', name: '小巷', objectTarget: { kind: 'visual', instanceId: 'alley_visual' } },
    { ...area, id: 'plain', name: '手绘区域' },
  ];
  interaction.timeoutSeconds = 5;
  interaction.timeout = interaction.cancel = passage.next;
  interaction.transitions = { talk: { mode: 'dissolve', duration: .4 } };
  passage.next = interaction.id;
  project.nodes.splice(2, 0, interaction);
  ensureAssetAssignments(project);
  return { project, interaction };
}

test('无小游戏也生成对象热区，保留手绘矩形、额外条件、控件 ID 和剧情出口', () => {
  const { project, interaction } = fixture();
  for (const hotspot of interaction.hotspots) delete hotspot.objectTarget;
  assert.deepEqual(validateProject(project).filter(item => item.severity === 'error'), []);
});
