import { createContext } from 'react';
import type { PreviewSelection } from '../core/line-preview';

export const LinePerformanceContext = createContext<{ stop: () => void; selection?: PreviewSelection } | undefined>(undefined);
