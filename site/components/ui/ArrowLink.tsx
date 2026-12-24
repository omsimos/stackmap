import Link from 'next/link';
import type { ReactNode } from 'react';
import { ArrowRight } from 'lucide-react';

/** A link that leads on to another page, with an arrow after its words. */
export function ArrowLink({ href, className, size = 14, children }: { href: string; className: string; size?: number; children: ReactNode }) {
  return (
    <Link className={className} href={href}>
      <span>{children}</span>
      <ArrowRight size={size} strokeWidth={1.75} aria-hidden="true" />
    </Link>
  );
}
