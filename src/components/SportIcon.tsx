import React from 'react';
import {
  Bike,
  Dumbbell,
  Flame,
  Footprints,
  Heart,
  Music,
  Shield,
  Swords,
  Target,
  Trophy,
  Waves,
  Zap,
} from 'lucide-react';
import type { SportIconKey } from '../types/gym';

const ICON_MAP: Record<SportIconKey, React.ComponentType<{ className?: string }>> = {
  dumbbell: Dumbbell,
  swords: Swords,
  flame: Flame,
  waves: Waves,
  music: Music,
  heart: Heart,
  bike: Bike,
  trophy: Trophy,
  target: Target,
  zap: Zap,
  footprints: Footprints,
  shield: Shield,
};

interface SportIconProps {
  icon: SportIconKey;
  color?: string;
  size?: 'sm' | 'md' | 'lg';
  boxed?: boolean;
}

export const SportIcon: React.FC<SportIconProps> = ({
  icon,
  color = '#C9A84C',
  size = 'md',
  boxed = true,
}) => {
  const IconComp = ICON_MAP[icon] ?? Dumbbell;
  const iconCls = size === 'sm' ? 'w-4 h-4' : size === 'lg' ? 'w-6 h-6' : 'w-5 h-5';

  if (!boxed) {
    return (
      <span style={{ color }} className="inline-flex items-center justify-center shrink-0">
        <IconComp className={iconCls} />
      </span>
    );
  }

  const boxCls =
    size === 'sm' ? 'w-8 h-8 rounded-lg' : size === 'lg' ? 'w-12 h-12 rounded-xl' : 'w-10 h-10 rounded-lg';

  return (
    <span
      className={`${boxCls} inline-flex items-center justify-center shrink-0 border border-zinc-800 bg-zinc-950`}
      style={{ color, borderColor: `${color}55` }}
      aria-hidden="true"
    >
      <IconComp className={iconCls} />
    </span>
  );
};
