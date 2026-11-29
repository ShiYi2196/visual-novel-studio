import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createContext, runInContext } from 'node:vm';
import ts from 'typescript';
import * as blueprintNames from '../src/core/blueprint-names';
import * as projectResources from '../src/core/project-resources';
import * as choiceText from '../src/core/text-choice';
import * as textReferences from '../src/core/text-references';
import { textDocument, type TextDocument } from '../src/core/text-document';
import type * as TextFolding from '../src/core/text-folding';

const revision = process.argv.find(value => value.startsWith('--baseline='))?.slice('--baseline='.length) ?? '39f621d';
assert.match(revision, /^[a-f0-9]{7,40}$/i);
const sourceNames = ['text-folding', 'text-document', 'text-headings'];
const sharedImports: Record<string, unknown> = { 'project-resources': projectResources, 'blueprint-names': blueprintNames, 'text-choice': choiceText, 'text-references': textReferences };
type Modules = Record<string, { sha256: string; js: string }>;
function modules(baseline: boolean): Modules {
  return Object.fromEntries(sourceNames.map(name => {
    const file = `src/core/${name}.ts`;
    const source = baseline ? execFileSync('git', ['show', `${revision}:${file}`], { encoding: 'utf8' }) : readFileSync(file, 'utf8');
    return [name, { sha256: createHash('sha256').update(source).digest('hex'), js: ts.transpileModule(source, { compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.CommonJS } }).outputText }];
  }));
}

type Counters = { splitUnits: number; indexOfUnits: number; matchAllUnits: number; calls: number };
const zero = (): Counters => ({ splitUnits: 0, indexOfUnits: 0, matchAllUnits: 0, calls: 0 });
function engine(scripts: Modules, instrument: boolean) {
  const counters = zero(), context = createContext({ counters }), loaded = new Map<string, Record<string, unknown>>();
  if (instrument) runInContext(String.raw`
    const split = String.prototype.split, indexOf = String.prototype.indexOf, matchAll = String.prototype.matchAll;
    String.prototype.split = function(separator, ...remaining) {
      if (separator === '\n') { counters.splitUnits += this.length; counters.calls++; }
      return split.call(this, separator, ...remaining);
    };
    String.prototype.indexOf = function(needle, offset = 0) {
      const result = indexOf.call(this, needle, offset);
      if (needle === '\n') { counters.indexOfUnits += Math.max(0, (result < 0 ? this.length : result + 1) - Math.max(0, offset)); counters.calls++; }
      return result;
    };
    String.prototype.matchAll = function(pattern) {
      if (pattern.source === /\r\n|\r|\n/g.source) { counters.matchAllUnits += this.length; counters.calls++; }
      return matchAll.call(this, pattern);
    };`, context);
  const load = (name: string): unknown => {
    if (Object.hasOwn(sharedImports, name)) return sharedImports[name];
    if (loaded.has(name)) return loaded.get(name);
    assert.ok(Object.hasOwn(scripts, name), '未知测量依赖：' + name);
    const exports: Record<string, unknown> = {};
    loaded.set(name, exports);
    runInContext(`(function(require, exports) {\n${scripts[name].js}\n})`, context, { filename: name + '.cjs' })((id: string) => load(id.replace(/^\.\//, '')), exports);
    return exports;
  };
  const folding = load('text-folding') as typeof TextFolding;
  const project = (base: TextDocument, keys: Set<string>) => {
    const document = folding.foldTextDocument(base, keys), headings = folding.visibleTextSections(document, keys);
    return { document, headings };
  };
  return { project, count: () => ({ ...counters, units: counters.splitUnits + counters.indexOfUnits + counters.matchAllUnits }), reset: () => Object.assign(counters, zero()) };
}

type Variant = 'before' | 'after';
const inputs = { before: modules(true), after: modules(false) };
const hashes = (modules: Modules) => Object.fromEntries(Object.entries(modules).map(([key, value]) => [key, value.sha256]));
const timed = { before: engine(inputs.before, false), after: engine(inputs.after, false) };
const counted = { before: engine(inputs.before, true), after: engine(inputs.after, true) };
const millis = (work: () => unknown) => { const start = performance.now(); work(); return performance.now() - start; };
const stats = (samples: number[]) => ({ medianMs: [...samples].sort((left, right) => left - right)[Math.floor(samples.length / 2)], samplesMs: samples });
const keys = new Set(['段落:折叠:0']);

function measurements(base: TextDocument, variant: Variant) {
  const runner = counted[variant], fresh = { ...base };
  runner.reset(); const cold = runner.project(fresh, keys), coldScan = runner.count();
  runner.reset(); const reused = runner.project(fresh, new Set(keys)), repeatedScan = runner.count();
  return { coldScan, repeatedScan, reusedIdentity: cold.document === reused.document, parity: JSON.stringify({ text: cold.document.text, lines: cold.document.sourceLines,
    projection: cold.document.projection.map(line => [line.start, line.hidden]), headings: cold.headings }) };
}

const cases = [1000, 2000, 4000].map(visibleLines => {
  const source = ['# 段落：折叠', '@对白标记：folded_line', '旁白：藏起来的台词。', '# 段落：可见', ...Array<string>(visibleLines).fill('旁白：这是用于索引计数的等长台词。')].join('\n');
  const base = textDocument(source), measured = { before: measurements(base, 'before'), after: measurements(base, 'after') };
  assert.equal(measured.after.parity, measured.before.parity);
  assert.ok(measured.after.coldScan.units < measured.before.coldScan.units / 20);
  assert.equal(measured.after.reusedIdentity, true); assert.equal(measured.after.repeatedScan.units, 0);
  const samples = { before: { cold: [] as number[], repeated: [] as number[] }, after: { cold: [] as number[], repeated: [] as number[] } };
  timed.before.project({ ...base }, keys); timed.after.project({ ...base }, keys);
  for (let round = 0; round < 5; round++) {
    const order: Variant[] = round % 2 ? ['after', 'before'] : ['before', 'after'];
    for (const variant of order) {
      const fresh = { ...base };
      samples[variant].cold.push(millis(() => timed[variant].project(fresh, keys)));
      samples[variant].repeated.push(millis(() => timed[variant].project(fresh, keys)));
    }
  }
  const report = (variant: Variant) => ({ coldScan: measured[variant].coldScan, repeatedScan: measured[variant].repeatedScan, reusedIdentity: measured[variant].reusedIdentity,
    cold: stats(samples[variant].cold), repeated: stats(samples[variant].repeated) });
  return { visibleLines, utf16Units: base.text.length, before: report('before'), after: report('after') };
});
assert.ok(cases[2].after.coldScan.units < 4.1 * cases[0].after.coldScan.units);
assert.ok(cases[2].before.coldScan.units > 14 * cases[0].before.coldScan.units);
console.log(JSON.stringify({ measured: 'P01', baseline: revision, node: process.version, cases, hashes: { before: hashes(inputs.before), after: hashes(inputs.after) },
  scope: '同一进程、同一已准备好的可编辑文档；比较生成折叠投影及可见折叠标题。单独的计数环境记录换行查找覆盖的 UTF-16 单元；耗时为独立无插桩环境五次样本，不含全稿解析、启动和 Electron 绘制。', temporaryPaths: [] }, null, 2));
