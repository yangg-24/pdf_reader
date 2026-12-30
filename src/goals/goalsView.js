import {
  getAllReadingDaily,
  getAllReadingHourly,
  getAppSetting,
  setAppSetting,
  updateTodayReadingGoal,
} from '../word/db.js';
import {
  DEFAULT_GOAL_MINUTES,
  computeStreakStats,
  getTodayGoalSummary,
  toLocalDateKey,
} from './goalStats.js';
import { createReadingCharts } from './readingCharts.js';
import {
  DEFAULT_REMINDER_SETTINGS,
  cancelDailyReminder,
  formatReminderTime,
  getReminderPermissions,
  normalizeReminderSettings,
  openExactAlarmSettings,
  requestNotificationPermission,
  scheduleDailyReminder,
} from './readingReminder.js';

// Độ dài đường dẫn SVG nửa vòng tròn bán kính R=130: π * 130 ≈ 408.41
const ARC_LENGTH = Math.PI * 130;

// Giao diện khu "Mục tiêu đọc", bảng thống kê và cài đặt nhắc giờ đọc trên trang chủ (chỉ Android)
export function createGoalsView({
  arcProgressEl,
  checkBadgeEl,
  minutesEl,
  goalMetaEl,
  editGoalBtn,
  continueBtn,
  continueBookNameEl,
  weekRowEl,
  streakTextEl,
  recordTextEl,
  chartsContainerEl,
  reminderToggleBtn,
  reminderTimeInput,
  reminderStatusEl,
  reminderPermissionBtn,
  reminderExactAlarmBtn,
  goalDialogEl,
  goalInputEl,
  goalPresetContainerEl,
  goalErrorEl,
  goalSaveBtn,
  goalCancelBtn,
  onContinueReading,
  onGoalChanged,
}) {
  let goalMinutes = DEFAULT_GOAL_MINUTES;
  let reminderSettings = { ...DEFAULT_REMINDER_SETTINGS };
  let latestBook = null;
  let isBusy = false;
  const readingCharts = chartsContainerEl ? createReadingCharts(chartsContainerEl) : null;

  function setArcProgress(progress) {
    if (!arcProgressEl) {
      return;
    }
    const clamped = Math.max(0, Math.min(1, progress));
    const offset = ARC_LENGTH * (1 - clamped);
    arcProgressEl.style.strokeDasharray = `${ARC_LENGTH.toFixed(2)}`;
    arcProgressEl.style.strokeDashoffset = `${offset.toFixed(2)}`;
  }

  function renderWeekDays(weekDays) {
    weekRowEl.replaceChildren();
    const fragment = document.createDocumentFragment();

    for (let i = 0; i < weekDays.length; i += 1) {
      const day = weekDays[i];
      if (i > 0) {
        const connector = document.createElement('span');
        const connected = weekDays[i - 1].achieved && day.achieved;
        connector.className = connected
          ? 'goals-week-connector is-active'
          : 'goals-week-connector';
        connector.setAttribute('aria-hidden', 'true');
        fragment.append(connector);
      }

      const circle = document.createElement('span');
      const classes = ['goals-week-day'];
      if (day.achieved) {
        classes.push('is-achieved');
      }
      if (day.isToday) {
        classes.push('is-today');
      }
      circle.className = classes.join(' ');
      circle.textContent = day.label;
      circle.title = `${day.label}: ${Math.floor(day.seconds / 60)} phút`;
      fragment.append(circle);
    }

    weekRowEl.append(fragment);
  }

  function renderReminderUI(perms = null) {
    const timeStr = formatReminderTime(reminderSettings.hour, reminderSettings.minute);
    reminderTimeInput.value = timeStr;
    reminderToggleBtn.setAttribute('aria-checked', String(reminderSettings.enabled));
    reminderToggleBtn.classList.toggle('is-on', reminderSettings.enabled);
    reminderToggleBtn.textContent = reminderSettings.enabled ? 'Đang bật' : 'Đang tắt';

    reminderPermissionBtn.hidden = true;
    reminderExactAlarmBtn.hidden = true;

    if (!reminderSettings.enabled) {
      reminderStatusEl.textContent = 'Chưa bật nhắc giờ đọc hằng ngày.';
      reminderStatusEl.className = 'goals-reminder-status';
      return;
    }

    if (perms?.display && perms.display !== 'granted') {
      reminderStatusEl.textContent =
        'Chưa có quyền gửi thông báo. Hãy cấp quyền để nhận nhắc giờ đọc mỗi ngày.';
      reminderStatusEl.className = 'goals-reminder-status is-warn';
      reminderPermissionBtn.hidden = false;
      return;
    }

    if (perms?.exactAlarm && perms.exactAlarm !== 'granted') {
      reminderStatusEl.textContent =
        `Đang nhắc dự phòng khoảng ${timeStr}. Để nhắc đúng giờ kể cả khi app đóng, hãy bật quyền "Chuông báo và lời nhắc" trong cài đặt.`;
      reminderStatusEl.className = 'goals-reminder-status is-warn';
      reminderExactAlarmBtn.hidden = false;
      return;
    }

    reminderStatusEl.textContent = `Nhắc đọc hằng ngày lúc ${timeStr} (kể cả khi app đã đóng).`;
    reminderStatusEl.className = 'goals-reminder-status is-ok';
  }

  async function saveAndApplyReminder(nextSettings, { askPermission = false } = {}) {
    if (isBusy) {
      return;
    }
    isBusy = true;
    reminderSettings = normalizeReminderSettings(nextSettings);
    try {
      await setAppSetting('readingReminder', reminderSettings);

      if (!reminderSettings.enabled) {
        await cancelDailyReminder();
        renderReminderUI();
        return;
      }

      let perms = await getReminderPermissions();
      if (perms.display !== 'granted' && askPermission) {
        await requestNotificationPermission();
        perms = await getReminderPermissions();
      }

      if (perms.display !== 'granted') {
        await cancelDailyReminder();
        renderReminderUI(perms);
        return;
      }

      await scheduleDailyReminder(reminderSettings);
      perms = await getReminderPermissions();
      renderReminderUI(perms);
    } catch (error) {
      console.warn('[Goals] Không thể cập nhật lịch nhắc đọc:', error);
      reminderStatusEl.textContent = 'Không thể cập nhật nhắc giờ đọc. Vui lòng thử lại.';
      reminderStatusEl.className = 'goals-reminder-status is-warn';
    } finally {
      isBusy = false;
    }
  }

  function openGoalDialog() {
    goalErrorEl.hidden = true;
    goalErrorEl.textContent = '';
    goalInputEl.value = String(goalMinutes);
    goalDialogEl.hidden = false;
    goalInputEl.focus();
    goalInputEl.select();
  }

  function closeGoalDialog() {
    goalDialogEl.hidden = true;
    goalErrorEl.hidden = true;
    goalErrorEl.textContent = '';
  }

  function isGoalDialogOpen() {
    return !goalDialogEl.hidden;
  }

  async function handleSaveGoal() {
    const raw = Number.parseInt(goalInputEl.value, 10);
    if (!Number.isInteger(raw) || raw < 1 || raw > 600) {
      goalErrorEl.textContent = 'Vui lòng nhập số phút từ 1 đến 600.';
      goalErrorEl.hidden = false;
      return;
    }
    goalSaveBtn.disabled = true;
    try {
      const todayKey = toLocalDateKey();
      const updated = await updateTodayReadingGoal(todayKey, raw);
      goalMinutes = updated.goalMinutes;
      onGoalChanged?.(goalMinutes);
      closeGoalDialog();
      await refresh({ latestOpenedBook: latestBook });
    } catch (error) {
      console.warn('[Goals] Không thể lưu mục tiêu đọc:', error);
      goalErrorEl.textContent = 'Không thể lưu mục tiêu đọc. Vui lòng thử lại.';
      goalErrorEl.hidden = false;
    } finally {
      goalSaveBtn.disabled = false;
    }
  }

  async function refresh({ latestOpenedBook = undefined } = {}) {
    if (latestOpenedBook !== undefined) {
      latestBook = latestOpenedBook;
    }

    const [dailyRecords, hourlyRecords, savedGoal, savedReminder, perms] = await Promise.all([
      getAllReadingDaily(),
      getAllReadingHourly(),
      getAppSetting('readingGoal', { goalMinutes: DEFAULT_GOAL_MINUTES }),
      getAppSetting('readingReminder', DEFAULT_REMINDER_SETTINGS),
      getReminderPermissions(),
    ]);

    goalMinutes =
      typeof savedGoal?.goalMinutes === 'number' && savedGoal.goalMinutes >= 1
        ? Math.round(savedGoal.goalMinutes)
        : DEFAULT_GOAL_MINUTES;
    onGoalChanged?.(goalMinutes);

    reminderSettings = normalizeReminderSettings(savedReminder);
    const todayKey = toLocalDateKey();
    const { dailyMap, currentStreak, bestStreak, weekDays } = computeStreakStats(
      dailyRecords,
      todayKey
    );
    const today = getTodayGoalSummary(dailyMap, todayKey, goalMinutes);

    setArcProgress(today.progress);
    checkBadgeEl.classList.toggle('is-achieved', today.achieved);
    minutesEl.textContent = `${today.minutes} phút`;
    goalMetaEl.textContent = `Mục tiêu: ${today.goalMinutes} phút/ngày`;

    if (latestBook) {
      continueBookNameEl.textContent = latestBook.name || 'Không tên';
      continueBtn.hidden = false;
    } else {
      continueBtn.hidden = true;
      continueBookNameEl.textContent = '';
    }

    renderWeekDays(weekDays);
    streakTextEl.textContent = `Chuỗi hiện tại: ${currentStreak} ngày`;
    recordTextEl.textContent = `Kỷ lục: ${bestStreak} ngày`;
    readingCharts?.render({ dailyRecords, hourlyRecords });
    renderReminderUI(perms);
  }

  editGoalBtn.addEventListener('click', () => {
    openGoalDialog();
  });

  continueBtn.addEventListener('click', () => {
    if (latestBook) {
      onContinueReading?.(latestBook);
    }
  });

  reminderToggleBtn.addEventListener('click', () => {
    const nextEnabled = !reminderSettings.enabled;
    void saveAndApplyReminder(
      { ...reminderSettings, enabled: nextEnabled },
      { askPermission: nextEnabled }
    );
  });

  reminderTimeInput.addEventListener('change', () => {
    const [hStr, mStr] = String(reminderTimeInput.value || '').split(':');
    const hour = Number.parseInt(hStr, 10);
    const minute = Number.parseInt(mStr, 10);
    if (!Number.isInteger(hour) || !Number.isInteger(minute)) {
      return;
    }
    void saveAndApplyReminder(
      { ...reminderSettings, hour, minute },
      { askPermission: reminderSettings.enabled }
    );
  });

  reminderPermissionBtn.addEventListener('click', async () => {
    const status = await requestNotificationPermission();
    const perms = await getReminderPermissions();
    if (status === 'granted' && reminderSettings.enabled) {
      await scheduleDailyReminder(reminderSettings);
    }
    renderReminderUI(await getReminderPermissions().catch(() => perms));
  });

  reminderExactAlarmBtn.addEventListener('click', async () => {
    await openExactAlarmSettings();
    const perms = await getReminderPermissions();
    if (perms.exactAlarm === 'granted' && reminderSettings.enabled) {
      await scheduleDailyReminder(reminderSettings);
    }
    renderReminderUI(perms);
  });

  goalPresetContainerEl?.addEventListener('click', (event) => {
    const target = event.target instanceof Element ? event.target.closest('[data-goal-preset]') : null;
    if (!target) {
      return;
    }
    goalInputEl.value = target.getAttribute('data-goal-preset') || String(DEFAULT_GOAL_MINUTES);
    goalErrorEl.hidden = true;
  });

  goalSaveBtn.addEventListener('click', () => {
    void handleSaveGoal();
  });

  goalCancelBtn.addEventListener('click', () => {
    closeGoalDialog();
  });

  goalDialogEl.addEventListener('click', (event) => {
    if (event.target === goalDialogEl) {
      closeGoalDialog();
    }
  });

  return {
    refresh,
    isGoalDialogOpen,
    closeGoalDialog,
    hideTooltip: () => readingCharts?.hideTooltip(),
    getGoalMinutes: () => goalMinutes,
  };
}
