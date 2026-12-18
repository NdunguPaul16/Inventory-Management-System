import { COMMON_UNITS, previewConversion } from '@ims/shared';
import { useId, useState } from 'react';

export function UnitField({
  label,
  value,
  onChange,
  invalid,
  help,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  invalid: boolean;
  help: string;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const query = value.trim().toUpperCase();
  const match = COMMON_UNITS.find(([code]) => code === query);
  const options = COMMON_UNITS.filter(
    ([code, name]) => code.includes(query) || name.toUpperCase().includes(query),
  ).sort(([a], [b]) => Number(b === query) - Number(a === query));
  const expanded = open && options.length > 0;
  function close() {
    setOpen(false);
    setActive(-1);
  }
  function choose(code: string) {
    onChange(code);
    close();
  }
  return (
    <div className="relative min-w-32 flex-1 text-sm text-slate-700">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      <input
        id={id}
        required
        maxLength={80}
        value={value}
        role="combobox"
        autoComplete="off"
        aria-autocomplete="list"
        aria-controls={id + '-options'}
        aria-expanded={expanded}
        aria-invalid={invalid}
        aria-describedby={help}
        aria-activedescendant={expanded && options[active] ? id + '-' + active : undefined}
        placeholder="Code or unit name"
        className="mt-1 block w-full rounded-lg border border-slate-300 px-3 py-2 focus-visible:ring-2"
        onChange={(event) => {
          setActive(-1);
          setOpen(true);
          onChange(event.target.value);
        }}
        onFocus={() => setOpen(true)}
        onClick={() => setOpen(true)}
        onBlur={close}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Escape') {
            close();
            return;
          }
          if (event.key === 'Enter') {
            event.preventDefault();
            const option = options[active];
            if (option) choose(option[0]);
            else close();
            return;
          }
          if ((event.key === 'ArrowDown' || event.key === 'ArrowUp') && options.length) {
            event.preventDefault();
            const next =
              event.key === 'ArrowDown'
                ? (active + 1) % options.length
                : active <= 0
                  ? options.length - 1
                  : active - 1;
            setOpen(true);
            setActive(next);
            requestAnimationFrame(() =>
              document.getElementById(id + '-' + next)?.scrollIntoView?.({ block: 'nearest' }),
            );
          }
        }}
      />
      <ul
        hidden={!expanded}
        role="listbox"
        id={id + '-options'}
        aria-label={label + ' suggestions'}
        className="absolute z-20 mt-1 max-h-48 w-full overflow-auto rounded-lg border border-slate-200 bg-white p-1 shadow-lg"
      >
        {options.map(([code, name], index) => (
          <li
            key={code}
            id={id + '-' + index}
            role="option"
            aria-selected={index === active}
            className={
              'cursor-pointer rounded px-2 py-2 hover:bg-blue-50 ' +
              (index === active ? 'bg-blue-100' : '')
            }
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => choose(code)}
          >
            <strong>{code}</strong> · {name}
          </li>
        ))}
      </ul>
      {match && <p className="mt-1 text-xs text-slate-600">{match[1]}</p>}
    </div>
  );
}

const warnings = {
  amount: 'Enter a positive decimal amount, such as 0.125.',
  factor: 'Check the base quantity.',
  precision: 'This calculation exceeds 34 significant digits. No rounding applied.',
  serial: 'Serial tracking requires a whole base quantity within the safe integer range.',
};

export function ConversionPreview({
  unit,
  base,
  factor,
  serial,
  index,
}: {
  unit: string;
  base: string;
  factor: string;
  serial: boolean;
  index: number;
}) {
  const id = useId();
  const [amount, setAmount] = useState('1');
  const result = previewConversion(amount, factor, serial);
  return (
    <div className="w-full rounded-lg bg-slate-50 p-3 text-sm [overflow-wrap:anywhere]">
      <p className="font-medium text-navy-900">
        1 {unit} = {factor} {base}
      </p>
      <details className="mt-1">
        <summary className="w-fit cursor-pointer text-blue-700">Try a quantity in {unit}</summary>
        <label className="mt-2 block">
          Preview amount {index + 1}
          <input
            value={amount}
            onChange={(event) => setAmount(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') event.preventDefault();
            }}
            inputMode="decimal"
            maxLength={80}
            aria-invalid={!result.ok && result.reason === 'amount'}
            aria-describedby={result.ok ? id : id + '-issue'}
            className="mt-1 block w-full max-w-48 rounded-lg border border-slate-300 bg-white px-3 py-2"
          />
        </label>
        <div id={id} aria-live="polite" className="my-2">
          {result.ok && (
            <p className="font-medium">
              {amount.trim()} × {factor} = {result.quantity} {base}
            </p>
          )}
        </div>
        <p className="text-xs text-slate-600">
          For planning only. This amount is never saved. Check whether you can split a pack before
          receiving stock.
        </p>
      </details>
      {!result.ok && (
        <p id={id + '-issue'} role="status" className="mt-1 text-amber-900">
          {warnings[result.reason]}
        </p>
      )}
    </div>
  );
}
