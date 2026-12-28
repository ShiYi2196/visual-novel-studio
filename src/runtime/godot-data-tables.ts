import { dataTableProblems } from '../core/data-table';
import { uiTableProblems } from '../core/ui-table-repeat';
import type { Diagnostic, Project } from '../core/model';
import type { GodotMediaRequest } from './godot-visuals';

export function compileDataTables(project: Project, diagnostics: Diagnostic[], requireMedia: GodotMediaRequest) {
  diagnostics.push(...dataTableProblems(project), ...uiTableProblems(project));
  return projectDataTables(project.dataTables, requireMedia);
}

export function projectDataTables(tables: Project['dataTables'], requireMedia: GodotMediaRequest) {
  if (!tables?.length) return;
  const images = new Set<string>();
  const entries = tables.map(table => {
    const rows = table.rows.filter(row => row.enabled);
    const columns = table.structure.columns.map(column => {
      if (column.type === 'asset') {
        for (const value of [column.defaultValue, ...rows.map(row => row.cells[column.id])]) {
          if (typeof value === 'string' && value) images.add(value);
        }
      }
      const choices = column.enumeration?.options.map(option => [option.id, option.name] as const);
      return [column.id, { type: column.type, state: column.state, initial: column.defaultValue,
        ...(column.targetTableId && { targetTableId: column.targetTableId }), options: choices && Object.fromEntries(choices) }] as const;
    });
    const titleColumn = table.structure.columns.find(column => column.type === 'string')?.id;
    return [table.id, { columns: Object.fromEntries(columns), titleColumn, order: rows.map(row => row.id),
      rows: Object.fromEntries(rows.map(row => [row.id, row.cells] as const)) }] as const;
  });
  for (const id of images) requireMedia(id, 'image');
  return Object.fromEntries(entries);
}
