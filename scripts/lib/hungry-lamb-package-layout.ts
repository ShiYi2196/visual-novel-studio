import type { ExtensionBuildOptions } from '../../src/core/extension-authoring';
import type { Asset, Project } from '../../src/core/model';
import { collectReferences, componentShape, flowStyleShape, graphShape, pageSettingsShape, projectIdentities, referenceContext, type ReferenceShape } from '../../src/core/project-references';
import { graphResourceKey, isTimelineResource, projectGraphs } from '../../src/core/project-resources';
import { uiPageNames } from '../../src/core/ui-names';
import { hungryLambPages } from './hungry-lamb-interface';

export function hungryLambAssetLayout(project: Project): ExtensionBuildOptions {
  const usages = new Map<string, Set<string>>();
  const context = referenceContext(projectIdentities(project), project.variables, project);
  const mark = (value: unknown, shape: ReferenceShape, use: string) => {
    for (const reference of collectReferences(value, shape, context)) if (reference.kind === 'asset' && reference.role === 'use') {
      const owners = usages.get(reference.id) ?? new Set<string>();
      owners.add(use);
      usages.set(reference.id, owners);
    }
  };
  for (const part of project.ui.components) mark(part, componentShape, uiPageNames[part.page]);
  for (const page of hungryLambPages) mark(project.ui.pages?.[page], pageSettingsShape, uiPageNames[page]);
  for (const effect of project.timelinePresets ?? []) mark(effect, graphShape, '演出');
  for (const style of project.ui.flowStyles ?? []) mark(style, flowStyleShape, uiPageNames.flowchart);
  const purposes = (asset: Asset) => {
    const used = [...usages.get(asset.id) ?? []];
    if (asset.kind === 'font') return ['字体'];
    if (asset.kind === 'audio') return ['音频', asset.category === 'bgm' ? '配乐' : '界面音效'];
    if (asset.kind === 'spine') return ['动画', used.length === 1 ? used[0] : '通用'];
    if (asset.kind === 'image') return used.length === 1 && used[0] === '演出' ? ['演出', '图片'] : ['界面', used.length === 1 ? used[0] : '共用'];
    return ['其他'];
  };
  return {
    assetPath(asset, source, digest) {
      const type = source.slice(source.lastIndexOf('.')).toLowerCase();
      const name = asset.name.normalize('NFC').replace(/[/\\<>:"|?*\u0000-\u001f\u007f]/g, '_').trim().replace(/[. ]+$/, '').slice(0, 64) || '素材';
      const stem = `_${digest.slice(0, 20)}`;
      return ['assets', ...purposes(asset), `${name}${stem}${type}`].join('/');
    },
    organize(built) {
      const folders: NonNullable<Project['contentBrowser']>['folders'] = [], assignments: Record<string, string> = {}, byPath = new Map<string, string>();
      const assign = (key: string, parts: string[]) => {
        let parentId: string | undefined;
        for (const [index, part] of parts.entries()) {
          const folderPath = parts.slice(0, index + 1).join('/');
          let id = byPath.get(folderPath);
          if (!id) {
            id = `hl_library_folder_${folders.length + 1}`;
            folders.push({ id, name: part, ...(parentId ? { parentId } : {}) });
            byPath.set(folderPath, id);
          }
          parentId = id;
        }
        if (parentId) assignments[key] = parentId;
      };
      for (const page of hungryLambPages) {
        const used = new Set(built.ui.components.filter(part => part.page === page).flatMap(part => part.scriptBehaviors?.filter(instance => instance.definition).map(instance => instance.graphId) ?? []));
        for (const graph of built.blueprints) if (used.has(graph.id)) assign(graphResourceKey(graph), ['蓝图', '页面逻辑', uiPageNames[page]]);
      }
      for (const graph of projectGraphs(built).filter(isTimelineResource)) assign(graphResourceKey(graph), ['演出', '时间轴']);
      for (const asset of built.assets) assign(`asset:${asset.id}`, purposes(asset));
      built.contentBrowser = { folders, assignments, favorites: [] };
    },
  };
}
