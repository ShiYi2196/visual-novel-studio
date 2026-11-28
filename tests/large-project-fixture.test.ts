import assert from 'node:assert/strict';
import test from 'node:test';
import { projectSchema, targets } from '../src/core/model';
import { applyTextScript, projectToText } from '../src/core/text-script';
import { compileProject } from '../src/runtime/compiler';
import { largeProjectFixture, largeProjectIds, largeProjectOptions, largeProjectSize, largeProjectVoiceWav } from './fixtures/large-project';

test('百章长篇夹具确定可复现，包含16000句和可解析的跨章控制流', () => {
  const project = largeProjectFixture();
  assert.deepEqual(project, largeProjectFixture());
  assert.deepEqual(largeProjectSize(project), { chapters: 100, scenes: 200, nodes: 2006, passages: 2000, lines: 16000, characters: 6, assets: 1 });
  assert.equal(projectSchema.safeParse(project).success, true);
  const ids = new Set(project.nodes.map(node => node.id));
  const lines = project.nodes.flatMap(node => node.kind === 'passage' ? node.lines : []);
  assert.equal(ids.size, project.nodes.length);
  assert.equal(new Set(lines.map(line => line.id)).size, 16000);
  for (const node of project.nodes) for (const target of targets(node)) if (target.target) assert.ok(ids.has(target.target), `${node.id}/${target.port} 目标缺失`);
  const call = project.nodes.find(node => node.kind === 'call')!;
  assert.equal(call.target, largeProjectIds.passage(99, 1, 9));
  const called = project.nodes.find(node => node.id === call.target)!;
  assert.ok(called.kind === 'passage');
  assert.equal(called.next, 'large_return');
  const beforeCalled = project.nodes.find(node => node.id === largeProjectIds.passage(99, 1, 8))!;
  assert.ok(beforeCalled.kind === 'passage');
  assert.equal(beforeCalled.next, 'large_end');
  assert.ok(lines.some(line => line.voiceId === 'large_voice' && line.actions.length > 0));
  const audio = largeProjectVoiceWav();
  assert.equal(audio.subarray(0, 4).toString(), 'RIFF');
  assert.equal(audio.readUInt32LE(40), audio.length - 44);
});

test('长篇夹具可缩放，文本模式往返和编译保留台词与调用身份', () => {
  const original = largeProjectFixture({ chapters: 3, scenesPerChapter: 2, passagesPerScene: 3, linesPerPassage: 4 });
  const project = projectSchema.parse(JSON.parse(JSON.stringify(original)));
  const text = projectToText(project);
  const parsed = applyTextScript(project, text);
  assert.deepEqual(parsed.issues.filter(issue => issue.severity === 'error'), []);
  const content = (value: typeof project) => new Map(value.nodes.map(node => [node.id, node]));
  const originalNodes = content(project), parsedNodes = content(parsed.project);
  assert.deepEqual(new Set(parsedNodes.keys()), new Set(originalNodes.keys()));
  for (const [id, node] of originalNodes) {
    const actual = parsedNodes.get(id)!;
    assert.equal(actual.kind, node.kind);
    assert.deepEqual(targets(actual), targets(node));
    if (node.kind === 'passage') {
      assert.ok(actual.kind === 'passage');
      assert.deepEqual(actual.lines, node.lines);
    }
  }
  const compiled = compileProject(parsed.project);
  assert.deepEqual(compiled.diagnostics.filter(issue => issue.severity === 'error'), []);
  assert.ok(compiled.files['game/story.rpy'].includes(project.nodes.find(node => node.kind === 'passage')!.lines[0].text));
});

test('长篇夹具在建立数组前拒绝不合法或无界规模', () => {
  for (const options of [{ chapters: 0 }, { chapters: 1 }, { linesPerPassage: 1 }, { passagesPerScene: 2 }, { scenesPerChapter: 1.5 }, { chapters: Number.NaN }, { chapters: 201 }, { chapters: 100, scenesPerChapter: 100, passagesPerScene: 20 }]) {
    assert.throws(() => largeProjectOptions(options));
  }
});
