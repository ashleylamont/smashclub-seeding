import { useEffect, useRef } from 'react';
import { Button } from './Button';

type Step = {
  label: string;
  detail: string;
  description?: string;
  current?: boolean;
  done?: boolean;
  disabled?: boolean;
};

/** Current is a property of the event. Selected is the step the reader is inspecting. */
export function StepNavigation({
  label,
  steps,
  selected,
  onSelect,
  vertical = false,
}: {
  label: string;
  vertical?: boolean;
  steps: Step[];
  selected: number;
  onSelect: (index: number) => void;
}) {
  const strip = useRef<HTMLElement>(null);
  useEffect(() => {
    const nav = strip.current;
    const button = nav?.querySelector<HTMLElement>('[aria-pressed=true]');
    if (!nav || !button) return;
    const dx = button.getBoundingClientRect().left - nav.getBoundingClientRect().left;
    if (dx < 0 || dx + button.offsetWidth > nav.clientWidth)
      nav.scrollLeft += dx + (button.offsetWidth - nav.clientWidth) / 2;
  }, [selected, steps.length]);
  return (
    <nav aria-label={label} className="ui-steps" data-vertical={vertical || undefined} ref={strip}>
      {steps.map((step, index) => (
        <Button
          key={index}
          aria-pressed={selected === index}
          aria-current={step.current ? 'step' : undefined}
          variant="plain"
          data-done={step.done || undefined}
          disabled={step.disabled}
          onClick={() => onSelect(index)}
        >
          {vertical && (
            <span className="ui-step-node" aria-hidden="true">
              {step.done && (
                <svg width="12" height="12" viewBox="0 0 12 12">
                  <path
                    d="m2 6 2.6 2.6 5.5-5.5"
                    stroke="currentColor"
                    strokeWidth="2"
                    fill="none"
                  />
                </svg>
              )}
            </span>
          )}
          <span>{step.label}</span>
          {vertical && <b>{step.description}</b>}
          <small>{step.detail}</small>
          {vertical && (
            <svg width="16" height="16" aria-hidden="true" viewBox="0 0 16 16">
              <path d="M6 3.5 10.5 8 6 12.5" stroke="currentColor" strokeWidth="1.8" fill="none" />
            </svg>
          )}
        </Button>
      ))}
    </nav>
  );
}
