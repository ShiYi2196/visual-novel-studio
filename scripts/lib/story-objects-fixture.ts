import assert from 'node:assert/strict';
import { defaultShowCharacter } from '../../src/core/character-presets';
import type { Project, StageAction } from '../../src/core/model';
import { attachStoryObjectBlueprint, createStoryObjectBlueprint } from '../../src/core/story-object-authoring';
import type { StoryObjectTarget } from '../../src/core/story-object-schema';
import { createVisualObject } from '../../src/core/visual-object';
import { godotComponentsFixture } from './godot-components-fixture';

export function storyObjectsFixture(template: Project) {
  const project = godotComponentsFixture();
  project.name = '哀鸿 · 在场组件';
  project.width = template.width;
  project.height = template.height;
  project.playerDefaults = { textSpeed: 0 };
  const character = template.characters.find(item => item.id === 'ai_voice_wangsheng');
  const background = template.assets.find(item => item.id === 'ai_story_banquet');
  assert.ok(character && character.expressions.length >= 3 && background);
  project.characters = [structuredClone(character)];
  project.assets = structuredClone(template.assets.filter(item => item.id === background.id || character.expressions.some(expression => expression.assetId === item.id)));
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  const scene = project.scenes[0], chapterId = scene.chapterId;
  scene.name = '夜宴';
  const other = { id: 'courtyard', name: '庭院', chapterId };
  project.scenes.push(other);
  const characterId = character.id;
  const show = (instanceId: string, expression: number, lifetime: 'line' | 'persistent' = 'persistent') => defaultShowCharacter({
    characterId, instanceId, expressionId: character.expressions[expression].id, lifetime,
    presetId: instanceId === '2' ? 'right' : 'left', transition: 'none', duration: 0, wait: false,
  });
  const hide = (instanceId: string): StageAction => ({ kind: 'hide', characterId, instanceId, transition: 'none', wait: false, duration: 0 });
  const note = createVisualObject('text');
  Object.assign(note, { name: '席间字条', instanceId: 'banquet_note', text: '三更再会', persistent: true, color: '#ffe9ac', width: .25, height: .1 });
  Object.assign(note.keyframes[0], { x: .5, y: .27, rotation: -4 });
  const temporary = { ...note, persistent: false, duration: .8, text: '天色已晚' };
  const backdrop: StageAction = { kind: 'background', assetId: background.id, transition: 'none', duration: 0, wait: false };
  passage.lines = [
    { id: 'banquet', text: '夜宴未散，王生将字条压在盏下。', speakerId: characterId, actions: [backdrop, show('1', 0), note] },
    { id: 'reflection', text: '灯影一晃，窗边又映出一个人。', actions: [show('1', 1), { ...note, text: '改在四更' }, show('2', 2)] },
    { id: 'parting', text: '窗边的身影还在，桌旁却已空了。', actions: [hide('1'), { kind: 'hideVisual', instanceId: note.instanceId }] },
    { id: 'return_once', text: '王生折返，匆匆留下一句话。', actions: [show('1', 0, 'line'), temporary] },
    { id: 'empty', text: '片刻之后，院子里只剩回声。', actions: [backdrop] },
  ];
  const next = passage.next;
  passage.next = 'courtyard_gate';
  const end = project.nodes.find(node => node.kind === 'end')!;
  end.sceneId = other.id;
  project.nodes.push({ id: 'after_banquet', name: '散席后', kind: 'passage', x: 610, y: 310, sceneId: other.id, next, lines: [
    { id: 'courtyard_first', text: '众人散去，远处隐约传来更鼓声。', actions: [hide('2')] },
    { id: 'courtyard_last', text: '风吹过屋檐。', actions: [show('1', 2)] },
  ] });
  const hosts = project.gameRuntime!.objects;
  const counter = hosts.find(object => object.id === 'host_a')!.components[0].behavior!;
  const listener = hosts.find(object => object.id === 'host_listener')!.components[0].behavior!;
  delete project.gameRuntime;
  project.ui.customPages = [];
  project.variables = project.variables.filter(variable => ['message_sum', 'message_last'].includes(variable.id));
  const addCounter = (target: StoryObjectTarget, suffix: string, name: string, seed: number) => {
    const { behavior } = attachStoryObjectBlueprint(project, target, counter.graphId);
    behavior.id = `onstage_${suffix}`;
    behavior.inputs.seed = { source: 'constant', value: seed };
    for (const field of ['current', 'exits']) {
      const variableId = `${field}_${suffix}`;
      project.variables.push({ id: variableId, name: name + (field === 'current' ? '当前值' : '离开次数'), type: 'number', initial: 0, persistent: false });
      behavior.inputs[field] = { source: 'variable', variableId, access: 'readWrite' };
    }
  };
  const firstScene = { kind: 'scene', sceneId: scene.id } as const;
  const receiver = attachStoryObjectBlueprint(project, firstScene, listener.graphId).behavior;
  receiver.id = 'onstage_listener';
  receiver.inputs = structuredClone(listener.inputs);
  addCounter(firstScene, 'scene', '夜宴', 1);
  addCounter({ kind: 'actor', characterId }, 'first', '王生', 10);
  addCounter({ kind: 'actor', characterId, instanceId: '2' }, 'second', '倒影', 20);
  addCounter({ kind: 'visual', instanceId: note.instanceId }, 'note', '字条', 30);
  addCounter({ kind: 'scene', sceneId: other.id }, 'yard', '庭院', 40);
  const gate = createStoryObjectBlueprint(project, { kind: 'scene', sceneId: other.id }, 'presence');
  assert.ok(gate.variableId);
  project.nodes.push({ id: 'courtyard_gate', name: '庭院开关', kind: 'condition', x: 520, y: 240, sceneId: other.id,
    condition: { kind: 'compare', variableId: gate.variableId, operator: 'eq', value: true }, yes: 'after_banquet', no: next });
  return project;
}
