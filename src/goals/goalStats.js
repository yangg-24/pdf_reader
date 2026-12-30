// Các hàm thuần tính ngày địa phương, tách thời gian qua nửa đêm, tuần T2–CN và chuỗi ngày đọc

export const DEFAULT_GOAL_MINUTES = 10;

const DAY_LABELS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];

function pad2(num) {
  return String(num).padStart(2, '0');
}

// Chuyển Date (hoặc timestamp ms) sang khóa 'YYYY-MM-DD' theo giờ địa phương
export function toLocalDateKey(input = new Date()) {
  const date = input instanceof Date ? input : new Date(input);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

// Cộng/trừ ngày theo lịch địa phương (neo ở 12:00 trưa để tránh sai lệch DST)
export function shiftDateKey(dateKey, deltaDays) {
  const [y, m, d] = String(dateKey).split('-').map(Number);
  const date = new Date(y, m - 1, d + deltaDays, 12, 0, 0);
  return toLocalDateKey(date);
}

// Tách khoảng [startMs, endMs] theo ngày giờ địa phương để đọc qua nửa đêm chia đúng cho 2 ngày
export function splitDurationByLocalDay(startMs, endMs) {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return [];
  }
  const chunks = [];
  let cursor = startMs;
  while (cursor < endMs) {
    const cursorDate = new Date(cursor);
    const dateKey = toLocalDateKey(cursorDate);
    const nextMidnight = new Date(
      cursorDate.getFullYear(),
      cursorDate.getMonth(),
      cursorDate.getDate() + 1,
      0,
      0,
      0,
      0
    ).getTime();
    const segmentEnd = Math.min(endMs, nextMidnight);
    const ms = segmentEnd - cursor;
    if (ms > 0) {
      chunks.push({ dateKey, ms });
    }
    cursor = segmentEnd;
  }
  return chunks;
}

// Trả về 7 ngày từ Thứ Hai đến Chủ Nhật của tuần chứa todayKey
export function getCurrentWeekDays(todayKey, dailyMap) {
  const [y, m, d] = String(todayKey).split('-').map(Number);
  const todayDate = new Date(y, m - 1, d, 12, 0, 0);
  const dayOfWeek = todayDate.getDay(); // CN=0, T2=1, ..., T7=6
  const offsetToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
  const mondayKey = shiftDateKey(todayKey, offsetToMonday);

  const days = [];
  for (let i = 0; i < 7; i += 1) {
    const dateKey = shiftDateKey(mondayKey, i);
    const record = dailyMap.get(dateKey) || null;
    days.push({
      dateKey,
      label: DAY_LABELS[i],
      achieved: isRecordAchieved(record),
      isToday: dateKey === todayKey,
      seconds: record?.seconds || 0,
    });
  }
  return days;
}

export function isRecordAchieved(record) {
  if (!record) {
    return false;
  }
  if (typeof record.achieved === 'boolean') {
    return record.achieved;
  }
  const goal =
    typeof record.goalMinutes === 'number' && record.goalMinutes >= 1
      ? record.goalMinutes
      : DEFAULT_GOAL_MINUTES;
  return (record.seconds || 0) >= goal * 60;
}

// Tính chuỗi ngày đọc hiện tại và kỷ lục (hôm nay chưa đạt thì giữ chuỗi tính đến hôm qua)
export function computeStreakStats(dailyRecords, todayKey = toLocalDateKey()) {
  const dailyMap = new Map();
  const achievedKeys = [];

  for (const record of dailyRecords || []) {
    if (!record?.dateKey) {
      continue;
    }
    dailyMap.set(record.dateKey, record);
    if (isRecordAchieved(record)) {
      achievedKeys.push(record.dateKey);
    }
  }

  achievedKeys.sort();

  // Tính kỷ lục: độ dài đoạn ngày đạt liên tiếp dài nhất
  let bestStreak = 0;
  let running = 0;
  let prevKey = null;
  for (const key of achievedKeys) {
    if (prevKey && shiftDateKey(prevKey, 1) === key) {
      running += 1;
    } else {
      running = 1;
    }
    if (running > bestStreak) {
      bestStreak = running;
    }
    prevKey = key;
  }

  // Tính chuỗi hiện tại: nếu hôm nay chưa đạt thì bắt đầu đếm từ hôm qua
  let currentStreak = 0;
  let cursorKey = isRecordAchieved(dailyMap.get(todayKey))
    ? todayKey
    : shiftDateKey(todayKey, -1);

  while (isRecordAchieved(dailyMap.get(cursorKey))) {
    currentStreak += 1;
    cursorKey = shiftDateKey(cursorKey, -1);
  }

  return {
    dailyMap,
    currentStreak,
    bestStreak,
    weekDays: getCurrentWeekDays(todayKey, dailyMap),
  };
}

// Tính phần trăm và số phút hiển thị cho ngày hôm nay
export function getTodayGoalSummary(dailyMap, todayKey, defaultGoalMinutes = DEFAULT_GOAL_MINUTES) {
  const record = dailyMap.get(todayKey) || null;
  const seconds = Math.max(0, Math.round(record?.seconds || 0));
  const goalMinutes =
    typeof record?.goalMinutes === 'number' && record.goalMinutes >= 1
      ? record.goalMinutes
      : defaultGoalMinutes;
  const targetSeconds = goalMinutes * 60;
  const progress = targetSeconds > 0 ? Math.min(1, seconds / targetSeconds) : 0;
  const minutes = Math.floor(seconds / 60);
  const achieved = isRecordAchieved(record);

  return {
    dateKey: todayKey,
    seconds,
    minutes,
    goalMinutes,
    progress,
    achieved,
  };
}
