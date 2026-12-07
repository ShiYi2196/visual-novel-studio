import { createProject, projectSchema, type UiComponent } from '../../src/core/model';
import { blueprintNodeDefaults, connectBlueprintPins, createBlueprintGraph, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { gameDataStack } from '../../src/core/game-data';
import { withAuthorWorkflowFormat } from '../../src/core/project-format';

export const directGameDataPage = 'qa_data_page';
export function directGameDataFixture(name = '游戏数据直接读取') {
  const project = createProject(name);
  project.variables = [{ id: 'qa_read_result', name: '读取结果', type: 'string', initial: '', persistent: false }];
  project.characters.push({ id: 'qa_speaker', name: '小舟', color: '#88ccff', expressions: [] });
  const passage = project.nodes.find(node => node.kind === 'passage');
  if (passage?.kind !== 'passage') throw new Error('夹具需要台词入口。');
  passage.lines = [{ id: 'qa_first', speakerId: 'qa_speaker', text: '直接读取第一句。', actions: [] }, { id: 'qa_second', text: '旁白的第二句。', actions: [] }];
  const graph = createBlueprintGraph('function', '读取真实台词'); graph.id = 'qa_read_game_data';
  const read = blueprintNodeDefaults('getGameData'), write = blueprintNodeDefaults('setVariable');
  Object.assign(write.properties, { variableId: 'qa_read_result', scope: 'project' });
  graph.nodes.push(read, write); project.blueprints.push(graph);
  synchronizeBlueprintSignatures(project);
  if (connectBlueprintPins(graph, graph.nodes.find(node => node.type === 'event')!.id, 'exec', write.id, 'exec_in') || connectBlueprintPins(graph, read.id, 'value', write.id, 'value')) throw new Error('夹具蓝图连线失败。');
  const component = (id: string, kind: UiComponent['kind'], patch: Partial<UiComponent>): UiComponent => ({ id, kind, page: 'custom', text: '', x: .1, y: .1, width: .8, height: .1, ...patch });
  project.ui.customPages.push({ id: directGameDataPage, name: '游戏数据查看', modal: false, components: [
    component('qa_owner', 'panel', { objectRoot: true, name: '台词文字', y: .25, height: .16 }),
    component('qa_words', 'text', { objectId: 'qa_owner', name: '台词', x: 0, y: 0, width: 1, height: 1, text: '等待选择来源', propertyControls: { text: { mode: 'follow', stack: gameDataStack('dialogue') } } }),
    component('qa_who', 'text', { propertyControls: { text: { mode: 'follow', stack: gameDataStack('speaker') }, visible: { mode: 'follow', stack: gameDataStack('hasSpeaker') } } }),
  ] });
  const pageGraph = createBlueprintGraph('ui', '游戏数据查看事件'); pageGraph.uiPageId = directGameDataPage; project.blueprints.push(pageGraph);
  synchronizeBlueprintSignatures(project);
  return projectSchema.parse(withAuthorWorkflowFormat(project));
}
