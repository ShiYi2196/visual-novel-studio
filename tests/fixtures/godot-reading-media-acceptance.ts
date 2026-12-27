import assert from 'node:assert/strict';
import { spineFixtureAssets } from '../../scripts/lib/ui-spine-fixture';
import { ensureAssetAssignments } from '../../src/core/asset-library';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createProject, projectSchema, type BlueprintNode } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { createUiEventGraph, ensureUiClickEvent, ensureUiSpineEvent, ensureUiVideoEvent, uiPageComponents } from '../../src/core/ui-logic';
import { insertUiAuthoringObject } from '../../src/core/ui-object-recipes';
import { addUiObjectComponent, insertUiObject } from '../../src/core/ui-objects';
import { assignSystemPage } from '../../src/core/ui-system-page-settings';
import { addUiSystemPresenter } from '../../src/core/ui-system-presenter-authoring';
import { validateProject } from '../../src/core/validate';
import { calculate } from './godot-ui-events';

export function readingMediaProject(assigned = false) {
  const project = createProject('港口信号灯');
  if (!assigned) project.ui.pages = { say: { layout: 'custom' }, choice: { layout: 'custom' } };
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  function line(id: string, text: string) {
    return { id, text, actions: [], textPresentation: { speed: 'instant' as const } };
  }
  passage.lines = [line('first', '左舷的信号灯亮了。'), line('second', '灯光正在变换颜色。')];
  project.variables.push({ id: 'choice_paused', name: '信号暂停', type: 'boolean', initial: false, persistent: false });
  project.nodes.push({
    id: 'route', kind: 'choice', sceneId: passage.sceneId, name: '航线', x: 540, y: 300, prompt: '要回应右舷的信号吗？',
    choices: [{ id: 'reply', text: '回应信号', target: 'arrival' }, {
      id: 'leave', text: '驶离港口', target: passage.next, condition: { kind: 'all', conditions: [
        { kind: 'compare', variableId: 'choice_paused', operator: 'eq', value: false },
        { kind: 'compare', variableId: 'choice_completed', operator: 'eq', value: 0 },
      ] },
    }],
  }, {
    id: 'arrival', kind: 'passage', sceneId: passage.sceneId, name: '靠岸', x: 800, y: 300, next: passage.next,
    lines: [line('third', '左舷重新发出信号。'), line('fourth', '信号旗已经停下。'), line('fifth', '信号灯已经熄灭。'),
      { ...line('waiting', '等待靠岸。'), actions: [{ kind: 'startDialogue' }, { kind: 'pause', seconds: 5 }] },
      { ...line('leaving', '船已靠岸。'), actions: [{ kind: 'pause', seconds: .1 }],
        textPresentation: { speed: 'instant', exit: 'fade', exitTime: .4, exitTotal: 1.4 } },
      line('last', '抵达港口。')],
  });
  passage.next = 'route';

  const rig = spineFixtureAssets.find(asset => asset.id === 'rig_a')!;
  project.assets.push(structuredClone(rig), { id: 'signal', name: '三色信号', kind: 'video', category: 'video', path: 'assets/signal.webm' });
  ensureAssetAssignments(project);
  function page(scope: 'say' | 'choice') {
    const dialogue = scope === 'say';
    const name = dialogue ? '左舷信号' : '右舷信号';
    const pageId = assigned ? (dialogue ? 'port' : 'starboard') : 'ui:' + scope;
    if (assigned) project.ui.customPages.push({ id: pageId, name, components: [], modal: true });
    const owner = insertUiObject(project, pageId, undefined, { name: '信号灯', x: dialogue ? .125 : .625, y: .25, width: .25, height: .25 });
    const video = addUiObjectComponent(project, pageId, owner.id, 'video', { assetId: 'signal', loop: false, style: { imageFit: 'stretch' } });
    const frame = dialogue ? { x: .1, y: .79, width: .8, height: .16 } : { x: .3, y: .53, width: .4, height: .23 };
    const host = insertUiObject(project, pageId, undefined, { name, ...frame });
    if (assigned) addUiSystemPresenter(project, pageId, host.id, scope, false);
    if (dialogue) {
      const body = addUiObjectComponent(project, pageId, host.id, 'text', {
        text: '', binding: assigned ? undefined : 'dialogue', style: { fontSize: 32, align: 'center' },
      });
      if (assigned) host.scriptBehaviors!.find(item => item.definition)!.inputs.body = { source: 'component', componentId: body.id };
    } else {
      const list = addUiObjectComponent(project, pageId, host.id, 'choiceList');
      if (assigned) host.controller = { version: 1, routes: [{ kind: 'view', view: 'choiceList', targetId: list.id }] };
    }
    if (assigned) assignSystemPage(project, scope, pageId);
    const flag = insertUiObject(project, pageId, undefined, { name: '信号旗', x: dialogue ? .375 : .5, y: .25, width: .125, height: .25 });
    const spine = addUiObjectComponent(project, pageId, flag.id, 'spine', {
      assetId: rig.id, spine: { animation: 'swing', skin: dialogue ? 'alternate' : 'default', autoplay: dialogue, loop: false },
    });
    const graph = createUiEventGraph(project, pageId, name);
    function node(type: BlueprintNode['type'], properties: BlueprintNode['properties'], source?: BlueprintNode) {
      const item = blueprintNodeDefaults(type, graph.nodes.length);
      Object.assign(item.properties, properties);
      graph.nodes.push(item);
      if (source) {
        const output = source.type.startsWith('event') ? 'exec' : 'exec_out';
        assert.equal(connectBlueprintPins(graph, source.id, output, item.id, 'exec_in'), undefined);
      }
      return item;
    }
    for (const suffix of ['_controls', '_ended', '_position', '_completed']) {
      const id = scope + suffix;
      project.variables.push({ id, name: id, type: 'number', initial: 0, persistent: false });
    }
    project.variables.push({ id: scope + '_skin', name: name + '皮肤', type: 'string', initial: '', persistent: false });
    if (dialogue) insertUiAuthoringObject(project, pageId, 'button', {
      text: '回顾', action: 'history', x: .0625, y: .1, width: .125, height: .1,
    });
    else node('playSpine', { componentId: spine.id, animation: 'swing', loop: false, restart: true }, graph.nodes[0]);
    for (const [key, paused] of [['K_j', true], ['K_k', false]] as const) {
      const entry = node('eventKey', { key, pageId, uiInstanceId: graph.uiInstanceId ?? '' });
      const pause = node('pauseUiVideo', { componentId: video.id, paused }, entry);
      if (dialogue ? paused : !paused) {
        const control = insertUiAuthoringObject(project, pageId, 'button', {
          text: paused ? '暂停播放' : '继续播放', action: undefined, x: dialogue ? .0625 : .75, y: .575, width: .1875, height: .1,
        });
        const button = uiPageComponents(project, pageId).find(item => item.objectId === control.id && item.kind === 'button');
        assert.ok(button);
        const click = ensureUiClickEvent(project, graph, button.id, pageId);
        assert.equal(connectBlueprintPins(graph, click.id, 'exec', pause.id, 'exec_in'), undefined);
      }
      const flagPause = node('pauseSpine', { componentId: spine.id, paused }, pause);
      const tail = dialogue ? flagPause : node('setVariable', { variableId: 'choice_paused', value: paused }, flagPause);
      calculate(graph, tail, scope + '_controls', 'add', 1);
    }
    const ended = ensureUiVideoEvent(project, graph, video.id, pageId, 'ended');
    const onEnd = dialogue ? node('delay', { seconds: .1 }, ended) : ended;
    const position = node('setVariable', { variableId: scope + '_position', value: 0 }, onEnd);
    assert.equal(connectBlueprintPins(graph, ended.id, 'position', position.id, 'value'), undefined);
    calculate(graph, position, scope + '_ended', 'add', 1);
    const completed = ensureUiSpineEvent(project, graph, spine.id, pageId, 'completed');
    const skin = node('setVariable', { variableId: scope + '_skin', value: '' }, completed);
    assert.equal(connectBlueprintPins(graph, completed.id, 'skin', skin.id, 'value'), undefined);
    calculate(graph, skin, scope + '_completed', 'add', 1);
  }
  page('say');
  page('choice');
  synchronizeBlueprintSignatures(project);
  requireProjectFormat(project, pageAndBindingFormat(project));
  const parsed = projectSchema.parse(project);
  assert.deepEqual(validateProject(parsed).filter(issue => issue.severity === 'error'), []);
  return parsed;
}
