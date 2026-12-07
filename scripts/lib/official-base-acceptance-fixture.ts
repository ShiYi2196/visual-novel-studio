import type { ExtensionSource } from '../../src/core/extension-package';
import { createProject, type Project } from '../../src/core/model';
import { copyOfficialBaseResource } from '../../src/core/official-base-resources';
import { instantiateUiPrefab } from '../../src/core/ui-prefab';
import { previewUiLogic } from '../../src/core/ui-logic-preview';

export const officialTestPage = 'official_test_page';

export function officialBaseFixture(source: ExtensionSource) {
  let project = createProject('官方基础包实际运行');
  const passage = project.nodes.find(node => node.kind === 'passage')!;
  if (passage.kind === 'passage') passage.lines[0].text = '官方基础包的对白组件正在显示这句台词。';
  project.ui.customPages.push({ id: officialTestPage, name: '我的计数组件', modal: true, background: '#202c3c', components: [] });
  const place = (id: string, pageId: string) => {
    const copied = copyOfficialBaseResource(project, source, 'prefab:' + id);
    project = copied.project;
    const prefabId = copied.keys[0].slice(7);
    const prefab = project.ui.prefabs!.find(item => item.id === prefabId)!;
    const root = instantiateUiPrefab(project, prefabId, pageId, Object.fromEntries(prefab.bindings.map(binding => [binding.id, binding.id])));
    return root;
  };
  for (const [id, page] of [['main', 'main'], ['say', 'say'], ['confirmationmask', 'messageBox'], ['confirmationwindow', 'messageBox']]) {
    place('studio_system_' + id, 'ui:' + page);
    (project.ui.pages ??= {})[page as 'main' | 'say' | 'messageBox'] = { layout: 'custom' };
  }
  const counterRoot = place('studio_base_counter_button', officialTestPage);
  const custom = () => project.ui.customPages.find(page => page.id === officialTestPage)!;
  const counterHost = custom().components.find(item => item.id === counterRoot)!;
  const counterGraph = project.blueprints.find(graph => graph.id === counterHost.scriptBehaviors![0].graphId)!;
  counterGraph.script!.source = counterGraph.script!.source.replace(' + step', ' + step * 2');
  counterGraph.name = '我的双倍计数';
  const counterPrefab = project.ui.prefabInstances!.find(item => item.rootId === counterRoot)!.prefabId;
  const secondRoot = instantiateUiPrefab(project, counterPrefab, officialTestPage, {});
  const countdownRoot = place('studio_base_countdown_label', officialTestPage);
  const roots = [counterRoot, secondRoot, countdownRoot];
  roots.forEach((id, index) => { const item = custom().components.find(item => item.id === id)!; item.x = .15 + index * .27; item.y = .42; });
  custom().components.find(item => item.id === countdownRoot)!.scriptBehaviors![0].inputs.seconds = { source: 'constant', value: 2 };
  const find = (root: string, kind: string) => custom().components.find(item => item.objectId === root && item.kind === kind)!.id;
  const identities = { counterRoot, secondRoot, countdownRoot, firstClick: find(counterRoot, 'button'), secondClick: find(secondRoot, 'button'), firstLabel: find(counterRoot, 'text'), secondLabel: find(secondRoot, 'text'), countdownLabel: find(countdownRoot, 'text') };
  const titleButtons = Object.fromEntries(project.ui.components.filter(item => item.page === 'main' && item.kind === 'button' && item.action).map(item => [item.action!, item.id]));
  return { project, identities, titleButtons };
}

export function officialCounterPreview(project: Project, firstClick: string, labels: string[]) {
  const components = project.ui.customPages.find(page => page.id === officialTestPage)!.components;
  const preview = previewUiLogic(project, components, officialTestPage, {}, [{ kind: 'click', componentId: firstClick }]);
  if (preview.incomplete) throw new Error('官方组件预演未完成。');
  return labels.map(id => preview.components.find(item => item.component.id === id)?.component.text);
}
