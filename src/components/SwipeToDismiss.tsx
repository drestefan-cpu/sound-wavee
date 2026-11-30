import { useRef, useState, type ReactNode } from "react";

/**
 * Swipe a row left to remove it (like Mail). Past ~35% of its width, or a quick flick, it slides
 * away and onDismiss runs; otherwise it springs back. Vertical scrolling is left alone.
 */
const SwipeToDismiss = ({ children, onDismiss, label = "remove" }: { children: ReactNode; onDismiss: () => void; label?: string }) => {
  const ref = useRef<HTMLDivElement>(null);
  const start = useRef<{ x: number; y: number; t: number } | null>(null);
  const horizontal = useRef<boolean | null>(null);
  const [dx, setDx] = useState(0);
  const [leaving, setLeaving] = useState(false);
  const [dragging, setDragging] = useState(false);

  const end = () => {
    if (!start.current) return;
    const width = ref.current?.offsetWidth || 320;
    const quick = Date.now() - start.current.t < 250 && dx < -50;
    start.current = null;
    horizontal.current = null;
    setDragging(false);
    if (dx < -width * 0.35 || quick) {
      setLeaving(true);
      setDx(-width);
      setTimeout(onDismiss, 200);
    } else setDx(0);
  };

  return (
    <div className="relative overflow-hidden rounded-xl">
      <div
        aria-hidden="true"
        className="absolute inset-0 flex items-center justify-end rounded-xl bg-destructive/15 pr-5 text-xs font-medium text-destructive"
        style={{ opacity: Math.min(1, -dx / 80) }}
      >
        {label}
      </div>
      <div
        ref={ref}
        className="relative bg-background"
        style={{
          transform: `translateX(${dx}px)`,
          transition: dragging ? "none" : "transform 0.2s ease, opacity 0.2s ease",
          opacity: leaving ? 0 : 1,
          touchAction: "pan-y",
        }}
        onTouchStart={(e) => {
          const t = e.touches[0];
          start.current = { x: t.clientX, y: t.clientY, t: Date.now() };
          horizontal.current = null;
        }}
        onTouchMove={(e) => {
          if (!start.current) return;
          const t = e.touches[0];
          const mx = t.clientX - start.current.x;
          const my = t.clientY - start.current.y;
          if (horizontal.current === null && (Math.abs(mx) > 8 || Math.abs(my) > 8)) horizontal.current = Math.abs(mx) > Math.abs(my);
          if (!horizontal.current) return;
          setDragging(true);
          setDx(Math.min(0, mx));
        }}
        onTouchEnd={end}
        onTouchCancel={end}
      >
        {children}
      </div>
    </div>
  );
};

export default SwipeToDismiss;
