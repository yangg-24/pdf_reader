import { addReadingSecondsBatch } from '../word/db.js';
import { DEFAULT_GOAL_MINUTES, splitDurationByLocalDay } from './goalStats.js';

const IDLE_TIMEOUT_MS = 3 * 60 * 1000; // Ngừng tính sau 3 phút không chạm màn hình
const TICK_INTERVAL_MS = 1000;
const FLUSH_INTERVAL_MS = 15 * 1000;

// Bộ đếm thời gian đọc hằng ngày (chỉ dùng trên Android)
// Chỉ đếm khi đang ở màn đọc, app ở tiền cảnh và còn tương tác trong 3 phút gần nhất.
export function createReadingTracker({
  isReaderActive,
  getGoalMinutes = () => DEFAULT_GOAL_MINUTES,
}) {
  let isForeground = typeof document !== 'undefined' ? document.visibilityState === 'visible' : true;
  let lastActivityMs = Date.now();
  let lastTickMs = Date.now();
  let lastFlushMs = Date.now();
  let tickTimerId = null;
  let flushPromise = null;
  // Lưu phần milliseconds chưa kịp ghi xuống DB theo từng dateKey (giữ phần lẻ < 1 giây)
  const pendingMsByDate = new Map();

  function addPendingMs(dateKey, ms) {
    if (ms <= 0) {
      return;
    }
    pendingMsByDate.set(dateKey, (pendingMsByDate.get(dateKey) || 0) + ms);
  }

  function recordActivity() {
    lastActivityMs = Date.now();
  }

  function collectElapsed(now = Date.now()) {
    const startMs = lastTickMs;
    lastTickMs = now;
    if (!isForeground || !isReaderActive?.()) {
      return;
    }
    const activeUntil = Math.min(now, lastActivityMs + IDLE_TIMEOUT_MS);
    if (activeUntil <= startMs) {
      return;
    }
    // Chống nhảy đồng hồ bất thường quá lớn (ví dụ thiết bị treo/chỉnh giờ đột ngột)
    const safeStart = Math.max(startMs, activeUntil - IDLE_TIMEOUT_MS - 5000);
    const chunks = splitDurationByLocalDay(safeStart, activeUntil);
    for (const chunk of chunks) {
      addPendingMs(chunk.dateKey, chunk.ms);
    }
  }

  function hasWholeSecondsPending() {
    for (const ms of pendingMsByDate.values()) {
      if (ms >= 1000) {
        return true;
      }
    }
    return false;
  }

  async function flush({ collectNow = true } = {}) {
    if (collectNow) {
      collectElapsed(Date.now());
    }
    if (!hasWholeSecondsPending()) {
      return;
    }
    if (flushPromise) {
      await flushPromise;
      return;
    }

    const batch = [];
    for (const [dateKey, ms] of pendingMsByDate.entries()) {
      const wholeSeconds = Math.floor(ms / 1000);
      if (wholeSeconds > 0) {
        batch.push({ dateKey, seconds: wholeSeconds });
        pendingMsByDate.set(dateKey, ms - wholeSeconds * 1000);
      }
    }
    if (batch.length === 0) {
      return;
    }

    lastFlushMs = Date.now();
    flushPromise = addReadingSecondsBatch(batch, getGoalMinutes())
      .catch((error) => {
        // Trả lại số giây vào hàng đợi để thử ghi ở lần tiếp theo nếu ghi thất bại
        for (const item of batch) {
          addPendingMs(item.dateKey, item.seconds * 1000);
        }
        console.warn('[Goals] Không thể lưu thời gian đọc:', error);
      })
      .finally(() => {
        flushPromise = null;
      });

    await flushPromise;
  }

  function handleTick() {
    const now = Date.now();
    collectElapsed(now);
    if (now - lastFlushMs >= FLUSH_INTERVAL_MS && hasWholeSecondsPending()) {
      void flush({ collectNow: false });
    }
  }

  function handleVisibilityChange() {
    if (document.visibilityState === 'hidden') {
      collectElapsed(Date.now());
      isForeground = false;
      void flush({ collectNow: false });
    } else {
      isForeground = true;
      lastTickMs = Date.now();
      lastActivityMs = Date.now();
    }
  }

  function handleAppPause() {
    collectElapsed(Date.now());
    isForeground = false;
    void flush({ collectNow: false });
  }

  function handleAppResume() {
    isForeground = document.visibilityState === 'visible';
    lastTickMs = Date.now();
    lastActivityMs = Date.now();
  }

  const activityEvents = ['pointerdown', 'touchstart', 'wheel', 'keydown'];

  function start() {
    if (tickTimerId !== null) {
      return;
    }
    lastTickMs = Date.now();
    lastActivityMs = Date.now();
    lastFlushMs = Date.now();
    tickTimerId = setInterval(handleTick, TICK_INTERVAL_MS);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    for (const eventName of activityEvents) {
      window.addEventListener(eventName, recordActivity, { passive: true });
    }
  }

  function stop() {
    if (tickTimerId !== null) {
      clearInterval(tickTimerId);
      tickTimerId = null;
    }
    document.removeEventListener('visibilitychange', handleVisibilityChange);
    for (const eventName of activityEvents) {
      window.removeEventListener(eventName, recordActivity);
    }
    void flush({ collectNow: true });
  }

  return {
    start,
    stop,
    flush,
    onAppPause: handleAppPause,
    onAppResume: handleAppResume,
    markReaderEntered: () => {
      lastTickMs = Date.now();
      lastActivityMs = Date.now();
    },
  };
}
