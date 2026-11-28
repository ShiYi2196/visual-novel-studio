import { blueprintNodeDefaults, connectBlueprintPins, synchronizeBlueprintNodeValuePins, synchronizeBlueprintSignatures } from '../../src/core/blueprint';
import { addGameDataParameter } from '../../src/core/game-data';
import { createProject, type GameDataKey, type UiComponent } from '../../src/core/model';
import { createUiEventGraph, ensureUiClickEvent } from '../../src/core/ui-logic';

export function createInteractiveListsFixture() {
  const project = createProject('本地交互列表验收');
  project.id = 'qa_interactive_lists';
  project.variables = [{ id: 'show_hidden', name: '显示隐藏路线', type: 'boolean', initial: false, persistent: false }, { id: 'under_count', name: '底层点击次数', type: 'number', initial: 0, persistent: false }];
  const passage = project.nodes.find(node => node.kind === 'passage');
  if (passage?.kind !== 'passage') throw new Error('缺少初始剧情。');
  passage.lines = [{ id: 'qa_start_line', text: '点击空白处继续到选项。', actions: [] }];
  passage.next = 'qa_choice';
  const options = [
    { id: 'first', text: '相同的选项' },
    { id: 'hidden', text: '隐藏路线', condition: { kind: 'compare' as const, variableId: 'show_hidden', operator: 'eq' as const, value: true } },
    { id: 'third', text: '相同的选项' },
    { id: 'long', text: '这是一条很长的剧情选项。'.repeat(30) },
    ...Array.from({ length: 8 }, (_, index) => ({ id: 'extra_' + index, text: '后续路线 ' + (index + 1) })),
  ];
  project.nodes.push({ id: 'qa_choice', kind: 'choice', name: '真实路线选择', sceneId: passage.sceneId, x: 450, y: 100, prompt: '', choices: options.map(option => ({ ...option, target: 'qa_route_' + option.id })) });
  project.nodes.push(...options.map((option, index) => ({ id: 'qa_route_' + option.id, kind: 'passage' as const, name: '路线 ' + option.id, sceneId: passage.sceneId, x: 800, y: index * 160,
    lines: [{ id: 'qa_line_' + option.id, text: '进入路线：' + option.id, actions: [] }], next: 'qa_choice' })));
  project.ui.pages = { say: { layout: 'custom', showQuickMenu: false }, choice: { layout: 'custom' } };
  const follow = (key: GameDataKey) => ({ mode: 'follow' as const, parameterId: addGameDataParameter(project, key) });
  project.ui.components = [
    { id: 'qa_body', kind: 'text', page: 'say', binding: 'dialogue', text: '', x: .1, y: .8, width: .8, height: .1 },
    { id: 'qa_under', kind: 'button', page: 'say', text: '底层按钮', x: .1, y: .2, width: .8, height: .6 },
    { id: 'qa_choice_area', kind: 'panel', page: 'choice', text: '', name: '选项区域', x: .1, y: .2, width: .8, height: .6, style: { background: '#15212b' } },
    { id: 'qa_choice_row', kind: 'panel', page: 'choice', text: '', name: '一行选项', parentId: 'qa_choice_area', childLayer: 'foreground', x: 0, y: 0, width: 1, height: .2, repeat: { source: 'choices', gap: 8, scrollbar: true } },
    { id: 'qa_choice_button', kind: 'button', page: 'choice', name: '本行按钮', text: '选择这一项', parentId: 'qa_choice_row', childLayer: 'foreground', x: 0, y: 0, width: 1, height: 1,
      recordAction: 'activate', propertyControls: { text: follow('choiceText'), enabled: follow('choiceEnabled') }, style: { fontSize: 24, background: '#243647', hoverBackground: '#38684a', pressedBackground: '#9b593d', disabledBackground: '#333333' } },
    { id: 'qa_choice_decoration', kind: 'panel', page: 'choice', text: '', parentId: 'qa_choice_button', childLayer: 'foreground', inheritState: true, x: 0, y: 0, width: .005, height: 1,
      style: { background: '#456789', hoverBackground: '#00cc66', pressedBackground: '#ff8844' } },
  ];
  const history: UiComponent[] = [
    { id: 'qa_history_area', kind: 'panel', page: 'custom', text: '', x: .1, y: .2, width: .8, height: .6, style: { background: '#15212b' } },
    { id: 'qa_history_row', kind: 'panel', page: 'custom', text: '', parentId: 'qa_history_area', childLayer: 'foreground', x: 0, y: 0, width: 1, height: .15, repeat: { source: 'history', gap: 8, scrollbar: true } },
    { id: 'qa_history_name', kind: 'text', page: 'custom', name: '记录的说话人', text: '说话人', parentId: 'qa_history_row', childLayer: 'foreground', x: 0, y: 0, width: .2, height: 1,
      style: { align: 'right' }, propertyControls: { text: follow('historySpeaker') } },
    { id: 'qa_history_words', kind: 'text', page: 'custom', name: '记录的台词', text: '这里是一条台词记录。', parentId: 'qa_history_row', childLayer: 'foreground', x: .24, y: 0, width: .76, height: 1,
      style: { align: 'left' }, propertyControls: { text: follow('historyDialogue') } },
  ];
  project.ui.customPages = [{ id: 'qa_history', name: '非模态记录', modal: false, components: history }];
  const graph = createUiEventGraph(project, 'ui:say', '底层点击统计');
  const event = ensureUiClickEvent(project, graph, 'qa_under', 'ui:say');
  const read = blueprintNodeDefaults('getVariable'), increment = blueprintNodeDefaults('math'), write = blueprintNodeDefaults('setVariable');
  Object.assign(read.properties, { scope: 'project', variableId: 'under_count' });
  increment.properties.b = 1;
  Object.assign(write.properties, { scope: 'project', variableId: 'under_count' });
  graph.nodes.push(read, increment, write);
  synchronizeBlueprintNodeValuePins(project, graph, read);
  synchronizeBlueprintNodeValuePins(project, graph, write);
  for (const args of [[read.id, 'value', increment.id, 'a'], [increment.id, 'result', write.id, 'value'], [event.id, 'exec', write.id, 'exec_in']] as const) {
    const problem = connectBlueprintPins(graph, args[0], args[1], args[2], args[3]);
    if (problem) throw new Error(problem);
  }
  synchronizeBlueprintSignatures(project);
  return project;
}
