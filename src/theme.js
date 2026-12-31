// Quản lý chế độ giao diện Sáng / Tối (lưu vào localStorage, áp thuộc tính data-theme lên <html>)

const THEME_STORAGE_KEY = 'pdf-reader-theme';
const LIGHT_THEME_COLOR = '#ffffff';
const DARK_THEME_COLOR = '#0d1117';

export function getSavedTheme() {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (saved === 'light' || saved === 'dark') {
      return saved;
    }
  } catch {
    // Bỏ qua nếu môi trường chặn localStorage
  }
  return null;
}

export function getSystemPreferredTheme() {
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }
  return 'light';
}

export function getCurrentTheme() {
  const attr = document.documentElement.getAttribute('data-theme');
  if (attr === 'dark' || attr === 'light') {
    return attr;
  }
  return getSavedTheme() || getSystemPreferredTheme();
}

export function applyTheme(theme, { persist = false } = {}) {
  const resolved = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', resolved);

  const metaThemeColor = document.querySelector('meta[name="theme-color"]');
  if (metaThemeColor) {
    metaThemeColor.setAttribute(
      'content',
      resolved === 'dark' ? DARK_THEME_COLOR : LIGHT_THEME_COLOR
    );
  }

  if (persist) {
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, resolved);
    } catch {
      // Bỏ qua nếu môi trường chặn localStorage
    }
  }

  return resolved;
}

function syncToggleButton(buttonEl, theme) {
  if (!buttonEl) {
    return;
  }
  const isDark = theme === 'dark';
  buttonEl.setAttribute('aria-pressed', String(isDark));
  buttonEl.setAttribute(
    'aria-label',
    (isDark ? 'Chuyển sang chế độ sáng' : 'Chuyển sang chế độ tối').normalize('NFC')
  );
  buttonEl.setAttribute(
    'title',
    (isDark ? 'Chế độ tối (chạm để chuyển sang sáng)' : 'Chế độ sáng (chạm để chuyển sang tối)').normalize('NFC')
  );
  buttonEl.classList.toggle('is-dark', isDark);
}

export function initThemeToggle(buttonEl, { onChange } = {}) {
  const initialTheme = applyTheme(getCurrentTheme(), { persist: false });
  syncToggleButton(buttonEl, initialTheme);

  const handleClick = () => {
    const nextTheme = getCurrentTheme() === 'dark' ? 'light' : 'dark';
    const applied = applyTheme(nextTheme, { persist: true });
    syncToggleButton(buttonEl, applied);
    onChange?.(applied);
  };

  buttonEl?.addEventListener('click', handleClick);

  // Nếu người dùng chưa tự chọn chế độ, tự động cập nhật theo cài đặt hệ thống
  let mediaQuery = null;
  const handleSystemChange = (event) => {
    if (getSavedTheme() !== null) {
      return;
    }
    const nextTheme = event.matches ? 'dark' : 'light';
    const applied = applyTheme(nextTheme, { persist: false });
    syncToggleButton(buttonEl, applied);
    onChange?.(applied);
  };

  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    if (typeof mediaQuery.addEventListener === 'function') {
      mediaQuery.addEventListener('change', handleSystemChange);
    } else if (typeof mediaQuery.addListener === 'function') {
      mediaQuery.addListener(handleSystemChange);
    }
  }

  return {
    getTheme: getCurrentTheme,
    setTheme: (theme) => {
      const applied = applyTheme(theme, { persist: true });
      syncToggleButton(buttonEl, applied);
      return applied;
    },
    destroy: () => {
      buttonEl?.removeEventListener('click', handleClick);
      if (mediaQuery) {
        if (typeof mediaQuery.removeEventListener === 'function') {
          mediaQuery.removeEventListener('change', handleSystemChange);
        } else if (typeof mediaQuery.removeListener === 'function') {
          mediaQuery.removeListener(handleSystemChange);
        }
      }
    },
  };
}
