import React from 'react';
import { WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';

export const OfflineBanner: React.FC = () => {
  const isOnline = useOnlineStatus();

  if (isOnline) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-20 md:bottom-5 left-4 z-50 flex items-center gap-2.5 rounded-lg border border-[#C9A84C]/50 bg-[#141417] px-4 py-2.5 text-xs font-semibold text-zinc-100 shadow-lg"
    >
      <WifiOff className="w-4 h-4 text-[#C9A84C] shrink-0" />
      <span>وضع عدم الاتصال — يتم عرض البيانات المحفوظة محلياً وستُزامَن التعديلات فور عودة الشبكة.</span>
    </div>
  );
};
