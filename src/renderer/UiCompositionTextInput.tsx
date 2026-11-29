import { useEffect, useRef, useState } from 'react';

export function UiCompositionTextInput({ label, value, onChange, disabled, maxLength }: {
  label: string; value: string; onChange: (value: string) => void; disabled?: boolean; maxLength?: number;
}) {
  const composing = useRef(false);
  const published = useRef(value);
  const [draft, setDraft] = useState(value);
  useEffect(() => {
    if (!composing.current) { setDraft(value); published.current = value; }
  }, [value]);
  const publish = (next: string) => {
    if (disabled || published.current === next) return;
    published.current = next;
    onChange(next);
  };
  return <input aria-label={label} type="text" value={draft} maxLength={maxLength} disabled={disabled}
    onCompositionStart={() => { composing.current = true; }}
    onCompositionEnd={event => { composing.current = false; setDraft(event.currentTarget.value); publish(event.currentTarget.value); }}
    onChange={event => { setDraft(event.currentTarget.value); if (!composing.current) publish(event.currentTarget.value); }} />;
}
