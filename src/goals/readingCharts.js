import {
  buildHeatmapData,
  buildHourlyDistribution,
  buildWeeklyDistribution,
  formatDateKeyVi,
  formatReadingDuration,
  getAvailableYears,
} from './goalStats.js';

const HEATMAP_ROW_LABELS = ['T2', '', 'T4', '', 'T6', '', ''];
const HOUR_AXIS_TICKS = [
  { label: '0:00', leftPercent: 0 },
  { label: '6:00', leftPercent: 25 },
  { label: '12:00', leftPercent: 50 },
  { label: '18:00', leftPercent: 75 },
  { label: '24:00', leftPercent: 100 },
];

// Tạo bảng thống kê đọc gồm bản đồ nhiệt kiểu GitHub và 2 biểu đồ cột (theo giờ & theo tuần)
// Thuần DOM/CSS, không dùng thư viện biểu đồ ngoài, luôn hiển thị dữ liệu bằng textContent.
export function createReadingCharts(containerEl) {
  let cachedDailyRecords = [];
  let cachedHourlyRecords = [];
  let selectedYear = new Date().getFullYear();
  let hideTooltipTimerId = null;

  // Dựng cấu trúc khung cố định một lần
  const rootEl = document.createElement('div');
  rootEl.className = 'reading-stats';

  // --- Phần A: Bản đồ nhiệt năm + cột chọn năm dọc ---
  const heatmapSectionEl = document.createElement('div');
  heatmapSectionEl.className = 'heatmap-section';

  const heatmapMainEl = document.createElement('div');
  heatmapMainEl.className = 'heatmap-main';

  const summaryTextEl = document.createElement('p');
  summaryTextEl.className = 'heatmap-summary';

  const heatmapCardEl = document.createElement('div');
  heatmapCardEl.className = 'heatmap-card';

  const heatmapScrollEl = document.createElement('div');
  heatmapScrollEl.className = 'heatmap-scroll';

  const heatmapInnerEl = document.createElement('div');
  heatmapInnerEl.className = 'heatmap-inner';

  const monthRowEl = document.createElement('div');
  monthRowEl.className = 'heatmap-month-row';

  const gridWrapEl = document.createElement('div');
  gridWrapEl.className = 'heatmap-grid-wrap';

  const weekdayColEl = document.createElement('div');
  weekdayColEl.className = 'heatmap-weekday-col';
  for (const label of HEATMAP_ROW_LABELS) {
    const labelEl = document.createElement('span');
    labelEl.className = 'heatmap-weekday-label';
    labelEl.textContent = label;
    weekdayColEl.append(labelEl);
  }

  const cellsGridEl = document.createElement('div');
  cellsGridEl.className = 'heatmap-grid';
  cellsGridEl.setAttribute('role', 'img');

  gridWrapEl.append(weekdayColEl, cellsGridEl);
  heatmapInnerEl.append(monthRowEl, gridWrapEl);
  heatmapScrollEl.append(heatmapInnerEl);

  const legendEl = document.createElement('div');
  legendEl.className = 'heatmap-legend';
  legendEl.setAttribute('aria-hidden', 'true');

  const lessLabelEl = document.createElement('span');
  lessLabelEl.className = 'heatmap-legend-text';
  lessLabelEl.textContent = 'Ít'.normalize('NFC');
  legendEl.append(lessLabelEl);

  for (let level = 0; level <= 4; level += 1) {
    const swatch = document.createElement('span');
    swatch.className = 'heatmap-legend-swatch';
    swatch.dataset.level = String(level);
    legendEl.append(swatch);
  }

  const moreLabelEl = document.createElement('span');
  moreLabelEl.className = 'heatmap-legend-text';
  moreLabelEl.textContent = 'Nhiều'.normalize('NFC');
  legendEl.append(moreLabelEl);

  heatmapCardEl.append(heatmapScrollEl, legendEl);
  heatmapMainEl.append(summaryTextEl, heatmapCardEl);

  const yearListEl = document.createElement('nav');
  yearListEl.className = 'heatmap-years';
  yearListEl.setAttribute('aria-label', 'Chọn năm thống kê'.normalize('NFC'));

  heatmapSectionEl.append(heatmapMainEl, yearListEl);

  // --- Phần B: Hai biểu đồ cột cạnh nhau ---
  const chartsGridEl = document.createElement('div');
  chartsGridEl.className = 'distribution-charts-grid';

  // Trái: Phân bố theo giờ (24 cột)
  const hourlyCardEl = document.createElement('div');
  hourlyCardEl.className = 'distribution-card';
  const hourlyTitleEl = document.createElement('h3');
  hourlyTitleEl.className = 'distribution-title';
  hourlyTitleEl.textContent = 'Phân bố theo giờ'.normalize('NFC');
  const hourlyPlotEl = document.createElement('div');
  hourlyPlotEl.className = 'distribution-bars distribution-bars--hourly';
  const hourlyAxisEl = document.createElement('div');
  hourlyAxisEl.className = 'distribution-axis-hourly';
  for (const tick of HOUR_AXIS_TICKS) {
    const tickEl = document.createElement('span');
    tickEl.className = 'distribution-axis-tick';
    tickEl.style.left = `${tick.leftPercent}%`;
    tickEl.textContent = tick.label;
    hourlyAxisEl.append(tickEl);
  }
  const hourlyNoteEl = document.createElement('p');
  hourlyNoteEl.className = 'distribution-empty-note';
  hourlyNoteEl.hidden = true;
  hourlyCardEl.append(hourlyTitleEl, hourlyPlotEl, hourlyAxisEl, hourlyNoteEl);

  // Phải: Phân bố theo tuần (7 cột T2–CN)
  const weeklyCardEl = document.createElement('div');
  weeklyCardEl.className = 'distribution-card';
  const weeklyTitleEl = document.createElement('h3');
  weeklyTitleEl.className = 'distribution-title';
  weeklyTitleEl.textContent = 'Phân bố theo tuần'.normalize('NFC');
  const weeklyPlotEl = document.createElement('div');
  weeklyPlotEl.className = 'distribution-bars distribution-bars--weekly';
  const weeklyAxisEl = document.createElement('div');
  weeklyAxisEl.className = 'distribution-axis-weekly';
  weeklyCardEl.append(weeklyTitleEl, weeklyPlotEl, weeklyAxisEl);

  chartsGridEl.append(hourlyCardEl, weeklyCardEl);

  // Tooltip dùng chung (position: fixed để không bị cắt bởi overflow-x: auto)
  const tooltipEl = document.createElement('div');
  tooltipEl.className = 'stats-tooltip';
  tooltipEl.setAttribute('role', 'tooltip');
  tooltipEl.hidden = true;

  rootEl.append(heatmapSectionEl, chartsGridEl);
  containerEl.replaceChildren(rootEl);
  document.body.append(tooltipEl);

  function hideTooltip() {
    if (hideTooltipTimerId !== null) {
      clearTimeout(hideTooltipTimerId);
      hideTooltipTimerId = null;
    }
    tooltipEl.hidden = true;
  }

  function showTooltipForTarget(targetEl, text, { autoHide = false } = {}) {
    if (!targetEl || !text) {
      return;
    }
    if (hideTooltipTimerId !== null) {
      clearTimeout(hideTooltipTimerId);
      hideTooltipTimerId = null;
    }

    tooltipEl.textContent = text.normalize('NFC');
    tooltipEl.hidden = false;

    const targetRect = targetEl.getBoundingClientRect();
    const tooltipRect = tooltipEl.getBoundingClientRect();
    const margin = 8;

    let left = targetRect.left + targetRect.width / 2 - tooltipRect.width / 2;
    left = Math.max(margin, Math.min(left, window.innerWidth - tooltipRect.width - margin));

    let top = targetRect.top - tooltipRect.height - 8;
    if (top < margin) {
      top = Math.min(window.innerHeight - tooltipRect.height - margin, targetRect.bottom + 8);
    }

    tooltipEl.style.left = `${Math.round(left)}px`;
    tooltipEl.style.top = `${Math.round(top)}px`;

    if (autoHide) {
      hideTooltipTimerId = setTimeout(() => {
        hideTooltip();
      }, 2400);
    }
  }

  function attachTooltipEvents(el, text) {
    el.dataset.tooltip = text;
    el.addEventListener('pointerenter', (event) => {
      if (event.pointerType === 'mouse') {
        showTooltipForTarget(el, text);
      }
    });
    el.addEventListener('pointerleave', (event) => {
      if (event.pointerType === 'mouse') {
        hideTooltip();
      }
    });
    el.addEventListener('focus', () => {
      showTooltipForTarget(el, text);
    });
    el.addEventListener('blur', () => {
      hideTooltip();
    });
    el.addEventListener('click', (event) => {
      event.stopPropagation();
      showTooltipForTarget(el, text, { autoHide: true });
    });
  }

  const handleGlobalPointerDown = (event) => {
    if (
      event.target instanceof Element &&
      (event.target.closest('.heatmap-cell') || event.target.closest('.distribution-bar-col'))
    ) {
      return;
    }
    hideTooltip();
  };
  document.addEventListener('pointerdown', handleGlobalPointerDown, { passive: true });
  window.addEventListener('scroll', hideTooltip, { passive: true, capture: true });
  window.addEventListener('resize', hideTooltip, { passive: true });

  function renderYears(availableYears) {
    yearListEl.replaceChildren();
    const fragment = document.createDocumentFragment();
    for (const year of availableYears) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = year === selectedYear ? 'heatmap-year-btn is-active' : 'heatmap-year-btn';
      btn.textContent = String(year);
      btn.setAttribute('aria-pressed', String(year === selectedYear));
      btn.addEventListener('click', () => {
        if (selectedYear === year) {
          return;
        }
        selectedYear = year;
        hideTooltip();
        renderCurrentYear();
      });
      fragment.append(btn);
    }
    yearListEl.append(fragment);
  }

  function renderHeatmap(heatmap) {
    const durationText = formatReadingDuration(heatmap.totalSeconds);
    if (heatmap.activeDays > 0) {
      summaryTextEl.textContent =
        `${durationText} trong năm ${heatmap.year} · ${heatmap.activeDays} ngày đọc`.normalize(
          'NFC'
        );
    } else {
      summaryTextEl.textContent = `Chưa có dữ liệu đọc trong năm ${heatmap.year}`.normalize('NFC');
    }

    heatmapInnerEl.style.setProperty('--heatmap-weeks', String(heatmap.weekCount));

    // Nhãn tháng phía trên lưới
    monthRowEl.replaceChildren();
    const monthFragment = document.createDocumentFragment();
    for (let i = 0; i < heatmap.monthLabels.length; i += 1) {
      const item = heatmap.monthLabels[i];
      const next = heatmap.monthLabels[i + 1];
      // Tránh đè nhãn khi cột bắt đầu tháng quá gần tháng kế tiếp
      if (next && next.colIndex - item.colIndex < 2) {
        continue;
      }
      const labelEl = document.createElement('span');
      labelEl.className = 'heatmap-month-label';
      labelEl.style.gridColumnStart = String(item.colIndex + 1);
      labelEl.textContent = item.label;
      monthFragment.append(labelEl);
    }
    monthRowEl.append(monthFragment);

    // Lưới 7 hàng × tuần
    cellsGridEl.replaceChildren();
    cellsGridEl.setAttribute('aria-label', summaryTextEl.textContent);
    const cellFragment = document.createDocumentFragment();

    for (let weekIndex = 0; weekIndex < heatmap.weeks.length; weekIndex += 1) {
      const week = heatmap.weeks[weekIndex];
      for (let rowIndex = 0; rowIndex < 7; rowIndex += 1) {
        const cellData = week[rowIndex];
        const cellEl = document.createElement(cellData?.isPadding ? 'span' : 'button');
        if (cellData?.isPadding) {
          cellEl.className = 'heatmap-cell is-padding';
          cellEl.setAttribute('aria-hidden', 'true');
        } else {
          cellEl.type = 'button';
          const classes = ['heatmap-cell'];
          if (cellData.isToday) {
            classes.push('is-today');
          }
          if (cellData.isFuture) {
            classes.push('is-future');
          }
          cellEl.className = classes.join(' ');
          cellEl.dataset.level = String(cellData.level);

          const dateText = formatDateKeyVi(cellData.dateKey);
          const detailText =
            cellData.seconds > 0
              ? `${dateText}: ${formatReadingDuration(cellData.seconds)}`
              : `${dateText}: Chưa đọc`;
          cellEl.setAttribute('aria-label', detailText.normalize('NFC'));
          attachTooltipEvents(cellEl, detailText);
        }
        cellFragment.append(cellEl);
      }
    }

    cellsGridEl.append(cellFragment);
  }

  function renderHourlyChart(hourly) {
    hourlyPlotEl.replaceChildren();
    const fragment = document.createDocumentFragment();

    for (const bar of hourly.bars) {
      const colEl = document.createElement('button');
      colEl.type = 'button';
      colEl.className = 'distribution-bar-col';

      const barEl = document.createElement('span');
      barEl.className = bar.seconds > 0 ? 'distribution-bar' : 'distribution-bar is-empty';
      barEl.dataset.level = String(bar.level);
      const heightPercent = bar.seconds > 0 ? Math.max(8, Math.round(bar.ratio * 100)) : 0;
      if (bar.seconds > 0) {
        barEl.style.height = `${heightPercent}%`;
      }
      colEl.append(barEl);

      const startLabel = `${String(bar.hour).padStart(2, '0')}:00`;
      const endLabel = `${String(bar.hour).padStart(2, '0')}:59`;
      const detailText =
        bar.seconds > 0
          ? `${startLabel}–${endLabel}: ${formatReadingDuration(bar.seconds)}`
          : `${startLabel}–${endLabel}: Chưa có dữ liệu`;
      colEl.setAttribute('aria-label', detailText.normalize('NFC'));
      attachTooltipEvents(colEl, detailText);
      fragment.append(colEl);
    }

    hourlyPlotEl.append(fragment);

    if (hourly.maxSeconds === 0) {
      hourlyNoteEl.textContent =
        'Dữ liệu theo giờ chỉ bắt đầu được ghi từ bản cập nhật này (các ngày cũ để 0).'.normalize(
          'NFC'
        );
      hourlyNoteEl.hidden = false;
    } else {
      hourlyNoteEl.hidden = true;
      hourlyNoteEl.textContent = '';
    }
  }

  function renderWeeklyChart(weekly) {
    weeklyPlotEl.replaceChildren();
    weeklyAxisEl.replaceChildren();

    const barFragment = document.createDocumentFragment();
    const axisFragment = document.createDocumentFragment();

    for (const bar of weekly.bars) {
      const colEl = document.createElement('button');
      colEl.type = 'button';
      colEl.className = 'distribution-bar-col';

      const barEl = document.createElement('span');
      barEl.className = bar.seconds > 0 ? 'distribution-bar' : 'distribution-bar is-empty';
      barEl.dataset.level = String(bar.level);
      if (bar.seconds > 0) {
        const heightPercent = Math.max(8, Math.round(bar.ratio * 100));
        barEl.style.height = `${heightPercent}%`;
      }
      colEl.append(barEl);

      const detailText =
        bar.seconds > 0
          ? `${bar.label}: ${formatReadingDuration(bar.seconds)}`
          : `${bar.label}: Chưa đọc`;
      colEl.setAttribute('aria-label', detailText.normalize('NFC'));
      attachTooltipEvents(colEl, detailText);
      barFragment.append(colEl);

      const labelEl = document.createElement('span');
      labelEl.className = 'distribution-axis-label';
      labelEl.textContent = bar.label;
      axisFragment.append(labelEl);
    }

    weeklyPlotEl.append(barFragment);
    weeklyAxisEl.append(axisFragment);
  }

  function renderCurrentYear() {
    const availableYears = getAvailableYears(cachedDailyRecords, cachedHourlyRecords);
    if (!availableYears.includes(selectedYear)) {
      selectedYear = availableYears[0];
    }
    renderYears(availableYears);
    renderHeatmap(buildHeatmapData(cachedDailyRecords, selectedYear));
    renderHourlyChart(buildHourlyDistribution(cachedHourlyRecords, selectedYear));
    renderWeeklyChart(buildWeeklyDistribution(cachedDailyRecords, selectedYear));
  }

  function render({ dailyRecords = [], hourlyRecords = [] } = {}) {
    cachedDailyRecords = Array.isArray(dailyRecords) ? dailyRecords : [];
    cachedHourlyRecords = Array.isArray(hourlyRecords) ? hourlyRecords : [];
    hideTooltip();
    renderCurrentYear();
  }

  function destroy() {
    hideTooltip();
    document.removeEventListener('pointerdown', handleGlobalPointerDown);
    window.removeEventListener('scroll', hideTooltip, { capture: true });
    window.removeEventListener('resize', hideTooltip);
    tooltipEl.remove();
  }

  return {
    render,
    hideTooltip,
    destroy,
  };
}
