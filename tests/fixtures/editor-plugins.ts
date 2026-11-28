import { createHash } from 'node:crypto';
import { editorPluginManifestSchema, type EditorPluginManifest } from '../../src/core/editor-plugin-schema';
import { createProject, type Project } from '../../src/core/model';
import { currentScriptText } from '../../src/core/script-text';
import { projectToText } from '../../src/core/text-script';

export const editorPluginFixtureId = 'verification.editor-tools';
export const editorPluginFixtureName = '编辑器工具隔离验收';
export const editorPluginFixtureProjectName = '编辑器插件事务验收作品';
export const editorPluginFixtureText = '旧台词需要完整保留演出和说话人。';
export const editorPluginFixtureImportedText = '第一段第一句。\n第一段第二句。\n\n第二段第一句。';
export const editorPluginFixtureChapterName = '工具导入的新章节';
export const editorPluginFixtureImage = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVQIHWP4z8DwHwAFgAI/ScLbtAAAAABJRU5ErkJggg==', 'base64');

export function editorPluginsProject(): Project {
  const project = createProject(editorPluginFixtureProjectName);
  project.id = 'editor_plugin_fixture_project';
  project.resourceSettings = { importMode: 'copy', directory: 'assets', syncFolders: false };
  project.chapters = [{ id: 'fixture_chapter', name: '原始章节' }];
  project.scenes = [{ id: 'fixture_scene', chapterId: 'fixture_chapter', name: '原始小章节' }];
  project.characters = [{ id: 'fixture_speaker', name: '讲述者', color: '#587488', expressions: [] }];
  project.assets = [{ id: 'fixture_image', kind: 'image', category: 'scene', name: '原始背景', path: 'assets/background.png' }];
  project.entryId = 'fixture_start';
  project.nodes = [
    { id: 'fixture_start', kind: 'start', name: '开始', sceneId: 'fixture_scene', x: 40, y: 120, next: 'fixture_passage' },
    { id: 'fixture_passage', kind: 'passage', name: '原始段落', sceneId: 'fixture_scene', x: 300, y: 120, next: 'fixture_end', lines: [
      { id: 'fixture_line', text: editorPluginFixtureText, speakerId: 'fixture_speaker', actions: [{ kind: 'background', assetId: 'fixture_image', transition: 'none' }], textPresentation: { speed: 'instant' } },
      { id: 'fixture_line_next', text: '另一句维持原样。', actions: [{ kind: 'pause', seconds: .1 }] },
    ] },
    { id: 'fixture_end', kind: 'end', name: '结束', sceneId: 'fixture_scene', x: 560, y: 120 },
  ];
  project.scriptText = currentScriptText(projectToText(project));
  return project;
}

export function editorPluginsCode(scratchDirectory?: string): string {
  return `module.exports.run = async ({ commandId, values, project }) => {
  if (commandId === 'statistics') return { summary: '隔离作品统计', messages: [project.chapters.length + ' 章', project.nodes.length + ' 个流程模块'], changes: [] };
  if (commandId === 'import_text') {
    const passages = values.text.trim().split(/\\r?\\n\\s*\\r?\\n/).map((paragraph, index) => ({ name: '导入段落 ' + (index + 1), lines: paragraph.split(/\\r?\\n/).map(text => ({ text })) }));
    return { summary: '准备新增章节', messages: ['空行分段，宿主生成新编号。'], changes: [{ kind: 'appendChapter', name: values.title, passages }] };
  }
  if (commandId === 'prefix_names') return { summary: '准备整理素材名称', messages: ['保留素材编号、路径和已有引用。'], changes: project.assets.map(asset => ({ kind: 'renameResource', resource: 'asset', id: asset.id, name: values.prefix + asset.name })) };
  if (commandId === 'replace_line') return { summary: '准备更改台词', messages: [], changes: [{ kind: 'setLineText', nodeId: 'fixture_passage', lineId: 'fixture_line', text: values.text }] };
  if (commandId === 'invalid_reference') return { summary: '无效引用保护', changes: [{ kind: 'setLineText', nodeId: 'missing_passage', lineId: 'missing_line', text: '这句不应应用' }] };
  if (commandId === 'mark_execution') {
    const markerRoot = ${JSON.stringify(scratchDirectory ?? '')}, filesystem = require('node:fs'), paths = require('node:path');
    if (!markerRoot || typeof values.marker !== 'string' || !paths.isAbsolute(values.marker)) throw new Error('执行标记必须位于本轮隔离目录。');
    const root = filesystem.realpathSync(markerRoot), marker = paths.resolve(values.marker);
    if (paths.relative(root, paths.dirname(marker)) !== '' || filesystem.lstatSync(markerRoot).isSymbolicLink()) throw new Error('执行标记必须直接放在本轮隔离目录内。');
    filesystem.writeFileSync(marker, 'editor-plugin-worker-executed', { flag: 'wx' });
    return { summary: '执行标记已写入', messages: [], changes: [] };
  }
  if (commandId === 'waiting') return await new Promise(() => setInterval(() => {}, 1000));
  throw new Error('未知验收命令。');
};
`;
}

export function editorPluginsManifest(version = '1.0.0', code = editorPluginsCode()): EditorPluginManifest {
  return editorPluginManifestSchema.parse({
    formatVersion: 1, apiVersion: 1, id: editorPluginFixtureId, name: editorPluginFixtureName, version,
    author: '本机隔离验收作者', description: '只用于本轮隔离工程，验证命令表单、预览与撤销。', entry: 'main.cjs', permissions: ['project.read', 'project.propose'],
    commands: [
      { id: 'statistics', name: '统计作品内容', description: '只返回统计结果。', fields: [] },
      { id: 'import_text', name: '导入分段文本', description: '把非空文本按空行分段追加为新章节。', fields: [
        { id: 'title', label: '章节名称', type: 'text', required: true, defaultValue: editorPluginFixtureChapterName },
        { id: 'text', label: '剧本文本', type: 'multiline', required: true, defaultValue: editorPluginFixtureImportedText },
      ] },
      { id: 'prefix_names', name: '批量添加名称前缀', description: '仅更改素材显示名称。', fields: [{ id: 'prefix', label: '名称前缀', type: 'text', required: true, defaultValue: '整理_' }] },
      { id: 'replace_line', name: '更改首句台词', description: '保留说话人和演出。', fields: [{ id: 'text', label: '新台词', type: 'multiline', required: true, defaultValue: '工具修改后的新台词。' }] },
      { id: 'invalid_reference', name: '检查无效引用保护', description: '预期返回错误并且作品保持原样。', fields: [] },
      { id: 'mark_execution', name: '检查启动前取消', description: '只向本轮隔离目录写入执行标记，用于确认旧请求没有执行。', fields: [{ id: 'marker', label: '隔离执行标记路径', type: 'text', required: true }] },
      { id: 'waiting', name: '等待取消或超时', description: '保持运行以验收停止按钮和超时。', fields: [] },
    ],
    files: [{ path: 'main.cjs', sha256: createHash('sha256').update(code).digest('hex') }],
  });
}
