'use client';

/**
 * Combobox — a text input with a styled suggestion list (replaces the native
 * <datalist>, which renders inconsistently across browsers and themes).
 * Free text is allowed; the list filters as you type and supports keyboard navigation.
 */

import * as React from 'react';
import { Check, ChevronDown, Plus } from 'lucide-react';
import { fieldClassName } from '@/components/ui/input';
import { cn } from '@/lib/utils';

export interface ComboboxOption {
  value: string;
  /** Secondary text shown on the right, e.g. "3 recordings". */
  meta?: string;
}

interface ComboboxProps extends Omit<React.ComponentProps<'input'>, 'value' | 'onChange'> {
  value: string;
  onValueChange: (value: string) => void;
  options: ComboboxOption[];
  /** Label for the "use typed value" row when it matches no option, e.g. "New program". */
  createLabel?: string;
  emptyText?: string;
}

const normalise = (s: string) => s.trim().toLowerCase();

export function Combobox({ id, value, onValueChange, options, createLabel, emptyText = 'No matches', className, ...props }: ComboboxProps) {
  const generatedId = React.useId();
  const inputId = id ?? generatedId;
  const listId = `${inputId}-listbox`;
  const rootRef = React.useRef<HTMLDivElement>(null);
  const inputRef = React.useRef<HTMLInputElement>(null);
  const [open, setOpen] = React.useState(false);
  const [query, setQuery] = React.useState('');
  const [active, setActive] = React.useState(0);

  // Filter by what was typed since opening; show everything when the box was just opened.
  const filtered = React.useMemo(() => {
    const q = normalise(query);
    return q ? options.filter((o) => normalise(o.value).includes(q)) : options;
  }, [options, query]);
  const exactMatch = options.some((o) => normalise(o.value) === normalise(value));
  const showCreate = !!createLabel && !!value.trim() && !exactMatch;
  const rows = showCreate ? [...filtered, { value: value.trim(), create: true as const }] : filtered;

  React.useEffect(() => {
    if (!open) return;
    const onPointerDown = (e: PointerEvent) => {
      if (!rootRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('pointerdown', onPointerDown);
    return () => document.removeEventListener('pointerdown', onPointerDown);
  }, [open]);

  React.useEffect(() => setActive(0), [query, open]);

  React.useEffect(() => {
    if (!open) return;
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: 'nearest' });
  }, [active, open, listId]);

  const select = (next: string) => {
    onValueChange(next);
    setOpen(false);
    setQuery('');
  };

  const openList = () => {
    setQuery('');
    setOpen(true);
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) return openList();
      if (rows.length === 0) return;
      setActive((i) => (i + (e.key === 'ArrowDown' ? 1 : -1) + rows.length) % rows.length);
    } else if (e.key === 'Enter' && open && rows[active]) {
      e.preventDefault();
      select(rows[active].value);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      setOpen(false);
    } else if (e.key === 'Tab') {
      setOpen(false);
    }
  };

  return (
    <div ref={rootRef} className="relative">
      <input
        ref={inputRef}
        id={inputId}
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={open && rows[active] ? `${listId}-${active}` : undefined}
        autoComplete="off"
        value={value}
        onChange={(e) => {
          onValueChange(e.target.value);
          setQuery(e.target.value);
          setOpen(true);
        }}
        onFocus={openList}
        onClick={() => !open && openList()}
        onKeyDown={onKeyDown}
        className={cn(fieldClassName, 'h-10 pr-9', className)}
        {...props}
      />
      <button
        type="button"
        tabIndex={-1}
        aria-label={open ? 'Hide suggestions' : 'Show suggestions'}
        onClick={() => {
          if (open) setOpen(false);
          else {
            openList();
            inputRef.current?.focus();
          }
        }}
        className="absolute inset-y-0 right-0 flex w-9 items-center justify-center text-muted-foreground hover:text-foreground"
      >
        <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} aria-hidden="true" />
      </button>

      {open && (options.length > 0 || showCreate) && (
        <ul
          id={listId}
          role="listbox"
          className="absolute z-50 mt-1.5 max-h-64 w-full overflow-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-lg"
        >
          {rows.length === 0 && <li className="px-3 py-2 text-sm text-muted-foreground">{emptyText}</li>}
          {rows.map((row, i) => {
            const isCreate = 'create' in row;
            const selected = !isCreate && normalise(row.value) === normalise(value);
            return (
              <li
                key={isCreate ? '__create__' : row.value}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                onPointerDown={(e) => e.preventDefault()}
                onClick={() => select(row.value)}
                onMouseMove={() => setActive(i)}
                className={cn(
                  'flex cursor-pointer items-center gap-2 rounded-sm px-2.5 py-2 text-sm',
                  i === active && 'bg-accent text-accent-foreground',
                  isCreate && 'mt-1 border-t pt-2.5 text-primary',
                )}
              >
                {isCreate ? (
                  <Plus className="size-4 shrink-0" aria-hidden="true" />
                ) : (
                  <Check className={cn('size-4 shrink-0 text-primary', !selected && 'invisible')} aria-hidden="true" />
                )}
                <span className="flex-1 truncate">
                  {isCreate ? (
                    <>
                      {createLabel}: <span className="font-medium">&ldquo;{row.value}&rdquo;</span>
                    </>
                  ) : (
                    row.value
                  )}
                </span>
                {!isCreate && 'meta' in row && row.meta && <span className="shrink-0 text-xs text-muted-foreground">{row.meta}</span>}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
