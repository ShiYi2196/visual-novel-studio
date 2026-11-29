import { validScriptValue, type ScriptCapabilities, type ScriptJournal, type ScriptWrite } from './behavior-script';
import type { BlueprintUiPropertyAssignment } from './blueprint-ui-property-batch';

export interface UiPropertyWriteGroup {
  id: string;
  assignments: readonly BlueprintUiPropertyAssignment[];
}

export function uiScriptComponentWriteGroups(writes: readonly ScriptWrite[], targets: ReadonlySet<string>): UiPropertyWriteGroup[] {
  const grouped = new Map<string, Map<ScriptWrite['property'], BlueprintUiPropertyAssignment>>();
  for (const { componentId, property, value } of writes) {
    if (!targets.has(componentId)) throw new Error('脚本只能写入本次实例公开的目标组件。');
    const assignments = grouped.get(componentId) ?? new Map<ScriptWrite['property'], BlueprintUiPropertyAssignment>();
    assignments.set(property, { property, value, writeMode: 'override' });
    grouped.set(componentId, assignments);
  }
  return [...grouped].map(([id, assignments]) => ({ id, assignments: [...assignments.values()] }));
}

export function validateUiScriptJournal(journal: ScriptJournal, capabilities: ScriptCapabilities): void {
  const count = journal.writes.length + journal.variableWrites.length + journal.stateWrites.length + journal.messages.length;
  if (count > 1024) throw new Error('单次组件事务最多 1024 项修改或消息。');
  for (const write of journal.writes) {
    const target = Object.hasOwn(capabilities.components ?? {}, write.componentId) ? capabilities.components?.[write.componentId] : undefined;
    if (!target?.write?.includes(write.property) || !validScriptValue(write.value, write.property === 'text' ? 'string' : 'number')) throw new Error('组件事务包含未声明或无效的目标写入。');
  }
  for (const write of journal.variableWrites) {
    const declaration = Object.values(capabilities.variables ?? {}).find(variable => variable.id === write.id && variable.access === 'readWrite');
    if (!declaration || !validScriptValue(write.value, declaration.type)) throw new Error('组件事务包含未声明或无效的变量写入。');
  }
  for (const write of journal.stateWrites) {
    const declaration = Object.hasOwn(capabilities.state ?? {}, write.id) ? capabilities.state?.[write.id] : undefined;
    if (!declaration || !validScriptValue(write.value, declaration.type) || declaration.itemType && Array.isArray(write.value) && write.value.some(item => !validScriptValue(item, declaration.itemType!))) throw new Error('组件事务包含未声明或无效的实例状态写入。');
  }
  for (const message of journal.messages) {
    const declaration = Object.hasOwn(capabilities.messages ?? {}, message.name) ? capabilities.messages?.[message.name] : undefined;
    if (!declaration || !validScriptValue(message.value, declaration.type ?? 'void')) throw new Error('组件事务包含未声明或无效的消息。');
  }
}

export interface UiScriptAtomicHost<Prepared> {
  prepare: (journal: ScriptJournal) => Prepared;
  commit: (prepared: Prepared) => void;
}

export function commitUiScriptJournal<Prepared>(journal: ScriptJournal, capabilities: ScriptCapabilities, host: UiScriptAtomicHost<Prepared>): void {
  validateUiScriptJournal(journal, capabilities);
  const snapshot = structuredClone(journal);
  const prepared = host.prepare(snapshot);
  if (prepared && typeof prepared === 'object' && 'then' in prepared && typeof prepared.then === 'function') throw new Error('组件事务准备必须同步完成，不能返回异步任务。');
  host.commit(prepared);
}
