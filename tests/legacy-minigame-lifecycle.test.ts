import test from 'node:test';
import assert from 'node:assert/strict';
import { createLegacyMinigameLifecycleFixture } from '../scripts/lib/legacy-minigame-lifecycle-fixture';
import { compileGodotStory } from '../src/runtime/godot-story';

test('旧脚本玩法保留原定义，Godot 拒绝不完整试玩', () => {
  const { project, scriptNode } = createLegacyMinigameLifecycleFixture(), before = structuredClone(project);
  const result = compileGodotStory(project, {}, 'legacy-script');
  assert.ok(result.diagnostics.some(issue => issue.nodeId === scriptNode.id && /已停用.*脚本玩法/.test(issue.message)));
  assert.deepEqual(project, before);
});
