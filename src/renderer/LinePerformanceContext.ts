import { createContext } from 'react';

export const LinePerformanceContext = createContext<(() => void) | undefined>(undefined);
