import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import ts from 'typescript';
import { cloneData } from '../src/core/clone-data';
import { cloneData as compatibleClone } from '../src/core/project-mutation';
import { Immer } from 'immer';

function runtimeImports(file: string) {
  const output = ts.transpileModule(readFileSync(file, 'utf8'), { compilerOptions: { module: ts.ModuleKind.ESNext, jsx: ts.JsxEmit.ReactJSX, target: ts.ScriptTarget.ES2022 } }).outputText;
  const tree = ts.createSourceFile(file, output, ts.ScriptTarget.Latest, true);
  return tree.statements.flatMap(statement => (ts.isImportDeclaration(statement) || ts.isExportDeclaration(statement)) && statement.moduleSpecifier && ts.isStringLiteral(statement.moduleSpecifier) ? [statement.moduleSpecifier.text] : []);
}

test('foundation copying and icon controls cannot import project mutation or editor business modules', () => {
  assert.deepEqual(runtimeImports('src/core/clone-data.ts'), ['immer']);
  assert.deepEqual(runtimeImports('src/renderer/IconButton.tsx'), ['react/jsx-runtime']);
  assert.ok(!runtimeImports('src/renderer/StoryPlaybackFields.tsx').includes('./components'));
  assert.ok(!runtimeImports('src/renderer/GameRuntimeVolumeList.tsx').includes('./GameRuntimeLogicEditor'));
  assert.ok(!runtimeImports('src/renderer/RuntimeBindingField.tsx').includes('./GameRuntimeLogicEditor'));
});

test('legacy clone export retains draft-aware deep copy, collections, cycles and native failure semantics', () => {
  assert.equal(compatibleClone, cloneData);
  const transaction = new Immer({ autoFreeze: false });
  const before = { count: 1 };
  transaction.produce(before, draft => {
    draft.count = 2;
    const container: { entry: typeof draft; map: Map<string, typeof draft>; set: Set<typeof draft>; self?: unknown } = { entry: draft, map: new Map([['value', draft]]), set: new Set([draft]) };
    container.self = container;
    const result = cloneData(container);
    assert.equal(result.self, result); assert.equal(result.map.get('value')?.count, 2); assert.equal([...result.set][0].count, 2);
    result.entry.count = 9; assert.equal(draft.count, 2);
  });
  assert.equal(before.count, 1);
  assert.throws(() => cloneData({ action: () => undefined }), { name: 'DataCloneError' });
});
