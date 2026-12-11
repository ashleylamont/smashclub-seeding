import { useState, type ReactNode } from 'react';
import * as Primitive from '@radix-ui/react-dialog';
import { Button } from './Button';

/** Also supports existing conditionally mounted modal callers without a Trigger. */
export function Dialog({
  title,
  description,
  children,
  open,
  onOpenChange,
  onCloseAutoFocus,
  onOpenAutoFocus,
  trigger,
  wide = false,
  className = '',
  print = false,
}: {
  title: string;
  description?: string;
  children: ReactNode;
  open?: boolean;
  onOpenChange: (open: boolean) => void;
  onCloseAutoFocus?: (event: Event) => void;
  onOpenAutoFocus?: (event: Event) => void;
  trigger?: ReactNode;
  wide?: boolean;
  className?: string;
  print?: boolean;
}) {
  const [opener] = useState(() =>
    document.activeElement instanceof HTMLElement ? document.activeElement : null,
  );
  return (
    <Primitive.Root open={open} onOpenChange={onOpenChange}>
      {trigger && <Primitive.Trigger asChild>{trigger}</Primitive.Trigger>}
      <Primitive.Portal>
        <Primitive.Overlay className="ui-dialog-overlay" />
        <Primitive.Content
          className={`modal ui-dialog${wide ? ' modal-wide' : ''}${print ? ' ui-print-dialog' : ''} ${className}`}
          {...(!description ? { 'aria-describedby': undefined } : {})}
          onOpenAutoFocus={onOpenAutoFocus}
          onCloseAutoFocus={(event) => {
            onCloseAutoFocus?.(event);
            if (trigger || event.defaultPrevented) return;
            event.preventDefault();
            if (opener?.isConnected) opener.focus();
          }}
        >
          <div className="ui-dialog-heading">
            <Primitive.Title asChild>
              <h2>{title}</h2>
            </Primitive.Title>
            <Primitive.Close asChild>
              <Button size="small" aria-label="Close dialog">
                ×
              </Button>
            </Primitive.Close>
          </div>
          {description && (
            <Primitive.Description className="ui-dialog-description">
              {description}
            </Primitive.Description>
          )}
          {children}
        </Primitive.Content>
      </Primitive.Portal>
    </Primitive.Root>
  );
}
