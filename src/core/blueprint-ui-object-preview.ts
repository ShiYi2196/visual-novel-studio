import type { BlueprintGraph, BlueprintNode, BlueprintPin, Project, UiComponent } from './model';
import { resolveUiBlueprintMember, resolveUiBlueprintObject, uiBlueprintObjectProblems } from './ui-blueprint-object-reference';
import { uiGraphOnPage } from './ui-logic';

interface ReferencePage { id: string; instance: number }
interface Target<Page> { page: Page; root: string; id: string; kind?: UiComponent['kind']; epochs: string }

export function previewUiObjectReferences<Page extends ReferencePage>(project: Project, host: {
  owner: () => Page | undefined; peers: (page: Page) => readonly UiComponent[];
  epochs: (page: Page, id: string) => string | undefined; multiple: (page: Page) => boolean;
}) {
  const tokens = new Map<string, string>(), targets = new Map<string, Target<Page>>();
  const authored = new WeakMap<BlueprintNode, boolean>();
  let prefix: string | undefined;
  const reference = (value: unknown) => typeof value === 'string' ? targets.get(value) : undefined;
  const live = (target: Target<Page>) => {
    if (host.owner() !== target.page || host.epochs(target.page, target.id) !== target.epochs) return false;
    const peers = host.peers(target.page);
    return !!(target.kind ? resolveUiBlueprintMember(peers, target.root, target.id, target.kind) : resolveUiBlueprintObject(peers, target.id));
  };
  return {
    id: (value: unknown) => reference(value)?.id,
    port(type: BlueprintPin['dataType'], value: unknown): boolean | undefined {
      const target = reference(value);
      return target ? type === 'component' || type === 'uiObject' && !target.kind : type === 'uiObject' ? false : undefined;
    },
    consume(value: string, operation: BlueprintNode['type']): string {
      const target = reference(value);
      if (!target) return value;
      if (!live(target)) throw new Error('原页面实例、对象或组件已失效，不能使用另一实例的同名目标。');
      if (operation !== 'getUiDefault' && operation !== 'playUiAnimationPreset' && host.multiple(target.page)) {
        throw new Error('同一页面有多个活动实例，此操作使用共享的控件状态，不能安全定位到原实例。');
      }
      return target.id;
    },
    read(graph: BlueprintGraph, node: BlueprintNode, input: unknown): string | undefined {
      const page = host.owner();
      if (!page || node.properties.pageId !== page.id || graph.uiPageId !== page.id || !uiGraphOnPage(project, graph, page.id)) return;
      if (!authored.has(node)) authored.set(node, !uiBlueprintObjectProblems(project, graph, node).length);
      if (!authored.get(node)) return;
      const peers = host.peers(page);
      const parent = node.type === 'getUiObjectComponent' ? reference(input) : undefined;
      if (node.type === 'getUiObjectComponent' && (!parent || parent.kind || !live(parent))) return;
      const component = parent ? resolveUiBlueprintMember(peers, parent.id, node.properties.memberId, node.properties.memberKind) : resolveUiBlueprintObject(peers, input);
      if (!component) return;
      const epochs = host.epochs(page, component.id);
      if (epochs === undefined) return;
      const root = parent?.id ?? component.id, kind = parent ? component.kind : undefined;
      const key = JSON.stringify([page.instance, root, component.id, kind, epochs]);
      const existing = tokens.get(key);
      if (existing) return existing;
      prefix ??= '\u0000ui-reference:' + crypto.randomUUID() + ':';
      const token = prefix + tokens.size;
      tokens.set(key, token); targets.set(token, { page, root, id:component.id, kind, epochs });
      return token;
    },
  };
}

export type PreviewUiObjectReferences = ReturnType<typeof previewUiObjectReferences>;
