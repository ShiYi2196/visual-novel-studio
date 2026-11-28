import test from 'node:test';
import assert from 'node:assert/strict';
import { createProject, projectSchema } from '../src/core/model';
import { applyUiDraft, mergeUiDraft, prepareUiDraftSave, uiDraftChanged } from '../src/core/ui-draft';
import { mutateProject } from '../src/core/project-mutation';
import { insertUiTemplate, setUiSharedTemplateFontSize } from '../src/core/ui-component-templates';
import { exportSettings } from '../src/core/export-settings';
import { iconScaleFormat, requireProjectFormat } from '../src/core/project-format';
import { projectDraftSchema, projectRecoveryOptionsSchema } from '../src/core/project-draft-schema';
import { createUiPrefab } from '../src/core/ui-prefab';
import type { UiController } from '../src/core/ui-controller-schema';

function controllerDraftFixture(controller: UiController) {
  const base = createProject();
  base.ui.components = [{ id: 'controller_owner', page: 'main', kind: 'panel', objectRoot: true, text: '', x: 0, y: 0, width: .2, height: .1, controller, editor: { locked: true } }];
  const from = (project: typeof base) => project.ui.components[0];
  return { base, from, value: structuredClone(base), current: structuredClone(base) };
}

test('controller activity and wiring merge independently in either direction without materializing default enabled', () => {
  const slot = { kind: 'action', action: 'start' } as const;
  for (const initial of [undefined, false, true]) {
    const { base, value, current, from } = controllerDraftFixture({ version: 1, routes: [], openSlots: [slot], ...(initial === undefined ? {} : { enabled: initial }) });
    if (initial === false) delete from(value).controller!.enabled; else from(value).controller!.enabled = false;
    from(current).controller!.routes.push({ ...slot, targetId: 'start_button' }); delete from(current).controller!.openSlots;
    const saved = structuredClone([base, current, value]);
    for (const [live, author] of [[current, value], [value, current]]) {
      const merged = mergeUiDraft(live, { base, value: author });
      assert.deepEqual(merged.conflicts, []);
      assert.deepEqual(from(merged.project).controller, { version: 1, routes: from(current).controller!.routes, ...(initial === false ? {} : { enabled: false }) });
    }
    assert.deepEqual([base, current, value], saved);
  }
});

test('choosing a disputed wiring list never reverts an independently merged activity change', () => {
  const { base, value, current, from } = controllerDraftFixture({ version: 1, routes: [], openSlots: [{ kind: 'action', action: 'start' }] });
  from(value).controller!.openSlots!.push({ kind: 'action', action: 'load' });
  from(current).controller!.openSlots!.push({ kind: 'action', action: 'quit' });
  const draft = { base, value }, key = mergeUiDraft(current, draft).conflicts[0].key;
  from(value).controller!.enabled = false;
  const merged = mergeUiDraft(current, draft);
  assert.equal(merged.conflicts.length, 1); assert.equal(merged.conflicts[0].key, key);
  assert.deepEqual(merged.conflicts[0].controllerEnabled, { base: true, current: true, value: false, merged: false });
  assert.deepEqual(from(merged.project).controller, { ...from(current).controller, enabled: false });
  for (const choice of ['draft', 'current'] as const) {
    const chosen = mergeUiDraft(current, draft, { [key]: choice });
    assert.deepEqual(chosen.conflicts, []);
    assert.deepEqual(from(chosen.project).controller, { ...from(choice === 'draft' ? value : current).controller, enabled: false });
  }
});

test('omitted and explicitly enabled agree, without overriding a real stop or blocking a removal', () => {
  const { base, current, value, from } = controllerDraftFixture({ version: 1, routes: [] });
  from(value).controller!.enabled = true;
  from(current).controller!.enabled = false;
  for (const [live, author] of [[current, value], [value, current]]) {
    const result = mergeUiDraft(live, { base, value: author });
    assert.deepEqual(result.conflicts, []); assert.equal(from(result.project).controller!.enabled, false);
  }
  delete from(current).controller;
  const removal = mergeUiDraft(current, { base, value });
  assert.deepEqual(removal.conflicts, []); assert.equal(from(removal.project).controller, undefined);
  from(value).controller!.enabled = false;
  assert.equal(mergeUiDraft(current, { base, value }).conflicts[0].path.at(-1), 'controller');
});

test('linked routes and open slots are one controller choice, retaining the routes conflict path and route value shape', () => {
  const source = { kind: 'action', action: 'start' } as const;
  const { base, value, current, from } = controllerDraftFixture({ version: 1, routes: [], openSlots: [source] });
  from(current).controller = { version: 1, routes: [{ ...source, targetId: 'start_button' }] };
  from(value).controller!.openSlots!.push({ kind: 'action', action: 'quit' });
  from(value).x = .2; from(current).y = .3;
  const merged = mergeUiDraft(current, { base, value });
  assert.equal(merged.conflicts.length, 1);
  const conflict = merged.conflicts[0];
  assert.deepEqual(conflict.path, ['ui', 'components', 'controller_owner', 'controller', 'routes']);
  assert.deepEqual(conflict.base, []);
  assert.deepEqual(conflict.value, []);
  assert.deepEqual(conflict.current, from(current).controller!.routes);
  assert.deepEqual(conflict.controllerOpenSlots, { base: [source], value: from(value).controller!.openSlots, current: undefined });
  assert.deepEqual(from(merged.project).controller, from(current).controller);
  assert.ok(!Object.hasOwn(from(merged.project).controller!, 'openSlots'));
  for (const choice of ['current', 'draft'] as const) {
    const resolved = mergeUiDraft(current, { base, value }, { [conflict.key]: choice });
    assert.equal(resolved.conflicts.length, 0);
    assert.deepEqual(from(resolved.project).controller, from(choice === 'current' ? current : value).controller);
    assert.equal(from(resolved.project).x, .2);
    assert.equal(from(resolved.project).y, .3);
  }
  from(value).controller!.openSlots!.push({ kind: 'action', action: 'preferences' });
  assert.notEqual(mergeUiDraft(current, { base, value }).conflicts[0].key, conflict.key);
});

test('conflicting open slots and controller removal are protected without false conflicts for identical or unilateral edits', () => {
  const source = { kind: 'action', action: 'start' } as const;
  const { base, value, current, from } = controllerDraftFixture({ version: 1, routes: [] });
  from(value).controller!.openSlots = [source];
  from(current).x = .4;
  const unilateral = mergeUiDraft(current, { base, value });
  assert.equal(unilateral.conflicts.length, 0);
  assert.equal(from(unilateral.project).x, .4);
  assert.deepEqual(from(unilateral.project).controller!.openSlots, [source]);
  from(current).controller!.openSlots = [source];
  assert.equal(mergeUiDraft(current, { base, value }).conflicts.length, 0);
  from(current).controller!.openSlots = [{ kind: 'action', action: 'quit' }];
  const openOnly = mergeUiDraft(current, { base, value });
  assert.equal(openOnly.conflicts.length, 1);
  assert.equal(openOnly.conflicts[0].path.at(-1), 'routes');
  assert.deepEqual(from(openOnly.project).controller, from(current).controller);
  delete from(value).controller;
  const removal = mergeUiDraft(current, { base, value });
  assert.equal(removal.conflicts.length, 1);
  assert.equal(removal.conflicts[0].path.at(-1), 'controller');
  assert.deepEqual(from(removal.project).controller, from(current).controller);
  assert.equal(from(mergeUiDraft(current, { base, value }, { [removal.conflicts[0].key]: 'draft' }).project).controller, undefined);
  const reverse = mergeUiDraft(value, { base, value: current });
  assert.equal(reverse.conflicts.length, 1);
  assert.equal(from(reverse.project).controller, undefined);
  delete from(current).controller;
  assert.equal(mergeUiDraft(current, { base, value }).conflicts.length, 0);
});

test('unlocking a controller owner cannot be combined silently with concurrent controller deletion or rewiring', () => {
  const source = { kind: 'action', action: 'start' } as const;
  for (const change of ['删除', '改线']) {
    const { base, value, current, from } = controllerDraftFixture({ version: 1, routes: [{ ...source, targetId: 'first' }] });
    from(value).editor!.locked = false; from(value).x = .1;
    from(current).y = .2;
    if (change === '删除') delete from(current).controller;
    else from(current).controller!.routes[0].targetId = 'second';
    const merged = mergeUiDraft(current, { base, value });
    assert.equal(merged.conflicts.length, 1, change);
    const conflict = merged.conflicts[0];
    assert.deepEqual(conflict.controllerLock, { base: true, value: false, current: true });
    assert.equal(from(merged.project).editor?.locked, true);
    assert.deepEqual(from(merged.project).controller, from(current).controller);
    const resolved = mergeUiDraft(current, { base, value }, { [conflict.key]: 'draft' });
    assert.equal(resolved.conflicts.length, 0);
    assert.equal(from(resolved.project).editor?.locked, false);
    assert.deepEqual(from(resolved.project).controller, from(value).controller);
    assert.equal(from(resolved.project).x, .1);
    assert.equal(from(resolved.project).y, .2);
    const reversed = mergeUiDraft(value, { base, value: current });
    assert.equal(reversed.conflicts.length, 1);
    assert.equal(from(reversed.project).editor?.locked, false);
  }
  const { base, value, current, from } = controllerDraftFixture({ version: 1, routes: [] });
  delete from(value).editor;
  from(current).y = .2;
  const unilateral = mergeUiDraft(current, { base, value });
  assert.equal(unilateral.conflicts.length, 0);
  assert.equal(from(unilateral.project).editor?.locked, undefined);
  assert.equal(from(unilateral.project).y, .2);
  from(current).editor!.locked = false;
  assert.equal(mergeUiDraft(current, { base, value }).conflicts.length, 0);
});

test('UI draft preserves concurrent imports and unrelated edits, including keyed collections', () => {
  const base = createProject();
  base.ui.components.push({ id: 'test_text', page: 'main', kind: 'text', text: '原文', x: 0, y: 0, width: .2, height: .1 });
  const value = structuredClone(base), current = structuredClone(base);
  value.ui.fontSize = 48;
  value.ui.components[0].text = '草稿标题';
  current.name = '新的工程名称';
  current.assets.push({ id: 'imported', name: '图片', kind: 'image', path: 'assets/image.png' });
  current.ui.components[0].x = .123;
  const draft = { base, value }, merged = applyUiDraft(current, draft);
  assert.equal(merged.ui.fontSize, 48);
  assert.equal(merged.ui.components[0].text, '草稿标题');
  assert.equal(merged.ui.components[0].x, .123);
  assert.equal(merged.name, current.name);
  assert.equal(merged.assets.at(-1)?.id, 'imported');
  assert.notEqual(base.ui.components[0].text, '草稿标题');
  assert.equal(applyUiDraft(current), current);
  assert.equal(uiDraftChanged(draft), true);
  assert.equal(uiDraftChanged({ base, value: structuredClone(base) }), false);
});

test('accepting an already saved UI snapshot preserves changes made while disk I/O was pending', () => {
  const base = createProject();
  const snapshot = mutateProject(base, draft => { draft.ui.fontSize = 44; });
  const current = mutateProject(base, draft => {
    draft.assets.push({ id: 'late_import', name: '保存期间的素材', kind: 'image', path: 'assets/late.png' });
    draft.nodes.find(node => node.kind === 'passage')!.lines[0].text = '保存期间编辑的台词';
  });
  const accepted = applyUiDraft(current, { base, value: snapshot });
  assert.equal(accepted.ui.fontSize, 44);
  assert.equal(accepted.assets, current.assets);
  assert.equal(accepted.nodes, current.nodes);
  assert.notEqual(accepted, snapshot, 'the live project must stay dirty relative to the saved snapshot');
  assert.equal(snapshot.assets.some(asset => asset.id === 'late_import'), false, 'do not pretend late assets reached the earlier save');
});

test('immutable UI drafts reuse their snapshots and untouched concurrent branches', () => {
  const base = createProject();
  const value = mutateProject(base, draft => { draft.ui.fontSize = 44; });
  const draft = { base, value };
  assert.equal(applyUiDraft(base, draft), value);
  const current = mutateProject(base, project => { project.assets.push({ id: 'new', name: 'new', kind: 'image', path: 'assets/new.png' }); });
  const merged = applyUiDraft(current, draft);
  assert.equal(merged.assets, current.assets);
  assert.equal(merged.nodes, base.nodes);
  assert.equal(merged.ui.fontSize, 44);
  assert.equal(uiDraftChanged(draft), true);
  assert.equal(uiDraftChanged({ base, value: base }), false);
  assert.equal(applyUiDraft(current, { base, value: base }), current);
  assert.notEqual(base.ui.fontSize, 44);
});

test('UI draft applies added and deleted controls without deleting concurrent additions', () => {
  const base = createProject();
  base.ui.components.push({ id: 'test_text', page: 'main', kind: 'text', text: '原文', x: 0, y: 0, width: .2, height: .1 });
  const value = structuredClone(base), current = structuredClone(base);
  const deleted = value.ui.components.shift()!;
  value.ui.components.push({ ...deleted, id: 'draft_new' });
  current.ui.components.push({ ...deleted, id: 'concurrent_new' });
  const merged = applyUiDraft(current, { base, value });
  assert.equal(merged.ui.components.some(c => c.id === deleted.id), false);
  assert.equal(merged.ui.components.some(c => c.id === 'draft_new'), true);
  assert.equal(merged.ui.components.some(c => c.id === 'concurrent_new'), true);
});

test('UI draft preserves authored group order and insertion alongside concurrent changes', () => {
  const base = createProject();
  base.ui.components.push({ id: 'gallery', page: 'gallery', kind: 'galleryGrid', text: '', x: 0, y: 0, width: 1, height: 1 });
  base.ui.components[0].list = { galleryGroups: ['a', 'b', 'c'].map(id => ({ id, name: id, assetIds: [] })) };
  const value = structuredClone(base), current = structuredClone(base);
  const [a, b, c] = value.ui.components[0].list!.galleryGroups!;
  value.ui.components[0].list!.galleryGroups = [c, { id: 'added', name: '新增', assetIds: [] }, a, b];
  current.ui.components[0].list!.galleryGroups![0].name = '外部改名';
  current.ui.components[0].list!.galleryGroups!.push({ id: 'external', name: '外部新增', assetIds: [] });
  const merged = applyUiDraft(current, { base, value }).ui.components[0].list!.galleryGroups!;
  assert.deepEqual(merged.map(item => item.id), ['c', 'added', 'a', 'b', 'external']);
  assert.equal(merged[2].name, '外部改名');
  assert.deepEqual(base.ui.components[0].list!.galleryGroups!.map(item => item.id), ['a', 'b', 'c']);
});

test('UI draft property changes preserve concurrent reordering and do not restore externally removed groups', () => {
  const base = createProject();
  base.ui.components.push({ id: 'gallery', page: 'gallery', kind: 'galleryGrid', text: '', x: 0, y: 0, width: 1, height: 1 });
  base.ui.components[0].list = { galleryGroups: ['a', 'b', 'c'].map(id => ({ id, name: id, assetIds: [] })) };
  const value = structuredClone(base), current = structuredClone(base);
  value.ui.components[0].list!.galleryGroups![0].name = '草稿改名';
  current.ui.components[0].list!.galleryGroups!.reverse();
  const merged = applyUiDraft(current, { base, value }).ui.components[0].list!.galleryGroups!;
  assert.deepEqual(merged.map(item => item.id), ['c', 'b', 'a']);
  assert.equal(merged[2].name, '草稿改名');
  value.ui.components[0].list!.galleryGroups!.reverse();
  current.ui.components[0].list!.galleryGroups!.splice(1, 1);
  assert.deepEqual(applyUiDraft(current, { base, value }).ui.components[0].list!.galleryGroups!.map(item => item.id), ['c', 'a']);
});

test('custom player-flow entries merge by unique nodeId and preserve concurrent adds and fields', () => {
  const base = createProject();
  base.ui.components.push({ id: 'flow_map', kind: 'flowchart', page: 'flowchart', text: '', x: 0, y: 0, width: 1, height: 1,
    list: { layout: 'flow', flowContent: { mode: 'custom', custom: { entries: [
      { nodeId: 'node_a', owner: { kind: 'node', id: 'owner_a' }, name: '原名', styleId: 'style_a', action: 'replay' },
    ] } } } });
  const value = structuredClone(base), current = structuredClone(base);
  const draftEntries = value.ui.components.at(-1)!.list!.flowContent!.custom!.entries;
  const externalEntries = current.ui.components.at(-1)!.list!.flowContent!.custom!.entries;
  draftEntries[0].name = '草稿改名';
  draftEntries.push({ nodeId: 'node_draft', name: '草稿新增' });
  externalEntries[0].name = '外部冲突改名';
  externalEntries[0].styleId = 'style_external';
  delete externalEntries[0].action;
  externalEntries.push({ nodeId: 'node_external', name: '外部新增' });
  current.nodes.push({ id: 'node_external', sceneId: current.scenes[0].id, name: '外部剧本节点', kind: 'passage', x: 10, y: 20, lines: [{ id: 'line_external', text: '外部剧本正文', actions: [] }] });
  current.scriptText = { format: 'vns-text-1', content: '#章节：外部剧本同步' };

  const merged = applyUiDraft(current, { base, value });
  const entries = merged.ui.components.at(-1)!.list!.flowContent!.custom!.entries;
  assert.deepEqual(entries.map(entry => entry.nodeId), ['node_a', 'node_draft', 'node_external']);
  assert.equal(entries[0].name, '草稿改名', 'same-field conflicts retain the draft-wins rule');
  assert.equal(entries[0].styleId, 'style_external', 'independent fields from current state survive');
  assert.equal(entries[0].action, undefined, 'concurrent field removal survives when the draft did not edit it');
  assert.ok(merged.nodes.some(node => node.id === 'node_external'), 'a concurrent script parse keeps its new destination');
  assert.equal(merged.scriptText?.content, current.scriptText.content);
});

test('custom player-flow entry deletion wins over a concurrent edit in either direction', () => {
  const base = createProject();
  base.ui.components.push({ id: 'flow_map', kind: 'flowchart', page: 'flowchart', text: '', x: 0, y: 0, width: 1, height: 1,
    list: { layout: 'flow', flowContent: { mode: 'custom', custom: { entries: [
      { nodeId: 'node_draft_delete', name: '待删除' }, { nodeId: 'node_external_delete', name: '外部待删除' },
    ] } } } });
  const value = structuredClone(base), current = structuredClone(base);
  const draftEntries = value.ui.components.at(-1)!.list!.flowContent!.custom!.entries;
  const externalEntries = current.ui.components.at(-1)!.list!.flowContent!.custom!.entries;
  draftEntries.splice(0, 1);
  draftEntries[0].name = '草稿改名';
  externalEntries[0].name = '外部改名';
  externalEntries.splice(1, 1);

  const entries = applyUiDraft(current, { base, value }).ui.components.at(-1)!.list!.flowContent!.custom!.entries;
  assert.deepEqual(entries, [], 'draft deletion and concurrent deletion both remain deleted');
});

test('custom player-flow entries with duplicate nodeIds are not keyed-merged', () => {
  const base = createProject();
  base.ui.components.push({ id: 'flow_map', kind: 'flowchart', page: 'flowchart', text: '', x: 0, y: 0, width: 1, height: 1,
    list: { layout: 'flow', flowContent: { mode: 'custom', custom: { entries: [
      { nodeId: 'duplicate_node', name: '第一项' }, { nodeId: 'duplicate_node', name: '第二项' },
    ] } } } });
  const value = structuredClone(base), current = structuredClone(base);
  value.ui.components.at(-1)!.list!.flowContent!.custom!.entries[0].name = '草稿改名';
  current.ui.components.at(-1)!.list!.flowContent!.custom!.entries.push({ nodeId: 'external_node', name: '外部新增' });

  const entries = applyUiDraft(current, { base, value }).ui.components.at(-1)!.list!.flowContent!.custom!.entries;
  assert.deepEqual(entries.map(entry => entry.nodeId), ['duplicate_node', 'duplicate_node', 'external_node']);
  assert.equal(entries[0].name, '第一项', 'ambiguous identities preserve the current list instead of overwriting it');
});

test('UI draft merges independent fields in positional text segments', () => {
  const base = createProject();
  base.ui.flowStyles = [{ id: 'caption', name: '标题', style: { captionParts: [
    { color: '#ff0000', fontSize: 24, gap: 0 }, { color: '#0000ff', fontSize: 24, gap: 8 },
  ] } }];
  const value = structuredClone(base), current = structuredClone(base);
  value.ui.flowStyles![0].style!.captionParts![0].color = '#00ff00';
  current.ui.flowStyles![0].style!.captionParts![1].fontSize = 32;

  const result = mergeUiDraft(current, { base, value });
  const parts = result.project.ui.flowStyles![0].style!.captionParts!;
  assert.equal(result.conflicts.length, 0);
  assert.equal(parts[0].color, '#00ff00');
  assert.equal(parts[1].fontSize, 32);
});

test('UI draft accepts identical text-segment edits including shared structural changes', () => {
  const base = createProject();
  base.ui.flowStyles = [{ id: 'caption', name: '标题', style: { captionParts: [{ color: '#ff0000', fontSize: 24 }] } }];
  const value = structuredClone(base), current = structuredClone(base);
  value.ui.flowStyles![0].style!.captionParts!.push({ fontSize: 32 });
  current.ui.flowStyles![0].style!.captionParts!.push({ fontSize: 32 });
  const result = mergeUiDraft(current, { base, value });
  assert.equal(result.conflicts.length, 0, 'identical persisted values are already resolved');
  assert.deepEqual(result.project.ui.flowStyles![0].style!.captionParts, current.ui.flowStyles![0].style!.captionParts);
});

test('UI draft reports competing fields in the same segment and preserves independent fields', () => {
  const base = createProject();
  base.ui.flowStyles = [{ id: 'caption', name: '标题', style: { captionParts: [{ fontSize: 24, color: '#ff0000', gap: 4 }] } }];
  const value = structuredClone(base), current = structuredClone(base);
  value.ui.flowStyles![0].style!.captionParts![0].fontSize = 32;
  value.ui.flowStyles![0].style!.captionParts![0].color = '#00ff00';
  current.ui.flowStyles![0].style!.captionParts![0].fontSize = 40;
  current.ui.flowStyles![0].style!.captionParts![0].gap = 8;
  const result = mergeUiDraft(current, { base, value });
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].kind, 'field');
  assert.deepEqual(result.conflicts[0].path, ['ui', 'flowStyles', 'caption', 'style', 'captionParts', 0, 'fontSize']);
  assert.deepEqual([result.conflicts[0].base, result.conflicts[0].current, result.conflicts[0].value], [24, 40, 32]);
  assert.deepEqual(result.project.ui.flowStyles![0].style!.captionParts, [{ fontSize: 40, color: '#00ff00', gap: 8 }]);
  const resolved = mergeUiDraft(current, { base, value }, { [result.conflicts[0].key]: 'draft' });
  assert.equal(resolved.conflicts.length, 0);
  assert.deepEqual(resolved.project.ui.flowStyles![0].style!.captionParts, [{ fontSize: 32, color: '#00ff00', gap: 8 }]);
});

test('UI draft requires a choice when a segment field reset competes with a new value', () => {
  const base = createProject();
  base.ui.flowStyles = [{ id: 'caption', name: '标题', style: { captionParts: [{ fontSize: 24, gap: 4 }] } }];
  const value = structuredClone(base), current = structuredClone(base);
  delete value.ui.flowStyles![0].style!.captionParts![0].fontSize;
  current.ui.flowStyles![0].style!.captionParts![0].fontSize = 40;
  const result = mergeUiDraft(current, { base, value });
  assert.equal(result.conflicts.length, 1);
  assert.equal(result.conflicts[0].kind, 'field');
  assert.equal(result.conflicts[0].value, undefined);
  assert.equal(result.project.ui.flowStyles![0].style!.captionParts![0].fontSize, 40);
  const resolved = mergeUiDraft(current, { base, value }, { [result.conflicts[0].key]: 'draft' });
  assert.equal(resolved.conflicts.length, 0);
  assert.equal(resolved.project.ui.flowStyles![0].style!.captionParts![0].fontSize, undefined);
});

test('UI draft catches text-segment conflicts even when the surrounding style was added or removed', () => {
  const base = createProject();
  base.ui.flowStyles = [{ id: 'caption', name: '标题' }];
  const value = structuredClone(base), current = structuredClone(base);
  value.ui.flowStyles![0].style = { fontSize: 32, captionParts: [{ color: '#ff0000' }] };
  current.ui.flowStyles![0].style = { fontSize: 40, captionParts: [{ color: '#0000ff' }] };
  const added = mergeUiDraft(current, { base, value });
  assert.equal(added.conflicts.length, 1);
  assert.equal(added.conflicts[0].kind, 'structure');
  assert.deepEqual(added.project.ui.flowStyles![0].style!.captionParts, [{ color: '#0000ff' }]);
  assert.equal(added.project.ui.flowStyles![0].style!.fontSize, 32, 'non-segment fields keep their established draft merge policy');

  base.ui.flowStyles![0].style = { fontSize: 24, captionParts: [{ color: '#ff0000' }] };
  const reset = structuredClone(base), edited = structuredClone(base);
  delete reset.ui.flowStyles![0].style;
  edited.ui.flowStyles![0].style!.captionParts![0].color = '#00ff00';
  const removed = mergeUiDraft(edited, { base, value: reset });
  assert.equal(removed.conflicts.length, 1);
  assert.equal(removed.conflicts[0].kind, 'structure');
  assert.deepEqual(removed.project.ui.flowStyles![0].style!.captionParts, [{ color: '#00ff00' }]);
  const resolved = mergeUiDraft(edited, { base, value: reset }, { [removed.conflicts[0].key]: 'draft' });
  assert.equal(resolved.conflicts.length, 0);
  assert.equal(resolved.project.ui.flowStyles![0].style, undefined);
});

test('UI draft conservatively reports duplicate or equally similar segment identities', () => {
  for (const parts of [
    [{ color: '#ff0000', fontSize: 24 }, { color: '#ff0000', fontSize: 24 }],
    [{ color: '#ff0000', fontSize: 24 }, { color: '#0000ff', fontSize: 24 }],
  ]) {
    const base = createProject();
    base.ui.flowStyles = [{ id: 'caption', name: '标题', style: { captionParts: parts } }];
    const value = structuredClone(base), current = structuredClone(base);
    value.ui.flowStyles![0].style!.captionParts![0].color = '#00ff00';
    value.ui.flowStyles![0].style!.captionParts![1].color = '#ffff00';
    current.ui.flowStyles![0].style!.captionParts![1].fontSize = 32;
    const result = mergeUiDraft(current, { base, value });
    assert.equal(result.conflicts.length, 1);
    assert.equal(result.conflicts[0].kind, 'structure');
    assert.deepEqual(result.project.ui.flowStyles![0].style!.captionParts, current.ui.flowStyles![0].style!.captionParts);
  }
});

test('preparing a concurrent draft refreshes new shared-font template followers without mutating inputs', () => {
  const base = createProject();
  insertUiTemplate(base, 'ui:main', 'imageButton');
  const value = mutateProject(base, draft => { insertUiTemplate(draft, 'ui:main', 'imageButton'); });
  const current = mutateProject(base, project => { setUiSharedTemplateFontSize(project, 'imageButton', 36); });
  const added = value.ui.components.find(component => component.template?.kind === 'imageButton' && !base.ui.components.some(item => item.id === component.id))!;
  assert.equal(added.style?.fontSize, 24);
  const readonly = mergeUiDraft(current, { base, value });
  assert.equal(readonly.project.ui.components.find(component => component.id === added.id)!.style?.fontSize, 24, 'read-only merge does not refresh stored fallbacks');
  const result = prepareUiDraftSave(current, { base, value });
  assert.equal(result.conflicts.length, 0);
  assert.equal(result.project.ui.components.find(component => component.id === added.id)!.style?.fontSize, 36);
  assert.equal(result.project.ui.components.find(component => component.id === added.id)!.templateFontSize, 36);
  assert.equal(added.style?.fontSize, 24, 'the original UI draft remains reusable');
  assert.equal(current.ui.components.find(component => component.template?.kind === 'imageButton')!.style?.fontSize, 36);
});

test('concurrent new templates and extended zoom keep the higher format in either merge direction', () => {
  const base = createProject();
  const template = mutateProject(base, project => { insertUiTemplate(project, 'ui:main', 'imageButton'); });
  const icon = mutateProject(base, project => {
    project.exportSettings = exportSettings(project);
    project.exportSettings.windows.iconScale = 5;
    requireProjectFormat(project, iconScaleFormat(project.exportSettings));
    setUiSharedTemplateFontSize(project, 'imageButton', 36);
  });
  for (const [current, value] of [[icon, template], [template, icon]]) {
    const result = prepareUiDraftSave(current, { base, value });
    assert.deepEqual(result.conflicts, []);
    assert.equal(result.project.schemaVersion, 3);
    assert.equal(result.project.exportSettings?.windows.iconScale, 5);
    assert.equal(result.project.ui.components.find(component => component.template)?.templateFontSize, 36);
  }
  assert.equal(base.schemaVersion, 1);
  assert.equal(icon.schemaVersion, 3); assert.equal(icon.ui.components.length, base.ui.components.length);
  assert.equal(template.schemaVersion, 2); assert.equal(template.ui.components.find(component => component.template)?.templateFontSize, 24);
});

test('stale UI draft format follows merged prefab content without losing concurrent edits', () => {
  const base = createProject();
  base.ui.components.push({ id: 'prefab_text', page: 'main', kind: 'text', text: '旧格式控件', x: 0, y: 0, width: .2, height: .1 });
  const value = mutateProject(base, project => {
    createUiPrefab(project, 'ui:main', ['prefab_text'], '共享卡片');
    project.schemaVersion = base.schemaVersion;
  });
  const current = mutateProject(base, project => { project.assets.push({ id: 'concurrent', name: '外部新增', kind: 'image', path: 'assets/concurrent.png' }); });
  const bad = projectRecoveryOptionsSchema.safeParse({ uiDraft: value });
  assert.ok(!bad.success && bad.error.issues.some(issue => issue.path.join('.') === 'uiDraft.schemaVersion' && issue.message.includes('工程格式 11')));
  const draft = { base, value };
  for (const project of [applyUiDraft(current, draft), prepareUiDraftSave(current, draft).project]) {
    assert.equal(project.schemaVersion, 11);
    assert.equal(project.assets, current.assets);
    assert.equal(project.nodes, current.nodes);
    assert.equal(project.ui.prefabs?.[0].name, '共享卡片');
    assert.ok(projectRecoveryOptionsSchema.safeParse({ uiDraft: project }).success);
    assert.ok(projectSchema.safeParse(project).success);
  }
  assert.equal(value.schemaVersion, 1);
  assert.equal(current.schemaVersion, 1);
  assert.equal(applyUiDraft({ ...current, schemaVersion: 14 }, draft).schemaVersion, 14);
  const future = applyUiDraft(current, { base, value: { ...value, schemaVersion: 99 as typeof value.schemaVersion } });
  assert.equal(future.schemaVersion, 99);
  assert.equal(projectDraftSchema.safeParse(future).success, false);
});

test('draft-only controllers require format 14 but unrelated edits keep the legacy format', () => {
  const base = createProject();
  const value = mutateProject(base, project => {
    project.ui.components.push({ id: 'draft_controller', page: 'main', kind: 'panel', text: '', x: 0, y: 0, width: .2, height: .1,
      objectRoot: true, controller: { version: 1, routes: [] } });
  });
  const snapshot = prepareUiDraftSave(base, { base, value }).project;
  assert.equal(snapshot.schemaVersion, 14);
  assert.ok(projectDraftSchema.safeParse(snapshot).success);
  const unchanged = prepareUiDraftSave(base, { base, value: structuredClone(base) });
  assert.equal(unchanged.project, base);
  const legacy = mutateProject(base, project => { project.ui.fontSize = 36; });
  assert.equal(prepareUiDraftSave(base, { base, value: legacy }).project, legacy);
  assert.equal(legacy.schemaVersion, 1);
});

test('UI draft reports ambiguous text-segment deletion and keeps unrelated field edits', () => {
  const base = createProject();
  base.ui.flowStyles = [{ id: 'caption', name: '标题', style: { fontSize: 24, captionParts: [
    { color: '#ff0000', fontSize: 24 }, { color: '#0000ff', fontSize: 24 },
  ] } }];
  const value = structuredClone(base), current = structuredClone(base);
  value.ui.flowStyles![0].style!.fontSize = 36;
  value.ui.flowStyles![0].style!.captionParts!.splice(0, 1);
  current.ui.flowStyles![0].style!.captionParts![1].fontSize = 32;

  const result = mergeUiDraft(current, { base, value });
  assert.equal(result.conflicts.length, 1);
  assert.deepEqual(result.conflicts[0].path, ['ui', 'flowStyles', 'caption', 'style', 'captionParts']);
  assert.deepEqual(result.project.ui.flowStyles![0].style!.captionParts, current.ui.flowStyles![0].style!.captionParts,
    'unresolved structural conflicts retain the current engineering list');
  assert.deepEqual(applyUiDraft(current, { base, value }).ui.flowStyles![0].style!.captionParts,
    current.ui.flowStyles![0].style!.captionParts, 'the default apply path must also preserve the current list');
  assert.equal(result.project.ui.flowStyles![0].style!.fontSize, 36, 'independent scalar edits still merge');

  const applied = mergeUiDraft(current, { base, value }, { [result.conflicts[0].key]: 'draft' });
  assert.equal(applied.conflicts.length, 0);
  assert.deepEqual(applied.project.ui.flowStyles![0].style!.captionParts, value.ui.flowStyles![0].style!.captionParts);
  const kept = mergeUiDraft(current, { base, value }, { [result.conflicts[0].key]: 'current' });
  assert.equal(kept.conflicts.length, 0);
  assert.deepEqual(kept.project.ui.flowStyles![0].style!.captionParts, current.ui.flowStyles![0].style!.captionParts);
});

test('UI draft reports competing text-segment additions instead of combining positional lists', () => {
  const base = createProject();
  base.ui.flowStyles = [{ id: 'caption', name: '标题', style: { captionParts: [
    { color: '#ff0000' }, { color: '#0000ff' },
  ] } }];
  const value = structuredClone(base), current = structuredClone(base);
  value.ui.flowStyles![0].style!.captionParts!.push({ fontSize: 36 });
  current.ui.flowStyles![0].style!.captionParts!.push({ letterSpacing: 4 });

  const result = mergeUiDraft(current, { base, value });
  assert.equal(result.conflicts.length, 1);
  assert.deepEqual(result.project.ui.flowStyles![0].style!.captionParts, current.ui.flowStyles![0].style!.captionParts);
});

test('UI draft requires an explicit choice for a reordered text-segment list', () => {
  const base = createProject();
  base.ui.flowStyles = [{ id: 'caption', name: '标题', style: { captionParts: [
    { color: '#ff0000', fontSize: 24 }, { color: '#0000ff', fontSize: 32 },
  ] } }];
  const value = structuredClone(base), current = structuredClone(base);
  value.ui.flowStyles![0].style!.captionParts!.reverse();
  current.ui.flowStyles![0].style!.captionParts![1].fontSize = 40;

  const result = mergeUiDraft(current, { base, value });
  assert.equal(result.conflicts.length, 1);
  assert.deepEqual(result.project.ui.flowStyles![0].style!.captionParts, current.ui.flowStyles![0].style!.captionParts);
  const applied = mergeUiDraft(current, { base, value }, { [result.conflicts[0].key]: 'draft' });
  assert.equal(applied.conflicts.length, 0);
  assert.deepEqual(applied.project.ui.flowStyles![0].style!.captionParts, value.ui.flowStyles![0].style!.captionParts);
});
