import type { Project, UiComponent } from './model';

export function installDefaultBackgroundSource(project: Project, identity: (prefix: string) => string) {
  const runtime = project.gameRuntime;
  if (!runtime) throw new Error('默认背景音乐需要游戏常驻对象。');
  let page = project.ui.customPages.find(candidate => candidate.id === runtime.pageId);
  if (!page) {
    if (runtime.pageId) throw new Error('常驻对象画布已不存在。');
    page = { id: identity('page'), name: '常驻对象画布', modal: false, components: [], opening: { presentation: 'overlay', wait: false, input: 'controls', lifetime: 'game', closeOnEscape: false, autoClose: 0 } };
    project.ui.customPages.push(page); runtime.pageId = page.id;
  }
  const existing = page.components.find(component => component.audioSource?.background);
  if (existing) return existing;
  const root: UiComponent = { id: identity('ui_object'), page: 'custom', kind: 'panel', objectRoot: true, name: '背景音乐', text: '', x: 0, y: 0, width: 0, height: 0 };
  const source: UiComponent = { id: identity('ui'), page: 'custom', kind: 'panel', objectId: root.id, name: '背景音乐', text: '', x: 0, y: 0, width: 1, height: 1,
    audioSource: { version: 1, mixer: 'music', autoplay: false, loop: true, volume: 1, fadeIn: .3, fadeOut: .3, background: true } };
  page.components.push(root, source);
  runtime.objects.push({ id: identity('runtime_object'), name: root.name!, uiObjectId: root.id, components: [] });
  project.schemaVersion = 48;
  return source;
}
