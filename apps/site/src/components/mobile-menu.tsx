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
        <div id="menu-mobile" className="absolute left-0 right-0 top-20 border-b border-[#d4a73a]/25 bg-[#070708]/98 p-4 shadow-2xl backdrop-blur-xl">
          <nav aria-label="Menu móvel" className="grid gap-1">
            {links.map(link => <Link key={link.href} href={link.href} onClick={() => setOpen(false)} className="flex min-h-11 items-center rounded-xl px-4 text-[15px] text-[#faf7ef] hover:bg-[#d4a73a]/10 hover:text-[#f1d27a]">{link.label}</Link>)}
            <a href={`${(process.env.NEXT_PUBLIC_WEB_URL ?? "https://sistema-de-restaurante-smoky.vercel.app").replace(/\/$/, "")}/login`} className="flex min-h-11 items-center rounded-xl px-4 text-[15px] text-[#d6cebf] hover:bg-[#d4a73a]/10">Entrar</a>
            <Link href="/demonstracao" onClick={() => setOpen(false)} className="mt-2 flex min-h-11 items-center justify-center rounded-full border border-[#d4a73a]/45 px-4 text-sm font-semibold text-[#f1d27a]">Solicitar demonstração</Link>
            <Link href="/planos" onClick={() => setOpen(false)} className="flex min-h-11 items-center justify-center rounded-full bg-gradient-to-b from-[#f3dc9a] via-[#d4a73a] to-[#aa842f] px-4 text-sm font-bold text-[#140f05]">Contratar on-line</Link>
          </nav>
        </div>
      )}
    </div>
  );
}
