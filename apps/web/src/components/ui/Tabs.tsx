import * as Primitive from '@radix-ui/react-tabs';
import { useLayoutEffect, useRef, type ComponentProps } from 'react';
import { trackSelection } from './selectionLine';

function revealSelectedTab(strip?: HTMLElement | null) {
  if (strip)
    return trackSelection(
      strip,
      '.ui-tab:is([data-state="active"], [aria-current="page"], [aria-current="step"])',
    );
}

/** Keep the current route or planner step visible without changing link or button semantics. */
export function TabNavigation({ className = '', ...props }: ComponentProps<'nav'>) {
  const strip = useRef<HTMLElement>(null);
  useLayoutEffect(() => revealSelectedTab(strip.current), []);
  return <nav {...props} ref={strip} className={`ui-tab-list ${className}`} />;
}

export function Tabs(props: ComponentProps<typeof Primitive.Root>) {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(
    () => revealSelectedTab(root.current?.querySelector<HTMLElement>('.ui-tab-list')),
    [],
  );
  return <Primitive.Root activationMode="manual" {...props} ref={root} />;
}

export function TabList({ className = '', ...props }: ComponentProps<typeof Primitive.List>) {
  return <Primitive.List {...props} className={`ui-tab-list ${className}`} />;
}

export function Tab({ className = '', ...props }: ComponentProps<typeof Primitive.Trigger>) {
  return <Primitive.Trigger {...props} className={`ui-tab ${className}`} />;
}

/** Keep edits while switching destinations. Inactive panels are hidden in ui.css. */
export function TabPanel({ className = '', ...props }: ComponentProps<typeof Primitive.Content>) {
  return <Primitive.Content forceMount {...props} className={`ui-tab-panel ${className}`} />;
}
