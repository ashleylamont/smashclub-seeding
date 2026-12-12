import { useId, useRef, useState } from 'react';
import { Button } from './Button';
import { Input } from './Input';

/** Editing filters the list. Only choosing a result or clearing changes the saved value. */
export function SearchSelect({
  label,
  value,
  options,
  onChange,
  placeholder,
  focusOnMount = false,
}: {
  label: string;
  value: string;
  options: { value: string; label: string }[];
  onChange: (value: string) => void;
  placeholder: string;
  focusOnMount?: boolean;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState<string | null>(null);
  const [index, setIndex] = useState(0);
  const selected = options.find((option) => option.value === value);
  const open = query !== null;
  const filtered = options.filter((option) =>
    option.label.toLowerCase().includes(query?.trim().toLowerCase() ?? ''),
  );
  const active = Math.min(index, filtered.length - 1);
  function edit(text: string) {
    setQuery(text);
    setIndex(0);
  }
  function choose(next: string) {
    input.current?.focus();
    setQuery(null);
    onChange(next);
  }
  return (
    <div className="ui-search-select ui-field">
      <label htmlFor={id}>{label}</label>
      <div className="ui-search-entry">
        <svg
          aria-hidden="true"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <circle cx="10" cy="10" r="7" />
          <path d="m15 15 6 6" />
        </svg>
        <Input
          ref={input}
          autoFocus={focusOnMount}
          id={id}
          role="combobox"
          data-value={selected?.value ?? ''}
          autoComplete="off"
          spellCheck={false}
          aria-expanded={open}
          aria-autocomplete="list"
          aria-controls={open ? `${id}-list` : undefined}
          aria-activedescendant={open && active >= 0 ? `${id}-${active}` : undefined}
          value={query ?? selected?.label ?? ''}
          placeholder={placeholder}
          onFocus={() => edit('')}
          onClick={() => {
            if (!open) edit('');
          }}
          onBlur={() => setQuery(null)}
          onChange={(e) => edit(e.target.value)}
          onKeyDown={(e) => {
            if (e.nativeEvent.isComposing) return;
            if (e.key === 'Escape' && open) {
              e.preventDefault();
              e.stopPropagation();
              setQuery(null);
            } else if (e.key === 'Enter' && open) {
              e.preventDefault();
              if (filtered[active]) choose(filtered[active].value);
            } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
              e.preventDefault();
              if (!open) {
                edit('');
                return;
              }
              if (!filtered.length) return;
              const next =
                (active + (e.key === 'ArrowDown' ? 1 : -1) + filtered.length) % filtered.length;
              setIndex(next);
              document.getElementById(`${id}-${next}`)?.scrollIntoView({ block: 'nearest' });
            }
          }}
        />
        {value && (
          <Button
            variant="plain"
            aria-label="Clear player"
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => choose('')}
          >
            ×
          </Button>
        )}
      </div>
      {open && (
        <div className="ui-search-results">
          <div id={`${id}-list`} role="listbox" aria-label={label}>
            {filtered.map((option, i) => (
              <Button
                variant="plain"
                tabIndex={-1}
                key={option.value}
                id={`${id}-${i}`}
                role="option"
                aria-selected={value === option.value}
                data-value={option.value}
                data-active={active === i || undefined}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => choose(option.value)}
              >
                {option.label}
              </Button>
            ))}
          </div>
          {!filtered.length && <p role="status">No matches. Try a different name.</p>}
        </div>
      )}
    </div>
  );
}
