import React, { useCallback, useEffect, useRef, useState } from 'react';

export interface ScrollableTabItem<T extends string = string> {
  id: T;
  label: string;
  icon: React.ComponentType<{ className?: string }>;
  badgeCount?: number;
}

interface ScrollableTabStripProps<T extends string> {
  items: ScrollableTabItem<T>[];
  activeId: T;
  onChange: (id: T) => void;
  ariaLabel: string;
}

export function ScrollableTabStrip<T extends string>({
  items,
  activeId,
  onChange,
  ariaLabel,
}: ScrollableTabStripProps<T>) {
  const scrollRef = useRef<HTMLDivElement>(null);
  const buttonRefs = useRef<Map<T, HTMLButtonElement>>(new Map());
  const [showRightFade, setShowRightFade] = useState(false);
  const [showLeftFade, setShowLeftFade] = useState(false);

  const updateFades = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    if (maxScroll <= 2) {
      setShowRightFade(false);
      setShowLeftFade(false);
      return;
    }
    // In RTL containers, scrollLeft starts at 0 on the right edge and moves negatively in standard browsers
    const offset = Math.abs(el.scrollLeft);
    setShowRightFade(offset > 4);
    setShowLeftFade(offset < maxScroll - 4);
  }, []);

  // Ensure initial position starts at the first tab (RTL right edge)
  useEffect(() => {
    const el = scrollRef.current;
    if (el) {
      el.scrollLeft = 0;
    }
    updateFades();
    const onResize = () => updateFades();
    window.addEventListener('resize', onResize);
    let ro: ResizeObserver | null = null;
    if (el && typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver(() => updateFades());
      ro.observe(el);
    }
    return () => {
      window.removeEventListener('resize', onResize);
      ro?.disconnect();
    };
  }, [items.length, updateFades]);

  // Keep active tab scrolled into view smoothly
  useEffect(() => {
    const activeBtn = buttonRefs.current.get(activeId);
    if (activeBtn) {
      activeBtn.scrollIntoView({
        behavior: 'smooth',
        inline: 'nearest',
        block: 'nearest',
      });
    }
    const timer = window.setTimeout(updateFades, 240);
    return () => window.clearTimeout(timer);
  }, [activeId, updateFades]);

  return (
    <div className="relative border-b border-zinc-800/80">
      {/* Subtle RTL scroll edge fades */}
      {showRightFade && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 right-0 z-10 w-8 bg-gradient-to-l from-black via-black/70 to-transparent"
        />
      )}
      {showLeftFade && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 left-0 z-10 w-8 bg-gradient-to-r from-black via-black/70 to-transparent"
        />
      )}

      <nav
        ref={scrollRef}
        onScroll={updateFades}
        aria-label={ariaLabel}
        className="flex items-center gap-1 overflow-x-auto scrollbar-none scroll-smooth pl-3"
      >
        {items.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeId === tab.id;
          return (
            <button
              key={tab.id}
              ref={(node) => {
                if (node) {
                  buttonRefs.current.set(tab.id, node);
                } else {
                  buttonRefs.current.delete(tab.id);
                }
              }}
              type="button"
              onClick={() => onChange(tab.id)}
              aria-current={isActive ? 'page' : undefined}
              className={`relative inline-flex min-h-[44px] items-center gap-1.5 px-2.5 min-[360px]:px-3 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                isActive ? 'text-[#C9A84C]' : 'text-zinc-400 hover:text-zinc-100'
              }`}
            >
              <Icon className="h-4 w-4 shrink-0" />
              <span>{tab.label}</span>
              {typeof tab.badgeCount === 'number' && tab.badgeCount > 0 && (
                <span className="min-w-[18px] h-[18px] px-1 rounded-full bg-[#A52A2A] text-white text-[10px] font-bold inline-flex items-center justify-center tabular-nums">
                  {tab.badgeCount}
                </span>
              )}
              {isActive && (
                <span
                  aria-hidden="true"
                  className="absolute bottom-0 inset-x-1 h-[2px] rounded-t-full bg-[#C9A84C]"
                />
              )}
            </button>
          );
        })}
      </nav>
    </div>
  );
}
