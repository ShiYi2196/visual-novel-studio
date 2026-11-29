import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { performance } from 'node:perf_hooks';
import { largeProjectFixture, largeProjectSize } from '../tests/fixtures/large-project';
import { projectDraftSchema, projectRecoveryOptionsSchema } from '../src/core/project-draft-schema';
import { withStoredTextFormat } from '../src/core/project-format';
import type { ProjectRecoveryOptions } from '../src/core/bridge';
import type { Project } from '../src/core/model';
import { atomicWrite, parseProject, prepareProjectRecovery, serializeProjectRecovery, writeProjectRecovery } from '../src/desktop/project-store';
import { cleanVerificationDirectories } from './lib/verification-cleanup';

const sha256 = (data: string | Buffer) => createHash('sha256').update(data).digest('hex');
const baseline = '39f621d';
const reference = (file: string, marker: string) => {
  const source = execFileSync('git', ['show', `${baseline}:${file}`]);
  assert.ok(source.includes(marker), 'Baseline procedure no longer matches ' + file);
  return sha256(source);
};
const referenceFiles = {
  handler: reference('src/desktop/main.ts', 'const options = projectRecoveryOptionsSchema.parse(rawOptions ?? {});'),
  store: reference('src/desktop/project-store.ts', 'const valid = withStoredTextFormat(parseProject(project).project);'),
};
const baseDirectory = path.resolve('artifacts/code-review-fixes-2026-11-29/autosave-profile');
const artifactDirectory = path.join(baseDirectory, `run-${randomUUID()}`);
const isolation = path.join(artifactDirectory, 'isolated');
const savedAt = 1_800_000_000_000;
const variantOrder = ['baseline', 'current', 'current', 'baseline', 'baseline', 'current', 'current', 'baseline'] as const;
type Variant = typeof variantOrder[number];

type Sample = {
  variant: Variant;
  stages: Record<string, number>;
  validationPasses: { project: number; uiDraft: number };
  total: number;
  synchronousWork: number;
  bytes: number;
  digest: string;
};

async function measure(variant: Variant, file: string, input: Project, rawOptions: ProjectRecoveryOptions): Promise<Sample> {
  const start = performance.now(), stages: Record<string, number> = {};
  const sync = <Value>(stage: string, action: () => Value): Value => {
    const stageStart = performance.now(), value = action();
    stages[stage] = performance.now() - stageStart;
    return value;
  };
  let write: () => Promise<unknown>;
  if (variant === 'baseline') {
    const project = sync('validate project at IPC boundary', () => parseProject(input).project);
    const options = sync('validate options at IPC boundary', () => projectRecoveryOptionsSchema.parse(rawOptions));
    if (options.uiDraft && options.uiDraft.id !== project.id) throw new Error('恢复草稿不属于此工程。');
    const valid = sync('validate project again for disk', () => withStoredTextFormat(parseProject(project).project));
    const uiDraft = sync('validate draft again for disk', () => options.uiDraft && withStoredTextFormat(projectDraftSchema.parse(options.uiDraft)));
    if (uiDraft && uiDraft.id !== valid.id) throw new Error('恢复草稿不属于此工程。');
    const contents = sync('serialize', () => JSON.stringify({ savedAt, project: valid, uiDraft, projectDirty: options.projectDirty }));
    write = () => atomicWrite(file + '.autosave', contents, false);
  } else {
    const prepared = prepareProjectRecovery(input, rawOptions, (stage, milliseconds) => { stages[`validate ${stage} once`] = milliseconds; });
    const contents = sync('serialize and check size', () => serializeProjectRecovery(prepared, savedAt));
    write = () => writeProjectRecovery(file, contents, false, undefined, true);
  }
  const synchronousWork = performance.now() - start;
  const writeStart = performance.now();
  await write();
  const total = performance.now() - start;
  stages['write, flush and rename'] = total - (writeStart - start);
  const disk = await fs.readFile(file + '.autosave');
  const passes = variant === 'baseline' ? 2 : 1;
  return { variant, stages, validationPasses: { project: passes, uiDraft: rawOptions.uiDraft ? passes : 0 }, total, synchronousWork, bytes: disk.length, digest: sha256(disk) };
}

function median(values: number[]) {
  const sorted = [...values].sort((left, right) => left - right), middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
}

async function prepareOutput() {
  const workspace = await fs.realpath(path.resolve('.'));
  for (const relative of ['artifacts', 'artifacts/code-review-fixes-2026-11-29', 'artifacts/code-review-fixes-2026-11-29/autosave-profile']) {
    const folder = path.resolve(workspace, relative);
    try { await fs.mkdir(folder); } catch (error) { if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error; }
    assert.equal(path.relative(folder, await fs.realpath(folder)), '', 'Profiling output must not cross a directory alias.');
  }
  assert.equal(path.relative(baseDirectory, await fs.realpath(baseDirectory)), '', 'Profiling output must use the workspace path.');
  await fs.mkdir(artifactDirectory);
  await fs.mkdir(isolation);
}

await prepareOutput();
const report: Record<string, unknown> = {
  baseline, referenceFiles, variantOrder, scope: '合成作品，不启动 Electron；相同输入、同一 Node 进程、同一随机隔离目录。基线回放 39f621d 的 IPC 与存储两层解析，文件落盘共用现行原子写入；当前样本包含发布后记录恢复稿归属。未计 IPC 克隆、排队、位置探测、写入前的主文件与恢复稿归属探测或编辑器输入延迟。',
};
try {
  const fixtures = [
    { name: '小作品／主工程', project: largeProjectFixture({ chapters: 2, scenesPerChapter: 1, passagesPerScene: 3, linesPerPassage: 3 }), draft: false },
    { name: '百章／主工程', project: largeProjectFixture(), draft: false },
    { name: '百章／主工程与界面草稿', project: largeProjectFixture(), draft: true },
  ];
  const results: {
    name: string;
    size: ReturnType<typeof largeProjectSize>;
    medians: Record<string, Pick<Sample, 'total' | 'synchronousWork' | 'stages'>>;
    samples: Sample[];
  }[] = [];
  report.results = results;
  for (const fixture of fixtures) {
    const rawOptions = { projectDirty: !fixture.draft, ...(fixture.draft ? { uiDraft: { ...fixture.project, ui: { ...fixture.project.ui, fontSize: 53 } } } : {}) };
    const file = path.join(isolation, 'project.vns.json');
    const warmup = await measure('baseline', file, fixture.project, rawOptions);
    assert.equal((await measure('current', file, fixture.project, rawOptions)).digest, warmup.digest);
    const samples: Sample[] = [];
    for (const variant of variantOrder) {
      const sample = await measure(variant, file, fixture.project, rawOptions);
      assert.equal(sample.digest, warmup.digest, 'Recovery envelopes must be byte-identical.');
      samples.push(sample);
    }
    const medians = Object.fromEntries((['baseline', 'current'] as const).map(variant => {
      const runs = samples.filter(sample => sample.variant === variant);
      return [variant, { total: median(runs.map(sample => sample.total)), synchronousWork: median(runs.map(sample => sample.synchronousWork)),
        stages: Object.fromEntries(Object.keys(runs[0].stages).map(stage => [stage, median(runs.map(sample => sample.stages[stage]))])) }];
    }));
    results.push({ name: fixture.name, size: largeProjectSize(fixture.project), medians, samples });
  }
  report.ok = true;
} catch (error) {
  report.ok = false;
  report.error = error instanceof Error ? error.stack : String(error);
  throw error;
} finally {
  await fs.writeFile(path.join(artifactDirectory, 'report.json'), JSON.stringify(report, null, 2) + '\n');
  const cleanup = await cleanVerificationDirectories(artifactDirectory, ['isolated']);
  assert.deepEqual(cleanup.errors, []);
  console.log(artifactDirectory);
}
