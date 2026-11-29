import assert from 'node:assert/strict';
import { promises as fs } from 'node:fs';
import path from 'node:path';
import { readReviewChunks, reviewEvidence } from './lib/review-chunks';

const { baseline, entry, chunks, closure, fileFor, summarize } = await readReviewChunks();
const bootstrap = closure(), projectHub = closure('EditorStartup'), openStory = closure('EditorStartup', 'App');
const deferred = ['Blueprint', 'BlueprintGraphEditor', 'PerformanceTimeline', 'UiEditor', 'UiLogicEditor', 'ContentBrowser', 'ExtensionAuthor', 'AiAssistant', 'StoryFlowEditor'];
assert.ok(projectHub.bytes < baseline.bytes * .4, '项目窗口全部静态 JS 应比旧主包至少缩小 60%。');
assert.ok(openStory.bytes < baseline.bytes * .85, '打开默认剧本后的全部静态 JS 应比旧主包至少缩小 15%。');
assert.ok(!projectHub.files.includes(fileFor('App')), '项目选择页不应启动作品编辑器。');
for (const name of deferred) assert.ok(!openStory.files.includes(fileFor(name)), `默认剧本不应读取 ${name}。`);
assert.ok(!openStory.files.some(file => /\/(graph-canvas|elk\.bundled|spine-runtime)-/.test(file)), '画布和骨骼运行库不能移入默认剧本静态依赖。');
const windows = Object.fromEntries(['ContentWindow', 'ExtensionWindow', 'UiPreviewWindow', 'AiWindow'].map(name => [name, closure(name)]));
for (const [name, view] of Object.entries(windows)) assert.ok(!view.files.includes(fileFor('App')), `${name} 不得启动主工作台。`);
const result = { baseline, entry: chunks.get(entry), bootstrap, projectHub, openStory, windows,
  features: Object.fromEntries(deferred.map(name => [name, { file: fileFor(name), fromCold: closure(name) }])),
  allBuiltJavaScript: summarize([...chunks.keys()]), chunks: [...chunks.values()],
  method: '各视图从 HTML 入口加指定路由递归遍历 Vite manifest.imports，按文件去重；原始字节与独立 gzip 字节分开。Worker 与按需 ELK 不计入渲染器静态依赖；总构建量包含两者。' };
await fs.writeFile(path.join(reviewEvidence, 'validation/chunks.json'), JSON.stringify(result, null, 2));
console.log(JSON.stringify({ baseline: baseline.bytes, entry: chunks.get(entry)?.bytes, bootstrap: bootstrap.bytes, projectHub: projectHub.bytes, openStory: openStory.bytes, openStoryReduction: openStory.reductionPercent, builtChunks: chunks.size }));
