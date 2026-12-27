import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { ensureAssetAssignments } from '../../src/core/asset-library';
import { connectPageToStory, createCustomUiPage } from '../../src/core/game-flow';
import { createProject } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { addUiObjectComponent, insertUiObject } from '../../src/core/ui-objects';
import { parseProject } from '../../src/desktop/project-store';
import { readPublishedProjectSource } from '../../src/desktop/published-project-source';
import { prepareGodotTitle } from '../../src/runtime/godot-title';

export async function spineGamePage() {
  const template = new URL('../../resources/templates/aihong/', import.meta.url);
  const source = await readPublishedProjectSource(fileURLToPath(new URL('project.vns.json', template)));
  const original = parseProject(source.value).project;
  const title = prepareGodotTitle(original, () => undefined, () => undefined, []);
  const item = title.items.find(layer => layer.kind === 'spine');
  const asset = original.assets.find(candidate => candidate.id === item?.assetId);
  assert.ok(item?.spine && asset?.spine);
  const project = createProject('骨骼动画 · 双窗');
  project.assets.push(asset);
  ensureAssetAssignments(project);
  const page = createCustomUiPage(project, '双窗');
  const chapter = project.nodes.find(node => node.kind === 'passage')!;
  chapter.lines[0].text = '关掉双窗，常驻画布仍在播放。';
  connectPageToStory(project, page.id, chapter.id, chapter.lines[0].id, true, true);
  const canvas = 'spine_canvas';
  project.ui.customPages.push({ id: canvas, name: '常驻画布', modal: false, components: [] });
  project.gameRuntime = { version: 1, id: 'game_runtime', name: '常驻对象', pageId: canvas, objects: [] };
  function insert(pageId: string, name: string, xPosition: number) {
    const owner = insertUiObject(project, pageId, undefined, { name, x: xPosition, y: .33, width: .375, height: .375 });
    return addUiObjectComponent(project, pageId, owner.id, 'spine', {
      name, assetId: asset!.id, spine: { ...item!.spine, autoplay: true, loop: true, speed: 1 },
    });
  }
  const left = insert(page.id, '左窗', .0625);
  const right = insert(page.id, '右窗', .5625);
  const hud = insert(canvas, '常驻动画', .3125);
  requireProjectFormat(project, pageAndBindingFormat(project));
  return { project, page, left, right, hud, asset, template, chapter };
}
