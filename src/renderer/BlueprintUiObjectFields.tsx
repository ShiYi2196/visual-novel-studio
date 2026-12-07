import { resolveUiBlueprintMember, resolveUiBlueprintObject, uiBlueprintObjectInput, uiBlueprintObjectPage } from '../core/ui-blueprint-object-reference';
import { componentName, uiInstalledComponentType } from '../core/ui-names';
import type { BlueprintFieldProps } from './BlueprintNodeFields';
import { Field } from './components';

export function BlueprintUiObjectFields({ project, graph, node, edit }: BlueprintFieldProps) {
  const peers = uiBlueprintObjectPage(project, graph), root = node.type === 'getUiObject';
  const source = !root ? uiBlueprintObjectInput(graph, node, 'object') : undefined;
  const owner = source?.type === 'getUiObject' && source.properties.pageId === graph.uiPageId ? resolveUiBlueprintObject(peers, source.properties.objectId) : undefined;
  const choices = peers.filter(peer => root ? peer.objectRoot && resolveUiBlueprintObject(peers, peer.id) : owner && peer.objectId === owner.id && resolveUiBlueprintMember(peers, owner.id, peer.id, peer.kind));
  const names = choices.map(peer => componentName(peer)), counts = new Map<string, number>(), seen = new Map<string, number>();
  for (const name of names) counts.set(name, (counts.get(name) ?? 0) + 1);
  const options = choices.map((peer, index) => {
    const name = names[index], number = (seen.get(name) ?? 0) + 1; seen.set(name, number);
    const kind = root ? undefined : uiInstalledComponentType(peer);
    return <option key={peer.id} value={peer.id}>{name}{counts.get(name)! > 1 && ` (${number})`}{kind && kind !== name && ` · ${kind}`}</option>;
  });
  const field = root ? 'objectId' : 'memberId', label = root ? '界面对象' : '实挂组件', selected = String(node.properties[field] ?? '');
  const valid = choices.some(peer => peer.id === selected && (root || peer.kind === node.properties.memberKind)) && node.properties.pageId === graph.uiPageId;
  return <Field label={label}><select aria-label={label} value={valid ? selected : ''} disabled={!root && !owner} onChange={event => {
    const choice = choices.find(peer => peer.id === event.currentTarget.value);
    if (choice && graph.uiPageId) edit(target => { target.properties.pageId = graph.uiPageId!; target.properties[field] = choice.id; if (!root) target.properties.memberKind = choice.kind; });
  }}><option value="">{selected && !valid ? '原引用已失效' : !root && !owner ? '需要对象连线' : `选择${label}`}</option>{options}</select></Field>;
}
