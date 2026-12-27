import { validateProject } from '../src/core/validate';
import test from 'node:test';
import assert from 'node:assert/strict';
import { createBlueprintUiPropertyBatchRuntimeFixture } from '../scripts/lib/blueprint-ui-property-batch-runtime-fixture';
import { blueprintUiPropertyDefinition, blueprintUiPropertyPins, setBlueprintUiPropertyRows } from '../src/core/blueprint-ui-property-batch';

test('前台及任务蓝图的批量写入行均通过工程校验，校验不改变原数据', () => {
  const f = createBlueprintUiPropertyBatchRuntimeFixture(), before = structuredClone(f.project);
  assert.deepEqual(validateProject(f.project).filter(issue => issue.severity === 'error'), []);
  assert.deepEqual(f.project, before);
});

test('批量写入重排后仍按当前顺序生成原有行的引脚', () => {
  const f = createBlueprintUiPropertyBatchRuntimeFixture(), definition = blueprintUiPropertyDefinition(f.snapshot);
  setBlueprintUiPropertyRows(f.snapshot, [...definition.rows!].reverse());
  const inputs = blueprintUiPropertyPins(f.snapshot)!.filter(pin => pin.direction === 'input' && pin.dataType !== 'exec');
  assert.deepEqual(inputs.map(pin => pin.id), ['componentId', 'value_row_2', 'value_row_1', 'value_row_0']);
});

test('工程校验拒绝损坏的前台及任务属性写入定义', () => {
  for (const kind of ['version', 'json', 'empty', 'unknown', 'mode', 'duplicate'] as const) {
    const f = createBlueprintUiPropertyBatchRuntimeFixture();
    for (const target of [f.snapshot, f.taskBatch]) {
      if (kind === 'version') target.properties.propertyBatchVersion = 99;
      else if (kind === 'json') target.properties.propertyWrites = '{invalid';
      else if (kind === 'empty') target.properties.propertyWrites = '[]';
      else {
        const rows = blueprintUiPropertyDefinition(target).rows!;
        if (kind === 'unknown') rows[0].property = 'deletedProperty';
        if (kind === 'mode') rows[0].writeMode = 'silentlyIgnore';
        if (kind === 'duplicate') rows[1].property = rows[0].property;
        target.properties.propertyWrites = JSON.stringify(rows);
      }
    }
    assert.ok(validateProject(f.project).some(issue => issue.severity === 'error'), kind);
  }
});
