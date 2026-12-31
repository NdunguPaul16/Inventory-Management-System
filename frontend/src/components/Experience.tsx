import { useLayoutEffect, useRef, type ReactNode } from 'react';
import { useExperience } from './experience-context';

export function ExperienceSelector() {
  const { advanced, select } = useExperience();
  if (!select) return null;
  return (
    <fieldset className="w-full min-w-0 pb-2 sm:w-auto sm:shrink-0 sm:pb-0 print:hidden">
      <legend className="sr-only">Experience</legend>
      <div className="flex gap-1 rounded-xl bg-slate-100 p-1 text-sm font-medium">
        {['Simple', 'Advanced'].map((label) => (
          <label key={label} className="relative flex-1 cursor-pointer">
            <input
              type="radio"
              className="peer sr-only"
              name="experience"
              checked={advanced === (label === 'Advanced')}
              onChange={() => select(label === 'Advanced')}
            />
            <span className="flex min-h-11 items-center justify-center rounded-lg px-3 text-slate-700 peer-checked:bg-navy-700 peer-checked:text-white peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-blue-700">
              {label}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

// Use only for optional evidence. Native disclosure keeps children and their state mounted.
export function ExperienceDetails({
  title,
  keepOpen = false,
  children,
}: {
  title: string;
  keepOpen?: boolean;
  children: ReactNode;
}) {
  const { advanced } = useExperience();
  const ref = useRef<HTMLDetailsElement>(null);
  const previous = useRef<boolean | undefined>(undefined);
  useLayoutEffect(() => {
    // Clearing the last filter while typing must not collapse the focused field.
    if (ref.current && (previous.current !== advanced || keepOpen))
      ref.current.open = advanced || keepOpen;
    previous.current = advanced;
  }, [advanced, keepOpen]);
  return (
    <details ref={ref}>
      <summary className="min-h-11 cursor-pointer rounded py-3 font-medium text-blue-800 focus-visible:outline-2 focus-visible:outline-blue-700">
        {title}
      </summary>
      {children}
    </details>
  );
}
