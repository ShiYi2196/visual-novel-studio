import assert from 'node:assert/strict';
import { newNode, type Project } from '../../src/core/model';
import { dataTableProjectFormat } from '../../src/core/project-format';
import { buildMoverScene, moverIds } from './godot-scene-movers-fixture';

export const sailRegion = { id: 'inspect_sail', name: '查看船帆', x: .12, y: .23, width: .245, height: .18 };

export function sceneInteractionFixture(project: Project) {
  buildMoverScene(project);
  project.schemaVersion = dataTableProjectFormat;
  const scene = project.scenes[0];
  scene.objects = scene.objects?.filter(object => object.overrides?.collision !== 'trigger');
  const sceneId = scene.id;
  const passage = project.nodes.find(node => node.kind === 'passage');
  const ending = project.nodes.find(node => node.kind === 'end');
  const interaction = newNode('interaction', sceneId);
  const reply = newNode('passage', sceneId);
  assert.ok(passage && ending && interaction.kind === 'interaction' && reply.kind === 'passage');
  passage.lines = [{ ...passage.lines[0], text: '青船正在靠岸。将船开到前方，再看斜帆上的标记。' }];
  interaction.name = '辨认船帆';
  interaction.prompt = '点击斜帆，查看上面的标记。';
  interaction.hotspots = [{ ...sailRegion, target: reply.id }];
  interaction.cancel = ending.id;
  reply.name = '认出港口标记';
  reply.lines[0].text = '斜帆上绣着月湾港的标记。';
  reply.next = passage.next;
  passage.next = interaction.id;
  project.nodes.splice(project.nodes.indexOf(passage) + 1, 0, interaction, reply);
  return { project, interaction, reply, target: { kind: 'scene', sceneId, entityId: moverIds.sail } as const };
}
