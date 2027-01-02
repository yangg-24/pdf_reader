import { LocalNotifications } from '@capacitor/local-notifications';
import { getPlatform } from '../../platform/index.js';

function isAndroidPlatform() {
  return Boolean(getPlatform().features.reminders);
}

export const REMINDER_NOTIFICATION_ID = 41001;
const REMINDER_CHANNEL_ID = 'reading-reminder';

export const DEFAULT_REMINDER_SETTINGS = {
  enabled: false,
  hour: 20,
  minute: 0,
};

let channelReady = false;

export function normalizeReminderSettings(raw) {
  const hour =
    typeof raw?.hour === 'number' && Number.isInteger(raw.hour) && raw.hour >= 0 && raw.hour <= 23
      ? raw.hour
      : DEFAULT_REMINDER_SETTINGS.hour;
  const minute =
    typeof raw?.minute === 'number' && Number.isInteger(raw.minute) && raw.minute >= 0 && raw.minute <= 59
      ? raw.minute
      : DEFAULT_REMINDER_SETTINGS.minute;
  return {
    enabled: Boolean(raw?.enabled),
    hour,
    minute,
  };
}

export function formatReminderTime(hour, minute) {
  return `${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}`;
}

async function ensureChannel() {
  if (!isAndroidPlatform() || channelReady) {
    return;
  }
  await LocalNotifications.createChannel({
    id: REMINDER_CHANNEL_ID,
    name: 'Nhắc giờ đọc',
    description: 'Thông báo nhắc bạn đọc sách mỗi ngày',
    importance: 4,
    visibility: 1,
    vibration: true,
  });
  channelReady = true;
}

export async function getReminderPermissions() {
  if (!isAndroidPlatform()) {
    return { display: 'denied', exactAlarm: 'denied' };
  }
  const [notifPerm, exactPerm] = await Promise.all([
    LocalNotifications.checkPermissions().catch(() => ({ display: 'denied' })),
    LocalNotifications.checkExactNotificationSetting().catch(() => ({ exact_alarm: 'granted' })),
  ]);
  return {
    display: notifPerm?.display || 'prompt',
    exactAlarm: exactPerm?.exact_alarm || 'denied',
  };
}

export async function requestNotificationPermission() {
  if (!isAndroidPlatform()) {
    return 'denied';
  }
  const res = await LocalNotifications.requestPermissions();
  return res?.display || 'denied';
}

export async function openExactAlarmSettings() {
  if (!isAndroidPlatform()) {
    return 'denied';
  }
  const res = await LocalNotifications.changeExactNotificationSetting();
  return res?.exact_alarm || 'denied';
}

// Hủy lịch nhắc cũ (nếu có)
export async function cancelDailyReminder() {
  if (!isAndroidPlatform()) {
    return;
  }
  try {
    await LocalNotifications.cancel({
      notifications: [{ id: REMINDER_NOTIFICATION_ID }],
    });
  } catch (error) {
    console.warn('[Reminder] Lỗi khi hủy lịch nhắc cũ:', error);
  }
}

// Đặt lịch nhắc đọc hằng ngày theo giờ địa phương (luôn hủy lịch cũ trước)
export async function scheduleDailyReminder({ hour, minute }) {
  if (!isAndroidPlatform()) {
    return { scheduled: false, reason: 'unsupported' };
  }

  await cancelDailyReminder();
  await ensureChannel();

  const perms = await getReminderPermissions();
  if (perms.display !== 'granted') {
    return {
      scheduled: false,
      reason: 'permission_denied',
      permissions: perms,
    };
  }

  // Không để plugin tự mở trang Cài đặt bất ngờ; nếu chưa bật exact alarm thì đặt lịch fallback
  // và trả cờ exactAlarmGranted=false để UI giải thích cho người dùng bấm mở cài đặt.
  const exactGranted = perms.exactAlarm === 'granted';

  const result = await LocalNotifications.schedule({
    notifications: [
      {
        id: REMINDER_NOTIFICATION_ID,
        title: 'Đến giờ đọc sách rồi',
        body: 'Dành ít phút hôm nay để duy trì chuỗi đọc của bạn.',
        channelId: REMINDER_CHANNEL_ID,
        autoCancel: true,
        foreground: true,
        isExactNotification: exactGranted,
        schedule: {
          on: { hour, minute, second: 0 },
          repeats: true,
          allowWhileIdle: true,
        },
        extra: { type: 'reading-reminder', hour, minute },
      },
    ],
  });

  return {
    scheduled: true,
    exactAlarmGranted: exactGranted,
    warning: result?.warning || null,
    permissions: perms,
  };
}

// Khi mở app: kiểm tra lại lịch đã đặt có khớp cài đặt đã lưu hay không
export async function reconcileDailyReminderOnStart(rawSettings) {
  if (!isAndroidPlatform()) {
    return { status: 'unsupported' };
  }
  const settings = normalizeReminderSettings(rawSettings);
  if (!settings.enabled) {
    await cancelDailyReminder();
    return { status: 'disabled' };
  }

  try {
    const perms = await getReminderPermissions();
    if (perms.display !== 'granted') {
      await cancelDailyReminder();
      return { status: 'permission_denied', permissions: perms };
    }

    const pending = await LocalNotifications.getPending();
    const existing = (pending?.notifications || []).find(
      (n) => n.id === REMINDER_NOTIFICATION_ID
    );
    const matchesTime =
      existing?.schedule?.on?.hour === settings.hour &&
      existing?.schedule?.on?.minute === settings.minute;

    if (!existing || !matchesTime) {
      return await scheduleDailyReminder(settings);
    }

    return {
      status: 'ok',
      scheduled: true,
      exactAlarmGranted: perms.exactAlarm === 'granted',
      permissions: perms,
    };
  } catch (error) {
    console.warn('[Reminder] Lỗi khi kiểm tra lại lịch nhắc:', error);
    return { status: 'error', error };
  }
}

// Lắng nghe khi người dùng chạm thông báo nhắc đọc để mở app (giữ nguyên an toàn)
export function registerReminderTapListener(onTap) {
  if (!isAndroidPlatform()) {
    return null;
  }
  return LocalNotifications.addListener('localNotificationActionPerformed', (action) => {
    const type = action?.notification?.extra?.type;
    if (type === 'reading-reminder') {
      onTap?.();
    }
  });
}
