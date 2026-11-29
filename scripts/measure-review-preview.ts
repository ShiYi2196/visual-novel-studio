import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { promises as fs } from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build, type Plugin } from 'esbuild';
import type { StageAction } from '../src/core/model';

type Modules = typeof import('../src/core/model') & typeof import('../src/core/blueprint') & typeof import('../src/core/blueprint-authoring')
  & typeof import('../src/core/project-resources') & typeof import('../src/core/visual-object') & typeof import('../src/core/performance-timeline')
  & typeof import('../src/core/line-preview-cache');
type Snapshot = ReturnType<ReturnType<Modules['createLinePreviewReader']>>;
type Variant = 'baseline' | 'current';
type Sample = { ms: number; modelCallCount: number; modelCalls: string[] };
const root = fileURLToPath(new URL('../', import.meta.url));
const evidence = path.join(root, 'artifacts', 'code-review-fixes-2026-11-29');
const require = createRequire(import.meta.url);
const sha256 = (value: string) => createHash('sha256').update(value).digest('hex');
const git = (...args: string[]) => execFileSync('git', args, { cwd: root, encoding: 'utf8', windowsHide: true, maxBuffer: 8 * 1024 * 1024 });
const commit = git('rev-parse', '--verify', '39f621d^{commit}').trim();
const clock = globalThis as typeof globalThis & { __vnsReviewTimelineModel?: (graphId: string) => void };
const entry = ['model', 'blueprint', 'blueprint-authoring', 'project-resources', 'visual-object', 'performance-timeline', 'line-preview-cache']
  .map(name => `export * from './src/core/${name}.ts';`).join('\n');

async function loadVariant(variant: Variant) {
  const sources: Record<string, string> = {};
  const hooks: Plugin = { name: 'review-preview-' + variant, setup(builder) {
    builder.onLoad({ filter: /[\\/](?:src|scripts[\\/]lib)[\\/].+\.tsx?$/ }, async args => {
      const relative = path.relative(root, args.path).replaceAll('\\', '/');
      if (!relative.startsWith('src/') && !relative.startsWith('scripts/lib/')) return;
      const source = variant === 'baseline' ? git('show', `${commit}:${relative}`) : await fs.readFile(args.path, 'utf8');
      sources[relative] = sha256(source);
      let contents = source;
      if (relative === 'src/core/performance-timeline.ts') {
        const signature = /^export function performanceTimeline\(project: Project, graph: BlueprintGraph[^)]*\) \{$/gm;
        assert.equal([...source.matchAll(signature)].length, 1);
        contents = source.replace(signature, '$&\n  globalThis.__vnsReviewTimelineModel?.(graph.id);');
      }
      return { contents, loader: args.path.endsWith('.tsx') ? 'tsx' : 'ts', resolveDir: path.dirname(args.path) };
    });
  } };
  const compiled = await build({ stdin: { contents: entry, resolveDir: root, loader: 'ts' }, bundle: true, write: false, platform: 'node', packages: 'external', format: 'cjs', target: 'node22', logLevel: 'silent', plugins: [hooks] });
  const code = compiled.outputFiles[0].text, module = { exports: {} };
  assert.ok(sources['src/core/performance-timeline.ts']);
  new Function('module', 'exports', 'require', code)(module, module.exports, require);
  return { api: module.exports as Modules, bundleSha256: sha256(code), sourceSha256: Object.fromEntries(Object.entries(sources).sort(([left], [right]) => left.localeCompare(right))) };
}

function fixture(api: Modules, librarySize: number, mode: 'background' | 'nestedTimeline' | 'displayedLayout') {
  let project = api.createProject('P02 预演依赖计数');
  project.assets.push({ id: 'room', name: '背景', kind: 'image', path: 'assets/room.png' });
  const timeline = (actions: StageAction[], name: string) => {
    const graph = api.blueprintFromPerformance(project, actions, name), clips = graph.nodes.slice(1);
    for (const node of clips) if (node.type === 'callFunction') node.properties.wait = false;
    const previous = graph.nodes.at(-1)!, tail = api.blueprintNodeDefaults('delay');
    graph.nodes.push(tail);
    assert.equal(api.connectBlueprintPins(graph, previous.id, previous.type === 'event' ? 'exec' : 'exec_out', tail.id, 'exec_in'), undefined);
    graph.timelineComponent = true;
    graph.timeline = { tailNodeId: tail.id, tracks: clips.map((_, index) => ({ id: `track_${index}`, name: `轨道 ${index}` })), clips: clips.map((node, index) => ({ nodeId: node.id, trackId: `track_${index}` })) };
    api.addProjectGraphs(project, graph);
    return graph;
  };
  const title = (text: string) => ({ ...api.createVisualObject('text'), text, duration: 2, wait: false });
  const library = Array.from({ length: librarySize }, (_, index) => timeline(Array.from({ length: 4 }, (_, clip) => title(`未引用 ${index}/${clip}`)), `未引用 ${index}`));
  let actions: StageAction[] = [{ kind: 'background', assetId: 'room', transition: 'none' }];
  const called: string[] = [];
  if (mode !== 'background') {
    const leaf = timeline([title('实际演出')], '实际演出');
    called.push(leaf.id);
    const active = mode === 'nestedTimeline' ? timeline([{ kind: 'blueprint', blueprintId: leaf.id }], '上层调用') : leaf;
    if (active !== leaf) called.push(active.id);
    if (mode === 'displayedLayout') project = api.timelinePreviewLayout(project, leaf, api.performanceTimeline(project, leaf));
    actions = [{ kind: 'blueprint', blueprintId: active.id }];
  }
  const node = project.nodes.find(node => node.kind === 'passage')!;
  node.lines[0] = { ...node.lines[0], id: 'line_review', text: '用于验收的台词', actions };
  const selection = { nodeId: node.id, lineId: node.lines[0].id };
  return { project, selection, called, library: library.map(graph => graph.id) };
}

const timestamp = new Date().toISOString();
const outputFlag = process.argv.indexOf('--output');
if (outputFlag >= 0 && !process.argv[outputFlag + 1]) throw new Error('--output requires a report path');
const output = path.resolve(root, outputFlag >= 0 ? process.argv[outputFlag + 1] : path.join(evidence, 'validation', `preview-performance-${timestamp.replaceAll(':', '-')}.json`));
const fromEvidence = path.relative(evidence, output);
assert.ok(fromEvidence && fromEvidence !== '..' && !fromEvidence.startsWith('..' + path.sep) && !path.isAbsolute(fromEvidence), 'The report must stay under the review evidence directory.');

const baseline = await loadVariant('baseline'), current = await loadVariant('current');
const samplesPerVariant = 7, warmupsPerVariant = 2;
const cases = [];
for (const [mode, librarySize] of [['background', 0], ['background', 1], ['background', 24], ['nestedTimeline', 24], ['displayedLayout', 24]] as const) {
  const { project, selection, called, library } = fixture(current.api, librarySize, mode);
  const hash = sha256(JSON.stringify(project));
  const names = new Map<string, string>(current.api.projectGraphs(project).map(graph => [graph.id, graph.name]));
  const expected: Record<Variant, string[]> = { baseline: [...library, ...called], current: mode === 'displayedLayout' ? [] : called };
  const samples: Record<Variant, Sample[]> = { baseline: [], current: [] };
  let result: Snapshot | undefined;
  for (let round = 0; round < warmupsPerVariant + samplesPerVariant; round++) {
    const order: Variant[] = round % 2 ? ['current', 'baseline'] : ['baseline', 'current'];
    for (const variant of order) {
      const modelIds: string[] = [];
      clock.__vnsReviewTimelineModel = id => modelIds.push(id);
      const read = (variant === 'baseline' ? baseline : current).api.createLinePreviewReader();
      const started = performance.now();
      let snapshot: Snapshot;
      try { snapshot = read(project, selection); }
      finally { delete clock.__vnsReviewTimelineModel; }
      const ms = performance.now() - started;
      assert.deepEqual([...modelIds].sort(), [...expected[variant]].sort(), `${mode}/${librarySize}/${variant} 准备范围不符`);
      assert.equal(snapshot.context.incomplete, false);
      if (result) assert.deepEqual(snapshot, result, `${mode}/${librarySize}/${variant} 结果与基线不一致`);
      else result = snapshot;
      if (round >= warmupsPerVariant) samples[variant].push({ ms, modelCallCount: modelIds.length, modelCalls: modelIds.map(id => names.get(id) ?? id) });
    }
  }
  assert.equal(sha256(JSON.stringify(project)), hash);
  const median = (variant: Variant) => samples[variant].map(sample => sample.ms).sort((left, right) => left - right)[Math.floor(samplesPerVariant / 2)];
  cases.push({ mode, librarySize, fixtureSha256: hash, sourceUnchanged: true, snapshotsEqual: true, background: result?.after.backgroundId, actionKinds: result?.actions.map(action => action.kind), samples, medianMs: { baseline: median('baseline'), current: median('current') } });
}

const fingerprint = ({ api: _api, ...hashes }: typeof baseline) => hashes;
const report = { status: 'passed', timestamp, baselineCommit: commit, node: process.version, warmupsPerVariant, samplesPerVariant,
  methodology: 'Alternating baseline/current in one Node process, each with a fresh line preview reader; synthetic shared fixtures only. Git baseline, instrumented bundles and fixtures stay in memory. Counts are actual performanceTimeline entry calls, timings are not Electron input latency.',
  bundles: { baseline: fingerprint(baseline), current: fingerprint(current) }, cases };
await fs.mkdir(path.dirname(output), { recursive: true });
await fs.writeFile(output, JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
console.log(output);
