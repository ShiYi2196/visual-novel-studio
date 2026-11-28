import type { ComponentProps } from 'react';
import { Field } from './components';
import { TimelineVariableTarget, type TimelineVariableActionFor } from './TimelineVariableTarget';
import './parameter-sets.css';
import './timeline-variable-label.css';

export { TimelineVariableTarget, type TimelineVariableAction, type TimelineVariableActionFor } from './TimelineVariableTarget';

export function TimelineVariableField({ fieldKey, variableAction, ...field }: ComponentProps<typeof Field> & { fieldKey: string; variableAction?: TimelineVariableActionFor }) {
  return variableAction ? <TimelineVariableTarget fieldKey={fieldKey} action={variableAction(fieldKey)}><Field {...field} /></TimelineVariableTarget> : <Field {...field} />;
}
