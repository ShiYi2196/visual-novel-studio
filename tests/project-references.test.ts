import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { z } from 'zod';
import { createProject, projectSchema, type Project } from '../src/core/model';
import { parseProject } from '../src/desktop/project-store';
import {
  by, collectReferences, define, json, list, maybe, object, pageAddress, projectIdentities, projectReferences, projectShape, record,
  referenceContext, referenceKindNames, referenceScopes, rewriteReferences, undescribedIdentities, use, type ReferenceKind, type ReferenceShape,
} from '../src/core/project-references';

type Json = Record<string, any>;
const identityPattern = '^[a-z][a-z0-9_]{0,63}$';
const leafShapes = new Set(['id', 'maybe', 'page', 'none']);
const resolve = (shape?: ReferenceShape): ReferenceShape | undefined => {
  while (shape && (shape.t === 'lazy' || shape.t === 'custom')) shape = shape.t === 'lazy' ? shape.shape() : shape.shape;
  return shape;
};
type ObjectShape = Extract<ReferenceShape, { t: 'object' }>;

/**
 * Walks the schema and the shapes side by side. `missing` lists identity fields
 * the schema declares and no shape accounts for; `stale` lists shape fields the
 * schema no longer has.
 */
function compareWithSchema(schema: z.ZodType, shape: ReferenceShape) {
  const root = z.toJSONSchema(schema, { unrepresentable: 'any', io: 'input', cycles: 'ref', reused: 'inline' }) as Json;
  const definitions: Json = root.$defs ?? {};
  const missing = new Set<string>(), visited = new Set<string>();
  const reached = new Map<ObjectShape, { paths: Set<string>; names: Set<string>; open: boolean }>();
  const shapeIds = new Map<object, number>();
  const shapeId = (value: object | undefined) => value ? shapeIds.get(value) ?? (shapeIds.set(value, shapeIds.size), shapeIds.size - 1) : -1;

  const objectShapes = (candidate: ReferenceShape | undefined, node: Json): ObjectShape[] => {
    const resolved = resolve(candidate);
    if (!resolved) return [];
    if (resolved.t === 'object') return [resolved];
    if (resolved.t !== 'by') return [];
    const discriminator = node.properties?.[resolved.field];
    const values: string[] = discriminator?.const !== undefined ? [String(discriminator.const)] : discriminator?.enum?.map(String) ?? Object.keys(resolved.cases);
    return [...objectShapes(resolved.rest, node), ...values.flatMap(value => objectShapes(resolved.cases[value], node))];
  };

  function visit(node: Json, candidate: ReferenceShape | undefined, path: string) {
    if (!node || typeof node !== 'object') return;
    const resolved = resolve(candidate);
    if (node.$ref) {
      const name = String(node.$ref).replace('#/$defs/', '');
      const key = `${name}|${shapeId(resolved)}`;
      if (visited.has(key)) return;
      visited.add(key);
      visit(definitions[name], resolved, path);
      return;
    }
    for (const group of ['anyOf', 'oneOf', 'allOf']) for (const alternative of node[group] ?? []) visit(alternative, resolved, path);
    if (node.pattern === identityPattern) {
      if (!resolved || !leafShapes.has(resolved.t)) missing.add(path);
      return;
    }
    const open = !!node.additionalProperties && typeof node.additionalProperties === 'object';
    if (node.properties || open) {
      const shapes = objectShapes(resolved, node);
      for (const item of shapes) {
        const entry = reached.get(item) ?? { paths: new Set<string>(), names: new Set<string>(), open: false };
        entry.paths.add(path); entry.open ||= open;
        for (const name of Object.keys(node.properties ?? {})) entry.names.add(name);
        reached.set(item, entry);
      }
      for (const [name, child] of Object.entries<Json>(node.properties ?? {})) visit(child, shapes.map(item => item.fields[name]).find(Boolean), `${path}.${name}`);
    }
    if (node.items) visit(node.items, resolved?.t === 'list' ? resolved.item : undefined, `${path}[]`);
    for (const [index, item] of (node.prefixItems ?? []).entries()) visit(item, undefined, `${path}[${index}]`);
    if (open) visit(node.additionalProperties, resolved?.t === 'record' ? resolved.value : undefined, `${path}{}`);
    if (node.propertyNames?.pattern === identityPattern && !(resolved?.t === 'record' && resolved.key)) missing.add(`${path}{key}`);
  }
  visit(root, shape, '$');

  const stale: string[] = [];
  for (const [item, entry] of reached) {
    if (entry.open) continue;
    for (const name of Object.keys(item.fields)) if (!entry.names.has(name)) stale.push(`${[...entry.paths][0]}.${name}`);
  }
  // A shape nothing in the schema leads to describes a field that no longer exists.
  const seen = new Set<ReferenceShape>();
  const unreached: string[] = [];
  (function scan(candidate: ReferenceShape | undefined, path: string) {
    const resolved = resolve(candidate);
    if (!resolved || seen.has(resolved)) return;
    seen.add(resolved);
    if (resolved.t === 'object') {
      if (!reached.has(resolved)) unreached.push(path);
      for (const [name, field] of Object.entries(resolved.fields)) scan(field, `${path}.${name}`);
    } else if (resolved.t === 'list') scan(resolved.item, `${path}[]`);
    else if (resolved.t === 'record') scan(resolved.value, `${path}{}`);
    else if (resolved.t === 'by') { scan(resolved.rest, path); for (const [name, item] of Object.entries(resolved.cases)) scan(item, `${path}<${name}>`); }
  })(shape, '$');
  return { missing: [...missing].sort(), stale: stale.sort(), unreached: unreached.sort() };
}

/**
 * Stored text equal to an identity the project declares that the walk did not
 * report. Identities unique across a work are the ones a missed reference would
 * break; names local to one resource repeat too freely to be told from text.
 */
function unreportedIdentities(project: Project, ignore: (path: readonly (string | number)[]) => boolean) {
  const identities = projectIdentities(project);
  const kinds = (Object.keys(referenceScopes) as ReferenceKind[]).filter(kind => referenceScopes[kind] === 'project' || kind === 'graphNode');
  const known = new Set(kinds.flatMap(kind => [...identities.get(kind) ?? []]));
  return undescribedIdentities(project, projectShape, known, referenceContext(identities, project.variables, project)).filter(gap => !ignore(gap.path))
    .map(gap => `${gap.path.join('.')}${gap.key ? ' {key}' : ''} = ${gap.id}`);
}

const fixture = (file: string): Project => parseProject(JSON.parse(readFileSync(new URL(file, import.meta.url), 'utf8'))).project;
const fixtures = {
  '哀鸿模板': '../resources/templates/aihong/project.vns.json',
  '示例工程': '../resources/example/project.vns.json',
  'v0.8.0 示例': './fixtures/releases/v0.8.0/example.project.vns.json',
};

test('every identity field of the project schema has a reference shape', () => {
  const result = compareWithSchema(projectSchema, projectShape);
  assert.deepEqual(result.missing, [], '模型里有编号字段没有登记到引用形状');
  assert.deepEqual(result.stale, [], '引用形状登记了模型里已不存在的字段');
  assert.deepEqual(result.unreached, [], '引用形状里有模型到达不了的部分');
});

test('every reference kind has a name and a scope', () => {
  assert.deepEqual(Object.keys(referenceScopes).sort(), Object.keys(referenceKindNames).sort());
});

test('stored and live page interfaces keep public pin IDs; typed defaults in every copy follow renamed objects', () => {
  const pageInterface = { version: 1, inputs: [{ id: 'art', dataType: 'asset', defaultValue: 'cover' }], outputs: [{ id: 'chosen', dataType: 'component', defaultValue: 'slot' }, { id: 'label', dataType: 'string', defaultValue: 'cover' }] };
  const page = { pageInterface };
  const sample = { ui: { pageInterfaces: { 'ui:save': pageInterface } }, extensions: { installed: [{ resources: [{ kind: 'page', baseline: page, local: page }] }], adoptions: [{ previous: { effective: page } }] } };
  const found = collectReferences(sample, projectShape);
  for (const [kind, id] of [['asset', 'cover'], ['component', 'slot'], ['pageInput', 'art'], ['pageOutput', 'chosen']]) assert.equal(found.filter(item => item.kind === kind && item.id === id).length, 4, `${kind}:${id}`);
  const renamed = rewriteReferences(JSON.parse(JSON.stringify(sample)) as typeof sample, projectShape, item => item.kind === 'asset' ? 'new_art' : item.kind === 'component' ? 'new_slot' : undefined);
  for (const definition of [renamed.ui.pageInterfaces['ui:save'], renamed.extensions.installed[0].resources[0].baseline.pageInterface, renamed.extensions.installed[0].resources[0].local.pageInterface, renamed.extensions.adoptions[0].previous.effective.pageInterface]) {
    assert.deepEqual(definition.inputs.map(item => [item.id, item.defaultValue]), [['art', 'new_art']]);
    assert.deepEqual(definition.outputs.map(item => [item.id, item.defaultValue]), [['chosen', 'new_slot'], ['label', 'cover']]);
  }
});

test('theme media identities are remapped in the work and all three copies, never in the package’s public ID or caption', () => {
  const resource = { kind: 'theme', id: 'song', projectId: 'theme_ref', name: 'song', slot: 'continueIndicator', baseline: { assetId: 'song', value: 32 }, local: { assetId: 'local_song' }, previous: { assetId: 'own_song', value: 24 } };
  const sample = { variables: [], ui: { continueIndicatorId: 'local_song' }, extensions: { installed: [{ manifest: { provides: [{ kind: 'theme', id: 'song', slot: 'continueIndicator' }] }, resources: [resource] }] } };
  const found = projectReferences(sample).filter(item => item.kind === 'asset' && item.role === 'use');
  assert.deepEqual(found.map(item => [item.path.slice(-2).join('.'), item.id]).sort(), [['baseline.assetId', 'song'], ['local.assetId', 'local_song'], ['previous.assetId', 'own_song'], ['ui.continueIndicatorId', 'local_song']]);
  const rewritten = rewriteReferences(sample, projectShape, item => item.kind === 'asset' ? 'new_' + item.id : undefined);
  assert.deepEqual(rewritten.extensions.installed[0].resources[0], { ...resource, baseline: { assetId: 'new_song', value: 32 }, local: { assetId: 'new_local_song' }, previous: { assetId: 'new_own_song', value: 24 } });
  assert.equal(rewritten.extensions.installed[0].manifest.provides[0].id, 'song');
  assert.equal(rewritten.ui.continueIndicatorId, 'new_local_song');
});

test('flow preset identities and dependencies remap in live content, managed baselines and credits, while public package IDs stay stable', () => {
  const style = { id: 'paper', name: 'paper', skin: { idle: 'frame' }, style: { fontAssetId: 'font', captionParts: [{ fontAssetId: 'small_font' }] } };
  const sample = { variables: [], assets: [{ id: 'frame' }, { id: 'font' }, { id: 'small_font' }], chapters: [{ flowchart: { styleId: 'paper' } }], ui: { flowStyles: [style] },
    extensions: { installed: [{ idMap: { source_style: 'paper' }, manifest: { provides: [{ kind: 'flowStyle', id: 'source_style' }] }, resources: [{ kind: 'flowStyle', id: 'source_style', projectId: 'paper', baseline: structuredClone(style) }] }], credits: [{ resourceIds: ['paper'] }] } };
  const rewritten = rewriteReferences(sample, projectShape, found => found.kind === 'asset' || found.kind === 'flowStyle' ? 'new_' + found.id : undefined, referenceContext(projectIdentities(sample), []));
  const installed = rewritten.extensions.installed[0], baseline = installed.resources[0].baseline;
  assert.equal(installed.idMap.source_style, 'new_paper'); assert.equal(installed.resources[0].projectId, 'new_paper');
  assert.equal(installed.manifest.provides[0].id, 'source_style'); assert.equal(installed.resources[0].id, 'source_style');
  assert.deepEqual(rewritten.extensions.credits[0].resourceIds, ['new_paper']); assert.equal(rewritten.chapters[0].flowchart.styleId, 'new_paper');
  assert.deepEqual(baseline, rewritten.ui.flowStyles[0]); assert.equal(baseline.id, 'new_paper'); assert.equal(baseline.name, 'paper');
  assert.equal(baseline.skin.idle, 'new_frame'); assert.equal(baseline.style.fontAssetId, 'new_font'); assert.equal(baseline.style.captionParts[0].fontAssetId, 'new_small_font');
});

test('page credits follow renamed schemes while base addresses, slots and origin package IDs keep their meaning', () => {
  const origin = { id: 'night', name: '夜间来源', version: '1.0.0', author: '作者', license: '保留署名' };
  const sample = { variables: [], assets: [{ id: 'cover' }], ui: { instances: [{ id: 'base' }, { id: 'night' }, { id: 'say' }, { id: 'dialogueHeight' }] },
    extensions: { installed: [{ resources: [{ kind: 'page', projectId: 'page_record', sources: [origin] }] }],
      credits: [{ ...origin, resourceIds: ['cover'], pages: [{ schemeId: 'base', slot: 'say' }, { schemeId: 'night', slot: 'say' }], themes: ['dialogueHeight'] }] } };
  const context = referenceContext(projectIdentities(sample), []);
  const found = collectReferences(sample, projectShape, context).filter(item => item.path[0] === 'extensions');
  assert.deepEqual(found.map(item => [item.kind, item.id, item.path.join('.')]), [
    ['asset', 'cover', 'extensions.credits.0.resourceIds.0'], ['uiScheme', 'night', 'extensions.credits.0.pages.1.schemeId'],
  ]);
  const rewritten = rewriteReferences(sample, projectShape, item => 'new_' + item.id, context);
  assert.deepEqual(rewritten.extensions.credits[0], { ...origin, resourceIds: ['new_cover'],
    pages: [{ schemeId: 'base', slot: 'say' }, { schemeId: 'new_night', slot: 'say' }], themes: ['dialogueHeight'] });
  assert.deepEqual(rewritten.extensions.installed[0].resources[0].sources, [origin]);
  assert.equal(rewritten.extensions.installed[0].resources[0].projectId, 'page_record');
  const restored = rewriteReferences(rewritten, projectShape, item => item.id.startsWith('new_') ? item.id.slice(4) : undefined,
    referenceContext(projectIdentities(rewritten), []));
  assert.deepEqual(restored, sample);
});

for (const [name, file] of Object.entries(fixtures)) {
  test(`the walk reports every identity stored in ${name}`, () => {
    const project = fixture(file);
    // Display text, file paths and fixed vocabularies may happen to repeat an identity.
    const plain = ['name', 'path', 'sourcePath', 'text', 'callName', 'kind', 'type', 'action', 'title', 'subtitle', 'prompt', 'content', 'description'];
    const gaps = unreportedIdentities(project, path => plain.includes(String(path.at(-1))) || path.length === 4 && path[0] === 'ui' && path[1] === 'customPages' && path[3] === 'opening');
    assert.deepEqual(gaps, []);
  });

  test(`renaming every identity in ${name} keeps the project valid and can be undone`, () => {
    const project = fixture(file), context = referenceContext(projectIdentities(project), project.variables, project);
    const renamable = (kind: ReferenceKind) => referenceScopes[kind] === 'project' || referenceScopes[kind] === 'owner';
    const renamed = rewriteReferences(project, projectShape, found => renamable(found.kind) ? `z${found.id}`.slice(0, 64) : undefined, context);
    const parsed = projectSchema.safeParse(renamed);
    assert.equal(parsed.success, true, parsed.success ? '' : JSON.stringify(parsed.error.issues.slice(0, 3)));
    assert.notDeepEqual(renamed, project);
    const before = projectReferences(project), after = projectReferences(renamed);
    assert.equal(after.length, before.length);
    assert.deepEqual(after.map(found => [found.kind, found.role]), before.map(found => [found.kind, found.role]));
    // No identity of the old project survives where the walk can rename it.
    const long = (id: string) => id.length >= 64;
    assert.deepEqual(after.filter(found => renamable(found.kind) && !found.id.startsWith('z') && !long(found.id)).map(found => found.path.join('.')), []);
    const restored = rewriteReferences(renamed, projectShape, found => renamable(found.kind) && found.id.startsWith('z') ? found.id.slice(1) : undefined, referenceContext(projectIdentities(renamed), renamed.variables, renamed));
    if (!before.some(found => long(found.id))) assert.deepEqual(restored, project);
  });
}

test('退役标题音频配置明确拒绝，资源遍历不隐式迁移旧工程', () => {
  assert.throws(() => fixture('./fixtures/releases/v0.8.0/aihong.project.vns.json'), /menuMusicId.*已退役/);
});

test('identities inside encoded settings, record keys and page addresses are read and rewritten', () => {
  const shape = object({
    settings: json(object({ assetId: use('asset'), nested: list(object({ id: define('graphNode') })) })),
    byAsset: record(use('asset'), object({ variableId: use('variable') })),
    page: pageAddress, custom: pageAddress,
    step: by('kind', { video: object({ assetId: use('asset') }), page: object({ pageId: pageAddress }) }, object({ id: define('gameFlowStep') })),
    passed: maybe('asset', 'character'),
  });
  const value = {
    settings: JSON.stringify({ assetId: 'bg', nested: [{ id: 'n1' }], note: 'bg' }),
    byAsset: { bg: { variableId: 'score' }, other: { variableId: 'score' } },
    page: 'ui:say', custom: 'shop', step: { kind: 'video', id: 'intro', assetId: 'bg', pageId: 'shop' }, passed: 'hero', untouched: 'bg',
  };
  const context = referenceContext(new Map<ReferenceKind, Set<string>>([['character', new Set(['hero'])]]));
  const found = collectReferences(value, shape, context);
  assert.deepEqual(found.map(item => `${item.role} ${item.kind} ${item.id}${item.key ? ' key' : ''}`), [
    'use asset bg', 'define graphNode n1', 'use asset bg key', 'use variable score', 'use asset other key', 'use variable score',
    'use builtinPage say', 'use customPage shop', 'define gameFlowStep intro', 'use asset bg', 'use character hero',
  ]);
  const renamed = rewriteReferences(value, shape, item => item.kind === 'asset' && item.id === 'bg' ? 'backdrop' : item.kind === 'customPage' ? 'store' : undefined, context);
  assert.deepEqual(JSON.parse(renamed.settings), { assetId: 'backdrop', nested: [{ id: 'n1' }], note: 'bg' });
  assert.deepEqual(Object.keys(renamed.byAsset), ['backdrop', 'other']);
  assert.equal(renamed.page, 'ui:say');
  assert.equal(renamed.custom, 'store');
  assert.equal(renamed.step.assetId, 'backdrop');
  assert.equal(renamed.step.pageId, 'shop', 'a field of another case is left alone');
  assert.equal(renamed.untouched, 'bg');
  assert.equal(value.step.assetId, 'bg', 'the original is not modified');
});

test('a new project declares its own identities and nothing dangles', () => {
  const project = createProject();
  const identities = projectIdentities(project);
  assert.deepEqual([...identities.get('project') ?? []], [project.id]);
  for (const found of projectReferences(project)) {
    if (found.role === 'use' && referenceScopes[found.kind] === 'project') assert.ok(identities.get(found.kind)?.has(found.id), `${found.path.join('.')} 指向不存在的 ${found.kind}`);
  }
});
