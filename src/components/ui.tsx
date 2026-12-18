"use client";

// shadcn/ui-style building blocks, kept in the repo so they can be changed freely.
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { Slot } from "@radix-ui/react-slot";
import * as SwitchPrimitive from "@radix-ui/react-switch";
import { cva } from "class-variance-authority";
import type { VariantProps } from "class-variance-authority";
import { clsx } from "clsx";
import type { ClassValue } from "clsx";
import { LoaderCircle, X } from "lucide-react";
import type { ComponentProps, ReactNode } from "react";
import { twMerge } from "tailwind-merge";

export const cn = (...c: ClassValue[]) => twMerge(clsx(c));

const button = cva(
  "inline-flex items-center justify-center gap-2 rounded-xl text-sm font-medium whitespace-nowrap transition disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        primary: "bg-accent text-white shadow-lg shadow-blue-600/20 hover:brightness-110",
        outline: "border border-line bg-surface text-ink hover:bg-raised",
        ghost: "text-muted hover:bg-raised hover:text-ink",
        danger: "border border-line text-danger hover:bg-raised",
      },
      size: { md: "h-10 px-4", sm: "h-8 rounded-lg px-3", icon: "size-10" },
    },
    defaultVariants: { variant: "primary", size: "md" },
  },
);

export function Button({
  className, variant, size, asChild, busy, children, disabled, ...props
}: ComponentProps<"button"> & VariantProps<typeof button> & { asChild?: boolean; busy?: boolean }) {
  const cls = cn(button({ variant, size }), className);
  if (asChild) return <Slot className={cls} {...props}>{children}</Slot>;
  return (
    <button type="button" className={cls} disabled={disabled || busy} {...props}>
      {busy && <LoaderCircle className="animate-spin" />}
      {children}
    </button>
  );
}

export const Card = ({ className, ...props }: ComponentProps<"section">) => (
  <section className={cn("glass animate-rise rounded-2xl p-5", className)} {...props} />
);

export const CardTitle = ({ title, hint, children }: { title: ReactNode; hint?: ReactNode; children?: ReactNode }) => (
  <div className="mb-4 flex flex-wrap items-start justify-between gap-3">
    <div className="min-w-0">
      <h2 className="font-semibold">{title}</h2>
      {hint && <p className="mt-0.5 text-sm text-muted">{hint}</p>}
    </div>
    {children}
  </div>
);

const TONES = {
  neutral: "bg-raised text-muted",
  accent: "bg-accent/15 text-accent-ink",
  danger: "bg-red-500/15 text-danger",
  warn: "bg-amber-500/15 text-warn",
  good: "bg-emerald-500/15 text-good",
};
export type Tone = keyof typeof TONES;
export const Badge = ({ tone = "neutral", className, ...props }: ComponentProps<"span"> & { tone?: Tone }) => (
  <span className={cn("inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-medium [&_svg]:size-3", TONES[tone], className)} {...props} />
);

const field = "h-10 w-full rounded-xl border border-line bg-surface px-3 text-sm text-ink placeholder:text-muted/70 disabled:opacity-60";
export const Input = ({ className, ...props }: ComponentProps<"input">) => <input className={cn(field, className)} {...props} />;
export const Select = ({ className, ...props }: ComponentProps<"select">) => <select className={cn(field, "pr-8", className)} {...props} />;

export const Field = ({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) => (
  <label className="block">
    <span className="mb-1.5 block text-sm font-medium">{label}</span>
    {children}
    {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
  </label>
);

export function Toggle({ label, hint, checked, onChange, disabled }: {
  label: string; hint?: ReactNode; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean;
}) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div>
        <p className="text-sm font-medium">{label}</p>
        {hint && <p className="text-xs text-muted">{hint}</p>}
      </div>
      <SwitchPrimitive.Root
        aria-label={label} checked={checked} onCheckedChange={onChange} disabled={disabled}
        className="relative h-6 w-11 shrink-0 rounded-full border border-line bg-raised transition data-[state=checked]:border-transparent data-[state=checked]:bg-accent disabled:opacity-50"
      >
        <SwitchPrimitive.Thumb className="block size-4.5 translate-x-0.5 rounded-full bg-white shadow ring-1 ring-black/10 transition data-[state=checked]:translate-x-5.5" />
      </SwitchPrimitive.Root>
    </div>
  );
}

export function Modal({ open, onClose, title, description, children, wide }: {
  open: boolean; onClose: () => void; title: ReactNode; description?: ReactNode; children: ReactNode; wide?: boolean;
}) {
  return (
    <DialogPrimitive.Root open={open} onOpenChange={(v) => !v && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-40 bg-black/60 backdrop-blur-sm" />
        <DialogPrimitive.Content
          className={cn(
            "fixed top-1/2 left-1/2 z-50 max-h-[90dvh] w-[calc(100vw-2rem)] -translate-x-1/2 -translate-y-1/2 overflow-y-auto rounded-2xl border border-line bg-surface p-6 shadow-2xl",
            wide ? "max-w-2xl" : "max-w-md",
          )}
          {...(description ? {} : { "aria-describedby": undefined })}
        >
          <DialogPrimitive.Title className="pr-10 text-lg font-semibold break-words">{title}</DialogPrimitive.Title>
          {description && <DialogPrimitive.Description className="mt-1 text-sm text-muted">{description}</DialogPrimitive.Description>}
          <div className="mt-4">{children}</div>
          <DialogPrimitive.Close className="absolute top-4 right-4 rounded-lg p-2 text-muted hover:bg-raised hover:text-ink" aria-label="Close">
            <X className="size-4" />
          </DialogPrimitive.Close>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

export const Empty = ({ icon, title, children }: { icon: ReactNode; title: string; children?: ReactNode }) => (
  <div className="flex flex-col items-center gap-2 px-4 py-10 text-center">
    <div className="rounded-2xl bg-raised p-3 text-accent-ink [&_svg]:size-6">{icon}</div>
    <p className="font-medium">{title}</p>
    {children && <div className="max-w-md text-sm text-muted">{children}</div>}
  </div>
);

export const Loading = ({ rows = 4 }: { rows?: number }) => (
  <div className="space-y-3" role="status" aria-label="Loading">
    {Array.from({ length: rows }, (_, i) => <div key={i} className="h-14 animate-pulse rounded-xl bg-raised" />)}
  </div>
);

export const Problem = ({ error, retry }: { error: Error; retry?: () => void }) => (
  <div role="alert" className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-raised p-4 text-sm">
    <span>{error.message}</span>
    {retry && <Button size="sm" variant="outline" onClick={retry}>Try again</Button>}
  </div>
);

export const PageTitle = ({ title, hint, children }: { title: string; hint?: ReactNode; children?: ReactNode }) => (
  <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
    <div>
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {hint && <p className="mt-1 max-w-2xl text-sm text-muted">{hint}</p>}
    </div>
    {children && <div className="flex flex-wrap gap-2">{children}</div>}
  </div>
);
