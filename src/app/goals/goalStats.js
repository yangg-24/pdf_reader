// Các hàm thuần tính ngày địa phương, tách thời gian qua nửa đêm/khung giờ,
// chuỗi ngày đọc, dữ liệu bản đồ nhiệt năm và hai biểu đồ phân bố theo giờ/tuần.

export const DEFAULT_GOAL_MINUTES = 10;

export const WEEKDAY_LABELS = ['T2', 'T3', 'T4', 'T5', 'T6', 'T7', 'CN'];
export const MONTH_LABELS = [
  'T1',
  'T2',
  'T3',
  'T4',
  'T5',
  'T6',
  'T7',
  'T8',
  'T9',
  'T10',
  'T11',
  'T12',
];

function pad2(num) {
  return String(num).padStart(2, '0');
}

// Chuyển Date (hoặc timestamp ms) sang khóa 'YYYY-MM-DD' theo giờ địa phương
export function toLocalDateKey(input = new Date()) {
  const date = input instanceof Date ? input : new Date(input);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

// Chuyển 'YYYY-MM-DD' sang nhãn 'dd/mm/yyyy'
export function formatDateKeyVi(dateKey) {
  const parts = String(dateKey || '').split('-');
  if (parts.length !== 3) {
    return String(dateKey || '');
  }
  return `${parts[2]}/${parts[1]}/${parts[0]}`.normalize('NFC');
}

// Định dạng số giây đọc thành chuỗi tiếng Việt ngắn gọn, rõ ràng
export function formatReadingDuration(totalSeconds) {
  const safeSeconds = Math.max(0, Math.round(Number(totalSeconds) || 0));
  if (safeSeconds === 0) {
    return '0 phút'.normalize('NFC');
  }
  if (safeSeconds < 60) {
    return `${safeSeconds} giây`.normalize('NFC');
  }
  const totalMinutes = Math.floor(safeSeconds / 60);
  if (totalMinutes < 60) {
    return `${totalMinutes} phút`.normalize('NFC');
  }
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  if (minutes === 0) {
    return `${hours} giờ`.normalize('NFC');
  }
  return `${hours} giờ ${minutes} phút`.normalize('NFC');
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
    if (segmentEnd <= cursor) {
      break;
    }
    cursor = segmentEnd;
  }
  return chunks;
}

// Tách khoảng [startMs, endMs] theo từng khung giờ địa phương (0–23), tự tách đúng qua ranh giới ngày
export function splitDurationByLocalHour(startMs, endMs) {
  if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return [];
  }
  const chunks = [];
  let cursor = startMs;
  while (cursor < endMs) {
    const cursorDate = new Date(cursor);
    const dateKey = toLocalDateKey(cursorDate);
    const hour = cursorDate.getHours();
    let nextHourMs = new Date(
      cursorDate.getFullYear(),
      cursorDate.getMonth(),
      cursorDate.getDate(),
      hour + 1,
      0,
      0,
      0
    ).getTime();
    if (nextHourMs <= cursor) {
      nextHourMs = cursor + 60 * 60 * 1000;
    }
    const segmentEnd = Math.min(endMs, nextHourMs);
    const ms = segmentEnd - cursor;
    if (ms > 0) {
      chunks.push({ dateKey, hour, ms });
    }
    if (segmentEnd <= cursor) {
      break;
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
      label: WEEKDAY_LABELS[i],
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

// Sinh danh sách năm động từ năm hiện tại và các năm thực tế có dữ liệu đọc (giảm dần)
export function getAvailableYears(
  dailyRecords = [],
  hourlyRecords = [],
  currentYear = new Date().getFullYear()
) {
  const yearSet = new Set([currentYear]);

  for (const record of dailyRecords || []) {
    if (!record?.dateKey || (record.seconds || 0) <= 0) {
      continue;
    }
    const year = Number.parseInt(String(record.dateKey).slice(0, 4), 10);
    if (Number.isInteger(year) && year >= 1970 && year <= 9999) {
      yearSet.add(year);
    }
  }

  for (const record of hourlyRecords || []) {
    if (!record?.dateKey || !Array.isArray(record.hours)) {
      continue;
    }
    const hasData = record.hours.some((sec) => typeof sec === 'number' && sec > 0);
    if (!hasData) {
      continue;
    }
    const year = Number.parseInt(String(record.dateKey).slice(0, 4), 10);
    if (Number.isInteger(year) && year >= 1970 && year <= 9999) {
      yearSet.add(year);
    }
  }

  return Array.from(yearSet).sort((a, b) => b - a);
}

// Phân 5 mức màu (0: không có, 1..4: đậm dần) theo tỉ lệ so với giá trị lớn nhất (dùng cho biểu đồ cột)
export function computeRatioLevel(value, maxValue) {
  if (!Number.isFinite(value) || value <= 0 || !Number.isFinite(maxValue) || maxValue <= 0) {
    return 0;
  }
  const ratio = value / maxValue;
  if (ratio <= 0.25) {
    return 1;
  }
  if (ratio <= 0.5) {
    return 2;
  }
  if (ratio <= 0.75) {
    return 3;
  }
  return 4;
}

// Tạo ngưỡng phân vị cho heatmap theo dữ liệu thực tế của năm đang chọn
function computeHeatmapThresholds(positiveValues) {
  if (positiveValues.length === 0) {
    return null;
  }
  const sorted = [...positiveValues].sort((a, b) => a - b);
  const maxVal = sorted[sorted.length - 1];
  const minVal = sorted[0];
  if (sorted.length < 4 || maxVal === minVal) {
    return {
      t1: maxVal * 0.25,
      t2: maxVal * 0.5,
      t3: maxVal * 0.75,
    };
  }
  const pick = (ratio) => sorted[Math.min(sorted.length - 1, Math.floor(ratio * (sorted.length - 1)))];
  return {
    t1: pick(0.25),
    t2: pick(0.5),
    t3: pick(0.75),
  };
}

function getHeatmapLevel(seconds, thresholds) {
  if (!seconds || seconds <= 0 || !thresholds) {
    return 0;
  }
  if (seconds <= thresholds.t1) {
    return 1;
  }
  if (seconds <= thresholds.t2) {
    return 2;
  }
  if (seconds <= thresholds.t3) {
    return 3;
  }
  return 4;
}

// Tạo dữ liệu lưới heatmap kiểu GitHub cho 1 năm dương lịch (7 hàng T2–CN × các tuần)
export function buildHeatmapData(dailyRecords = [], year, todayKey = toLocalDateKey()) {
  const yearPrefix = `${year}-`;
  const secondsByDate = new Map();
  let totalSeconds = 0;
  let activeDays = 0;
  const positiveValues = [];

  for (const record of dailyRecords || []) {
    if (!record?.dateKey || !String(record.dateKey).startsWith(yearPrefix)) {
      continue;
    }
    const sec = Math.max(0, Math.round(Number(record.seconds) || 0));
    if (sec > 0) {
      secondsByDate.set(record.dateKey, sec);
      totalSeconds += sec;
      activeDays += 1;
      positiveValues.push(sec);
    }
  }

  const thresholds = computeHeatmapThresholds(positiveValues);
  const jan1 = new Date(year, 0, 1, 12, 0, 0);
  const dec31 = new Date(year, 11, 31, 12, 0, 0);
  // Quy đổi về thứ trong tuần với T2 = 0, ..., CN = 6
  const startOffset = (jan1.getDay() + 6) % 7;
  const endOffset = 6 - ((dec31.getDay() + 6) % 7);

  const cells = [];
  for (let i = 0; i < startOffset; i += 1) {
    cells.push({ isPadding: true });
  }

  const monthStarts = new Map();
  let cursor = new Date(year, 0, 1, 12, 0, 0);
  while (cursor.getFullYear() === year) {
    const dateKey = toLocalDateKey(cursor);
    const colIndex = Math.floor(cells.length / 7);
    const month = cursor.getMonth(); // 0..11
    if (cursor.getDate() === 1 && !monthStarts.has(month)) {
      monthStarts.set(month, colIndex);
    }
    const seconds = secondsByDate.get(dateKey) || 0;
    cells.push({
      isPadding: false,
      dateKey,
      seconds,
      level: getHeatmapLevel(seconds, thresholds),
      isToday: dateKey === todayKey,
      isFuture: dateKey > todayKey,
    });
    cursor.setDate(cursor.getDate() + 1);
  }

  for (let i = 0; i < endOffset; i += 1) {
    cells.push({ isPadding: true });
  }

  const weekCount = Math.ceil(cells.length / 7);
  const weeks = [];
  for (let w = 0; w < weekCount; w += 1) {
    weeks.push(cells.slice(w * 7, w * 7 + 7));
  }

  const monthLabels = [];
  for (let m = 0; m < 12; m += 1) {
    if (monthStarts.has(m)) {
      monthLabels.push({
        month: m + 1,
        label: MONTH_LABELS[m],
        colIndex: monthStarts.get(m),
      });
    }
  }

  return {
    year,
    weeks,
    weekCount,
    monthLabels,
    totalSeconds,
    activeDays,
  };
}

// Tính tổng thời gian đọc theo thứ T2–CN cho năm đang chọn (từ store readingDaily)
export function buildWeeklyDistribution(dailyRecords = [], year) {
  const yearPrefix = `${year}-`;
  const secondsByWeekday = new Array(7).fill(0);

  for (const record of dailyRecords || []) {
    if (!record?.dateKey || !String(record.dateKey).startsWith(yearPrefix)) {
      continue;
    }
    const sec = Math.max(0, Math.round(Number(record.seconds) || 0));
    if (sec <= 0) {
      continue;
    }
    const [y, m, d] = String(record.dateKey).split('-').map(Number);
    const date = new Date(y, m - 1, d, 12, 0, 0);
    const weekdayIndex = (date.getDay() + 6) % 7; // T2=0 .. CN=6
    secondsByWeekday[weekdayIndex] += sec;
  }

  const maxSeconds = Math.max(0, ...secondsByWeekday);
  return {
    year,
    maxSeconds,
    bars: WEEKDAY_LABELS.map((label, index) => ({
      label,
      seconds: secondsByWeekday[index],
      ratio: maxSeconds > 0 ? secondsByWeekday[index] / maxSeconds : 0,
      level: computeRatioLevel(secondsByWeekday[index], maxSeconds),
    })),
  };
}

// Tính tổng thời gian đọc theo từng giờ địa phương 0–23 cho năm đang chọn (từ store readingHourly)
// Những ngày cũ chưa có dữ liệu theo giờ sẽ giữ 0 (không chia đều giả lập)
export function buildHourlyDistribution(hourlyRecords = [], year) {
  const yearPrefix = `${year}-`;
  const secondsByHour = new Array(24).fill(0);

  for (const record of hourlyRecords || []) {
    if (!record?.dateKey || !String(record.dateKey).startsWith(yearPrefix)) {
      continue;
    }
    if (!Array.isArray(record.hours)) {
      continue;
    }
    for (let h = 0; h < 24; h += 1) {
      const sec = Math.max(0, Math.round(Number(record.hours[h]) || 0));
      secondsByHour[h] += sec;
    }
  }

  const maxSeconds = Math.max(0, ...secondsByHour);
  return {
    year,
    maxSeconds,
    bars: secondsByHour.map((seconds, hour) => ({
      hour,
      label: `${hour}:00`,
      seconds,
      ratio: maxSeconds > 0 ? seconds / maxSeconds : 0,
      level: computeRatioLevel(seconds, maxSeconds),
    })),
  };
}
