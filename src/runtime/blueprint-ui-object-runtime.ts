import { isUiObjectBlueprintNode } from '../core/blueprint-ui-object-nodes';
import type { BlueprintGraph, Project } from '../core/model';
import { creatorWorkflowProjectFormat } from '../core/project-format';
import { resolveUiBlueprintMember, resolveUiBlueprintObject } from '../core/ui-blueprint-object-reference';
import { uiGraphOnPage, uiPageComponents } from '../core/ui-logic';
import { pythonBlockLiteral } from './literals';

export function createBlueprintUiObjectRuntime(project: Project, graphs: readonly BlueprintGraph[]): string {
  if (project.schemaVersion < creatorWorkflowProjectFormat && !graphs.some(graph => graph.nodes.some(node => isUiObjectBlueprintNode(node.type)))) return '';
  const scopes = new Map<string, string>(), pages = new Map<string, { roots: Set<string>; members: Set<string> }>();
  for (const graph of graphs) {
    const lookups = graph.nodes.filter(node => isUiObjectBlueprintNode(node.type));
    const page = graph.uiPageId;
    if (!lookups.length || !page || graph.kind !== 'ui' || graph.componentDefinition || page.startsWith('ui:') && !uiGraphOnPage(project, graph, page)) continue;
    scopes.set(graph.id, page);
    const targets = pages.get(page) ?? { roots: new Set<string>(), members: new Set<string>() };
    for (const node of lookups) {
      const { pageId, objectId, memberId } = node.properties;
      if (pageId !== page) continue;
      if (node.type === 'getUiObject' && typeof objectId === 'string') targets.roots.add(objectId);
      if (node.type === 'getUiObjectComponent' && typeof memberId === 'string') targets.members.add(memberId);
    }
    pages.set(page, targets);
  }
  const members = Object.fromEntries([...pages].map(([page, targets]) => {
    const components = uiPageComponents(project, page);
    const roots = new Map<string, Map<string, string>>();
    for (const id of targets.roots) if (resolveUiBlueprintObject(components, id)) roots.set(id, new Map());
    for (const id of targets.members) {
      const member = components.find(component => component.id === id);
      const slots = member?.objectId ? roots.get(member.objectId) : undefined;
      if (member && slots && resolveUiBlueprintMember(components, member.objectId, id, member.kind)) slots.set(id, member.kind);
    }
    return [page, Object.fromEntries([...roots].map(([root, items]) => [root, Object.fromEntries(items)]))];
  }));
  return `init python:
    vn_bp_ui_object_pages = ${pythonBlockLiteral(Object.fromEntries(scopes), 1)}
    vn_bp_ui_object_members = ${pythonBlockLiteral(members, 1)}

    class VnBlueprintUiTarget(str):
        def __new__(cls, identity, owner, root, kind, epochs):
            ref = str.__new__(cls, identity)
            ref.owner, ref.root, ref.kind, ref.epochs = owner, root, kind, epochs
            return ref

        def __reduce__(self):
            return type(self), (str(self), self.owner, self.root, self.kind, self.epochs)

    def vn_bp_ui_object_owner(page):
        task = vn_bp_task
        if not task or task.get("page") != page or not vn_bp_task_alive(task) or (vn_ui_lifecycle_context or {}).get("phase") == "closed":
            raise ValueError("界面对象不属于当前页面，或原页面实例已经关闭。")
        owner = vn_ui_interface_key(task)
        record = vn_ui_interface_records.get(owner)
        if not record or record.get("version") != 1 or record.get("closing") or owner in vn_ui_interface_recovery:
            raise ValueError("原页面实例已释放，不能借用另一个实例的界面对象。")
        return owner

    def vn_bp_ui_object_epochs(identity):
        chain = vn_ui_component_lineages.get(identity)
        if not chain: raise ValueError("目标对象或组件的所属层级已失效。")
        return tuple((item, vn_ui_component_epochs.get(item, 0)) for item in chain)

    def vn_bp_ui_object_target(ref, shared_storage=False):
        if not isinstance(ref, VnBlueprintUiTarget): return ref
        page, identity = ref.owner[1], str(ref)
        if vn_bp_ui_object_owner(page) != ref.owner: raise ValueError("界面对象引用来自另一个页面实例。")
        members = vn_bp_ui_object_members.get(page, {}).get(ref.root)
        if members is None or ref.kind is None and identity != ref.root or ref.kind is not None and members.get(identity) != ref.kind:
            raise ValueError("界面对象或其直接挂载的组件已经改变。")
        if vn_bp_ui_object_epochs(identity) != ref.epochs: raise ValueError("目标对象或组件的原实例已失效。")
        if shared_storage and any(key != ref.owner and record.get("page") == page and not record.get("closing") and vn_bp_task_alive(record.get("task")) for key, record in vn_ui_interface_records.items()):
            raise ValueError("同一页面有多个活动实例，此操作使用共享的控件状态，不能安全定位到原实例。")
        return identity

    def vn_bp_ui_object(graph, page, identity):
        if not page or vn_bp_ui_object_pages.get(graph) != page: raise ValueError("界面对象与事件图所属页面或方案不一致。")
        owner = vn_bp_ui_object_owner(page)
        if identity not in vn_bp_ui_object_members.get(page, {}): raise ValueError("当前页面没有此可寻址的界面对象。")
        return VnBlueprintUiTarget(identity, owner, identity, None, vn_bp_ui_object_epochs(identity))

    def vn_bp_ui_object_component(graph, page, ref, member, kind):
        if not isinstance(ref, VnBlueprintUiTarget) or ref.kind is not None: raise ValueError("获取对象组件需要连接有效的界面对象引脚。")
        root = vn_bp_ui_object_target(ref)
        if ref.owner[1] != page or vn_bp_ui_object_pages.get(graph) != page: raise ValueError("对象组件不属于此事件图的页面或方案。")
        members = vn_bp_ui_object_members[page][root]
        if member not in members or members[member] != kind: raise ValueError("所选组件已脱挂、已删除或种类已改变。")
        return VnBlueprintUiTarget(member, ref.owner, root, kind, vn_bp_ui_object_epochs(member))
`;
}
