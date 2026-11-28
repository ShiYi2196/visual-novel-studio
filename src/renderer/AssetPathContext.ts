import { createContext } from 'react';

export const AssetPathContext = createContext<((relative: string) => string) | undefined>(undefined);
