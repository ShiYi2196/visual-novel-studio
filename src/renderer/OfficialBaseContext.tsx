import { createContext, useContext } from 'react';

export interface OfficialBaseRequest { key?: string; capability?: string; destinationFolderId?: string }
export interface OfficialBaseFocus extends OfficialBaseRequest { request: number }
export const OfficialBaseContext = createContext<((request?: OfficialBaseRequest) => void) | undefined>(undefined);

export function OfficialBaseLink({ capability, label = '查看内置资源', onOpen }: { capability?: string; label?: string; onOpen?: () => void }) {
  const open = useContext(OfficialBaseContext);
  return open ? <button type="button" className="text-button" onClick={() => { onOpen?.(); open({ capability }); }}>{label}</button> : null;
}
