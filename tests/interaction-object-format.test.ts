import assert from 'node:assert/strict';
import test from 'node:test';
import { defaultShowCharacter } from '../src/core/character-presets';
import { addLineTrack, createLinePerformance, putLineCue } from '../src/core/line-performance';
import { createMediaVisual } from '../src/core/media-command';
import { createProject, hotspotSchema, newNode, projectSchema, type Project } from '../src/core/model';
import { projectDraftSchema } from '../src/core/project-draft-schema';
import { dataTableProjectFormat, interactionObjectProjectFormat, pageAndBindingFormat, sceneInteractionObjectProjectFormat, UnsupportedProjectFormatError, withAuthorWorkflowFormat } from '../src/core/project-format';
import { projectReferences, rewriteScopedProjectIdentity } from '../src/core/project-references';
import { stageObjectMountSchema } from '../src/core/stage-object-schema';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { validateProject } from '../src/core/validate';
import { parseProject } from '../src/desktop/project-store';

const actor = { kind: 'actor', characterId: 'traveler', instanceId: '2' } as const;
const visual = { kind: 'visual', instanceId: 'sign' } as const;

function interaction(project: Project) {
  const node = project.nodes.find(item => item.kind === 'interaction');
  assert.ok(node);
  return node;
}

function fixture() {
  const project = createProject('互动对象绑定');
  const passage = project.nodes.find(item => item.kind === 'passage');
  assert.ok(passage);
  const node = newNode('interaction', passage.sceneId);
  assert.ok(node.kind === 'interaction');
  project.assets.push({ id: 'portrait', name: '旅人立绘', kind: 'image', path: 'portrait.png' });
  project.characters = [
    { id: 'traveler', name: '旅人', color: '#abcdef', expressions: [{ id: 'normal', name: '日常', assetId: 'portrait' }] },
    { id: 'guide', name: '向导', color: '#ffffff', expressions: [] },
  ];
  project.variables.push({ id: 'ready', name: '准备就绪', type: 'boolean', initial: true, persistent: false });
  project.effects.push({ id: 'arrival', name: '到站', commands: [], actions: [defaultShowCharacter({ characterId: 'traveler', instanceId: '2', lifetime: 'persistent' })] });
  passage.lines[0].text = '列车进站了。';
  passage.lines[0].actions = [{ kind: 'effect', effectId: 'arrival' }, createMediaVisual('text', '站牌', { instanceId: 'sign' })];
  node.hotspots = [
    { id: 'talk', name: '交谈', x: .1, y: .2, width: .3, height: .6, characterId: 'guide', condition: { kind: 'compare', variableId: 'ready', operator: 'eq', value: true }, target: passage.next },
    { id: 'read', name: '读站牌', x: .55, y: .3, width: .2, height: .15, target: passage.next },
  ];
  passage.next = node.id;
  project.nodes.splice(2, 0, node);
  return { project, node, passage };
}

test('原手绘区域保留原格式，任一对象绑定单独触发格式 50，正式工程和恢复稿共用门槛', () => {
  const { project } = fixture();
  assert.equal(interactionObjectProjectFormat, 50);
  assert.equal(pageAndBindingFormat(project), 1);
  assert.equal(withAuthorWorkflowFormat(project), project);
  assert.equal(Object.hasOwn(interaction(projectSchema.parse(project)).hotspots[0], 'objectTarget'), false);
  project.schemaVersion = 49;
  for (const target of [actor, visual]) {
    const changed = structuredClone(project);
    interaction(changed).hotspots[0].objectTarget = target;
    assert.equal(pageAndBindingFormat(changed), interactionObjectProjectFormat);
    assert.throws(() => parseProject(changed), UnsupportedProjectFormatError);
    assert.equal(projectDraftSchema.safeParse(changed).success, false);
    const upgraded = withAuthorWorkflowFormat(changed, project);
    assert.equal(upgraded.schemaVersion, interactionObjectProjectFormat);
    assert.equal(changed.schemaVersion, 49);
    assert.equal(upgraded.nodes, changed.nodes);
    assert.equal(withAuthorWorkflowFormat(upgraded), upgraded);
    assert.deepEqual(interaction(projectDraftSchema.parse(upgraded)).hotspots[0].objectTarget, target);
    assert.deepEqual(interaction(parseProject(upgraded, 'recovery').project).hotspots[0].objectTarget, target);
  }
});

test('角色首个实例规范化，非法序号和混用两种目标的工程拒绝读取', () => {
  const { project, node } = fixture();
  const hotspot = node.hotspots[0];
  const first = hotspotSchema.parse({ ...hotspot, objectTarget: { ...actor, instanceId: '1' } });
  assert.deepEqual(first.objectTarget, { kind: 'actor', characterId: actor.characterId, instanceId: undefined });
  project.schemaVersion = interactionObjectProjectFormat;
  for (const objectTarget of [{ ...actor, instanceId: '02' }, { ...actor, instanceId: 2 }, { ...visual, characterId: 'traveler' }, { kind: 'visual' }]) {
    const invalid = { ...hotspot, objectTarget };
    assert.equal(hotspotSchema.safeParse(invalid).success, false);
    const nodes = project.nodes.map(item => item === node ? { ...node, hotspots: [invalid] } : item);
    assert.throws(() => parseProject({ ...project, nodes }, 'recovery'), UnsupportedProjectFormatError);
  }
});

test('工程保存与剧本文本往返同时保留绑定、在场角色、条件、几何和出口', () => {
  const { project, node } = fixture();
  node.hotspots[0].objectTarget = actor;
  node.hotspots[1].objectTarget = visual;
  const saved = parseProject(JSON.parse(JSON.stringify(withAuthorWorkflowFormat(project)))).project;
  assert.deepEqual(interaction(saved).hotspots, node.hotspots);
  const restored = applyTextScript(saved, projectToText(saved));
  assert.deepEqual(restored.issues, []);
  assert.equal(restored.project.schemaVersion, interactionObjectProjectFormat);
  assert.deepEqual(interaction(restored.project).hotspots, node.hotspots);
  assert.deepEqual(validateProject(restored.project).filter(issue => issue.severity === 'error'), []);
});

test('在场角色和绑定角色分别登记，视觉对象重命名不改同名角色实例或实例序号', () => {
  const { project, node } = fixture();
  node.hotspots[0].objectTarget = actor;
  node.hotspots[1].objectTarget = visual;
  node.hotspots.push({ ...node.hotspots[1], id: 'other', objectTarget: { ...actor, instanceId: 'sign' } });
  const uses = projectReferences(project).filter(found => found.role === 'use' && found.path.includes('hotspots'));
  assert.deepEqual(uses.filter(found => found.path.includes('objectTarget')).map(found => [found.kind, found.id, found.path.at(-1)]), [
    ['character', 'traveler', 'characterId'], ['visualInstance', 'sign', 'instanceId'], ['character', 'traveler', 'characterId'],
  ]);
  assert.ok(uses.some(found => found.kind === 'character' && found.id === 'guide'));
  const renamed = rewriteScopedProjectIdentity(project, { kind: 'character', id: 'traveler' }, 'guest');
  const updated = rewriteScopedProjectIdentity(renamed, { kind: 'visualInstance', id: 'sign' }, 'notice');
  const hotspots = interaction(updated).hotspots;
  assert.deepEqual(hotspots[0], { ...node.hotspots[0], objectTarget: { ...actor, characterId: 'guest' } });
  assert.deepEqual(hotspots[1].objectTarget, { ...visual, instanceId: 'notice' });
  assert.deepEqual(hotspots[2].objectTarget, { kind: 'actor', characterId: 'guest', instanceId: 'sign' });
});

test('场景实体绑定用格式 61 往返正式工程、恢复稿和剧本文本，场景与实体标识都参与重映射', () => {
  const { project, node, passage } = fixture();
  const scene = project.scenes.find(item => item.id === passage.sceneId)!;
  scene.objects = [{ id: 'sign', name: '站牌', x: 300, y: 100, overrides: {} }];
  const target = { kind: 'scene', sceneId: scene.id, entityId: 'sign' } as const;
  node.hotspots[0].objectTarget = target;
  node.hotspots[1].objectTarget = visual;
  project.schemaVersion = dataTableProjectFormat;
  assert.equal(pageAndBindingFormat(project), sceneInteractionObjectProjectFormat);
  assert.equal(sceneInteractionObjectProjectFormat, 61);
  assert.throws(() => parseProject(project), UnsupportedProjectFormatError);
  assert.equal(projectDraftSchema.safeParse(project).success, false);
  const upgraded = withAuthorWorkflowFormat(project);
  assert.deepEqual(interaction(projectDraftSchema.parse(upgraded)).hotspots, node.hotspots);
  assert.deepEqual(interaction(parseProject(upgraded, 'recovery').project).hotspots, node.hotspots);
  const saved = parseProject(JSON.parse(JSON.stringify(upgraded))).project;
  const restored = applyTextScript(saved, projectToText(saved));
  assert.deepEqual(restored.issues, []);
  assert.deepEqual(interaction(restored.project).hotspots, node.hotspots);
  assert.equal(restored.project.schemaVersion, sceneInteractionObjectProjectFormat);
  assert.equal(stageObjectMountSchema.safeParse({ target, components: [] }).success, false);
  assert.equal(hotspotSchema.safeParse({ ...node.hotspots[0], objectTarget: { kind: 'scene', sceneId: scene.id } }).success, false);

  const references = projectReferences(saved).filter(({ role, path }) => role === 'use' && path.includes('objectTarget'));
  assert.deepEqual(references.map(({ kind, id }) => [kind, id]), [['scene', scene.id], ['sceneObject', 'sign'], ['visualInstance', 'sign']]);
  const moved = rewriteScopedProjectIdentity(saved, { kind: 'scene', id: scene.id }, 'station');
  const renamed = rewriteScopedProjectIdentity(moved, { kind: 'sceneObject', id: 'sign' }, 'station_sign');
  const next = interaction(renamed);
  assert.equal(next.sceneId, 'station');
  assert.deepEqual(next.hotspots[0].objectTarget, { kind: 'scene', sceneId: 'station', entityId: 'station_sign' });
  assert.deepEqual(next.hotspots[1].objectTarget, visual);
  assert.deepEqual(validateProject(renamed).filter(issue => issue.severity === 'error'), []);
});

test('从效果预设的文字指令和视觉动作、本句演出的角色轨道发现绑定对象', () => {
  const { project, node, passage } = fixture();
  project.effects[0].commands = ['@显示角色：旅人，第几个=2'];
  project.effects[0].actions = passage.lines[0].actions.filter(action => action.kind === 'visual');
  const sheet = createLinePerformance();
  const track = addLineTrack(sheet, 'actor', { characterId: 'traveler', instanceId: '3' });
  putLineCue(sheet, track.id, 0, defaultShowCharacter({ characterId: 'traveler', instanceId: '3' }));
  const sign = addLineTrack(sheet, 'image');
  putLineCue(sheet, sign.id, 0, createMediaVisual('image', 'portrait', { instanceId: 'sheet_picture' }));
  passage.lines[0].actions = [{ kind: 'effect', effectId: 'arrival' }, sheet];
  node.hotspots[0].objectTarget = actor;
  node.hotspots[1].objectTarget = visual;
  node.hotspots.push({ ...node.hotspots[0], id: 'wave', name: '招手', objectTarget: { ...actor, instanceId: '3' } });
  node.hotspots.push({ ...node.hotspots[1], id: 'picture', name: '查看图片', objectTarget: { kind: 'visual', instanceId: 'sheet_picture' } });
  const saved = parseProject(withAuthorWorkflowFormat(project)).project;
  assert.deepEqual(validateProject(saved).filter(issue => issue.severity === 'error'), []);
});

test('缺失的角色实例、同名异角色和视觉对象分别定位，重新校验会刷新对象索引', () => {
  const { project, node, passage } = fixture();
  node.hotspots[0].objectTarget = actor;
  node.hotspots[1].objectTarget = visual;
  project.schemaVersion = interactionObjectProjectFormat;
  const errors = () => validateProject(project).filter(issue => issue.nodeId === node.id && issue.severity === 'error');
  assert.deepEqual(errors(), []);
  const effectActions = project.effects[0].actions;
  const lineActions = passage.lines[0].actions;
  project.effects[0].actions = [defaultShowCharacter({ characterId: 'traveler', instanceId: '3' })];
  passage.lines[0].actions = lineActions.filter(action => action.kind !== 'visual');
  project.scenes[0].entryActions = [defaultShowCharacter({ characterId: 'guide', instanceId: 'legacy' })];
  node.hotspots.push({ ...node.hotspots[1], id: 'named', name: '旧实例', objectTarget: { ...actor, instanceId: 'legacy' } });
  const missing = errors();
  assert.equal(missing.length, 3);
  for (const hotspot of node.hotspots) assert.ok(missing.some(issue => issue.message.includes(hotspot.name) && issue.message.includes('舞台对象')));
  project.effects[0].actions = effectActions;
  passage.lines[0].actions = lineActions;
  node.hotspots[2].objectTarget = { kind: 'actor', characterId: 'guide', instanceId: 'legacy' };
  assert.deepEqual(errors(), []);
});
