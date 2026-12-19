import React, { useEffect, useState } from 'react';
import { Smartphone, X } from 'lucide-react';

const DISMISS_STORAGE_KEY = 'lsg:dismissDesktopSiteBanner';

function isDesktopSiteModeOnPhone(): boolean {
  if (typeof window === 'undefined') return false;
  const screenNarrow = window.screen.width > 0 && window.screen.width <= 600;
  const coarsePointer = window.matchMedia('(pointer: coarse)').matches;
  const wideViewport = window.innerWidth > 700;
  return screenNarrow && coarsePointer && wideViewport;
}

export const DesktopSiteBanner: React.FC = () => {
  const [dismissed, setDismissed] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      return window.localStorage.getItem(DISMISS_STORAGE_KEY) === '1';
    } catch {
      return false;
    }
  });
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (dismissed) {
      setVisible(false);
      return;
    }
    const evaluate = () => setVisible(isDesktopSiteModeOnPhone());
    evaluate();
    window.addEventListener('resize', evaluate);
    window.addEventListener('orientationchange', evaluate);
    return () => {
      window.removeEventListener('resize', evaluate);
      window.removeEventListener('orientationchange', evaluate);
    };
  }, [dismissed]);

  if (!visible || dismissed) return null;

  const handleDismiss = () => {
    setDismissed(true);
    setVisible(false);
    try {
      window.localStorage.setItem(DISMISS_STORAGE_KEY, '1');
    } catch {
      // ignore storage quota errors
    }
  };

  return (
    <div
      role="status"
      className="w-full border-b border-[#C9A84C]/35 bg-[#141417] text-zinc-100 pt-safe px-safe z-50"
    >
      <div className="max-w-[1600px] mx-auto px-3 sm:px-5 py-2.5 flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 min-w-0">
          <Smartphone className="w-4 h-4 text-[#C9A84C] shrink-0" />
          <p className="text-xs sm:text-sm font-medium leading-snug">
            للحصول على أفضل تجربة على الموبايل، أوقف وضع موقع سطح المكتب من قائمة المتصفح
          </p>
        </div>
        <button
          type="button"
          onClick={handleDismiss}
          aria-label="إغلاق التنبيه"
          className="h-9 w-9 rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-white flex items-center justify-center shrink-0 cursor-pointer"
        >
          <X className="w-4 h-4" />
        </button>
      </div>
    </div>
  );
};
