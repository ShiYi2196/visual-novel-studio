import type { Project } from './model';
import type { DataTable } from './data-table-schema';
import { projectGraphs } from './project-resources';
import { uiTableOwner } from './ui-table-repeat';

type Removal = { columnId: string; optionId?: string };
type Impact = { problem?: string; explicitCells: number };

/** 列和枚举项的标识只在各自的表、列内有效。 */
export function dataTableRemovalImpact(project: Project, table: DataTable, removal: Removal): Impact {
  const column = table.structure.columns.find(item => item.id === removal.columnId);
  if (!column) return { problem: '列已不存在。', explicitCells: 0 };
  const { optionId } = removal;
  if (optionId !== undefined) {
    const options = column.enumeration?.options;
    if (!options?.some(option => option.id === optionId)) return { problem: '枚举项已不存在。', explicitCells: 0 };
    if (options.length <= 1) return { problem: '枚举至少保留一个选项。', explicitCells: 0 };
    if (column.defaultValue === optionId) return { problem: '此项是列默认值，请先更换默认值。', explicitCells: 0 };
    const firstUse = table.rows.findIndex(row => row.cells[column.id] === optionId);
    if (firstUse >= 0) {
      return { problem: '数据行仍在使用此项，请先修改第 ' + (firstUse + 1) + ' 行的「' + column.name + '」。', explicitCells: 0 };
    }
    for (const graph of projectGraphs(project)) {
      for (const node of graph.nodes) {
        if (node.type !== 'setTableField' || node.properties.tableId !== table.id ||
          node.properties.columnId !== column.id || node.properties.value !== optionId) continue;
        if (graph.links.some(link => link.toNodeId === node.id && link.toPinId === 'value')) continue;
        return { problem: '蓝图「' + graph.name + '」仍将此项用作写入值，请先修改蓝图。', explicitCells: 0 };
      }
    }
    return { explicitCells: 0 };
  }

  if (table.structure.columns.length <= 1) return { problem: '数据表至少保留一列。', explicitCells: 0 };
  for (const graph of projectGraphs(project)) {
    for (const node of graph.nodes) {
      if (node.properties.tableId !== table.id) continue;
      const usesColumn = (node.type === 'tableField' || node.type === 'setTableField') && node.properties.columnId === column.id;
      const usesPurchase = node.type === 'purchaseItem' && (node.properties.priceId === column.id || node.properties.quantityId === column.id);
      if (usesColumn || usesPurchase) {
        return { problem: '蓝图「' + graph.name + '」仍在使用此列，请先解除引用。', explicitCells: 0 };
      }
    }
  }
  for (const page of project.ui.customPages) {
    for (const component of page.components) {
      if (component.tableRepeat?.tableId === table.id && component.tableRepeat.filterFieldId === column.id) {
        return { problem: '页面「' + page.name + '」仍用此列筛选列表，请先解除筛选。', explicitCells: 0 };
      }
      if (component.tableFieldId === column.id && uiTableOwner(page.components, component)?.tableRepeat?.tableId === table.id) {
        return { problem: '页面「' + page.name + '」仍绑定此列，请先解除字段绑定。', explicitCells: 0 };
      }
    }
  }
  return { explicitCells: table.rows.filter(row => Object.hasOwn(row.cells, column.id)).length };
}

/** 在同一次工程事务里重新校验并清除列单元格。 */
export function removeDataTableMember(project: Project, table: DataTable, removal: Removal) {
  const impact = dataTableRemovalImpact(project, table, removal);
  if (impact.problem) throw new Error(impact.problem);
  const index = table.structure.columns.findIndex(column => column.id === removal.columnId);
  const column = table.structure.columns[index];
  if (removal.optionId !== undefined) {
    const options = column.enumeration!.options;
    options.splice(options.findIndex(option => option.id === removal.optionId), 1);
  } else {
    table.structure.columns.splice(index, 1);
    for (const row of table.rows) delete row.cells[column.id];
  }
  table.version++;
}
