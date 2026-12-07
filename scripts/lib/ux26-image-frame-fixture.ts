import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createProject, type BlueprintNode, type Project, type UiComponent, type UiSkin } from '../../src/core/model';
import { pageAndBindingFormat, requireProjectFormat } from '../../src/core/project-format';
import { createUiEventGraph, ensureUiClickEvent, ensureUiImageEvent } from '../../src/core/ui-logic';
import { plainDirectory } from './game-template-files';
import type { PagePresetsFixture } from './page-presets-desktop-context';

export const imageFramePage = 'ui:main';
export const imageFrameModes = ['button', 'button-nine', 'image', 'image-nine'] as const;
export const imageFrameStates = ['idle', 'hover', 'pressed', 'selected'] as const;
export type ImageFrameMode = typeof imageFrameModes[number];
export type ImageFrameState = typeof imageFrameStates[number];
export const imageFrameBackdrop = '#193245';
export const imageFrameBorder = 36;
const colors = { idle: [238, 92, 70], hover: [67, 228, 122], pressed: [68, 133, 245], selected: [244, 198, 65] } as const;
const shades = [-43, -32, -21, -11, 0, -16, -27, -38, -49] as const;
const assetFolder = 'assets/ux26-image-frames';
export const imageFrameSentinels = ['qa26_unreferenced', 'qa26_other_page'].map(id => ({ id, path: `${assetFolder}/${id}.png` }));
export const imageFrameAsset = (mode: ImageFrameMode, state: ImageFrameState) => `qa26_${mode.replace('-', '_')}_${state}`;
export const imageFrameAssetPath = (mode: ImageFrameMode, state: ImageFrameState) => `${assetFolder}/${imageFrameAsset(mode, state)}.png`;
export const imageFrameSize = (state: ImageFrameState) => ({ width: 132 + imageFrameStates.indexOf(state) * 12, height: 112 + imageFrameStates.indexOf(state) * 8 });
export const imageFrameColor = (state: ImageFrameState, cell: number) => colors[state].map(channel => channel + shades[cell]);
export const imageFrameIds = (mode: ImageFrameMode) => {
  const prefix = `qa26_${mode.replace('-', '_')}`;
  return { button: `${prefix}_hit`, picture: mode.startsWith('image') ? `${prefix}_image` : `${prefix}_hit`, root: `${prefix}_root`, visible: `${prefix}_visible`, selected: `${prefix}_choice`, count: `${prefix}_loads`, width: `${prefix}_width`, failure: `${prefix}_failure` };
};

export function imageFramePng(state: ImageFrameState) {
  const { width, height } = imageFrameSize(state);
  const png = new PNG({ width, height });
  const palette = shades.map((_, index) => imageFrameColor(state, index));
  for (let row = 0; row < height; row++) {
    const band = row < imageFrameBorder ? 0 : row >= height - imageFrameBorder ? 2 : 1;
    for (let column = 0; column < width; column++) {
      const cell = band * 3 + (column < imageFrameBorder ? 0 : column >= width - imageFrameBorder ? 2 : 1);
      const offset = (row * width + column) * 4;
      const [red, green, blue] = palette[cell];
      png.data.set([red, green, blue, 255], offset);
    }
  }
  return PNG.sync.write(png);
}

export function createImageFrameFixture(name: string): Project {
  const project = createProject(name);
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  project.ui.background = imageFrameBackdrop;
  project.ui.pages = { main: { layout: 'custom', background: imageFrameBackdrop } };
  const graph = createUiEventGraph(project, imageFramePage, '观察状态图加载');
  const page = 'main', stretch = { imageFit: 'stretch' as const, opacity: 1, radius: 0, borderWidth: 0, background: '#00000000' };
  for (const asset of imageFrameSentinels) project.assets.push({ ...asset, name: asset.id, kind: 'image', ...imageFrameSize('hover') });
  project.ui.components.push({ id: 'qa26_outside_scope', page: 'preferences', kind: 'button', text: '', x: .1, y: .1, width: .3, height: .2,
    skin: { hover: imageFrameSentinels[1].id, hideText: true }, style: stretch });
  const borders = { left: imageFrameBorder, top: imageFrameBorder, right: imageFrameBorder, bottom: imageFrameBorder };
  const links: [BlueprintNode, string, BlueprintNode, string][] = [];
  const labels = ['普通按钮皮肤', '九宫格按钮皮肤', '对象状态图像', '九宫格对象状态图像'];
  const node = (type: BlueprintNode['type'], properties: BlueprintNode['properties']) => {
    const result = blueprintNodeDefaults(type);
    result.properties = { ...result.properties, ...properties };
    graph.nodes.push(result);
    return result;
  };
  const write = (from: BlueprintNode, handle: string, variableId: string) => {
    const target = node('setVariable', { scope: 'project', variableId });
    links.push([from, handle, target, 'exec_in']);
    return target;
  };
  for (const [index, mode] of imageFrameModes.entries()) {
    const ids = imageFrameIds(mode), member = ids.picture !== ids.button, nine = mode.endsWith('-nine');
    const box = { x: .065 + index % 2 * .47, y: .135 + Math.floor(index / 2) * .40, width: .40, height: .24 };
    const stateAssets = Object.fromEntries(imageFrameStates.map(state => [state, imageFrameAsset(mode, state)])) as Record<ImageFrameState, string>;
    for (const state of imageFrameStates) project.assets.push({ id: stateAssets[state], name: stateAssets[state], kind: 'image', path: imageFrameAssetPath(mode, state), ...imageFrameSize(state) });
    const fit = nine ? 'nineSlice' : 'stretch';
    project.ui.components.push({ page, id: ids.root + '_label', kind: 'text', text: labels[index], x: box.x, y: box.y - .064,
      width: box.width, height: .05, style: { textColor: '#f4f7fc', fontSize: 24 } });
    const skin: UiSkin = { ...stateAssets, disabled: stateAssets.hover, fit, ...(nine ? { borders } : {}) };
    const visibility: UiComponent['propertyControls'] = { visible: { mode: 'follow', parameterId: ids.visible } };
    const button: UiComponent = { page, id: ids.button, kind: 'button', name: mode, text: mode, ...box,
      selectedWhen: { kind: 'compare', variableId: ids.selected, operator: 'eq', value: true },
      ...(!member && { propertyControls: visibility }),
      skin: { ...(member ? {} : skin), hideText: true },
      style: { ...stretch, hoverBackground: '#00000000', pressedBackground: '#00000000', selectedBackground: '#00000000' } };
    if (member) {
      const { hover, pressed, selected } = stateAssets;
      project.ui.components.push(
        { page, id: ids.root, name: mode, kind: 'panel', objectRoot: true, text: '', ...box, propertyControls: visibility },
        { ...button, objectId: ids.root, x: 0, y: 0, width: 1, height: 1 },
        { page, id: ids.picture, name: `${mode} 状态图像`, kind: 'image', objectId: ids.root, childLayer: 'foreground', text: '',
          x: 0, y: 0, width: 1, height: 1, assetId: stateAssets.idle, skin: { hover, pressed, selected, disabled: hover, ...(nine ? { borders } : {}) }, style: { ...stretch, imageFit: fit } },
      );
    } else project.ui.components.push(button);
    for (const id of [ids.visible, ids.selected]) project.variables.push({ id, name: id, type: 'boolean', initial: false, persistent: false });
    const clicked = ensureUiClickEvent(project, graph, ids.button, imageFramePage);
    const choice = node('getVariable', { scope: 'project', variableId: ids.selected });
    const negate = node('not', {}), toggle = write(clicked, 'exec', ids.selected);
    links.push([choice, 'value', negate, 'a'], [negate, 'result', toggle, 'value']);
    if (member) {
      for (const id of [ids.count, ids.width, ids.failure]) project.variables.push({ id, name: id, type: 'number', initial: 0, persistent: false });
      const loaded = ensureUiImageEvent(project, graph, ids.picture, imageFramePage, 'loaded');
      const readCount = node('getVariable', { scope: 'project', variableId: ids.count }), increment = node('math', { operation: 'add', b: 1 });
      const count = write(loaded, 'exec', ids.count), width = write(count, 'exec_out', ids.width);
      links.push([readCount, 'value', increment, 'a'], [increment, 'result', count, 'value'], [loaded, 'width', width, 'value']);
      const failed = ensureUiImageEvent(project, graph, ids.picture, imageFramePage, 'failed');
      write(failed, 'exec', ids.failure).properties.value = 1;
    }
  }
  synchronizeBlueprintSignatures(project);
  for (const [from, output, to, input] of links) assert.equal(connectBlueprintPins(graph, from.id, output, to.id, input), undefined, `${from.type}.${output} → ${to.type}.${input}`);
  requireProjectFormat(project, pageAndBindingFormat(project));
  return project;
}

export async function prepareImageFrameFixtures(fixture: PagePresetsFixture, project: Project) {
  const directory = path.dirname(fixture.projectFile), assets = path.join(directory, assetFolder);
  const relative = path.relative(fixture.fixtureDirectory, directory);
  assert.ok(relative && relative !== '..' && !relative.startsWith('..' + path.sep) && !path.isAbsolute(relative), '状态图夹具必须在本轮隔离项目中。');
  await plainDirectory(directory);
  await plainDirectory(path.dirname(assets));
  await fs.mkdir(assets);
  await plainDirectory(assets);
  for (const asset of imageFrameSentinels) {
    assert.equal(project.assets.find(item => item.id === asset.id)?.path, asset.path);
    await fs.writeFile(path.join(directory, asset.path), imageFramePng('hover'), { flag: 'wx' });
  }
  for (const mode of imageFrameModes) for (const state of imageFrameStates) {
    const saved = project.assets.find(asset => asset.id === imageFrameAsset(mode, state));
    const asset = imageFrameAssetPath(mode, state);
    assert.equal(saved?.path, asset, '保存的夹具素材需保留独立路径。');
    await fs.writeFile(path.join(directory, asset), imageFramePng(state), { flag: 'wx' });
  }
}
