import assert from 'node:assert/strict';
import test from 'node:test';
import { createProject } from '../src/core/model';
import { resolveShowExpressionField } from '../src/core/show-expression-field';
import { groupSummaryKeyframes } from '../src/core/summary-keyframes';

function sampleProject() {
  const project = createProject('表情引用测试');
  project.characters = [
    {
      id: 'hero',
      name: '晓岚',
      color: '#58a5cf',
      defaultExpressionId: 'normal',
      expressions: [
        { id: 'normal', name: '通常', assetId: 'p1' },
        { id: 'ai_expression_f7a7249abf6e4b9ddb2e', name: '微笑', assetId: 'p2' },
      ],
    },
    {
      id: 'guest',
      name: '旅人',
      color: '#d49561',
      expressions: [{ id: 'normal', name: '通常', assetId: 'p3' }],
    },
  ];
  return project;
}

test('groupSummaryKeyframes groups frames within epsilon tolerance in sorted order', () => {
  const groups = groupSummaryKeyframes([
    { at: 1, entry: 'rotation-2' },
    { at: 0, entry: 'x-1' },
    { at: 1 + 1e-9, entry: 'x-2' },
    { at: 0.5, entry: 'opacity-1' },
    { at: Number.NaN, entry: 'ignored' },
  ]);
  assert.deepEqual(groups, [
    { at: 0, entries: ['x-1'] },
    { at: 0.5, entries: ['opacity-1'] },
    { at: 1, entries: ['rotation-2', 'x-2'] },
  ]);
});

test('resolveShowExpressionField uses select with expression names and stable IDs for current speaker', () => {
  const field = resolveShowExpressionField(sampleProject(), '', 'hero', 'ai_expression_f7a7249abf6e4b9ddb2e');
  assert.equal(field.kind, 'select');
  if (field.kind !== 'select') return;
  assert.equal(field.missing, false);
  assert.equal(field.legacyName, false);
  assert.equal(field.extraOption, undefined);
  assert.equal(field.value, 'ai_expression_f7a7249abf6e4b9ddb2e');
  assert.deepEqual(field.options, [
    { value: 'normal', label: '通常' },
    { value: 'ai_expression_f7a7249abf6e4b9ddb2e', label: '微笑' },
  ]);
});

test('resolveShowExpressionField preserves legacy name references without losing the saved value', () => {
  const field = resolveShowExpressionField(sampleProject(), '', 'hero', '微笑');
  assert.equal(field.kind, 'select');
  if (field.kind !== 'select') return;
  assert.equal(field.missing, false);
  assert.equal(field.legacyName, true);
  assert.deepEqual(field.extraOption, { value: '微笑', label: '微笑（名称引用）' });
});

test('resolveShowExpressionField annotates missing expression references cleanly and preserves raw value', () => {
  const otherCharacter = resolveShowExpressionField(sampleProject(), '', 'guest', 'ai_expression_f7a7249abf6e4b9ddb2e');
  assert.equal(otherCharacter.kind, 'select');
  if (otherCharacter.kind === 'select') {
    assert.equal(otherCharacter.missing, true);
    assert.deepEqual(otherCharacter.extraOption, {
      value: 'ai_expression_f7a7249abf6e4b9ddb2e',
      label: '缺失表情（属于晓岚：微笑）',
    });
  }

  const staleGenerated = resolveShowExpressionField(sampleProject(), '', 'hero', 'ai_expression_deadbeef1234');
  assert.equal(staleGenerated.kind, 'select');
  if (staleGenerated.kind === 'select') {
    assert.equal(staleGenerated.missing, true);
    assert.deepEqual(staleGenerated.extraOption, {
      value: 'ai_expression_deadbeef1234',
      label: '缺失表情（原引用已失效）',
    });
  }

  const staleName = resolveShowExpressionField(sampleProject(), 'hero', undefined, '生气');
  assert.equal(staleName.kind, 'select');
  if (staleName.kind === 'select') {
    assert.equal(staleName.missing, true);
    assert.deepEqual(staleName.extraOption, { value: '生气', label: '缺失表情：生气' });
  }
});

test('resolveShowExpressionField keeps name input and suggestions when no speaker or character is known', () => {
  const field = resolveShowExpressionField(sampleProject(), '', undefined, 'ai_expression_f7a7249abf6e4b9ddb2e');
  assert.equal(field.kind, 'input');
  if (field.kind !== 'input') return;
  assert.equal(field.displayValue, '微笑');
  assert.equal(field.resolvedId, 'ai_expression_f7a7249abf6e4b9ddb2e');
  assert.deepEqual(field.suggestions, ['通常', '微笑']);
});
