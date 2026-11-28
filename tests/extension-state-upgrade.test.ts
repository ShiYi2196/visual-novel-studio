import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { extensionResourceModified, planExtension } from '../src/core/extensions';
import { unknownPackageContent } from '../src/core/extension-state';
import { visiblePage } from '../src/core/extension-pages';
import { uiPageControllerProjection } from '../src/core/ui-logic';
import { projectSchema, type Project } from '../src/core/model';
import { projectGraphs } from '../src/core/project-resources';
import { projectIdentities, projectShape, referenceContext, referenceScopes, undescribedIdentities, type ReferenceKind } from '../src/core/project-references';
import { validateProject } from '../src/core/validate';
import { parseProject } from '../src/desktop/project-store';
import { adopt, bundledSource, expectCandidate, install, restore } from './helpers/extension-packages';

// Project files as the first extension format saved them, captured before that code was replaced.
const names = ['installed', 'adopted', 'adopted-modified', 'scheme', 'bound-updated', 'detached'] as const;
const stored = (name: typeof names[number]) => JSON.parse(readFileSync(new URL(`./fixtures/extension-state-v1/${name}.json`, import.meta.url), 'utf8'));
const open = (name: typeof names[number]) => parseProject(stored(name)).project;
const record = (project: Project, id: string) => project.extensions!.installed.find(item => item.id === id)!;
const resource = (project: Project, id: string, resourceId: string) => record(project, id).resources.find(item => item.id === resourceId)!;
const errors = (project: Project) => validateProject(project).filter(issue => issue.severity === 'error').map(issue => issue.message);
const wayfarer = 'studio.wayfarer';

for (const name of names) {
  test(`a work saved with first-format extension records opens unchanged: ${name}`, () => {
    const raw = stored(name);
    assert.equal(raw.extensions.formatVersion, 1);
    const { project, migrated } = parseProject(raw);
    assert.equal(migrated, true, 'the original file is kept as a recovery copy');
    assert.equal(project.extensions!.formatVersion, 2);
    // Only the records change. Everything the author made is as it was.
    const { extensions: _before, ...authoredBefore } = raw, { extensions: _after, ...authoredAfter } = project;
    assert.deepEqual(authoredAfter, parseProject(authoredBefore).project);
    assert.deepEqual(errors(project), []);
    // Saving and opening again changes nothing further.
    const again = parseProject(JSON.parse(JSON.stringify(project)));
    assert.equal(again.migrated, false);
    assert.deepEqual(again.project, project);
    assert.equal(projectSchema.safeParse(project).success, true);
    for (const item of project.extensions!.installed) {
      assert.equal(item.manifest.project, unknownPackageContent);
      assert.deepEqual(item.manifest.files, []);
      assert.ok(item.resources.every(entry => entry.name));
    }
    // The records hold copies of work content, and every identity in them is accounted for.
    const identities = projectIdentities(project);
    const known = new Set((Object.keys(referenceScopes) as ReferenceKind[]).filter(kind => referenceScopes[kind] === 'project' || kind === 'graphNode').flatMap(kind => [...identities.get(kind) ?? []]));
    const plain = ['name', 'path', 'text', 'kind', 'type', 'action', 'license', 'description', 'author'];
    assert.deepEqual(undescribedIdentities(project.extensions, projectShape.t === 'object' ? projectShape.fields.extensions : projectShape, known, referenceContext(identities))
      .filter(gap => !plain.includes(String(gap.path.at(-1)))).map(gap => `${gap.path.join('.')} = ${gap.id}`), []);
  });
}

test('pages added by the first format can be adopted, and the work updates to the current package in place', () => {
  let project = open('installed');
  assert.deepEqual(record(project, wayfarer).resources.map(item => [item.kind, item.id, item.name]), [['page', 'dialogue', '行旅对话'], ['page', 'choices', '行旅选项']]);
  assert.deepEqual(record(project, wayfarer).manifest.provides, [{ kind: 'page', id: 'dialogue', name: '行旅对话', slot: 'say' }, { kind: 'page', id: 'choices', name: '行旅选项', slot: 'choice' }]);
  const check = resource(project, 'studio.attribute-check', 'check');
  assert.equal(check.kind, 'blueprint');
  const ids = { ...record(project, wayfarer).idMap }, graphId = check.projectId;

  const adopted = adopt(project, wayfarer, 'dialogue');
  assert.deepEqual(visiblePage(adopted, 'base', 'say').components.map(component => component.name), ['对话底板', '侧边金线', '说话人', '对白正文']);
  assert.deepEqual(adopted.ui.pages!.say, { layout: 'custom' });

  const plan = install(project, bundledSource(wayfarer));
  project = expectCandidate(plan);
  assert.match(plan.impacts[0], /更新 v1\.0\.0 → v2\.0\.1/);
  assert.equal(record(project, wayfarer).version, '2.0.1');
  assert.notEqual(record(project, wayfarer).manifest.project, unknownPackageContent);
  // The same controls keep the identities they had, so anything the author pointed at them still does.
  for (const [key, id] of Object.entries(ids)) assert.equal(record(project, wayfarer).idMap[key], id, key);
  const upgraded = adopt(project, wayfarer, 'dialogue');
  for (const prior of visiblePage(adopted, 'base', 'say').components) {
    const member = uiPageControllerProjection(upgraded, 'ui:say').components.find(component => component.id === prior.id)!;
    assert.ok(member.objectId && member.kind === prior.kind);
    assert.equal(member.binding, prior.binding);
    const owner = upgraded.ui.components.find(component => component.id === member.objectId)!;
    assert.deepEqual([owner.x, owner.y, owner.width, owner.height], [prior.x, prior.y, prior.width, prior.height]);
  }

  project = expectCandidate(install(project, bundledSource('studio.attribute-check')));
  assert.equal(resource(project, 'studio.attribute-check', 'check').projectId, graphId, 'calls to the blueprint stay bound');
  assert.equal(projectGraphs(project).find(graph => graph.id === graphId)!.name, '属性检定');
  assert.deepEqual(errors(project), []);
});

test('pages adopted under the first format restore to what was there before, and update without changing identity', () => {
  const project = open('adopted');
  assert.equal(extensionResourceModified(project, wayfarer, 'dialogue'), false);
  assert.equal(extensionResourceModified(project, wayfarer, 'choices'), false);
  const live = project.ui.components.map(component => component.id);

  const restored = restore(restore(project, wayfarer, 'dialogue'), wayfarer, 'choices');
  assert.deepEqual(restored.ui.components.map(component => component.id), ['own_dialogue']);
  assert.equal(restored.ui.pages, undefined);
  assert.equal(restored.extensions!.adoptions.length, 0);

  const updated = expectCandidate(install(project, bundledSource(wayfarer)));
  assert.deepEqual(updated.ui.components.filter(component => live.includes(component.id)).map(component => component.id).sort(), [...live].sort());
  assert.ok(updated.ui.components.some(component => component.objectRoot));
  assert.equal(extensionResourceModified(updated, wayfarer, 'dialogue'), false);
  assert.equal(resource(updated, wayfarer, 'dialogue').baselineVersion, '2.0.1');
  assert.deepEqual(restore(restore(updated, wayfarer, 'dialogue'), wayfarer, 'choices').ui, restored.ui);
});

test('edits made under the first format are still the author\'s after opening and after updating', () => {
  const project = open('adopted-modified');
  assert.equal(extensionResourceModified(project, wayfarer, 'dialogue'), true);
  const choices = resource(project, wayfarer, 'choices');
  assert.equal(choices.kind === 'page' && choices.local?.components.find(component => component.kind === 'choiceList')?.list?.itemHeight, 64);
  assert.equal(choices.kind === 'page' && choices.local?.settings.layout, 'custom');
  assert.equal(adopt(project, wayfarer, 'choices').ui.components.find(component => component.kind === 'choiceList')?.list?.itemHeight, 64);

  const plan = install(project, bundledSource(wayfarer)), updated = expectCandidate(plan);
  assert.match(plan.impacts.join('\n'), /保留本地修改：行旅对话（基准 v1\.0\.0）/);
  assert.equal(resource(updated, wayfarer, 'dialogue').baselineVersion, '1.0.0');
  assert.deepEqual(updated.ui.components.find(component => component.name === '说话人')?.style, { fontSize: 30, textColor: '#ffffff' });
  // The author can still take the package's version when they choose to.
  const replaced = expectCandidate(install(updated, bundledSource(wayfarer), { useIncoming: ['dialogue'] }));
  const speaker = uiPageControllerProjection(replaced, 'ui:say').components.find(component => component.binding === 'speaker');
  assert.deepEqual(speaker?.style, { fontSize: 24, textColor: '#F2C888' });
});

test('a page adopted inside a derived scheme under the first format restores inside that scheme', () => {
  const project = open('scheme');
  const adoption = project.extensions!.adoptions[0];
  assert.equal(adoption.schemeId, 'night_scheme');
  assert.deepEqual(adoption.previous.effective?.components.map(component => component.id), ['own_dialogue']);
  assert.deepEqual(visiblePage(project, 'base', 'say').components.map(component => component.id), ['own_dialogue']);
  const restored = restore(project, wayfarer, 'dialogue');
  assert.deepEqual(visiblePage(restored, 'night_scheme', 'say').components.map(component => component.id), ['own_dialogue']);
  assert.deepEqual(restored.ui.instances, [{ id: 'night_scheme', name: '夜间方案', components: [] }]);
});

test('bindings, kept baselines, images and credits written by the first format keep their meaning', () => {
  const project = open('bound-updated');
  const kit = record(project, 'fixture.kit');
  assert.equal(kit.version, '2.0.0');
  assert.deepEqual(kit.bindings, { courage: 'courage_value' });
  assert.deepEqual(kit.manifest.bindings, [{ id: 'courage', name: '胆识', type: 'number', access: 'read' }]);
  const talk = resource(project, 'fixture.kit', 'talk'), frame = resource(project, 'fixture.kit', 'frame');
  assert.equal(talk.baselineVersion, '1.0.0');
  assert.deepEqual(talk.attribution, { name: '样例套件', author: '测试作者', license: '仅供测试' });
  assert.equal(frame.kind, 'asset');
  assert.equal(frame.kind === 'asset' && frame.baseline.path, `vns-extension-media/${'ab'.repeat(32)}.png`);
  assert.equal(extensionResourceModified(project, 'fixture.kit', 'talk'), true);
  assert.match(planExtension(project, { kind: 'remove', packageId: 'studio.attribute-check' }).problems.join(), /依赖此扩展/);

  const detached = expectCandidate(planExtension(project, { kind: 'detach', packageId: 'fixture.kit' }));
  assert.equal(detached.ui.components.find(component => component.name === '页脚')?.text, '作者改过的页脚');
  assert.equal(detached.assets.length, project.assets.length);
  assert.deepEqual(detached.extensions!.credits!.map(credit => [credit.id, credit.version]).sort(), [['fixture.kit', '1.0.0'], ['fixture.kit', '2.0.0']]);

  const alreadyDetached = open('detached');
  assert.deepEqual(alreadyDetached.extensions!.credits!.map(credit => [credit.id, credit.version]).sort(), [['fixture.kit', '1.0.0'], ['fixture.kit', '2.0.0']]);
  assert.deepEqual(alreadyDetached.extensions!.installed.map(item => item.id), ['studio.attribute-check']);
});

test('records newer than this editor are refused rather than guessed at', () => {
  const raw = stored('installed');
  assert.throws(() => parseProject({ ...raw, extensions: { ...raw.extensions, formatVersion: 3 } }), /不支持此项目扩展记录的版本/);
});
