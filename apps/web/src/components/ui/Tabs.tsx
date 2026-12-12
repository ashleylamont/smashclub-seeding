import * as Primitive from '@radix-ui/react-tabs';
import { useEffect, useRef, type ComponentProps } from 'react';

/** Only move the strip, so opening a deep link keeps the page at its own scroll position. */
function revealSelectedTab(strip?: HTMLElement | null) {
  if (!strip) return;
  const showOverflow = () => {
    strip.toggleAttribute('data-more-start', strip.scrollLeft > 1);
    strip.toggleAttribute(
      'data-more-end',
      strip.scrollWidth - strip.clientWidth - strip.scrollLeft > 1,
    );
  };
  const reveal = () => {
    showOverflow();
    const active = strip.querySelector<HTMLElement>(
      '.ui-tab:is([data-state="active"], [aria-current="page"], [aria-current="step"])',
    );
    if (!active) return;
    const left = active.getBoundingClientRect().left - strip.getBoundingClientRect().left;
    if (left < 0 || left + active.offsetWidth > strip.clientWidth) {
      strip.scrollTo({ left: Math.max(0, strip.scrollLeft + left - 8), behavior: 'auto' });
    }
  };
  reveal();
  const observer = new ResizeObserver(reveal);
  observer.observe(strip);
  strip.addEventListener('scroll', showOverflow, { passive: true });
  return () => {
    observer.disconnect();
    strip.removeEventListener('scroll', showOverflow);
  };
}

/** Keep the current route or planner step visible without changing link or button semantics. */
export function TabNavigation({
  activeKey,
  className = '',
  ...props
}: ComponentProps<'nav'> & { activeKey: string }) {
  const strip = useRef<HTMLElement>(null);
  useEffect(() => revealSelectedTab(strip.current), [activeKey]);
  return <nav {...props} ref={strip} className={`ui-tab-list ${className}`} />;
}

export function Tabs(props: ComponentProps<typeof Primitive.Root>) {
  const root = useRef<HTMLDivElement>(null);
  useEffect(
    () => revealSelectedTab(root.current?.querySelector<HTMLElement>('.ui-tab-list')),
    [props.value],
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
