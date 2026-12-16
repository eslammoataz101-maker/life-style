import React, { useEffect, useState } from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';
import { useOnlineStatus } from '../hooks/useOnlineStatus';
import { subscribePendingWrites } from '../lib/firebase';

export const OfflineBanner: React.FC = () => {
  const isOnline = useOnlineStatus();
  const [pendingCount, setPendingCount] = useState(0);

  useEffect(() => {
    return subscribePendingWrites(setPendingCount);
  }, []);

  if (isOnline && pendingCount === 0) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className="fixed bottom-[calc(4.75rem+env(safe-area-inset-bottom,0px))] lg:bottom-5 left-3 right-3 sm:right-auto sm:left-4 sm:max-w-md z-50 flex items-center gap-2.5 rounded-lg border border-[#C9A84C]/50 bg-[#141417] px-3.5 py-2.5 text-xs font-semibold text-zinc-100 shadow-lg"
    >
      {!isOnline ? (
        <>
          <WifiOff className="w-4 h-4 text-[#C9A84C] shrink-0" />
          <span>
            وضع عدم الاتصال — يتم عرض البيانات المحفوظة محلياً
            {pendingCount > 0
              ? ` (${pendingCount} ${pendingCount === 1 ? 'عملية' : 'عمليات'} بانتظار المزامنة)`
              : ' وستُزامَن التعديلات فور عودة الشبكة.'}
          </span>
        </>
      ) : (
        <>
          <RefreshCw className="w-4 h-4 text-[#C9A84C] shrink-0 animate-spin" />
          <span>
            بانتظار المزامنة — جارٍ إرسال {pendingCount}{' '}
            {pendingCount === 1 ? 'عملية معلّقة' : 'عمليات معلّقة'} إلى السحابة...
          </span>
        </>
      )}
    </div>
  );
};
