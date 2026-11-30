import { useEffect, useState, type ReactNode } from "react";
import { supabase } from "@/integrations/supabase/client";
import type { LucideIcon } from "lucide-react";
import { X } from "lucide-react";

/**
 * First-visit tip card: a few short steps explaining what's on a page.
 * Gone for good once you close it, or after it has shown on 3 visits. Remembered on this device
 * and on your account (so the home-screen app and Safari agree). Settings → "show tips again"
 * brings them back.
 */

export interface TipStep {
  icon: LucideIcon;
  title: string;
  body: ReactNode;
}

const KEY = "plai-tips-seen";
const VIEWS_KEY = "plai-tip-views";
const MAX_VIEWS = 3;

const readSeen = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(KEY) || "[]");
  } catch {
    return [];
  }
};

const saveSeen = (ids: string[]) => {
  try {
    localStorage.setItem(KEY, JSON.stringify([...new Set([...readSeen(), ...ids])]));
  } catch {}
};

export const markTipSeen = (id: string) => {
  saveSeen([id]);
  (supabase as any).rpc("mark_tips_seen", { p_ids: [id] }).then(() => {}, () => {});
};

export const resetTips = () => {
  try {
    localStorage.removeItem(KEY);
    localStorage.removeItem(VIEWS_KEY);
  } catch {}
  (supabase as any).rpc("reset_tips").then(() => {}, () => {});
};

// the account's list, fetched once per visit and merged into this device's
let accountSeen: Promise<string[]> | null = null;
const loadAccountSeen = () =>
  (accountSeen ||= (supabase as any).rpc("my_tips_seen").then(
    ({ data }: { data: string[] | null }) => {
      if (data?.length) saveSeen(data);
      return data || [];
    },
    () => [],
  ));

/** One more showing of this tip; after MAX_VIEWS it counts as seen */
const countView = (id: string) => {
  try {
    const views = JSON.parse(localStorage.getItem(VIEWS_KEY) || "{}");
    views[id] = (views[id] || 0) + 1;
    localStorage.setItem(VIEWS_KEY, JSON.stringify(views));
    if (views[id] >= MAX_VIEWS) markTipSeen(id);
  } catch {}
};

const PageTip = ({ id, steps, className = "" }: { id: string; steps: TipStep[]; className?: string }) => {
  const [open, setOpen] = useState(() => !readSeen().includes(id));
  const [i, setI] = useState(0);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    loadAccountSeen().then((seen) => {
      if (cancelled) return;
      if (seen.includes(id)) setOpen(false);
      else countView(id);
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  if (!open || steps.length === 0) return null;

  const step = steps[i];
  const Icon = step.icon;
  const last = i === steps.length - 1;
  const dismiss = () => {
    markTipSeen(id);
    setOpen(false);
  };

  return (
    <section
      aria-label="tip"
      className={`relative rounded-2xl border border-primary/25 bg-card p-4 motion-safe:animate-pop-in ${className}`}
    >
      <button
        onClick={dismiss}
        aria-label="hide tip"
        className="absolute right-2 top-2 flex h-7 w-7 items-center justify-center rounded-full text-muted-foreground transition-colors hover:text-foreground"
      >
        <X className="h-4 w-4" />
      </button>

      <div className="flex gap-3 pr-6">
        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
          <Icon className="h-4 w-4" strokeWidth={2} />
        </span>
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground">{step.title}</p>
          <div className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{step.body}</div>
        </div>
      </div>

      <div className="mt-3 flex items-center justify-between pl-11">
        {steps.length > 1 ? (
          <div className="flex gap-1.5" aria-label={`step ${i + 1} of ${steps.length}`}>
            {steps.map((_, n) => (
              <button
                key={n}
                onClick={() => setI(n)}
                aria-label={`step ${n + 1}`}
                className={`h-1.5 rounded-full transition-all duration-200 ${n === i ? "w-4 bg-primary" : "w-1.5 bg-border"}`}
              />
            ))}
          </div>
        ) : (
          <span />
        )}
        <button
          onClick={() => (last ? dismiss() : setI(i + 1))}
          className="rounded-full px-3 py-1 text-xs font-medium text-primary transition-colors hover:bg-primary/10"
        >
          {last ? "got it" : "next"}
        </button>
      </div>
    </section>
  );
};

export default PageTip;
