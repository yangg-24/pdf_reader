// Xử lý pinch-to-zoom bằng 2 ngón: phóng tạm bằng CSS transform khi đang chụm,
// thả tay mới báo vẽ lại một lần và giữ nguyên điểm giữa hai ngón tại chỗ.
function getTouchDistance(touchA, touchB) {
  const dx = touchB.clientX - touchA.clientX;
  const dy = touchB.clientY - touchA.clientY;
  return Math.hypot(dx, dy);
}

function getTouchMidpoint(touchA, touchB) {
  return {
    x: (touchA.clientX + touchB.clientX) / 2,
    y: (touchA.clientY + touchB.clientY) / 2,
  };
}

export function createPinchZoomController({
  viewerContainerEl,
  pageContainerEl = null,
  getPageContainerEl = null,
  minZoom,
  maxZoom,
  canPinch,
  getZoom,
  onPinchStart,
  onPinchMove,
  onPinchEnd,
}) {
  let isPinching = false;
  let activeTargetEl = null;
  let startZoom = 1;
  let currentZoom = 1;
  let startDist = 0;
  let startMidClientX = 0;
  let startMidClientY = 0;
  let lastMidClientX = 0;
  let lastMidClientY = 0;
  let relX = 0.5;
  let relY = 0.5;

  function resolveTargetEl() {
    return (typeof getPageContainerEl === 'function' ? getPageContainerEl() : null) || pageContainerEl;
  }

  function clampZoom(value) {
    return Math.min(maxZoom, Math.max(minZoom, value));
  }

  function clearPreviewTransform() {
    if (activeTargetEl) {
      activeTargetEl.style.transform = '';
      activeTargetEl.style.transformOrigin = '';
      activeTargetEl.style.willChange = '';
      activeTargetEl = null;
    }
  }

  function cancelPinch() {
    if (!isPinching) {
      return;
    }
    isPinching = false;
    clearPreviewTransform();
  }

  function startPinch(touchA, touchB) {
    const dist = getTouchDistance(touchA, touchB);
    if (dist < 10) {
      return;
    }

    const targetEl = resolveTargetEl();
    if (!targetEl) {
      return;
    }

    const pageRect = targetEl.getBoundingClientRect();
    if (pageRect.width <= 0 || pageRect.height <= 0) {
      return;
    }

    const mid = getTouchMidpoint(touchA, touchB);
    isPinching = true;
    activeTargetEl = targetEl;
    startZoom = clampZoom(getZoom());
    currentZoom = startZoom;
    startDist = dist;
    startMidClientX = mid.x;
    startMidClientY = mid.y;
    lastMidClientX = mid.x;
    lastMidClientY = mid.y;

    const anchorPageX = mid.x - pageRect.left;
    const anchorPageY = mid.y - pageRect.top;
    relX = anchorPageX / pageRect.width;
    relY = anchorPageY / pageRect.height;

    activeTargetEl.style.willChange = 'transform';
    activeTargetEl.style.transformOrigin = `${anchorPageX}px ${anchorPageY}px`;
    activeTargetEl.style.transform = 'translate3d(0px, 0px, 0) scale(1)';

    onPinchStart?.();
  }

  function handleTouchStart(event) {
    if (event.touches.length !== 2 || !canPinch?.()) {
      return;
    }

    // Chỉ chặn hành vi mặc định khi có 2 ngón; 1 ngón vẫn cuộn và chọn chữ bình thường
    event.preventDefault();
    startPinch(event.touches[0], event.touches[1]);
  }

  function handleTouchMove(event) {
    if (!isPinching) {
      if (event.touches.length === 2 && canPinch?.()) {
        event.preventDefault();
        startPinch(event.touches[0], event.touches[1]);
      }
      return;
    }

    if (event.touches.length < 2 || !activeTargetEl) {
      return;
    }

    event.preventDefault();
    const touchA = event.touches[0];
    const touchB = event.touches[1];
    const dist = getTouchDistance(touchA, touchB);
    if (dist < 10) {
      return;
    }

    const mid = getTouchMidpoint(touchA, touchB);
    lastMidClientX = mid.x;
    lastMidClientY = mid.y;

    currentZoom = clampZoom(startZoom * (dist / startDist));
    const scaleRatio = currentZoom / startZoom;
    const dx = mid.x - startMidClientX;
    const dy = mid.y - startMidClientY;

    activeTargetEl.style.transform = `translate3d(${dx}px, ${dy}px, 0) scale(${scaleRatio})`;
    onPinchMove?.(currentZoom);
  }

  function finishPinch() {
    if (!isPinching) {
      return;
    }
    const targetEl = activeTargetEl;
    isPinching = false;
    clearPreviewTransform();

    const finalZoom = clampZoom(Math.round(currentZoom * 100) / 100);
    const containerRect = viewerContainerEl.getBoundingClientRect();
    const targetViewerX = lastMidClientX - containerRect.left;
    const targetViewerY = lastMidClientY - containerRect.top;

    onPinchEnd?.({
      startZoom,
      finalZoom,
      targetEl,
      anchor: {
        relX,
        relY,
        targetViewerX,
        targetViewerY,
      },
    });
  }

  function handleTouchEnd(event) {
    if (!isPinching) {
      return;
    }
    if (event.touches.length < 2) {
      finishPinch();
    }
  }

  function handleTouchCancel() {
    if (!isPinching) {
      return;
    }
    finishPinch();
  }

  viewerContainerEl.addEventListener('touchstart', handleTouchStart, { passive: false });
  viewerContainerEl.addEventListener('touchmove', handleTouchMove, { passive: false });
  viewerContainerEl.addEventListener('touchend', handleTouchEnd, { passive: true });
  viewerContainerEl.addEventListener('touchcancel', handleTouchCancel, { passive: true });

  function destroy() {
    cancelPinch();
    viewerContainerEl.removeEventListener('touchstart', handleTouchStart);
    viewerContainerEl.removeEventListener('touchmove', handleTouchMove);
    viewerContainerEl.removeEventListener('touchend', handleTouchEnd);
    viewerContainerEl.removeEventListener('touchcancel', handleTouchCancel);
  }

  return {
    cancelPinch,
    isPinching: () => isPinching,
    destroy,
  };
}
