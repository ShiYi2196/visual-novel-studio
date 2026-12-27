import assert from 'node:assert/strict';
import type { BlueprintTraceEntry } from '../../src/core/blueprint-trace';
import type { IrValue } from '../../src/core/blueprints/ir';
import { createBlueprintIrVm } from '../../src/core/blueprints/ir-vm';
import type { Project } from '../../src/core/model';
import { compileGodotStory } from '../../src/runtime/godot-story';

export function runGodotBlueprintLine(project: Project, entryId: string, lineId: string, blueprintId: string) {
  const { book, diagnostics } = compileGodotStory(project, { entryId }, 'blueprint-line');
  assert.deepEqual(diagnostics, []);
  assert.equal(book.entryId, entryId);
  const line = book.nodes[book.entryId]?.lines?.[0];
  assert.ok(line);
  assert.equal(line.id, lineId);
  assert.equal(line.actions.length, 1);
  const [action] = line.actions;
  assert.ok(action.kind === 'blueprint');
  assert.equal(action.blueprintId, blueprintId);

  const variables: Record<string, IrValue> = { ...book.variables };
  const entries: BlueprintTraceEntry[] = [];
  const vm = createBlueprintIrVm(book.programs, {
    readState: (scope, key) => scope === 'project' ? variables[key] : undefined,
    writeState(scope, key, value) {
      if (scope !== 'project' || !Object.hasOwn(variables, key) || typeof variables[key] !== typeof value) return false;
      variables[key] = value;
    },
    onDebugPacket(packet) { entries.push(...packet.entries); },
  });
  const result = vm.start(action.blueprintId, action.inputs);
  assert.equal(result.status, 'completed', result.error?.message);
  return { variables, outputs: result.outputs, entries };
}
