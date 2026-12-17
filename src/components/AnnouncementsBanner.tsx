import React, { useEffect, useState } from 'react';
import { Bell, Megaphone, Sparkles } from 'lucide-react';
import { listAnnouncementsForViewer } from '../services/notificationsService';
import { ROLE_LABELS_AR, type UserAccount } from '../types/auth';
import type { AnnouncementRecord } from '../types/gym';
import type { Phase1Tab } from './RoleOverviewView';

interface AnnouncementsBannerProps {
  currentUser: UserAccount;
  memberSportIds?: string[];
  onNavigate?: (tab: Phase1Tab) => void;
  maxItems?: number;
}

export const AnnouncementsBanner: React.FC<AnnouncementsBannerProps> = ({
  currentUser,
  memberSportIds,
  onNavigate,
  maxItems = 3,
}) => {
  const [announcements, setAnnouncements] = useState<AnnouncementRecord[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    listAnnouncementsForViewer(currentUser, { memberSportIds })
      .then((list) => {
        if (!cancelled) setAnnouncements(list.slice(0, maxItems));
      })
      .catch(() => {
        if (!cancelled) setAnnouncements([]);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [currentUser, memberSportIds, maxItems]);

  if (loading || announcements.length === 0) {
    return null;
  }

  return (
    <section
      aria-label="إعلانات النادي"
      className="rounded-2xl border border-[#C9A84C]/30 bg-gradient-to-l from-[#C9A84C]/10 via-[#0B0B0D] to-[#0B0B0D] p-4 sm:p-5 space-y-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-sm font-extrabold text-white flex items-center gap-2">
          <Megaphone className="h-4 w-4 text-[#C9A84C]" />
          <span>إعلانات وتعميمات النادي</span>
        </h2>
        {onNavigate && (
          <button
            type="button"
            onClick={() => onNavigate('notifications')}
            className="inline-flex items-center gap-1.5 text-xs font-bold text-[#C9A84C] hover:underline cursor-pointer"
          >
            <Bell className="h-3.5 w-3.5" />
            <span>الإشعارات والإعلانات ←</span>
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2 lg:grid-cols-3">
        {announcements.map((ann) => {
          const isImportant = ann.priority === 'important';
          const audienceTag =
            ann.audienceType === 'all'
              ? 'للجميع'
              : ann.audienceType === 'role' && ann.targetRole
                ? ROLE_LABELS_AR[ann.targetRole]
                : ann.targetSportName || 'نشاط مخصص';

          return (
            <article
              key={ann.id}
              className={`rounded-xl border p-3.5 space-y-2 ${
                isImportant
                  ? 'border-[#A52A2A]/55 bg-[#A52A2A]/10'
                  : 'border-white/10 bg-black/75'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-1.5">
                <span
                  className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-extrabold ${
                    isImportant
                      ? 'bg-[#A52A2A]/30 text-red-200'
                      : 'bg-[#C9A84C]/15 text-[#C9A84C]'
                  }`}
                >
                  {isImportant && <Sparkles className="h-3 w-3" />}
                  {isImportant ? 'إعلان هام' : 'تعميم'}
                </span>
                <span className="text-[10px] text-zinc-400">
                  {audienceTag} · حتى <span className="font-mono-num" dir="ltr">{ann.expiresAt}</span>
                </span>
              </div>
              <h3 className="text-xs sm:text-sm font-extrabold text-white">{ann.title}</h3>
              <p className="text-xs text-zinc-300 leading-relaxed whitespace-pre-line">
                {ann.body}
              </p>
            </article>
          );
        })}
      </div>
    </section>
  );
};
