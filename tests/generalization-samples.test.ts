import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { createGeneralizationSamples, generalizationSampleDocuments } from '../scripts/create-generalization-samples';
import { bundledDialoguePresentationId } from '../scripts/lib/bundled-ui-routes';
import { martialGrowthIds, martialGrowthProject, martialGrowthSelection, martialGrowthText } from '../scripts/lib/martial-growth-sample';
import { neutralInterfaceProject, neutralPackageMetadata, neutralPackageSelection } from '../scripts/lib/neutral-starter';
import { wayfarerKitMetadata, wayfarerKitProject, wayfarerKitSelection, wayfarerStarterProject } from '../scripts/lib/wayfarer-kit';
import { wayfarerSettingsIds } from '../scripts/lib/wayfarer-settings';
import { buildExtension, shareablePages } from '../src/core/extension-authoring';
import { packageContents } from '../src/core/extension-package';
import { extensionPageSlots } from '../src/core/extension-state';
import { planExtension, type ExtensionSource } from '../src/core/extensions';
import { createProject, projectSchema, effectiveUiComponents, type Project, type VariableValue } from '../src/core/model';
import { expandPreviewActions, previewActionContext, previewActionRunner } from '../src/core/preview-actions';
import { uiPageComponents } from '../src/core/ui-logic';
import { previewUiLogic, type UiPreviewEvent } from '../src/core/ui-logic-preview';
import { uiSubtreeIds } from '../src/core/ui-hierarchy';
import { uiPageControllerProjection } from '../src/core/ui-logic';
import { pageAndBindingFormat } from '../src/core/project-format';
import { updateUiPrefabInstance } from '../src/core/ui-prefab-update';
import { validateProject } from '../src/core/validate';
import { extensionManifestFile, readExtensionFolder } from '../src/desktop/extension-library';
import { PROJECT_FILENAME } from '../src/desktop/project-store';
import { expectCandidate, sha256 } from './helpers/extension-packages';

const errors = (project: Project) => validateProject(project).filter(issue => issue.severity === 'error').map(issue => issue.message);
const variables = (project: Project) => Object.fromEntries(project.variables.map(variable => [variable.id, variable.initial]));
const story = (project: Project) => ({ nodes: project.nodes, chapters: project.chapters, scenes: project.scenes, characters: project.characters, entryId: project.entryId, variables: project.variables });
const adopt = (project: Project, source: ExtensionSource, slot: string) => expectCandidate(planExtension(project, { kind: 'adopt', packageId: source.manifest.id, resourceId: `page_${slot.toLowerCase()}` }));

test('the second original kit authors all supported pages and both templates are valid ordinary projects', () => {
  const documents = generalizationSampleDocuments();
  assert.equal(documents.length, 2);
  assert.deepEqual(generalizationSampleDocuments().map(document => [document.projectText, document.templateText]), documents.map(document => [document.projectText, document.templateText]));
  const kit = wayfarerKitProject();
  assert.deepEqual(shareablePages(kit).map(page => page.slot).sort(), [...extensionPageSlots].sort());
  assert.equal(kit.assets.length, 0);
  assert.equal(kit.ui.prefabs?.length, 1);
  for (const project of [kit, wayfarerStarterProject(), martialGrowthProject()]) {
    assert.equal(project.schemaVersion, pageAndBindingFormat(project));
    assert.ok(project.schemaVersion >= 14 && project.ui.components.every(component => component.objectRoot || component.objectId));
    assert.deepEqual(errors(project), [], project.name);
    assert.deepEqual(projectSchema.parse(JSON.parse(JSON.stringify(project))).ui, JSON.parse(JSON.stringify(project.ui)));
    assert.equal(project.assets.length, 0);
  }
  for (const document of documents) {
    assert.deepEqual(packageContents(document.source).problems, []);
    assert.equal(document.source.manifest.project, sha256(document.projectText));
    assert.equal(document.source.project.nodes.some(node => node.kind === 'passage' && node.lines.some(line => line.text.includes('山口起雾') || line.text.includes('你来到松风驿'))), false);
  }
});

test('generating shipped samples retains gameplay without regenerating retired templates or interface packages', async context => {
  const parent = path.resolve(process.env.VNS_TEST_TEMP_ROOT ?? os.tmpdir());
  await fs.mkdir(parent, { recursive: true });
  const root = await fs.realpath(parent), output = await fs.mkdtemp(path.join(root, 'vns-generalization-samples-'));
  context.after(async () => {
    const actual = await fs.realpath(output);
    assert.equal(actual, output);
    assert.equal(path.dirname(actual), root);
    await fs.rm(actual, { recursive: true });
  });
  const generated = await createGeneralizationSamples(output);
  assert.deepEqual(generated.map(item => [item.template, item.packageId]), [['studio-martial-growth', 'studio.martial-growth']]);
  const templates = path.join(output, 'templates'), extensions = path.join(output, 'extensions');
  assert.deepEqual(await fs.readdir(templates), ['studio-martial-growth']);
  assert.deepEqual(await fs.readdir(extensions), ['studio.martial-growth']);
  for (const item of generated) {
    const project = projectSchema.parse(JSON.parse(await fs.readFile(path.join(templates, item.template, PROJECT_FILENAME), 'utf8')));
    assert.ok(project.nodes.some(node => node.kind === 'passage' && node.lines.some(line => line.text)));
    assert.deepEqual(project.extensions?.installed ?? [], []);
  }
  const gameplay = path.join(extensions, 'studio.martial-growth');
  assert.deepEqual((await fs.readdir(gameplay)).sort(), [extensionManifestFile, PROJECT_FILENAME, 'README.txt'].sort());
  assert.equal((await readExtensionFolder(gameplay)).manifest.id, 'studio.martial-growth');
});

test('authors mix the complete kit with the existing neutral kit without rewriting their story or variable values', () => {
  const kit = generalizationSampleDocuments().find(document => document.metadata.id === wayfarerKitMetadata.id)!.source;
  const built = buildExtension(neutralInterfaceProject(), neutralPackageSelection, neutralPackageMetadata, {});
  assert.deepEqual(built.problems, []); assert.ok(built.project && built.manifest);
  const neutral: ExtensionSource = { project: built.project, manifest: { ...built.manifest, project: sha256(JSON.stringify(built.project)) } };
  const original = createProject('接收作品的故事');
  original.variables.push({ id: 'my_points', name: '自己的属性', type: 'number', initial: 37, persistent: false });
  const before = structuredClone(story(original));
  let work = expectCandidate(planExtension(original, { kind: 'install', packageId: kit.manifest.id }, kit));
  work = expectCandidate(planExtension(work, { kind: 'install', packageId: neutral.manifest.id }, neutral));
  const graphIds = work.extensions!.installed.map(extension => extension.idMap[bundledDialoguePresentationId]);
  assert.ok(graphIds.every(Boolean));
  assert.equal(new Set(graphIds).size, 2);
  assert.equal(new Set(work.blueprints.filter(graph => graphIds.includes(graph.id)).map(graph => graph.name)).size, 2);
  work = adopt(work, neutral, 'main');
  for (const slot of wayfarerKitSelection.pages.filter(slot => slot !== 'main')) work = adopt(work, kit, slot);
  assert.deepEqual(story(work), before);
  assert.deepEqual(errors(work), []);
  assert.ok(work.extensions!.adoptions.some(adoption => adoption.packageId === neutral.manifest.id && adoption.resourceId === 'page_main'));
  assert.ok(work.extensions!.adoptions.some(adoption => adoption.packageId === kit.manifest.id && adoption.resourceId === 'page_preferences'));
  const say = () => uiPageComponents(work, 'ui:say').flatMap(component => component.scriptBehaviors ?? []).find(behavior => graphIds.includes(behavior.graphId));
  const mounted = say();
  assert.equal(mounted?.graphId, graphIds[0]);
  work = expectCandidate(planExtension(work, { kind: 'restore', packageId: neutral.manifest.id, resourceId: 'page_main' }));
  work = expectCandidate(planExtension(work, { kind: 'remove', packageId: neutral.manifest.id }));
  assert.ok(!work.blueprints.some(graph => graph.id === graphIds[1]));
  assert.deepEqual(say(), mounted);
  assert.deepEqual(story(work), before);
  assert.deepEqual(errors(work), []);
  assert.equal(wayfarerKitProject().blueprints.some(graph => graph.id === wayfarerSettingsIds.format), true);
});

test('two settings rows use independent prefab instances, one blueprint call and one named script component', () => {
  const project = wayfarerKitProject(), ids = wayfarerSettingsIds;
  project.playerDefaults = { musicVolume: .42, soundVolume: .68 };
  const rows = [ids.music, ids.sound].map(id => project.ui.prefabInstances!.find(instance => instance.id === id)!);
  assert.equal(rows.every(row => row.prefabId === ids.prefab), true);
  const prefab = project.ui.prefabs!.find(prefab => prefab.id === ids.prefab)!;
  const exposedId = (id: string) => prefab.exposed.find(field => field.id === id)!.componentId;
  const child = (row: typeof rows[number], field: string) => project.ui.components.find(component => component.id === row.ids[exposedId(field)])!;
  const music = child(rows[0], 'channel'), sound = child(rows[1], 'channel');
  const readout = (slider: typeof music) => {
    const owner = project.ui.components.find(component => component.id === slider.objectId);
    const script = owner?.scriptBehaviors?.find(behavior => behavior.event === 'show');
    assert.ok(owner?.objectRoot && script?.definition && script.graphId === ids.show);
    assert.deepEqual(script.inputs.slider, { source: 'component', componentId: slider.id });
    const input = script.inputs.target;
    assert.ok(input.source === 'component');
    return project.ui.components.find(component => component.id === input.componentId)!;
  };
  const musicReadout = readout(music), soundReadout = readout(sound);
  const preview = previewUiLogic(project, uiPageComponents(project, 'ui:preferences'), 'ui:preferences', {}, [
    { kind: 'control', componentId: music.id, value: 0 },
    { kind: 'control', componentId: sound.id, value: .42 },
  ]);
  assert.equal(preview.incomplete, false);
  assert.equal(preview.preferences.musicVolume, 0);
  assert.equal(preview.preferences.soundVolume, .42);
  const snapshot = (id: string) => preview.components.find(row => row.component.id === id)!.component;
  assert.equal(snapshot(musicReadout.id).text, '静音');
  assert.equal(snapshot(soundReadout.id).text, '42%');
  const inputs = uiPageControllerProjection(project, 'ui:preferences').components;
  const speed = inputs.find(component => component.preference === 'textSpeed')!;
  const wait = inputs.find(component => component.preference === 'autoForwardTime')!;
  const units = previewUiLogic(project, uiPageComponents(project, 'ui:preferences'), 'ui:preferences', {}, [
    { kind: 'control', componentId: speed.id, value: 0 },
    { kind: 'control', componentId: wait.id, value: 7.5 },
  ]);
  assert.equal(units.incomplete, false);
  assert.equal(units.components.find(row => row.component.id === 'wayfarer_setting_readout_3')!.component.text, '立即显示');
  assert.equal(units.components.find(row => row.component.id === 'wayfarer_setting_readout_4')!.component.text, '7.5 秒');
  const resetPrompt = (work: Project, edits: UiPreviewEvent[]) => {
    const source = uiPageComponents(work, 'ui:preferences');
    const sample = (events: UiPreviewEvent[]) => previewUiLogic(work, source, 'ui:preferences', {}, events);
    const resetButton = uiPageControllerProjection(work, 'ui:preferences').components.find(component => component.kind === 'button' && component.action === 'resetPreferences');
    assert.ok(resetButton, '设置页应提供恢复默认的按钮');
    const open: UiPreviewEvent[] = [...edits, { kind: 'click', componentId: resetButton.id }];
    const waiting = sample(open), layer = waiting.layers.at(-1)!;
    assert.equal(layer.pageId, 'ui:messageBox'); assert.equal(waiting.preferences.musicVolume, 0);
    return (accept: boolean) => {
      const choice = layer.components.find(row => row.visible && row.state !== 'disabled' && row.component.kind === 'button' && row.component.action === (accept ? 'confirmYes' : 'confirmNo'));
      assert.ok(choice, '当前方案的确认框应提供可操作的确定和取消按钮');
      const result = sample([...open, { kind:'click', pageInstance:layer.instance, componentId:choice.component.id }]);
      assert.equal(result.pageId, 'ui:preferences'); assert.equal(result.pageResults.at(-1)?.reason, accept ? 'completed' : 'cancelled');
      return result;
    };
  };
  const answer = resetPrompt(project, [
    { kind: 'control', componentId: music.id, value: 0 },
    { kind: 'control', componentId: wait.id, value: 7.5 },
  ]);
  const reset = answer(true);
  assert.equal(reset.incomplete, false);
  assert.equal(reset.preferences.musicVolume, .42);
  assert.equal(reset.components.find(row => row.component.id === musicReadout.id)!.component.text, '42%');
  assert.equal(reset.components.find(row => row.component.id === 'wayfarer_setting_readout_4')!.component.text, '15 秒');
  const cancelled = answer(false);
  assert.equal(cancelled.incomplete, false);
  assert.equal(cancelled.preferences.musicVolume, 0);
  assert.equal(cancelled.components.find(row => row.component.id === musicReadout.id)!.component.text, '静音');
  assert.equal(cancelled.components.find(row => row.component.id === 'wayfarer_setting_readout_4')!.component.text, '7.5 秒');
  const beforeNames = rows.map(row => child(row, 'label').text);
  prefab.components.find(component => component.id === exposedId('background'))!.style!.background = '#263F46'; prefab.revision++;
  for (const row of rows) updateUiPrefabInstance(project, row.id);
  assert.deepEqual(rows.map(row => child(row, 'label').text), beforeNames);
  assert.equal(uiPageControllerProjection(project, 'ui:preferences').components.find(component => component.id === sound.id)!.preference, 'soundVolume');
  assert.deepEqual(errors(project), []);
  const night = martialGrowthProject(); night.ui.activeInstanceId = martialGrowthIds.night;
  const nightMusic = night.ui.components.find(component => component.id === music.id)!;
  const nightReadout = night.ui.components.find(component => component.id === musicReadout.id)!;
  const nightPreview = previewUiLogic(night, uiPageComponents(night, 'ui:preferences'), 'ui:preferences', {}, [{ kind: 'control', componentId: nightMusic.id, value: 0 }]);
  assert.equal(nightPreview.incomplete, false);
  assert.equal(nightPreview.components.find(row => row.component.id === nightReadout.id)!.component.text, '静音');
  const nightReset = resetPrompt(night, [{ kind: 'control', componentId: nightMusic.id, value: 0 }])(true);
  assert.equal(nightReset.incomplete, false);
  assert.equal(nightReset.components.find(row => row.component.id === nightReadout.id)!.component.text, '100%');
});

test('the martial sample saves one roll, ignores re-evaluation difficulty, and rejects unknown state versions', () => {
  const project = martialGrowthProject(), ids = martialGrowthIds;
  const context = previewActionContext(project), before = JSON.stringify(project);
  expandPreviewActions(project, [{ kind: 'blueprint', blueprintId: ids.advance, inputs: { courage_gain: 2, skill_gain: 0 } }], context);
  assert.deepEqual([context.variables[ids.day], context.variables[ids.courage], context.variables[ids.skill]], [2, 5, 2]);
  expandPreviewActions(project, [{ kind: 'blueprint', blueprintId: ids.resolve, inputs: { difficulty: 10 } }], context);
  assert.equal(context.incomplete, false);
  const roll = Number(context.variables[ids.roll]), score = Number(context.variables[ids.score]);
  assert.ok(Number.isInteger(roll) && roll >= 1 && roll <= 6);
  assert.equal(score, 7 + roll);
  assert.equal(context.variables[ids.passed], score >= 10);
  assert.equal(context.variables[ids.settled], true);
  assert.equal(context.variables[ids.settlements], 1);
  const saved = structuredClone(context.variables);
  expandPreviewActions(project, [{ kind: 'blueprint', blueprintId: ids.resolve, inputs: { difficulty: 99 } }], context);
  assert.deepEqual(context.variables, saved);
  const reopened = projectSchema.parse(JSON.parse(JSON.stringify(project)));
  reopened.ui.activeInstanceId = ids.night;
  const skin = previewUiLogic(reopened, uiPageComponents(reopened, 'ui:say'), 'ui:say', saved, [], { host: 'story' });
  assert.deepEqual(skin.variables, saved);
  assert.equal(skin.incomplete, false);
  assert.equal(skin.components.find(row => row.component.id === 'martial_trial_caption')!.component.text, saved[ids.result]);
  assert.equal(skin.components.find(row => row.component.id === 'martial_trial_total')!.component.text, String(saved[ids.score]));
  assert.equal(JSON.stringify(project), before);
  const future = previewActionContext(project); future.variables[ids.version] = 9;
  const futureBefore = structuredClone(future.variables);
  const runner = previewActionRunner(project, [{ kind: 'blueprint', blueprintId: ids.advance, inputs: { courage_gain: 200, skill_gain: 300 } }, { kind: 'blueprint', blueprintId: ids.resolve }], future);
  const expectedWarning = { kind:'confirm', pageId:'ui:messageBox', message:martialGrowthText.incompatible, inputs:{message:martialGrowthText.incompatible} };
  const advanceWarning = runner.iterator.next(); assert.equal(advanceWarning.done, false);
  assert.deepEqual(advanceWarning.value, expectedWarning);
  const trialWarning = runner.iterator.next({reason:'cancelled',result:'取消',outputs:{confirmed:false}}); assert.equal(trialWarning.done, false);
  assert.deepEqual(trialWarning.value, expectedWarning);
  assert.equal(runner.iterator.next({reason:'completed',result:'确定',outputs:{confirmed:true}}).done, true);
  assert.equal(future.incomplete, false);
  assert.deepEqual(future.variables, futureBefore);
  const incompatible = previewUiLogic(project, uiPageComponents(project, 'ui:say'), 'ui:say', futureBefore, [], { host: 'story' });
  assert.equal(incompatible.components.find(row => row.component.id === 'martial_incompatible_text')!.visible, true);
  assert.equal(incompatible.components.find(row => row.component.id === 'martial_incompatible_text')!.component.text, martialGrowthText.incompatible);
});

test('three attribute cards share their definition but bind to independent saved variables', () => {
  const project = martialGrowthProject(), ids = martialGrowthIds;
  const cards = project.ui.prefabInstances!.filter(instance => instance.prefabId === ids.card);
  assert.equal(cards.length, 3);
  assert.deepEqual(cards.map(instance => instance.bindings[ids.day]), [ids.day, ids.courage, ids.skill]);
  assert.equal(new Set(cards.flatMap(instance => Object.values(instance.ids))).size, cards.reduce((total, instance) => total + Object.keys(instance.ids).length, 0));
  const values: Record<string, VariableValue> = { ...variables(project), [ids.day]: 4, [ids.courage]: 19, [ids.skill]: 8 };
  const preview = previewUiLogic(project, uiPageComponents(project, 'ui:say'), 'ui:say', values, [], { host: 'story' });
  assert.equal(preview.incomplete, false);
  for (const [index, expected] of [4, 19, 8].entries()) {
    const components = effectiveUiComponents(project.ui), descendants = uiSubtreeIds(components, cards[index].rootId);
    const value = components.find(component => descendants.has(component.id) && component.kind === 'text' && component.propertyControls?.text)!;
    assert.equal(value.propertyControls!.text.parameterId, cards[index].bindings[ids.day]);
    assert.equal(value.events?.onShow, undefined);
    assert.equal(preview.components.find(row => row.component.id === value.id)!.component.text, String(expected));
  }
  assert.equal(project.blueprints.some(graph => graph.kind === 'ui' && graph.uiPageId === 'ui:say' && graph.nodes.some(node => node.type === 'eventTimer')), false);
  project.ui.activeInstanceId = ids.night;
  const night = previewUiLogic(project, uiPageComponents(project, 'ui:say'), 'ui:say', values, [], { host: 'story' });
  assert.equal(night.incomplete, false);
  assert.deepEqual(cards.map(card => {
    const descendants = uiSubtreeIds(effectiveUiComponents(project.ui), card.rootId);
    return night.components.find(row => descendants.has(row.component.id) && row.component.kind === 'text' && row.component.propertyControls?.text)!.component.text;
  }), ['4', '19', '8']);
});

test('the martial package explicitly maps gameplay bindings and leaves receiving defaults and story intact', () => {
  const sample = generalizationSampleDocuments().find(document => document.metadata.id === 'studio.martial-growth')!, source = sample.source;
  const original = createProject('接收方的武侠作品'), bindings: Record<string, string> = {};
  for (const binding of source.manifest.bindings) {
    const author = sample.author.variables.find(variable => variable.id === binding.id)!;
    assert.ok(author);
    const id = `recipient_${binding.id}`; bindings[binding.id] = id;
    original.variables.push({ ...author, id, initial: author.id === martialGrowthIds.courage ? 41 : author.initial });
  }
  assert.ok(source.manifest.bindings.some(binding => binding.id === martialGrowthIds.day && binding.access === 'readWrite'));
  assert.equal(planExtension(original, { kind: 'install', packageId: source.manifest.id }, source).canApply, false);
  const before = structuredClone(story(original));
  let installed = expectCandidate(planExtension(original, { kind: 'install', packageId: source.manifest.id, bindings }, source));
  installed = adopt(installed, source, 'say');
  assert.deepEqual(story(installed), before);
  assert.deepEqual(errors(installed), []);
  const graphId = installed.extensions!.installed.find(item => item.id === source.manifest.id)!.idMap[martialGrowthIds.advance];
  const context = previewActionContext(installed);
  expandPreviewActions(installed, [{ kind: 'blueprint', blueprintId: graphId, inputs: { courage_gain: 2, skill_gain: 0 } }], context);
  assert.equal(context.incomplete, false);
  assert.equal(context.variables[bindings[martialGrowthIds.courage]], 43);
  assert.equal(context.variables[bindings[martialGrowthIds.day]], 2);
  const visible = previewUiLogic(installed, uiPageComponents(installed, 'ui:say'), 'ui:say', context.variables, [], { host: 'story' });
  assert.equal(visible.incomplete, false);
  for (const [key, text] of [[martialGrowthIds.day, '2'], [martialGrowthIds.courage, '43'], [martialGrowthIds.skill, '2']] as const) {
    assert.equal(visible.components.find(row => row.component.kind === 'text' && row.component.propertyControls?.text?.parameterId === bindings[key])!.component.text, text);
  }
  assert.deepEqual(martialGrowthSelection.prefabs, [martialGrowthIds.card]);
});
