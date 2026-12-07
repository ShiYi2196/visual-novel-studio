import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { PNG } from 'pngjs';
import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { createProject, type BlueprintGraph, type BlueprintNode, type CustomUiPage, type Project, type UiComponent } from '../../src/core/model';
import { uiPageOpeningPresets } from '../../src/core/ui-page-opening';
import { pythonLiteral as py } from '../../src/runtime/literals';
import { findScreenshot } from './text-typography';

export interface Ux26NativeSuite {
  project: Project;
  count: number;
  source: string;
  minimumFormat: number;
  assets?: Record<string, Buffer>;
  bindStory?: (source: string, story: string) => string;
  compare: (directory: string) => Promise<unknown[]>;
}

export const startStory = ['pause until screen "main_menu"', 'click id "vn_main_start" pos (.5,.5)', 'pause until "潮汐观测站今日开放。"'];
export const openPage = (id: string, inputs = {}) => [`$ vn_ui_open_page(${py(id)}, True, ${py(inputs)})`, `pause until eval vn_ui_page_interactive(${py(id)})`];
export const paper = '#233442';
export const mint = '#398c76';

export function stationProject(id: string) {
  const project = createProject('潮汐观测站');
  project.id = 'qa_ux26_' + id;
  const passage = project.nodes.find(node => node.kind === 'passage'); assert.ok(passage?.kind === 'passage');
  passage.lines[0].text = '潮汐观测站今日开放。';
  return { project, passage };
}

export function stationPage(project: Project, id: string, title: string): CustomUiPage {
  const page: CustomUiPage = { id, name: title, opening: { ...uiPageOpeningPresets.page.value }, modal: true, background: paper, components: [] };
  page.components.push({ id: id + '_heading', kind: 'text', page: 'custom', name: '标题', text: title, x: .1, y: .07, width: .8, height: .09, style: { fontSize: 35, align: 'center', textColor: '#ffffec' } });
  project.ui.customPages.push(page);
  return page;
}

export function stationButton(page: CustomUiPage, id: string, label: string, x: number, y: number, color = mint) {
  const root: UiComponent = { id, kind: 'panel', objectRoot: true, page: 'custom', name: label, text: '', x, y, width: .24, height: .13 };
  const member = { objectId: id, page: 'custom' as const, x: 0, y: 0, width: 1, height: 1 };
  const image: UiComponent = { ...member, id: id + '_background', kind: 'image', name: '底色', text: '', childLayer: 'background', style: { background: color, hoverBackground: color, pressedBackground: color } };
  const caption: UiComponent = { ...member, id: id + '_caption', kind: 'text', name: '文字', text: label, style: { fontSize: 24, align: 'center', textBox: 'caption', textColor: '#ffffff' } };
  const receiver: UiComponent = { ...member, id: id + '_click', kind: 'button', name: '点击交互', text: '', style: { background: '#00000000', hoverBackground: '#00000000', pressedBackground: '#00000000', borderWidth: 0 } };
  page.components.push(root, image, caption, receiver);
  return { root, image, caption, receiver };
}

export function variable(project: Project, id: string, initial: string | number) {
  project.variables.push({ id, name: id, type: typeof initial === 'string' ? 'string' : 'number', initial, persistent: false });
}

export function node(graph: BlueprintGraph, type: BlueprintNode['type'], properties: BlueprintNode['properties'] = {}) {
  const entry = blueprintNodeDefaults(type, graph.nodes.length);
  Object.assign(entry.properties, properties); graph.nodes.push(entry); return entry;
}

export function link(project: Project, graph: BlueprintGraph, from: BlueprintNode, out: string, to: BlueprintNode, input = 'exec_in') {
  synchronizeBlueprintSignatures(project);
  assert.equal(connectBlueprintPins(graph, from.id, out, to.id, input), undefined, `${graph.name}: ${from.type}.${out} → ${to.type}.${input}`);
}

export async function trace<T>(directory: string, name: string): Promise<T> {
  const data = JSON.parse(await fs.readFile(path.join(directory, 'traces', name + '.json'), 'utf8'));
  assert.equal(data.name, name); return data.values;
}

export function closeNumbers(actual: number[], expected: number[], label: string, tolerance = 1e-7) {
  assert.equal(actual.length, expected.length, label);
  const maximumError = Math.max(0, ...actual.map((value, index) => Math.abs(value - expected[index])));
  assert.ok(Number.isFinite(maximumError) && maximumError <= tolerance, `${label}: ${JSON.stringify(actual)} ≠ ${JSON.stringify(expected)}`);
  return maximumError;
}

export async function checkPixel(directory: string, shot: string, logical: { x: number; y: number }, expected: string, project: Project) {
  const image = await readShot(directory, shot);
  const x = Math.min(image.width - 1, Math.floor(logical.x * image.width / project.width));
  const y = Math.min(image.height - 1, Math.floor(logical.y * image.height / project.height));
  assert.ok(x >= 0 && y >= 0);
  const start = 4 * (image.width * y + x), actual = [...image.data.subarray(start, start + 3)];
  const target = [1, 3, 5].map(index => parseInt(expected.slice(index, index + 2), 16));
  return { shot, x, y, actual, target, error: closeNumbers(actual, target, `截图 ${shot} (${x}, ${y})`, 8) };
}

export async function readShot(directory: string, name: string) {
  const file = await findScreenshot(path.join(directory, 'screenshots'), name + '.png'); assert.ok(file, name);
  return PNG.sync.read(await fs.readFile(file));
}

export const observationHelpers = `    def qa_hit(identity, point):
        hit = qa_engine.display.render.focus_at_point(*point)
        return bool(hit and any(screen.base_widgets.get("vn_component_" + identity) is hit.widget for screen in vn_input_screens()))
    def qa_painted(text):
        return text in vns_test_rendered_texts("vn_blueprint_pages")
`;
