import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import * as Primitive from '@radix-ui/react-collapsible';

export function Disclosure({
  title,
  children,
  className = '',
  triggerClassName = '',
  defaultOpen = false,
  mountWhenClosed = true,
  revealOnOpen = false,
  onOpenChange,
  ...props
}: Omit<ComponentProps<typeof Primitive.Root>, 'title' | 'open' | 'onOpenChange'> & {
  title: ReactNode;
  triggerClassName?: string;
  mountWhenClosed?: boolean;
  revealOnOpen?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const element = root.current;
    const expand = () => {
      setOpen(true);
      onOpenChange?.(true);
    };
    element?.addEventListener('ui:expand', expand);
    return () => element?.removeEventListener('ui:expand', expand);
  }, [onOpenChange]);
  return (
    <Primitive.Root
      {...props}
      ref={root}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        onOpenChange?.(next);
        if (next && revealOnOpen)
          requestAnimationFrame(() => root.current?.scrollIntoView({ block: 'nearest' }));
      }}
      className={`ui-disclosure ${className}`}
      data-disclosure=""
    >
      <Primitive.Trigger className={`ui-disclosure-trigger ${triggerClassName}`}>
        <svg
          className="ui-disclosure-icon"
          aria-hidden="true"
          viewBox="0 0 20 20"
          width="20"
          height="20"
        >
          <path
            d="m8 5 5 5-5 5"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <span className="ui-disclosure-label">{title}</span>
      </Primitive.Trigger>
      <Primitive.Content
        forceMount={mountWhenClosed || undefined}
        className="ui-disclosure-content"
      >
        {children}
      </Primitive.Content>
    </Primitive.Root>
  );
}
