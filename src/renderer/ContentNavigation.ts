import { createContext } from 'react';

export type ContentFocus = { request: number } & ({ key: string } | { assetId: string });
export const ContentNavigation = createContext<((projectId: string, key: string) => void) | undefined>(undefined);
