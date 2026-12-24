'use client';

import { useEffect, useRef, useState } from 'react';
import { Check, Copy } from 'lucide-react';

export function CopyButton({ text, label, className = '' }: { text: string; label: string; className?: string }) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const copy = () => {
    // Confirm either way: a denied clipboard still shouldn't leave the press unanswered.
    const done = () => {
      setCopied(true);
      clearTimeout(timer.current);
      timer.current = setTimeout(() => setCopied(false), 1600);
    };
    navigator.clipboard?.writeText(text).then(done, done) ?? done();
  };
  return (
    <button
      type="button"
      onClick={copy}
      aria-label={copied ? 'Copied' : label}
      className={`sm-press grid size-9 shrink-0 cursor-pointer place-items-center rounded-xl text-fg-muted hover:bg-page hover:text-fg ${className}`}
    >
      {copied ? (
        <Check size={16} strokeWidth={1.75} aria-hidden="true" className="text-fg" />
      ) : (
        <Copy size={16} strokeWidth={1.75} aria-hidden="true" />
      )}
    </button>
  );
}
