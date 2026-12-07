import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { createProject, projectSchema, type Project, type UiComponent } from '../src/core/model';
import { managedUiListFormat } from '../src/core/project-format';
import { resolveUiHierarchy } from '../src/core/ui-hierarchy';
import { aihongImageAliases, organizeAihongTemplate } from '../scripts/lib/aihong-template-cleanup';
import { addAihongVoiceSettings, aihongVoiceSettingsGeometry } from '../scripts/lib/aihong-voice-settings-layout';
import { migrateAihongCollection } from '../scripts/lib/aihong-collection-layout';
import { galleryRuntimeEntries } from '../src/core/gallery';
import { musicCollectionView, musicRoomEntries } from '../src/core/music-preview';
import { resolveUiControllerProject } from '../src/core/ui-controller-project';
import { managedListDescendants } from '../src/core/ui-managed-list';
import { validateProject } from '../src/core/validate';

const sourceTemplate = async () => projectSchema.parse(JSON.parse(await readFile(new URL('../resources/templates/aihong/project.vns.json', import.meta.url), 'utf8')));

test('template cleanup keeps story and role data and is repeatable', async () => {
  const source = await sourceTemplate();
  const baseline = structuredClone(source);
  const result = organizeAihongTemplate(source);
  const organized = projectSchema.parse(result.project);
  assert.deepEqual(source, baseline);
  for (const field of ['id', 'nodes', 'scenes', 'chapters', 'characters', 'variables', 'scriptText', 'timelinePresets'] as const) assert.deepEqual(organized[field], source[field]);
  assert.deepEqual(organized.ui.disabledPages, source.ui.disabledPages);
  const second = organizeAihongTemplate(organized);
  assert.deepEqual(JSON.parse(JSON.stringify(second.project)), JSON.parse(JSON.stringify(organized)));
  assert.ok(Object.values(second.summary).every(changes => changes.length === 0));
});

test('media merge requires equivalent same-path metadata or matching verified bytes and rewrites typed uses', () => {
  const project = createProject();
  const [from, to] = aihongImageAliases[0];
  const source = { id: from, kind: 'image', name: '原图甲', path: 'assets/original.png', category: 'ui' } as const;
  const dest = { ...source, id: to, name: '原图乙', path: 'assets/shared.png' };
  project.assets.push(source, dest);
  project.ui.fontAssetId = undefined;
  project.contentBrowser = { folders: [], assignments: {}, favorites: [`asset:${from}`, `asset:${to}`] };
  const component = { id: 'ai_test_image', kind: 'image', page: 'main', assetId: from, text: '', x: 0, y: 0, width: 1, height: 1 } as const;
  project.ui.components.push(component);
  assert.equal(organizeAihongTemplate(project).summary.mergedAssets.length, 0);
  const fingerprints = new Map([[source.path, 'same-hash'], [dest.path, 'same-hash']]);
  const result = organizeAihongTemplate(project, fingerprints);
  assert.deepEqual(result.summary.mergedAssets, [{ from, to }]);
  assert.deepEqual(result.project.contentBrowser?.favorites, [`asset:${to}`]);
  assert.equal(result.project.ui.components.find(part => part.id === component.id)?.assetId, to);
  assert.ok(!result.project.assets.some(asset => asset.id === from));
  const changed = structuredClone(project);
  changed.assets[changed.assets.findIndex(asset => asset.id === from)].width = 40;
  assert.equal(organizeAihongTemplate(changed, fingerprints).summary.mergedAssets.length, 0);
});

test('decoration grouping preserves the original world rectangles', async () => {
  const source = await sourceTemplate();
  const viewport = { width: source.width, height: source.height };
  const positions = (project: Project) => new Map(resolveUiHierarchy(project.ui.components.filter(component => component.page === 'preferences'), { viewport }).map(row => [row.component.id, row.geometry]));
  const { project, summary } = organizeAihongTemplate(source);
  assert.ok(summary.groupedObjects.length > 0);
  const before = positions(source), after = positions(project);
  for (const { id, parentId } of summary.groupedObjects) {
    assert.equal(project.ui.components.find(component => component.id === id)?.parentId, parentId);
    for (const componentId of [id, id.replace(/_owner$/, ''), parentId, parentId.replace(/_owner$/, '')]) {
      const first = before.get(componentId), second = after.get(componentId);
      assert.ok(first && second);
      assert.ok(first.matrix.every((value, index) => Math.abs(value - second.matrix[index]) < 1e-6));
      assert.ok(Math.abs(first.width - second.width) < 1e-6 && Math.abs(first.height - second.height) < 1e-6);
    }
  }
});

test('voice settings uses managed rows and the original positions, with one separate fallback channel', async () => {
  const source = await sourceTemplate();
  source.ui.components = source.ui.components.filter(component => component.page !== 'voiceSettings');
  delete source.ui.pages?.voiceSettings;
  for (const [id] of aihongVoiceSettingsGeometry.rows) if (id && !source.characters.some(character => character.id === id)) {
    source.characters.push({ id, name: id, color: '#ffffff', expressions: [] });
  }
  const project = organizeAihongTemplate(source).project;
  assert.ok(addAihongVoiceSettings(project).length > 0);
  assert.ok(project.schemaVersion >= managedUiListFormat);
  assert.equal(project.ui.pages?.voiceSettings?.layout, 'custom');
  assert.equal(project.ui.components.find(component => component.id === 'ai_settings_characters_button')?.action, 'voiceSettings');
  const page = project.ui.components.filter(component => component.page === 'voiceSettings');
  const host = page.find(component => component.id === 'ai_voice_list')!;
  const list = host.scriptBehaviors![0].builtin!.list!;
  assert.deepEqual(list.items.map(item => item.characterId ?? null), aihongVoiceSettingsGeometry.rows.map(([id]) => id));
  assert.equal(list.items.at(-1)?.label, '其他');
  assert.equal(list.items.at(-1)?.narrator, true);
  const viewport = { width: 1920, height: 1080 };
  const positions = new Map(resolveUiHierarchy(page, { viewport }).map(row => [row.component.id, row.geometry]));
  for (const [index, item] of list.items.entries()) {
    const root = positions.get(item.row!.rootId)!;
    const [, left, top] = aihongVoiceSettingsGeometry.rows[index];
    assert.ok(Math.abs(root.matrix[4] - left) < 1e-6 && Math.abs(root.matrix[5] - top) < 1e-6);
    assert.deepEqual([Math.round(root.width), Math.round(root.height)], [548, 132]);
    const slider = page.find((part): part is UiComponent => part.id === item.row!.parts[list.slots.slider!]);
    assert.equal(slider?.kind, 'preference');
  }
  assert.deepEqual(addAihongVoiceSettings(project), []);
  const candidate = projectSchema.parse(project);
  const listErrors = (input: Project) => validateProject(input).filter(issue => issue.severity === 'error' && issue.ui?.page === 'voiceSettings' && issue.ui.componentId === host.id);
  assert.deepEqual(listErrors(candidate), []);
  const sourceSlider = candidate.ui.components.find(component => component.id === list.slots.slider)!;
  assert.equal(sourceSlider.kind, 'preference');
  assert.equal(sourceSlider.preference, undefined);
  sourceSlider.kind = 'panel';
  delete sourceSlider.slider;
  assert.ok(listErrors(candidate).some(issue => issue.message.includes('行预制体的音量滑条缺失或类型已改变')));
});

test('managed collections keep original order, gallery unlock rules and native playlist sources', async () => {
  const project = organizeAihongTemplate(await sourceTemplate()).project;
  const gallery = project.ui.components.find(component => component.id === 'ai_gallery_items')!;
  const music = project.ui.components.find(component => component.id === 'ai_musicroom_items')!;
  const conditionalGroup = gallery.list!.galleryGroups![0];
  conditionalGroup.unlockWhen = { kind: 'compare', variableId: 'ai_route_known', operator: 'eq', value: true };
  const playback = () => {
    const result = resolveUiControllerProject(project);
    const gallery = result.project.ui.components.find(component => component.id === 'ai_gallery_items')!;
    const music = result.project.ui.components.find(component => component.id === 'ai_musicroom_items')!;
    assert.equal(gallery.kind, 'galleryGrid');
    assert.equal(music.kind, 'musicTrackList');
    return {
      diagnostics: result.diagnostics,
      galleries: galleryRuntimeEntries(result.project, gallery),
      tracks: Array.from({ length: musicCollectionView(result.project, music).pages }, (_, index) => musicCollectionView(result.project, music, index).entries),
      source: musicRoomEntries(result.project),
    };
  };
  const before = playback();
  assert.equal(before.galleries.length, 8);
  assert.deepEqual(before.galleries[0].variants[0].unlockWhen, conditionalGroup.unlockWhen);
  assert.ok(before.tracks.flat().length);
  for (const [kind, widget] of [['gallery', gallery], ['music', music]] as const) {
    const existingIds = new Set(project.ui.components.map(component => component.id));
    const added = migrateAihongCollection(project, kind);
    const host = project.ui.components.find(component => component.id === widget.objectId)!;
    const list = host.scriptBehaviors?.find(behavior => behavior.builtin?.list)?.builtin?.list;
    assert.ok(list);
    assert.equal(list.legacyWidgetId, widget.id);
    assert.deepEqual(list.cells, []);
    assert.deepEqual(managedListDescendants(project.ui.components, list.viewportId).map(part => part.id), [list.viewportId]);
    const template = managedListDescendants(project.ui.components, list.templateRootId);
    assert.ok(template.some(part => part.id === list.templateRootId));
    const expected = new Set([list.viewportId, ...template.map(part => part.id)]);
    assert.deepEqual(new Set(added), expected);
    assert.deepEqual(new Set(project.ui.components.filter(part => !existingIds.has(part.id)).map(part => part.id)), expected);
  }
  assert.ok(projectSchema.safeParse(project).success);
  assert.deepEqual(gallery.list?.galleryGroups?.map(group => group.id), [conditionalGroup.id]);
  assert.equal(music.list?.assetIds, undefined);
  assert.deepEqual(playback(), before);
  assert.deepEqual(migrateAihongCollection(project, 'music'), []);
});
