"use client";

import { useState } from "react";
import Link from "next/link";

export function MobileMenu({ links }: { links: { href: string; label: string }[] }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="lg:hidden">
      <button type="button" aria-label={open ? "Fechar menu" : "Abrir menu"} aria-expanded={open} aria-controls="menu-mobile" onClick={() => setOpen(value => !value)} className="flex h-11 w-11 items-center justify-center rounded-full border border-white/15 text-[#f4efe4]">
        {open ? "×" : "☰"}
      </button>
      {open && (
        <div id="menu-mobile" className="absolute left-0 right-0 top-16 border-b border-white/10 bg-[#0a0a0d] p-4 shadow-2xl">
          <nav aria-label="Menu móvel" className="grid gap-1">
            {links.map(link => <Link key={link.href} href={link.href} onClick={() => setOpen(false)} className="flex min-h-11 items-center rounded-xl px-4 text-[15px] text-[#e7e0d2] hover:bg-white/5">{link.label}</Link>)}
            <Link href="/demonstracao" onClick={() => setOpen(false)} className="mt-2 flex min-h-11 items-center justify-center rounded-full border border-white/15 px-4 text-sm font-semibold">Solicitar demonstração</Link>
            <Link href="/planos" onClick={() => setOpen(false)} className="flex min-h-11 items-center justify-center rounded-full bg-[#d8b25a] px-4 text-sm font-semibold text-black">Contratar on-line</Link>
          </nav>
        </div>
      )}
    </div>
  );
}
