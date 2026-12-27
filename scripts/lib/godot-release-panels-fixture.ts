import assert from 'node:assert/strict';
import type { PNG } from 'pngjs';
import { ensureAssetAssignments } from '../../src/core/asset-library';
import type { Project } from '../../src/core/model';
import { createUiEventGraph } from '../../src/core/ui-logic';
import { insertUiObject, uiObjectMembers } from '../../src/core/ui-objects';
import { calculate } from '../../tests/fixtures/godot-ui-events';
import { recordPageDeleteProject } from './godot-record-page-fixture';
import { coverage, scenes } from './godot-release-fixture';
import { link, node } from './page-blueprint-fixtures';
import { spineFixtureAssets, writeUiSpineFixtureAssets } from './ui-spine-fixture';

const markers = {
  chapterSelect: { name: '章节选择', color: '#fa398b', initial: 0 },
  pause: { name: '暂停菜单', color: '#89ef34', initial: .125 },
  preferences: { name: '设置', color: '#a45aff', initial: .25 },
  save: { name: '航行记录', color: '#ff9627', initial: .375 },
};
const chapterRowColor = '#2867b8';
export const panelMarkerId = 'marker_x';
export type WebPanelScene = { panel: keyof typeof markers; state: 'shown' | 'keyed' };

function addPanelMarkers(project: Project) {
  project.ui.pageVariables ??= {};
  for (const [role, { name, color, initial }] of Object.entries(markers)) {
    const pageId = 'ui:' + role;
    project.ui.pageVariables[pageId] = [{ id: panelMarkerId, name: '信号位置', type: 'number', initial }];
    const marker = insertUiObject(project, pageId, 'image', {
      name: '本页信号', imageMode: 'color', x: initial, y: .015, width: .08, height: .05, layer: 1,
      style: { background: '#353941' },
      propertyControls: { x: { mode: 'follow', stack: {
        version: 1, type: 'number', base: { kind: 'pageState', pageId, variableId: panelMarkerId },
      } } },
    });
    const image = uiObjectMembers(project.ui.components, marker.id).find(member => member.kind === 'image');
    assert.ok(image);
    const graph = createUiEventGraph(project, pageId, name);
    const paint = node(graph, 'setUiProperty', { componentId: image.id, property: 'background', value: color, writeMode: 'override' });
    link(project, graph, graph.nodes[0], 'exec', paint);
    const advance = calculate(graph, paint, panelMarkerId, 'add', .125, true);
    const key = node(graph, 'eventKey', { pageId, uiInstanceId: graph.uiInstanceId!, key: 'K_k' });
    link(project, graph, key, 'exec', advance);
  }
}

export async function addReleasePanels(project: Project, projectDir: string) {
  const { ui } = project;
  const chapters = ui.components.find(part => part.page === 'chapterSelect' && part.kind === 'chapterList');
  assert.ok(chapters, '需要带菜单的发布夹具');
  chapters.style = { ...chapters.style, background: chapterRowColor, hoverBackground: chapterRowColor };
  ui.pages = { ...ui.pages, preferences: { layout: 'custom' }, save: { layout: 'custom' } };
  insertUiObject(project, 'ui:preferences', 'text', { text: '设置', x: .3, y: .2, width: .4, height: .1,
    style: { align: 'center', fontSize: 36 } });
  insertUiObject(project, 'ui:preferences', 'preference', { text: '音乐音量', preference: 'musicVolume',
    x: .25, y: .4, width: .5, height: .12, slider: { showLabel: true, showPercentage: true } });
  insertUiObject(project, 'ui:preferences', 'button', { text: '返回', action: 'return', x: .38, y: .68, width: .24, height: .1,
    style: { background: '#206359', fontSize: 24 } });

  const records = recordPageDeleteProject(false).ui.components.filter(part => part.page === 'save');
  const slots = records.find(part => part.kind === 'saveSlots');
  assert.ok(slots?.list);
  slots.list.emptyAssetId = 'night';
  ui.components.push(...records);

  const rig = spineFixtureAssets.find(asset => asset.id === 'rig_a');
  assert.ok(rig);
  await writeUiSpineFixtureAssets(projectDir);
  project.assets.push(structuredClone(rig));
  ensureAssetAssignments(project);
  insertUiObject(project, 'ui:pause', 'spine', { assetId: rig.id, x: .7, y: .25, width: .2, height: .25,
    spine: { skin: 'alternate', animation: 'swing', autoplay: true, loop: true } });
  addPanelMarkers(project);
}

export function observeWebPanel(frame: PNG, { panel, state }: WebPanelScene) {
  const { color, initial } = markers[panel];
  const signalAt = (left: number) => coverage(frame, [left + .01, .025, left + .07, .055], color);
  const shown = signalAt(initial + .125);
  const keyed = signalAt(initial + .25);
  const matches = state === 'shown' ? shown > .96 && keyed < .01 : keyed > .96 && shown < .01;
  if (panel === 'chapterSelect') {
    const chapter = coverage(frame, [.1, .19, .3, .24], chapterRowColor);
    return { shown, keyed, chapter, matches: matches && chapter > .95 };
  }
  if (panel === 'pause') {
    const spine = coverage(frame, [.77, .33, .83, .42], '#28cdf0', 24);
    return { shown, keyed, spine, matches: matches && spine > .95 };
  }
  if (panel === 'save') {
    const emptySlots = coverage(frame, [.38, .34, .9, .67], scenes.night.sky);
    return { shown, keyed, emptySlots, matches: matches && emptySlots > .15 };
  }
  const volumeLabel = coverage(frame, [.25, .4, .75, .444], '#ffffff', 65);
  const volumeValue = coverage(frame, [.625, .445, .75, .52], '#ffffff', 65);
  return { shown, keyed, volumeLabel, volumeValue, matches: matches && volumeLabel > .005 && volumeValue > .01 };
}
