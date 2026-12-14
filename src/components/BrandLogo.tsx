import React, { useState } from 'react';

const LOGO_SRC = '/src/assets/images/lifestyle_gym_logo_1797268508557.jpg';

interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg';
  showWordmark?: boolean;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({ size = 'md', showWordmark = true }) => {
  const [imgFailed, setImgFailed] = useState(false);

  const dims =
    size === 'sm' ? 'w-9 h-9' : size === 'lg' ? 'w-16 h-16' : 'w-11 h-11';

  return (
    <div className="inline-flex items-center gap-3 shrink-0">
      <div
        className={`${dims} rounded-lg overflow-hidden bg-black border border-[#C9A84C]/35 flex items-center justify-center shrink-0`}
      >
        {!imgFailed ? (
          <img
            src={LOGO_SRC}
            alt="شعار LIFE STYLE GYM"
            referrerPolicy="no-referrer"
            onError={() => setImgFailed(true)}
            className="w-full h-full object-cover"
          />
        ) : (
          <svg viewBox="0 0 64 64" className="w-full h-full p-1.5" aria-hidden="true">
            <path
              d="M14 16 L24 28 L32 12 L40 28 L50 16 L46 44 L32 54 L18 44 Z"
              fill="none"
              stroke="#C9A84C"
              strokeWidth="3.5"
              strokeLinejoin="round"
            />
            <rect x="8" y="30" width="48" height="5" rx="2" fill="#C9A84C" />
            <path d="M22 40 L32 48 L42 40" fill="none" stroke="#A52A2A" strokeWidth="3.5" />
          </svg>
        )}
      </div>
      {showWordmark && (
        <span
          dir="ltr"
          className={`font-extrabold tracking-wide whitespace-nowrap shrink-0 ${
            size === 'lg' ? 'text-xl' : size === 'sm' ? 'text-sm' : 'text-base'
          }`}
        >
          <span className="text-[#C9A84C]">LIFE STYLE</span>{' '}
          <span className="text-white">GYM</span>
        </span>
      )}
    </div>
  );
};
