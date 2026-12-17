import type { FieldValue } from 'firebase/firestore';
import type { UserAccount, UserRole } from '../types/auth';
import { NOTIFICATION_VALIDATION_LIMITS, type NotificationType } from '../types/gym';

export function buildNotificationDocData(params: {
  id: string;
  recipientUid: string;
  recipientRole: UserRole;
  sender: UserAccount;
  type: NotificationType;
  title: string;
  body: string;
  linkTab?: string;
  timestamp: FieldValue;
}) {
  const title = params.title.trim().slice(0, NOTIFICATION_VALIDATION_LIMITS.titleMax);
  const body = params.body.trim().slice(0, NOTIFICATION_VALIDATION_LIMITS.bodyMax);
  const safeTitle = title.length >= NOTIFICATION_VALIDATION_LIMITS.titleMin ? title : 'إشعار جديد';
  const safeBody = body.length >= NOTIFICATION_VALIDATION_LIMITS.bodyMin ? body : safeTitle;
  const senderName = (params.sender.fullName || params.sender.username || 'النظام')
    .trim()
    .slice(0, 100);
  const linkTab = (params.linkTab ?? 'overview')
    .trim()
    .slice(0, NOTIFICATION_VALIDATION_LIMITS.linkTabMax);

  return {
    id: params.id,
    recipientUid: params.recipientUid,
    recipientRole: params.recipientRole,
    senderUid: params.sender.uid,
    senderName: senderName.length >= 1 ? senderName : 'النظام',
    senderRole: params.sender.role,
    type: params.type,
    title: safeTitle,
    body: safeBody,
    linkTab,
    isRead: false,
    readAt: null,
    createdAt: params.timestamp,
    updatedAt: params.timestamp,
  };
}
