'use client';
import { usePathname } from 'next/navigation';
import { useEffect, useRef } from 'react';

/** The ☰ menu on phones; closes itself when you go to another page. */
export function MobileMenu({ badge, children }: { badge: number; children: React.ReactNode }) {
  const ref = useRef<HTMLDetailsElement>(null);
  const path = usePathname();
  useEffect(() => { if (ref.current) ref.current.open = false; }, [path]);
  return (
    <details className="nav-mob" ref={ref}>
      <summary aria-label="菜单 Menu">☰{badge > 0 && <span className="badge red" style={{ marginLeft: 4 }}>{badge}</span>}</summary>
      <nav aria-label="主菜单" onClick={(e) => { if ((e.target as HTMLElement).closest('a') && ref.current) ref.current.open = false; }}>{children}</nav>
    </details>
  );
}
