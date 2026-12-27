import assert from 'node:assert/strict';
import { ensureAssetAssignments } from '../../src/core/asset-library';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createProject, type BlueprintNode, type Project } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { createUiEventGraph, ensureUiSpineEvent, ensureUiVideoEvent } from '../../src/core/ui-logic';
import { addUiObjectComponent, insertUiObject } from '../../src/core/ui-objects';
import { assignSystemPage } from '../../src/core/ui-system-page-settings';
import { addUiSystemPresenter } from '../../src/core/ui-system-presenter-authoring';

function readingPage(project: Project, role: 'say' | 'choice', assigned: boolean) {
  const pageId = (assigned ? 'reader_' : 'ui:') + role;
  const name = role === 'say' ? '港口对白' : '航线选项';
  if (assigned) {
    project.ui.customPages.push({ id: pageId, name, components: [], modal: true });
    const host = insertUiObject(project, pageId, undefined, { name, x: 0, y: 0, width: 1, height: 1 });
    addUiSystemPresenter(project, pageId, host.id, role, role === 'choice');
    if (role === 'say') {
      const body = addUiObjectComponent(project, pageId, host.id, 'text');
      host.scriptBehaviors!.find(item => item.definition)!.inputs.body = { source: 'component', componentId: body.id };
    }
    assignSystemPage(project, role, pageId);
  } else if (role === 'say') {
    insertUiObject(project, pageId, 'text', { binding: 'dialogue', x: .1, y: .7, width: .8, height: .2 });
  } else {
    insertUiObject(project, pageId, 'choiceList');
  }
  return addReadingMedia(project, pageId, name, assigned);
}

export function addReadingMedia(project: Project, pageId: string, name: string, videoInFront = false) {
  const frame = { x: .1, y: .1, width: .25, height: .25 };
  const videoRoot = insertUiObject(project, pageId, undefined, { ...frame, layer: videoInFront ? 100 : -1 });
  const video = addUiObjectComponent(project, pageId, videoRoot.id, 'video', {
    assetId: 'tide', posterId: 'poster', loop: false, style: { imageFit: 'cover' },
  });
  const spineRoot = insertUiObject(project, pageId, undefined, { ...frame, layer: videoInFront ? -1 : 100 });
  const spine = addUiObjectComponent(project, pageId, spineRoot.id, 'spine', {
    assetId: 'gull', spine: { animation: 'idle', autoplay: false, loop: false, speed: 0 },
  });
  const graph = createUiEventGraph(project, pageId, name);
  function node(type: BlueprintNode['type'], properties: BlueprintNode['properties']) {
    const item = blueprintNodeDefaults(type, graph.nodes.length);
    Object.assign(item.properties, properties);
    graph.nodes.push(item);
    return item;
  }
  function wire(source: BlueprintNode, output: string, target: BlueprintNode, input: string) {
    const problem = connectBlueprintPins(graph, source.id, output, target.id, input);
    assert.equal(problem, undefined);
  }
  function command(key: string, type: BlueprintNode['type'], properties: BlueprintNode['properties']) {
    const trigger = node('eventKey', { pageId, key });
    const action = node(type, properties);
    wire(trigger, 'exec', action, 'exec_in');
    return action;
  }
  command('K_v', 'playUiVideo', { componentId: video.id, restart: true });
  const pauseVideo = command('K_p', 'pauseUiVideo', { componentId: video.id, paused: true });
  command('K_t', 'stopUiVideo', { componentId: video.id });
  command('K_g', 'playSpine', { componentId: spine.id, animation: 'fly', loop: false, restart: true });
  const pauseSpine = command('K_h', 'pauseSpine', { componentId: spine.id, paused: false });
  command('K_s', 'setSpineSpeed', { componentId: spine.id, speed: 2 });

  const ended = ensureUiVideoEvent(project, graph, video.id, pageId, 'ended');
  const videoFailed = ensureUiVideoEvent(project, graph, video.id, pageId, 'failed');
  const completed = ensureUiSpineEvent(project, graph, spine.id, pageId, 'completed');
  const spineFailed = ensureUiSpineEvent(project, graph, spine.id, pageId, 'failed');
  for (const [event, pin] of [[ended, 'durationKnown'], [completed, 'animation'], [videoFailed, 'error'], [spineFailed, 'error']] as const) {
    const write = node('setVariable', { variableId: pin === 'durationKnown' ? 'known' : 'feedback' });
    wire(event, 'exec', write, 'exec_in');
    wire(event, pin, write, 'value');
  }
  synchronizeBlueprintSignatures(project);
  requireProjectFormat(project, pageAndBindingFormat(project));
  return { pageId, video, spine, graph, pauseVideo, pauseSpine, ended, videoFailed, completed, spineFailed };
}

export function addReadingResources(project: Project) {
  project.assets.push(
    { id: 'tide', kind: 'video', name: '潮水', category: 'video', path: 'assets/tide.webm' },
    { id: 'poster', kind: 'image', name: '封面', category: 'ui', path: 'assets/poster.png' },
    { id: 'gull', kind: 'spine', name: '海鸥', category: 'spine', path: 'assets/gull.json', spine: {
      version: '4.2.0', atlasPath: 'assets/gull.atlas', skins: ['default'], bounds: { x: 0, y: 0, width: 64, height: 64 },
      pages: [{ name: 'gull.png', path: 'assets/gull.png', width: 64, height: 64 }],
      animations: [{ name: 'idle', duration: 1 }, { name: 'fly', duration: 2 }],
    } },
  );
  ensureAssetAssignments(project);
  project.variables.push(
    { id: 'known', name: '已知时长', type: 'boolean', initial: false, persistent: false },
    { id: 'feedback', name: '播放反馈', type: 'string', initial: '', persistent: false },
  );
}

export function readingMediaProject(assigned = false) {
  const project = createProject('港口放映');
  if (!assigned) project.ui.pages = { say: { layout: 'custom' }, choice: { layout: 'custom' } };
  const passage = project.nodes.find(item => item.kind === 'passage')!;
  passage.lines[0].text = '现在出海吗？';
  project.nodes.push({ kind: 'choice', id: 'route', name: '航线', sceneId: passage.sceneId, x: 440, y: 120, prompt: '请选择航线。',
    choices: [{ id: 'sail', text: '出海', target: passage.next }, { id: 'stay', text: '等待', target: passage.id }] });
  passage.next = 'route';
  addReadingResources(project);
  const say = readingPage(project, 'say', assigned);
  const choice = readingPage(project, 'choice', assigned);
  return { project, say, choice };
}
