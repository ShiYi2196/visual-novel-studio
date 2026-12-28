import { useMemo, useState } from 'react';
import { Store } from 'lucide-react';
import type { DataTable } from '../core/data-table';
import { createInventoryShop, findTableShop, inventoryPricing } from '../core/data-table-shop';
import { errorMessage } from '../core/error-message';
import type { Project } from '../core/model';
import type { Commit } from './editor';
import { GroupedParameterOptions } from './GroupedParameterOptions';
import { WorkbenchDialog } from './WorkbenchDialog';

export function EditorPageShop({ project, table, currentPageId, editorPageId, commit, onOpenPage, onSelect }: {
  project: Project; table: DataTable; currentPageId: string; editorPageId?: string; commit: Commit;
  onOpenPage: (pageId: string) => void; onSelect: (presetId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState('');
  const [balanceId, setBalanceId] = useState('');
  const shop = useMemo(() => findTableShop(project, table.id), [project.blueprints, project.ui.customPages, table.id]);
  if (shop) {
    if (shop.id === currentPageId) return null;
    const preset = project.gamePresets?.find(item => item.pageId === shop.id);
    return <button type="button" className="small-button" onClick={() => preset ? onSelect(preset.id) : onOpenPage(shop.id)}>
      <Store size={14} />打开商店
    </button>;
  }
  const pricing = inventoryPricing(table);
  const balances = project.variables.filter(item => item.type === 'number' && !item.persistent && !item.source);
  function create(form: HTMLFormElement) {
    const values = new FormData(form);
    const initialBalance = balanceId ? undefined : Number(values.get('balance'));
    const defaultPrice = values.has('price') ? Number(values.get('price')) : undefined;
    try {
      let presetId = '';
      const accepted = commit('添加背包商店', draft => {
        presetId = createInventoryShop(draft, table.id, { editorPageId, balanceId: balanceId || undefined, initialBalance, defaultPrice }).presetId;
      }, { separate: true });
      if (accepted !== false && presetId) {
        setOpen(false);
        onSelect(presetId);
      }
    } catch (reason) { setError(errorMessage(reason)); }
  }
  return <>
    <button type="button" className="small-button" onClick={() => { setError(''); setBalanceId(''); setOpen(true); }}><Store size={14} />添加商店</button>
    {open && <WorkbenchDialog label="添加商店" onCancel={() => setOpen(false)}>
      <form className="dialog editor-page-create" onSubmit={event => { event.preventDefault(); create(event.currentTarget); }}>
        <h2>添加商店</h2>
        <p>商店与背包共用「{table.name}」。购买的物品会直接放入背包。</p>
        {!pricing.problem && <>
          {balances.length > 0 && <label>金币来源<select value={balanceId} onChange={event => setBalanceId(event.target.value)}>
            <option value="">新建金币参数</option>
            <GroupedParameterOptions project={project} variables={balances} />
          </select></label>}
          {!balanceId && <label>初始金币<input type="number" name="balance" data-dialog-initial required min={0} step="any" defaultValue={25} /></label>}
          {pricing.column ? <p>沿用「{pricing.column.name}」列中每件物品的价格。</p> : <>
            <label>默认单价<input type="number" name="price" required min={0} step="any" defaultValue={10} /></label>
            <p>将在表中添加「单价」列，之后可以按物品调整价格。</p>
          </>}
        </>}
        {(pricing.problem || error) && <p role="alert" className="danger-text">{pricing.problem || error}</p>}
        <footer><button type="button" onClick={() => setOpen(false)}>取消</button>
          <button type="submit" className="primary" disabled={!!pricing.problem}>创建商店</button></footer>
      </form>
    </WorkbenchDialog>}
  </>;
}
