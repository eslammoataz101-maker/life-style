import React from 'react';
import brandIconSvg from '../assets/images/brand-icon.svg';
import brandLogoSvg from '../assets/images/brand-logo.svg';

interface BrandLogoProps {
  size?: 'sm' | 'md' | 'lg';
  /** If true, hides the text wordmark below `wordmarkFrom` breakpoint and renders only the icon crest */
  responsiveCompact?: boolean;
  /** Minimum viewport width to show the wordmark when `responsiveCompact` is true */
  wordmarkFrom?: '360' | '400' | 'sm';
  /** Render the full square emblem artwork (e.g., splash/login hero) */
  fullEmblem?: boolean;
}

export const BrandLogo: React.FC<BrandLogoProps> = ({
  size = 'md',
  responsiveCompact = true,
  wordmarkFrom = '360',
  fullEmblem = false,
}) => {
  if (fullEmblem) {
    const emblemSize =
      size === 'lg' ? 'w-24 h-24 sm:w-28 sm:h-28' : size === 'sm' ? 'w-12 h-12' : 'w-16 h-16';
    return (
      <div
        className={`${emblemSize} rounded-xl overflow-hidden bg-black border border-[#C9A84C]/35 flex items-center justify-center shrink-0`}
      >
        <img
          src={brandLogoSvg}
          alt="شعار LIFE STYLE GYM"
          className="w-full h-full object-contain"
        />
      </div>
    );
  }

  const iconDims =
    size === 'sm' ? 'w-9 h-9' : size === 'lg' ? 'w-14 h-14' : 'w-10 h-10';
  const wordmarkVisibility = !responsiveCompact
    ? 'inline'
    : wordmarkFrom === 'sm'
      ? 'hidden sm:inline'
      : wordmarkFrom === '400'
        ? 'hidden min-[400px]:inline'
        : 'hidden min-[360px]:inline';

  return (
    <div className="inline-flex items-center gap-2.5 shrink-0 min-w-0">
      {/* Compact icon crest under 360px; full emblem at >= 360px */}
      <div
        className={`${iconDims} rounded-lg overflow-hidden bg-black border border-[#C9A84C]/40 flex items-center justify-center shrink-0`}
      >
        <img
          src={brandIconSvg}
          alt="LIFE STYLE GYM"
          className="w-full h-full object-contain min-[360px]:hidden"
        />
        <img
          src={brandLogoSvg}
          alt="شعار LIFE STYLE GYM"
          className="w-full h-full object-contain hidden min-[360px]:block"
        />
      </div>

      <span
        dir="ltr"
        className={`font-extrabold tracking-wide whitespace-nowrap shrink-0 ${wordmarkVisibility} ${
          size === 'lg' ? 'text-xl' : size === 'sm' ? 'text-sm' : 'text-base'
        }`}
      >
        <span className="text-white">LIFE</span>{' '}
        <span className="text-[#A52A2A]">STYLE</span>{' '}
        <span className="text-[#C9A84C]">GYM</span>
      </span>
    </div>
  );
};
