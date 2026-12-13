'use client';

import { useEffect, useRef, useState } from 'react';

/**
 * Copies one fix snippet. Clipboard access can be refused (insecure context,
 * denied permission, an older browser), so the failure is shown next to the
 * button rather than swallowed: the snippet is always selectable on screen.
 */
export function CopyButton({ value, label }: { value: string; label: string }) {
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );

  async function copy() {
    try {
      await navigator.clipboard.writeText(value);
      setState('copied');
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(() => setState('idle'), 2000);
    } catch {
      setState('failed');
    }
  }

  return (
    <span className="flex shrink-0 items-center gap-2">
      <button
        type="button"
        onClick={copy}
        aria-label={`Copy ${label}`}
        className="rounded-md border border-[#262B36] px-2.5 py-1 text-xs font-semibold text-[#E7E9EE] hover:border-[#7C9CFF] focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#7C9CFF]"
      >
        {state === 'copied' ? 'Copied' : 'Copy'}
      </button>
      {state === 'failed' && (
        <span role="status" className="text-xs text-[#E8B44D]">
          Couldn&rsquo;t copy. Select the text instead.
        </span>
      )}
    </span>
  );
}
