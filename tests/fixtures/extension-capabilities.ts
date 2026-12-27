import assert from 'node:assert/strict';
import { connectBlueprintPins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { saveEditorPage } from '../../src/core/editor-pages';
import { buildExtension } from '../../src/core/extension-authoring';
import type { ExtensionSource } from '../../src/core/extensions';
import { applyInvestigationScene, makeInvestigationSceneDraft } from '../../src/core/investigation-scene';
import { createProject } from '../../src/core/model';
import { componentV2ProjectFormat, pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { control, graphOf, numberInput, numberOutput, sha256 } from '../helpers/extension-packages';

export const capabilityPackageId = 'sample.harbor-tools';

export function capabilityProject(name = '扩展能力接收作品') {
  const project = createProject(name);
  graphOf(project, 'local_flow', '本地流程', [{ id: 'local_start', type: 'event' }]);
  project.ui.customPages.push({ id: 'local_page', name: '本地控制台', modal: true, components: [
    control('local_host', 'custom', 'panel', { objectRoot: true, name: '控制台面板' }),
  ] });
  requireProjectFormat(project, pageAndBindingFormat(project));
  return project;
}

export function capabilityPackage(version = '1.0.0', initial = 4): ExtensionSource {
  const project = createProject('港口工具包');
  const signal = graphOf(project, 'signal', '传递航标数值', [
    { id: 'signal_start', type: 'event' },
    { id: 'signal_read', type: 'getInput', properties: { inputId: 'strength' } },
    { id: 'signal_write', type: 'setOutput', properties: { outputId: 'received' } },
  ], [['signal_start', 'exec', 'signal_write', 'exec_in'], ['signal_read', 'value', 'signal_write', 'value']], {
    exposedInputs: [numberInput('strength', '航标强度', initial)], exposedOutputs: [numberOutput('received', '接收强度')],
  });
  const helper = graphOf(project, 'internal', '随附清理流程', [{ id: 'internal_start', type: 'event' }, { id: 'internal_return', type: 'return' }],
    [['internal_start', 'exec', 'internal_return', 'exec_in']]);
  const macro = graphOf(project, 'reset', '航标复位', [
    { id: 'reset_start', type: 'event' }, { id: 'reset_call', type: 'callFunction', properties: { graphId: helper.id } },
  ], [['reset_start', 'exec', 'reset_call', 'exec_in']], { kind: 'macro' });
  const counter = graphOf(project, 'counter', '货舱计数器', [
    { id: 'counter_start', type: 'event' }, { id: 'counter_read', type: 'getInput', properties: { inputId: 'capacity' } },
    { id: 'counter_set', type: 'setComponentState', properties: { stateId: 'remaining' } },
  ], [], {
    exposedInputs: [numberInput('capacity', '货舱容量', initial)],
  });
  counter.componentDefinition = {
    version: 2, fields: { capacity: { type: 'number', min: 0, max: 20, step: 1, defaultValue: initial, group: '货物', description: '最多装载的箱数' } },
    events: [{ id: 'opened', event: 'show', entryNodeId: 'counter_start' }],
    state: [{ id: 'remaining', name: '空余货位', type: 'number', initial: 0 }],
  };
  requireProjectFormat(project, componentV2ProjectFormat);
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(counter, 'counter_start', 'exec', 'counter_set', 'exec_in'), undefined);
  assert.equal(connectBlueprintPins(counter, 'counter_read', 'value', 'counter_set', 'value'), undefined);
  const scene = applyInvestigationScene(project, makeInvestigationSceneDraft('码头寻物'), undefined, {
    presetId: 'harbor_template', pageId: 'harbor_scene', graphId: 'harbor_events',
  });
  saveEditorPage(project, { id: 'harbor_editor', name: '寻物场景编辑页', kind: 'gamePresets', presetIds: [scene.id] });
  const built = buildExtension(project, { pages: [], blueprints: [signal.id, macro.id], components: [counter.id], editorPages: ['harbor_editor'] },
    { id: capabilityPackageId, version, name: '港口工具包', author: '隔离验收', license: 'CC0' }, {});
  assert.deepEqual(built.problems, []);
  assert.ok(built.manifest && built.project);
  return { project: built.project, manifest: { ...built.manifest, project: sha256(JSON.stringify(built.project)) } };
}
