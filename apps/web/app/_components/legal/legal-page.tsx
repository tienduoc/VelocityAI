import type { ReactNode } from "react";
import Image from "next/image";
import Link from "next/link";

import { ThemeToggle } from "@/components/theme-toggle";

function LegalHeader() {
  return (
    <header className="fixed inset-x-0 top-0 z-50 px-3 pt-3 sm:px-5">
      <nav className="mx-auto flex h-14 w-full max-w-6xl items-center justify-between border border-border bg-background/80 px-3 backdrop-blur-xl sm:px-4">
        <Link href="/" className="flex items-center gap-2.5 transition-opacity hover:opacity-80">
          <Image
            src="/icons/velocity-mark.svg"
            alt="VelocityAI"
            width={24}
            height={24}
            className="size-6"
            priority
          />
          <span className="font-display text-sm font-medium tracking-tight">VelocityAI</span>
        </Link>
        <div className="flex items-center gap-1.5">
          <ThemeToggle />
          <Link
            href="/sign-in"
            className="inline-flex h-9 items-center px-3 font-mono text-[11px] uppercase tracking-[0.14em] text-muted-foreground transition-colors hover:text-foreground"
          >
            Sign in
          </Link>
        </div>
      </nav>
    </header>
  );
}

function LegalFooter() {
  return (
    <footer className="border-t border-border px-5 sm:px-8 lg:px-10">
      <div className="mx-auto flex w-full max-w-6xl flex-col items-center justify-between gap-3 py-5 sm:flex-row">
        <p className="font-mono text-[11px] text-muted-foreground/70">
          © {new Date().getFullYear()} VelocityAI
        </p>
        <div className="flex items-center gap-6 font-mono text-xs text-muted-foreground">
          <Link href="/privacy" className="transition-colors hover:text-foreground">
            Privacy policy
          </Link>
          <Link href="/terms" className="transition-colors hover:text-foreground">
            Terms of service
          </Link>
          <Link href="/account-deletion" className="transition-colors hover:text-foreground">
            Account deletion
          </Link>
        </div>
      </div>
    </footer>
  );
}

function getLegalItemKey(item: ReactNode, index: number): string {
  if (typeof item === "string") {
    return item;
  }
  if (typeof item === "number") {
    return `legal-${item}`;
  }
  return `legal-${index}`;
}

export function LegalPage({
  title,
  updated,
  intro,
  children,
}: Readonly<{
  title: string;
  updated: string;
  intro?: ReactNode;
  children: ReactNode;
}>) {
  return (
    <main className="relative flex min-h-screen flex-col overflow-x-hidden">
      <LegalHeader />

      <article className="mx-auto w-full max-w-[76.7rem] px-5 pb-24 pt-32 sm:px-8 lg:px-10">
        <header className="border-b border-border pb-8">
          <p className="font-mono text-[11px] uppercase tracking-[0.18em] text-muted-foreground">
            Legal
          </p>
          <h1 className="mt-3 text-4xl font-semibold tracking-tight sm:text-5xl">{title}</h1>
          <p className="mt-4 font-mono text-xs text-muted-foreground">Last updated: {updated}</p>
          {intro ? (
            <p className="mt-6 text-base leading-7 text-foreground/80">{intro}</p>
          ) : null}
        </header>

        <div className="mt-10 space-y-10">{children}</div>
      </article>

      <LegalFooter />
    </main>
  );
}

export function LegalSection({
  n,
  heading,
  children,
}: Readonly<{
  n: number;
  heading: string;
  children: ReactNode;
}>) {
  return (
    <section className="space-y-3 scroll-mt-24">
      <h2 className="text-lg font-semibold tracking-tight text-foreground">
        <span className="mr-2 font-mono text-sm text-muted-foreground">{n}.</span>
        {heading}
      </h2>
      <div className="space-y-3 text-sm leading-7 text-foreground/75">{children}</div>
    </section>
  );
}

export function LegalList({ items }: Readonly<{ items: readonly ReactNode[] }>) {
  return (
    <ul className="space-y-2">
      {items.map((item, i) => (
        <li key={getLegalItemKey(item, i)} className="flex gap-2.5">
          <span className="mt-2.5 size-1.5 shrink-0 rounded-full bg-muted-foreground/60" />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}
