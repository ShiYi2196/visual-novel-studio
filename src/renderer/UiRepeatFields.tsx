import { List } from 'lucide-react';
import { useState } from 'react';
import type { GameListKey, Project, UiComponent } from '../core/model';
import { gameListData, gameListEntry, gameLists } from '../core/game-data';
import { uiRepeatGrowingText, uiRepeatPageSize, uiRepeatParts, uiRepeatProblem, uiRepeatRow, uiSystemRepeat } from '../core/ui-repeat';
import { uiInspectorObjectGroups } from '../core/ui-inspector-search';
import { addUiRepeatContent } from '../core/ui-repeat-authoring';
import { systemRowPageSizeLimit } from '../core/ui-system-list-schema';
import { uiTableSystemRepeatProblem } from '../core/ui-table-authoring';
import { Field } from './components';
import { NumberInput } from './NumberInput';
import { UiPropertyGroup } from './UiPropertyGroup';
import type { Commit, EditUiComponent } from './editor';
import { requireProjectFormat, uiControllerReuseProjectFormat } from '../core/project-format';
import { UiGalleryContentFields } from './UiGalleryGroups';
import type { AssetUrl } from './StageEditor';

/** 按数据重复: turns the selected panel into one row of a list the game keeps. */
export function UiRepeatFields({ project, component, peers, edit, commit, assetUrl, defaultOpen, onFocusParent, embedded = false }: {
  project: Project; component: UiComponent; peers: UiComponent[];
  edit: EditUiComponent; commit: Commit; assetUrl: AssetUrl;
  defaultOpen?: boolean; onFocusParent?: () => void; embedded?: boolean;
}) {
  const repeat = component.repeat, list = repeat && gameListEntry(repeat.source);
  const [failure, setFailure] = useState<{ rowId: string; source: GameListKey; message: string }>();
  const outer = !repeat ? uiRepeatRow(peers, component) : undefined;
  const problem = repeat ? uiRepeatProblem(peers, component) : undefined;
  const hasParentPanel = peers.some(item => !item.objectId && item.id === component.parentId && item.kind === 'panel');
  const tableProblem = component.page === 'custom' ? uiTableSystemRepeatProblem(peers, component) : undefined;
  const values = list ? gameListData(list.key) : [];
  const parts = repeat ? uiRepeatParts(peers, component).filter(part => part.id !== component.id) : [];
  const reads = new Set(project.variables.filter(variable => values.some(entry => entry.key === variable.source)).map(variable => variable.id));
  const follows = parts.some(part => Object.values(part.propertyControls ?? {}).some(control => control.parameterId && reads.has(control.parameterId)));
  const growing = repeat ? uiRepeatGrowingText(project, peers, component) : undefined;
  const change = (next: Partial<NonNullable<UiComponent['repeat']>>) => edit(c => { if (c.repeat) c.repeat = { ...c.repeat, ...next }; });
  const createRowContents = () => {
    if (!repeat || problem) return;
    try {
      if (commit('创建列表行的对象和组件', draft => { addUiRepeatContent(draft, component.id); }, { separate: true }) !== false) setFailure(undefined);
    } catch (error) { setFailure({ rowId: component.id, source: repeat.source, message: error instanceof Error ? error.message : String(error) }); }
  };
  const body = <>
    {component.objectRoot && !repeat && !hasParentPanel ? <>
      <p className="ui-field-help">把本对象放进一个父对象后，即可作为列表的重复行；父对象决定列表显示区域。</p>
      {onFocusParent && <button type="button" className="text-button" onClick={onFocusParent}>设置父对象</button>}
    </> : <>
    <Field label="数据来源" hint="选择后，这个对象代表列表的一行，父对象的范围决定列表的显示区域。游戏为每条记录绘制一行，超出的内容可以滚动查看。">
      <select aria-label="按数据重复的数据来源" value={repeat?.source ?? ''} disabled={!repeat && !!outer} onChange={event => edit((c, draft) => {
        if (event.target.value) {
          const page = draft.ui.customPages.find(item => item.components.includes(c));
          const conflict = page && uiTableSystemRepeatProblem(page.components, c);
          if (conflict) throw new Error(conflict);
          c.repeat = { ...c.repeat, source: event.target.value as GameListKey };
          if (c.repeat.source === 'choices') { delete c.repeat.limit; requireProjectFormat(draft, 12); }
          if (uiSystemRepeat(c.repeat.source)) { delete c.repeat.limit; requireProjectFormat(draft, uiControllerReuseProjectFormat); }
          else delete c.repeat.pageSize;
        }
        else delete c.repeat;
      })}>
        <option value="">不重复</option>
        {gameLists.filter(entry => !entry.page || component.page === entry.page || repeat?.source === entry.key).map(entry => <option key={entry.key} value={entry.key} disabled={!!tableProblem && repeat?.source !== entry.key}>{entry.name}</option>)}
      </select>
    </Field>
    {tableProblem && <p className="ui-field-help">{tableProblem}</p>}
    {!repeat && outer && <p className="ui-field-help">{component.objectRoot ? '这个对象' : '这个面板'}已经在按数据重复的「{outer.name || (outer.objectRoot ? '对象' : '面板')}」里，会随它每行显示一份。</p>}
    {repeat && list && <>
      <p className="ui-field-help" data-ui-repeat-source={list.key}>{list.description}行内对象及组件的属性（右键属性名称 → 关联参数）和显示条件可以读取这一条记录：{values.map(entry => `「${entry.name}」`).join('、')}。其余设置每一行都相同。</p>
      {problem && <p role="alert" data-ui-repeat-problem>{problem}</p>}
      <Field label="行间距 px"><NumberInput aria-label="行间距" min={0} value={repeat.gap ?? 0} onChange={event => change({ gap: Math.max(0, Number(event.target.value)) || undefined })} /></Field>
      {uiSystemRepeat(list.key) && <Field label="每页条数" hint="每个列表有自己的翻页按钮；切换此列表的页码不会更改其他列表。"><NumberInput aria-label="每页条数" min={1} max={systemRowPageSizeLimit} step={1} value={uiRepeatPageSize(component)} onChange={event => change({ pageSize: Math.max(1, Math.min(systemRowPageSizeLimit, Math.floor(Number(event.target.value)) || 1)) })} /></Field>}
      {list.key === 'history' && <Field label="最多显示条数" hint="只显示最新的若干条；留空显示全部。">
        <input aria-label="最多显示条数" type="number" min={1} step={1} placeholder="全部" value={repeat.limit ?? ''} onChange={event => {
          const count = Math.floor(Number(event.target.value));
          change({ limit: event.target.value.trim() && count >= 1 ? count : undefined });
        }} />
      </Field>}
      <Field label="显示滚动条" hint="在列表区域右侧显示游戏默认的滚动条；不显示时仍可用滚轮和拖动滚动。"><input aria-label="显示滚动条" type="checkbox" checked={repeat.scrollbar ?? false} onChange={event => change({ scrollbar: event.target.checked || undefined })} /></Field>
      {growing
        ? <p className="ui-field-help" data-ui-repeat-growing={growing.id}>「{growing.name || '文字'}」显示{list.name}里较长的内容时，这一行会自动增高；纵向排列时，它下面的内容随之下移。</p>
        : !follows && <div className="ui-collection-guidance">
          <p className="ui-field-help">行里还没有显示记录内容的对象。可以先创建一组子对象，再单独编辑它们的文字、图片或点击交互组件。</p>
          <button type="button" className="small-button" data-ui-repeat-add disabled={!!problem} title={problem} onClick={createRowContents}>创建{list.thumbnail ? '缩略图、标题与本行操作' : list.action ? '本行选项对象' : values.filter(entry => entry.type === 'string').map(entry => entry.name).join('和')}</button>
          {failure?.rowId === component.id && failure.source === list.key && <p role="alert">{failure.message}</p>}
        </div>}
      {list.action && <p className="ui-field-help">在行内对象的点击交互组件上选择“{list.action.name}”。{list.action.description} 文字和外观不依赖这个交互。可把列表区域和这一行一起保存为预制体。</p>}
      {list.key === 'galleryEntries' && <UiGalleryContentFields project={project} component={component} edit={edit} assetUrl={assetUrl} />}
    </>}
    </>}
  </>;
  if (embedded) return <>{body}</>;
  return <UiPropertyGroup {...uiInspectorObjectGroups.repeat} icon={<List size={15} />} summary={list ? '每条' + list.name + '一行' : '不重复'} defaultOpen={defaultOpen ?? !!repeat}>
    {body}
  </UiPropertyGroup>;
}
