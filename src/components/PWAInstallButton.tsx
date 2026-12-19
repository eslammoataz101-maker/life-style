import React, { useState } from 'react';
import { Download, Share, X } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

interface PWAInstallButtonProps {
  compact?: boolean;
}

export const PWAInstallButton: React.FC<PWAInstallButtonProps> = ({ compact = false }) => {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        aria-label="تثبيت التطبيق"
        className={`inline-flex items-center justify-center gap-2 rounded-lg border border-[#C9A84C]/50 bg-[#C9A84C]/10 text-[#C9A84C] hover:bg-[#C9A84C] hover:text-black font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          compact ? 'min-h-[40px] min-w-[40px] px-2.5 sm:px-3 text-xs' : 'min-h-[44px] px-4 text-sm'
        }`}
      >
        <Download className="w-4 h-4 shrink-0" />
        <span className={compact ? 'hidden sm:inline' : 'hidden min-[360px]:inline'}>تثبيت التطبيق</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          aria-label="تثبيت التطبيق"
          className={`inline-flex items-center justify-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 text-zinc-200 hover:border-[#C9A84C]/60 hover:text-[#C9A84C] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            compact ? 'min-h-[40px] min-w-[40px] px-2.5 sm:px-3 text-xs' : 'min-h-[44px] px-4 text-sm'
          }`}
        >
          <Share className="w-4 h-4 shrink-0" />
          <span className={compact ? 'hidden sm:inline' : 'hidden min-[360px]:inline'}>تثبيت</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 overflow-y-auto bg-black/80 backdrop-blur-sm p-3 sm:p-4 pt-safe pb-safe">
            <div className="min-h-full flex items-start justify-center py-2 sm:py-8">
              <div className="w-full max-w-sm rounded-xl border border-zinc-800 bg-[#0b0b0d] p-5 sm:p-6 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-base font-bold text-white">تثبيت LIFE STYLE GYM على iPhone</h3>
                  <button
                    type="button"
                    onClick={() => setShowIOSGuide(false)}
                    aria-label="إغلاق"
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-zinc-400 hover:text-white hover:bg-zinc-800 cursor-pointer shrink-0"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
                <ol className="space-y-2.5 text-sm text-zinc-300 leading-relaxed list-decimal list-inside">
                  <li>
                    اضغط على زر <strong className="text-white">المشاركة (Share)</strong> في شريط متصفح Safari.
                  </li>
                  <li>
                    مرّر للأسفل واختر <strong className="text-[#C9A84C]">إضافة إلى الشاشة الرئيسية</strong>.
                  </li>
                  <li>اضغط <strong className="text-white">إضافة</strong> ليعمل التطبيق بملء الشاشة ويدعم العمل دون إنترنت.</li>
                </ol>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  className="w-full min-h-[44px] rounded-lg bg-[#C9A84C] text-black font-bold text-sm hover:bg-[#d8ba63] transition-colors cursor-pointer"
                >
                  حسناً
                </button>
              </div>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};
