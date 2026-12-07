import { createProject, type UiComponent } from '../../src/core/model';
import { systemPagesProjectFormat } from '../../src/core/project-format';
import { baseConfirmationInterface } from '../../src/core/ui-confirmation-schema';
import { builtinUiPages, type BuiltinUiPage } from '../../src/core/ui-page-catalog';

export function systemPresenterFixture() {
  const project = createProject('系统宿主验收');
  project.schemaVersion = systemPagesProjectFormat;
  project.ui.systemPageDefaults = {};
  project.ui.pageInterfaces ??= {};
  const widgets: Partial<Record<BuiltinUiPage, UiComponent['kind']>> = { preferences: 'preference', voiceSettings: 'preference', history: 'historyList', pause: 'pauseMenu', gallery: 'galleryGrid', musicRoom: 'musicTrackList', voiceCollection: 'voiceCollection', flowchart: 'flowchart', chapterSelect: 'chapterList', staff: 'staffRoll', gameOver: 'gameOver', chapterTitle: 'chapterTitle' };
  for (const role of Object.keys(builtinUiPages) as BuiltinUiPage[]) {
    const id = `present_${role.toLowerCase()}`;
    const component = (key: string, kind: UiComponent['kind'], props: Partial<UiComponent> = {}): UiComponent => ({ id: `${id}_${key}`, kind, page: 'custom', text: '', x: .12, y: .27, width: .76, height: .48, ...props });
    const root = component('root', 'panel', { x: 0, y: 0, width: 1, height: 1, objectRoot: true,
      scriptBehaviors: [{ id: `${id}_host`, event: 'show', graphId: '', inputs: {}, builtin: { type: 'systemPresenter', version: 1, fields: { role } } }] });
    const components = [root, component('mark', 'text', { name: '验收页名', y: .08, height: .1, text: `系统用途：${builtinUiPages[role].name}` })];
    if (role === 'main') components.push(component('begin', 'button', { action: 'start', text: '从自定义标题开始' }));
    if (role === 'say') components.push(component('words', 'text', { binding: 'dialogue', y: .7, height: .17 }));
    if (role === 'choice') components.push(component('list', 'choiceList'));
    if (role === 'save') components.push(component('slots', 'saveSlots', { list: { columns: 2, rows: 1, pageCount: 2 } }));
    if (role === 'keyboard') components.push(component('keys', 'keyboard', { height: .65 }));
    if (role === 'messageBox') components.push(component('message', 'text', { binding:'confirmation', height: .13 }), component('yes', 'button', { action: 'confirmYes', text: '同意请求', y: .5, width: .32, height: .11 }), component('no', 'button', { action: 'confirmNo', text: '取消请求', x: .56, y: .5, width: .32, height: .11 }));
    const widget = widgets[role];
    if (widget) components.push(component('widget', widget, role === 'preferences' ? { preference: 'musicVolume', text: '音乐音量', height: .12 } : role === 'voiceSettings' ? { preference: 'characterVolume', text: '旁白音量', height: .12 } : role === 'staff' ? { text: '系统宿主演示制作组' } : {}));
    if (role === 'messageBox') project.ui.pageInterfaces[id] = baseConfirmationInterface();
    project.ui.customPages.push({ id, name: '替代' + builtinUiPages[role].name, modal: role === 'messageBox', ...(role === 'messageBox' ? { opening: { presentation: 'overlay' as const, wait: true, input: 'block' as const, closeOnEscape: true } } : {}), components });
    project.ui.systemPageDefaults[role] = id;
  }
  const source = project.ui.customPages.find(page => page.id === 'present_messagebox')!;
  const alternate = structuredClone(source);
  alternate.id = 'present_route'; alternate.name = '恢复设置专用确认';
  for (const component of alternate.components) {
    component.id = component.id.replace('present_messagebox', alternate.id);
    for (const mount of component.scriptBehaviors ?? []) mount.id = mount.id.replace('present_messagebox', alternate.id);
  }
  project.ui.customPages.push(alternate);
  project.ui.pageInterfaces[alternate.id] = baseConfirmationInterface();
  const mixed = structuredClone(project.ui.customPages.find(page => page.id === 'present_preferences')!);
  mixed.id = 'ordinary_settings_history'; mixed.name = '一般资料页';
  for (const component of mixed.components) {
    component.id = component.id.replace('present_preferences', mixed.id);
    for (const mount of component.scriptBehaviors ?? []) mount.id = mount.id.replace('present_preferences', mixed.id);
  }
  mixed.components[0].scriptBehaviors!.push({ id: 'ordinary_history_presenter', event: 'show', graphId: '', inputs: {}, builtin: { type: 'systemPresenter', version: 1, fields: { role: 'history' } } });
  mixed.components.push({ id: 'ordinary_history_records', page: 'custom', kind: 'historyList', text: '', x: .12, y: .45, width: .76, height: .42 });
  project.ui.customPages.push(mixed);
  project.ui.confirmation = { routes: { resetPreferences: { pageId: alternate.id, message: '专用设置确认' } } };
  const line = project.nodes.find(node => node.kind === 'passage')!;
  if (line.kind === 'passage') line.lines[0].text = '宿主验收起点。';
  return project;
}
