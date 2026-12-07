import { createContext } from 'react';
import type { VariableValue } from '../core/model';

export const ParameterNavigation = createContext<((parameterId?: string) => void) | undefined>(undefined);
export interface RuntimeParameterSnapshot {
  projectId: string;
  active: boolean;
  receivedAt?: number;
  values?: Readonly<Record<string, VariableValue>>;
}
export const RuntimeParameterObservation = createContext<RuntimeParameterSnapshot | undefined>(undefined);
