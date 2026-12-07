import { createProject, newNode, type StoryNode, type UiComponent } from '../../src/core/model';
import { createUiBuiltinMount } from '../../src/core/ui-builtin-components';
import { uiBuiltinScrollbar } from '../../src/core/ui-builtin-description';
import { requireProjectFormat } from '../../src/core/project-format';

export const scrollbarIds = { flow: 'qa_scroll_flow', horizontal: 'qa_scroll_horizontal', vertical: 'qa_scroll_vertical', empty: 'qa_scroll_empty' } as const;

export function scrollbarFixture(name: string, attached = false) {
  const project = createProject(name);
  project.width = 1280;
  project.height = 800;
  project.ui.pages = { ...project.ui.pages, flowchart: { layout: 'custom' } };
  const sceneId = project.scenes[0].id;
  const end = newNode('end', sceneId);
  end.id = 'scroll_complete';
  project.nodes = Array.from({ length: 6 }, (_, index): StoryNode => ({ id: `scroll_entry_${index}`, sceneId, kind: 'passage', x: index * 240, y: 0,
    name: `验收段落 ${index + 1}`, flowchart: { visible: true }, lines: [{ id: `scroll_line_${index}`, text: '滚动条验收', actions: [] }],
    next: index < 5 ? `scroll_entry_${index + 1}` : end.id,
  }));
  project.entryId = project.nodes[0].id;
  project.nodes.push(end);
  const map: UiComponent = { id: scrollbarIds.flow, name: '验收流程图', kind: 'flowchart', page: 'flowchart', text: '', x: .1, y: .08, width: .65, height: .6,
    list: { layout: 'flow', flowShowControls: false, flowShowVerticalScrollbar: false, lockUnread: false, flowPositions: { scroll_entry_5: { x: 2300, y: 1400 } } },
  };
  const bars: UiComponent[] = [
    { id: scrollbarIds.horizontal, name: '横向独立滚动条', kind: 'panel', objectRoot: true, page: 'flowchart', text: '', x: .12, y: .72, width: .6, height: .04 },
    { id: scrollbarIds.vertical, name: '竖向独立滚动条', kind: 'panel', objectRoot: true, page: 'flowchart', text: '', x: .78, y: .08, width: .025, height: .58 },
    { id: scrollbarIds.empty, name: '未连接滚动条', kind: 'panel', objectRoot: true, page: 'flowchart', text: '', x: .12, y: .81, width: .6, height: .04 },
  ];
  for (const [index, bar] of bars.entries()) {
    if (!attached && index === 0) continue;
    const mount = createUiBuiltinMount(uiBuiltinScrollbar, bar.id);
    mount.builtin.fields.orientation = index === 1 ? 'vertical' : 'horizontal';
    if (index !== 2) mount.builtin.fields.target = map.id;
    bar.scriptBehaviors = [mount];
  }
  requireProjectFormat(project, uiBuiltinScrollbar.minimumProjectFormat);
  project.ui.components = [...bars, map];
  return project;
}
