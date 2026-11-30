'use client';

import { Check } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { cn } from '@/lib/utils';
import { Input } from './input';

export type CommandOption = { value: string; label: string; keywords?: string };

export function Command({
  options,
  value,
  onSelect,
  searchLabel,
  emptyLabel = 'No matching options.',
}: {
  options: readonly CommandOption[];
  value: string;
  onSelect: (value: string) => void;
  searchLabel: string;
  emptyLabel?: string;
}) {
  const id = useId();
  const [query, setQuery] = useState('');
  const [index, setIndex] = useState(0);
  const optionRef = useRef<HTMLLIElement>(null);
  const search = query.trim().toLocaleLowerCase();
  const matching = options.filter(({ label, value, keywords }) =>
    `${label} ${value} ${keywords ?? ''}`.toLocaleLowerCase().includes(search),
  );
  const active = matching[Math.min(index, matching.length - 1)];
  const optionId = (option: CommandOption) => `${id}-${option.value}`;

  useEffect(() => {
    optionRef.current?.scrollIntoView({ block: 'nearest' });
  }, [active?.value]);

  return (
    <div className="grid gap-2 p-2">
      <Input
        role="combobox"
        aria-label={searchLabel}
        aria-expanded="true"
        aria-autocomplete="list"
        aria-controls={id}
        aria-activedescendant={active && optionId(active)}
        placeholder={searchLabel}
        autoComplete="off"
        value={query}
        onChange={(event) => {
          setQuery(event.currentTarget.value);
          setIndex(0);
        }}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing || !active) return;
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            const next = matching.indexOf(active) + (event.key === 'ArrowDown' ? 1 : -1);
            setIndex((next + matching.length) % matching.length);
          }
          if (event.key === 'Enter') {
            event.preventDefault();
            onSelect(active.value);
          }
        }}
      />
      <ul
        id={id}
        role="listbox"
        aria-label={searchLabel}
        className="m-0 grid max-h-56 list-none gap-0.5 overflow-y-auto p-0"
      >
        {matching.map((option, optionIndex) => (
          <li
            key={option.value}
            id={optionId(option)}
            ref={active === option ? optionRef : undefined}
            role="option"
            aria-selected={option.value === value}
            className={cn(
              'flex cursor-default items-center gap-2 rounded-md px-2 py-2 text-sm',
              active === option && 'bg-accent text-accent-foreground',
            )}
            onPointerMove={() => setIndex(optionIndex)}
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => onSelect(option.value)}
          >
            <Check
              aria-hidden="true"
              className={cn('size-4 shrink-0', option.value !== value && 'invisible')}
            />
            {option.label}
          </li>
        ))}
      </ul>
      {!matching.length && (
        <p role="status" className="m-0 px-2 py-1 text-sm text-muted-foreground">
          {emptyLabel}
        </p>
      )}
    </div>
  );
}
