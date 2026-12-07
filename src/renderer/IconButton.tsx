import type { ButtonHTMLAttributes } from 'react';

export function IconButton({ title, children, className = '', ...props }: ButtonHTMLAttributes<HTMLButtonElement> & { title: string }) {
  return <button type="button" {...props} title={title} aria-label={title} className={`icon-button ${className}`}>{children}</button>;
}
