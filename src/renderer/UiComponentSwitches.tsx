import { createContext, useContext, useState } from 'react';

const preferenceKey = 'vns.ui-inspector.show-component-switches';

export const UiComponentSwitchesContext = createContext(false);

export function useShowComponentSwitches() {
  return useContext(UiComponentSwitchesContext);
}

export function useComponentSwitchPreference() {
  const [visible, setVisible] = useState(() => {
    try { return localStorage.getItem(preferenceKey) === 'true'; } catch { return false; }
  });
  const update = (next: boolean) => {
    setVisible(next);
    try { localStorage.setItem(preferenceKey, String(next)); } catch {}
  };
  return [visible, update] as const;
}
