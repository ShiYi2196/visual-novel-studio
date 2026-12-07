import { readFileSync } from 'node:fs';
import { applyInvestigationScene } from '../../src/core/investigation-scene';
import type { Project } from '../../src/core/model';
import { projectIdentities, projectShape, referenceContext, rewriteReferences } from '../../src/core/project-references';
import { parseProject } from '../../src/desktop/project-store';
import { investigationPresetId } from './tide-archive-investigation';
import { tideSceneBackground } from './tide-scene-background';

export const sceneInvestigationPackage = {
  id: 'studio.tide-archive', name: '潮痕档案 · 调查场景', version: '1.2.0', author: '叙事工坊',
  license: 'CC0-1.0；原创场景底图、对象、蓝图与文案，可使用、改写和分享。',
  description: '在专用场景编辑页上选择底图、添加和拖动互动点、填写点击后内容。示例含三处可编辑互动点，可反复查看物件、读完线索后结束或取消调查，再将结果交还剧本。旧版表单继续供已有剧情使用。',
};
export const sceneInvestigationPresetId = 'tide_quay_scene';
export const sceneInvestigationPresetIds = [sceneInvestigationPresetId, investigationPresetId];
export const sceneInvestigationAssets = { 'assets/investigation-room.png': tideSceneBackground };
const legacyProject = new URL('../../resources/extensions/studio.tide-archive-1.1.0/project.vns.json', import.meta.url);

export function investigationSceneAuthor(): Project {
  const { project } = parseProject(JSON.parse(readFileSync(legacyProject, 'utf8')));
  project.id = 'project_tide_investigation';
  project.name = sceneInvestigationPackage.name;
  const legacyPreset = project.gamePresets!.find(item => item.id === investigationPresetId)!;
  legacyPreset.name = '信号室的夜潮 · 旧版表单';
  legacyPreset.description = `旧版表单，继续支持已有剧情及填写值。${legacyPreset.description ?? ''}`;
  project.assets.push({ id: 'tide_room', kind: 'image', name: '退潮后的信号室', path: 'assets/investigation-room.png', width: 1280, height: 720 });
  const preset = applyInvestigationScene(project, {
    name: '信号室的夜潮', title: '退潮后的信号室', description: '查看现场的遗留物，找到今晚的航线。', backgroundAssetId: 'tide_room',
    points: [
      { id: 'logbook', name: '翻开的航海日志', x: .285, y: .57, width: .15, height: .1, display: 'hidden', content: '末行写着：潮水退去时，从东侧旧码头出发。', result: '东侧旧码头', interaction: 'inspect' },
      { id: 'key', name: '桌上的铜钥匙', x: .51, y: .595, width: .105, height: .095, display: 'hidden', content: '铜钥匙上刻着仓库编号 07。带上它，继续调查。', result: '七号仓库的钥匙', interaction: 'complete' },
      { id: 'window', name: '观察窗外', x: .73, y: .32, width: .185, height: .275, display: 'label', content: '月光照在退去的海水上，一条通往旧码头的小路露了出来。', result: '通往码头的小路', interaction: 'inspect' },
    ],
  }, undefined, { presetId: sceneInvestigationPresetId, pageId: 'tide_investigation_scene', graphId: 'tide_investigation_events' });
  project.gamePresets = [preset, legacyPreset];
  const page = project.ui.customPages.find(item => item.id === preset.pageId)!;
  const graph = project.blueprints.find(item => item.id === preset.scene!.bindings.graphId)!;
  const componentIds = new Map(page.components.map((component, index) => [component.id, `tide_scene_part_${index + 1}`]));
  const nodeIds = new Map(graph.nodes.map((node, index) => [node.id, `tide_scene_node_${index + 1}`]));
  const linkIds = new Map(graph.links.map((link, index) => [link.id, `tide_scene_link_${index + 1}`]));
  return rewriteReferences(project, projectShape, found => found.kind === 'component' ? componentIds.get(found.id)
    : found.kind === 'graphNode' ? nodeIds.get(found.id)
      : found.kind === 'graphLink' ? linkIds.get(found.id) : undefined,
  referenceContext(projectIdentities(project), project.variables, project));
}
