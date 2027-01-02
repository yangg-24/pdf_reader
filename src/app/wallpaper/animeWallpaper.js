// Hình nền động Waguri Kaoruko dùng WebGL thuần (tái tạo shader shake từ scene.pkg, chạy offline 100%)
import waguriImageUrl from '../assets/wallpaper/waguri.webp';
import waguriFlowUrl from '../assets/wallpaper/waguri-flow.png';

const WALLPAPER_MODE_KEY = 'pdf-reader-wallpaper-mode';
const WALLPAPER_MODES = ['animated', 'static'];
const MAX_PIXEL_RATIO = 2;
const MAX_CANVAS_WIDTH = 2048;
const CLOCK_REFRESH_INTERVAL_MS = 15000;
const STANDBY_SWIPE_THRESHOLD_PX = 56;
const STANDBY_WHEEL_THRESHOLD_PX = 48;
const STANDBY_WHEEL_COOLDOWN_MS = 500;

// Tỉ lệ khung ảnh đã cắt sát vùng nhân vật (2048x1197)
const IMAGE_ASPECT = 2048 / 1197;

const VERTEX_SHADER_SOURCE = `
  attribute vec2 a_position;
  varying vec2 v_uv;

  void main() {
    // Đưa tọa độ quad [-1, 1] về UV màn hình [0, 1] (gốc trên-trái)
    v_uv = vec2(a_position.x * 0.5 + 0.5, 0.5 - a_position.y * 0.5);
    gl_Position = vec4(a_position, 0.0, 1.0);
  }
`;

// Mô phỏng 3 lớp shake đang bật trong scene.json (global, hair, hands) + bóng đổ mềm
const FRAGMENT_SHADER_SOURCE = `
  precision mediump float;

  varying vec2 v_uv;

  uniform sampler2D u_image;
  uniform sampler2D u_flow;
  uniform vec4 u_spriteRect;   // (x, y, width, height) chuẩn hóa theo canvas
  uniform float u_time;
  uniform float u_darkMode;    // 0 = Sáng, 1 = Tối
  uniform vec2 u_parallax;     // Dịch nhẹ theo con trỏ trên desktop

  vec2 toSpriteUv(vec2 screenUv) {
    vec2 shifted = screenUv - u_parallax;
    return (shifted - u_spriteRect.xy) / u_spriteRect.zw;
  }

  // Tính độ lệch UV từ texture flow RGBA (R=hair.x, G=hair.y, B=global.y, A=hands.y)
  vec2 computeShakeOffset(vec2 uv) {
    vec2 clampedUv = clamp(uv, 0.0, 1.0);
    vec4 flowSample = texture2D(u_flow, clampedUv);

    // Chuyển [0, 1] về vector [-1, 1] giống shake.frag gốc (trung tính tại 0.498)
    vec2 hairFlow = (flowSample.rg - vec2(0.498)) * 2.0;
    float globalFlowY = (flowSample.b - 0.498) * 2.0;
    float handsFlowY = (flowSample.a - 0.498) * 2.0;

    // Biên độ gốc trong scene.json: global 0.12^2 = 0.0144, hair & hands 0.10^2 = 0.0100
    // Thêm độ trễ pha nhẹ để tóc và tay chuyển động tự nhiên hơn
    float globalWave = sin(u_time * 1.0) * 0.996;
    float hairWave = sin(u_time * 1.15 + 0.7) * 0.996;
    float handsWave = sin(u_time * 1.0 + 0.45) * 0.996;

    vec2 offset = vec2(0.0);
    offset.y += globalWave * 0.0144 * globalFlowY;
    offset += hairWave * 0.0100 * hairFlow;
    offset.y += handsWave * 0.0100 * handsFlowY;

    // Neo mềm cạnh dưới về 0 để không kéo vệt pixel sát mép cắt ngang ở đáy
    float bottomAnchor = smoothstep(0.995, 0.88, clampedUv.y);
    offset.y *= bottomAnchor;
    offset.x *= mix(0.35, 1.0, bottomAnchor);
    return offset;
  }

  // Lấy mẫu nhân vật, giữ đáy chạm sát và bỏ viền ngoài trái/phải/trên
  vec4 sampleCharacter(vec2 uv) {
    vec2 animUv = uv + computeShakeOffset(uv);
    if (animUv.x < 0.0 || animUv.x > 1.0 || animUv.y < 0.0) {
      return vec4(0.0);
    }
    vec2 safeUv = vec2(animUv.x, min(animUv.y, 0.998));
    return texture2D(u_image, safeUv);
  }

  // Lấy mẫu có bóng đổ / viền sáng nhẹ để nét tóc đen nổi bật cả ở chế độ Tối
  vec4 sampleStyled(vec2 uv) {
    vec4 fg = sampleCharacter(uv);

    vec2 shadowShift = mix(vec2(-0.008, -0.006), vec2(-0.005, -0.005), u_darkMode);
    float shadowAlpha = sampleCharacter(uv + shadowShift).a;
    float softHalo = (
      sampleCharacter(uv + vec2(0.006, 0.0)).a +
      sampleCharacter(uv + vec2(-0.006, 0.0)).a +
      sampleCharacter(uv + vec2(0.0, 0.008)).a +
      sampleCharacter(uv + vec2(0.0, -0.008)).a
    ) * 0.25;

    // Chế độ Sáng: bóng xanh xám #2e4870 theo scene.json; chế độ Tối: hào quang xanh lạnh nhẹ
    vec3 lightShadowColor = vec3(0.18039, 0.28235, 0.43922);
    vec3 darkRimColor = vec3(0.49, 0.69, 0.98);
    vec3 bgRgb = mix(lightShadowColor, darkRimColor, u_darkMode);
    float bgA = mix(shadowAlpha * 0.24, max(shadowAlpha, softHalo) * 0.34, u_darkMode);

    // Chế độ Tối: hạ nhẹ độ chói vùng trắng của mặt/áo để dịu mắt hơn
    vec3 fgRgb = mix(fg.rgb, fg.rgb * vec3(0.84, 0.87, 0.93), u_darkMode);
    // Trả về màu premultiplied alpha để WebGL compositor và bộ lọc blur không bị viền đen/trắng
    float outA = fg.a + bgA * (1.0 - fg.a);
    vec3 outPremul = fgRgb * fg.a + bgRgb * bgA * (1.0 - fg.a);

    return vec4(outPremul, outA);
  }

  void main() {
    vec2 baseUv = toSpriteUv(v_uv);
    if (baseUv.x < -0.06 || baseUv.x > 1.06 || baseUv.y < -0.06 || baseUv.y > 1.04) {
      gl_FragColor = vec4(0.0);
      return;
    }
    gl_FragColor = sampleStyled(baseUv);
  }
`;

export function getSavedWallpaperMode() {
  try {
    const saved = window.localStorage.getItem(WALLPAPER_MODE_KEY);
    if (WALLPAPER_MODES.includes(saved)) {
      return saved;
    }
  } catch {
    // Bỏ qua nếu môi trường chặn localStorage
  }
  return 'animated';
}

function saveWallpaperMode(mode) {
  try {
    window.localStorage.setItem(WALLPAPER_MODE_KEY, mode);
  } catch {
    // Bỏ qua nếu môi trường chặn localStorage
  }
}

function getNextMode(current) {
  const index = WALLPAPER_MODES.indexOf(current);
  return WALLPAPER_MODES[(index + 1) % WALLPAPER_MODES.length];
}

function getModeMeta(mode) {
  if (mode === 'animated') {
    return {
      label: 'Nền động',
      ariaLabel: 'Đang dùng nền động. Chạm để chuyển sang nền tĩnh.',
    };
  }
  return {
    label: 'Nền tĩnh',
    ariaLabel: 'Đang dùng nền tĩnh. Chạm để chuyển sang nền động.',
  };
}

function compileShader(gl, type, source) {
  const shader = gl.createShader(type);
  if (!shader) {
    return null;
  }
  gl.shaderSource(shader, source);
  gl.compileShader(shader);
  if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) {
    console.warn('[Wallpaper] Lỗi biên dịch shader:', gl.getShaderInfoLog(shader));
    gl.deleteShader(shader);
    return null;
  }
  return shader;
}

function createProgram(gl, vertSrc, fragSrc) {
  const vert = compileShader(gl, gl.VERTEX_SHADER, vertSrc);
  const frag = compileShader(gl, gl.FRAGMENT_SHADER, fragSrc);
  if (!vert || !frag) {
    if (vert) gl.deleteShader(vert);
    if (frag) gl.deleteShader(frag);
    return null;
  }
  const program = gl.createProgram();
  if (!program) {
    gl.deleteShader(vert);
    gl.deleteShader(frag);
    return null;
  }
  gl.attachShader(program, vert);
  gl.attachShader(program, frag);
  gl.linkProgram(program);
  gl.deleteShader(vert);
  gl.deleteShader(frag);

  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
    console.warn('[Wallpaper] Lỗi liên kết WebGL program:', gl.getProgramInfoLog(program));
    gl.deleteProgram(program);
    return null;
  }
  return program;
}

function loadImage(url) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error(`Không thể tải ảnh nền: ${url}`));
    img.src = url;
  });
}

function createTexture(gl, image, { premultiplyAlpha = false } = {}) {
  const texture = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, texture);
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
  gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, premultiplyAlpha);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, image);
  return texture;
}

// Tính vị trí & kích thước nhân vật sao cho cạnh dưới luôn chạm sát đáy màn hình
function computeSpriteRect(viewportW, viewportH) {
  if (viewportW <= 0 || viewportH <= 0) {
    return [0, 0, 1, 1];
  }
  const isLandscape = viewportW >= viewportH * 1.1;
  if (isLandscape) {
    // Màn ngang (tablet/desktop): nhân vật đặt bên phải, nhường bên trái cho đồng hồ
    const spriteH = viewportH * 0.86;
    let spriteW = spriteH * IMAGE_ASPECT;
    const maxW = viewportW * 0.82;
    let finalH = spriteH;
    if (spriteW > maxW) {
      spriteW = maxW;
      finalH = spriteW / IMAGE_ASPECT;
    }
    const rightMargin = Math.max(0, -viewportW * 0.03);
    const x = viewportW - spriteW - rightMargin;
    // Đẩy xuống dưới mép 0.6% để cạnh cắt ngang luôn khuất gọn dưới đáy màn hình
    const y = viewportH - finalH + finalH * 0.006;
    return [x / viewportW, y / viewportH, spriteW / viewportW, finalH / viewportH];
  }

  // Màn dọc: căn giữa chạm đáy để không cắt mặt hay tạo khoảng trống thừa
  let spriteW = viewportW * 1.14;
  let spriteH = spriteW / IMAGE_ASPECT;
  const maxH = viewportH * 0.68;
  if (spriteH > maxH) {
    spriteH = maxH;
    spriteW = spriteH * IMAGE_ASPECT;
  }
  const x = (viewportW - spriteW) * 0.5;
  const y = viewportH - spriteH + spriteH * 0.006;
  return [x / viewportW, y / viewportH, spriteW / viewportW, spriteH / viewportH];
}

function formatVietnameseDate(date) {
  const weekdays = [
    'Chủ nhật',
    'Thứ Hai',
    'Thứ Ba',
    'Thứ Tư',
    'Thứ Năm',
    'Thứ Sáu',
    'Thứ Bảy',
  ];
  const dayName = weekdays[date.getDay()];
  const day = date.getDate();
  const month = date.getMonth() + 1;
  return `${dayName}, ${day} tháng ${month}`;
}

export function createAnimeWallpaper({
  screenEl,
  layerEl,
  canvasEl,
  fallbackImgEl,
  heroEl,
  workspaceEl,
  clockTimeEl,
  clockDateEl,
  modeToggleBtn,
  modeToggleLabelEl,
  getTheme,
  onEnterWorkspace,
}) {
  let mode = getSavedWallpaperMode();
  let isScreenActive = true;
  let isAppVisible = document.visibilityState !== 'hidden';
  let isStandby = true;
  let gl = null;
  let program = null;
  let uniforms = null;
  let positionBuffer = null;
  let imageTexture = null;
  let flowTexture = null;
  let assetsReady = false;
  let assetsPromise = null;
  let webglFailed = false;
  let rafId = null;
  let animTime = 0;
  let lastFrameTs = 0;
  let lastWidth = 0;
  let lastHeight = 0;
  let targetParallaxX = 0;
  let targetParallaxY = 0;
  let currentParallaxX = 0;
  let currentParallaxY = 0;
  let currentDarkMix = getTheme?.() === 'dark' ? 1 : 0;
  let clockTimerId = null;
  let destroyed = false;
  let standbyPointer = null;
  let wheelAccumY = 0;
  let wheelResetTimerId = null;
  let standbyEnteredAt = 0;

  const reducedMotionQuery =
    typeof window.matchMedia === 'function'
      ? window.matchMedia('(prefers-reduced-motion: reduce)')
      : null;

  function prefersReducedMotion() {
    return Boolean(reducedMotionQuery?.matches);
  }

  function updateClock() {
    if (!clockTimeEl && !clockDateEl) {
      return;
    }
    const now = new Date();
    const hours = String(now.getHours()).padStart(2, '0');
    const minutes = String(now.getMinutes()).padStart(2, '0');
    if (clockTimeEl) {
      clockTimeEl.textContent = `${hours}:${minutes}`;
    }
    if (clockDateEl) {
      clockDateEl.textContent = formatVietnameseDate(now);
    }
  }

  function startClock() {
    updateClock();
    if (clockTimerId !== null) {
      return;
    }
    clockTimerId = setInterval(updateClock, CLOCK_REFRESH_INTERVAL_MS);
  }

  function stopClock() {
    if (clockTimerId !== null) {
      clearInterval(clockTimerId);
      clockTimerId = null;
    }
  }

  function syncModeButton() {
    const meta = getModeMeta(mode);
    if (modeToggleLabelEl) {
      modeToggleLabelEl.textContent = meta.label;
    }
    if (modeToggleBtn) {
      modeToggleBtn.setAttribute('aria-label', meta.ariaLabel);
      modeToggleBtn.setAttribute('title', meta.ariaLabel);
      modeToggleBtn.dataset.wallpaperMode = mode;
    }
  }

  // Đồng bộ trạng thái Màn hình chờ ↔ Không gian chính (tách rời hẳn, không cuộn trôi qua thư viện)
  function applyStandbyVisuals() {
    if (!screenEl || !layerEl) {
      return;
    }
    const progress = isStandby ? 0 : 1;
    layerEl.style.setProperty('--wp-progress', String(progress));
    layerEl.style.setProperty('--wp-blur-px', isStandby ? '0px' : '16px');
    screenEl.classList.toggle('is-wallpaper-hero', isStandby);
    screenEl.classList.toggle('is-workspace-active', !isStandby);

    if (heroEl) {
      heroEl.setAttribute('aria-hidden', String(!isStandby));
    }
    if (workspaceEl) {
      workspaceEl.setAttribute('aria-hidden', String(isStandby));
    }
  }

  function releaseGlResources() {
    if (gl) {
      if (imageTexture) gl.deleteTexture(imageTexture);
      if (flowTexture) gl.deleteTexture(flowTexture);
      if (positionBuffer) gl.deleteBuffer(positionBuffer);
      if (program) gl.deleteProgram(program);
    }
    imageTexture = null;
    flowTexture = null;
    positionBuffer = null;
    program = null;
    uniforms = null;
    gl = null;
  }

  function initGlContext() {
    if (webglFailed || !canvasEl) {
      return false;
    }
    const context = canvasEl.getContext('webgl', {
      alpha: true,
      antialias: false,
      depth: false,
      stencil: false,
      powerPreference: 'low-power',
      premultipliedAlpha: true,
    });
    if (!context) {
      webglFailed = true;
      return false;
    }

    const createdProgram = createProgram(context, VERTEX_SHADER_SOURCE, FRAGMENT_SHADER_SOURCE);
    if (!createdProgram) {
      webglFailed = true;
      return false;
    }

    const quadBuffer = context.createBuffer();
    context.bindBuffer(context.ARRAY_BUFFER, quadBuffer);
    context.bufferData(
      context.ARRAY_BUFFER,
      new Float32Array([-1, -1, 1, -1, -1, 1, -1, 1, 1, -1, 1, 1]),
      context.STATIC_DRAW
    );

    const posLoc = context.getAttribLocation(createdProgram, 'a_position');
    context.enableVertexAttribArray(posLoc);
    context.vertexAttribPointer(posLoc, 2, context.FLOAT, false, 0, 0);

    gl = context;
    program = createdProgram;
    positionBuffer = quadBuffer;
    uniforms = {
      image: gl.getUniformLocation(program, 'u_image'),
      flow: gl.getUniformLocation(program, 'u_flow'),
      spriteRect: gl.getUniformLocation(program, 'u_spriteRect'),
      time: gl.getUniformLocation(program, 'u_time'),
      darkMode: gl.getUniformLocation(program, 'u_darkMode'),
      parallax: gl.getUniformLocation(program, 'u_parallax'),
    };
    return true;
  }

  async function ensureAssetsAndGl() {
    if (assetsReady && gl && imageTexture && flowTexture) {
      return true;
    }
    if (fallbackImgEl && !fallbackImgEl.getAttribute('src')) {
      fallbackImgEl.src = waguriImageUrl;
    }
    if (webglFailed) {
      return false;
    }
    if (!assetsPromise) {
      assetsPromise = Promise.all([loadImage(waguriImageUrl), loadImage(waguriFlowUrl)])
        .then(([characterImg, flowImg]) => {
          if (destroyed) {
            return false;
          }
          if (!gl && !initGlContext()) {
            return false;
          }
          imageTexture = createTexture(gl, characterImg, { premultiplyAlpha: false });
          flowTexture = createTexture(gl, flowImg, { premultiplyAlpha: false });
          assetsReady = true;
          return true;
        })
        .catch((error) => {
          console.warn('[Wallpaper] Không thể khởi tạo hình nền động, chuyển sang ảnh tĩnh:', error);
          webglFailed = true;
          return false;
        });
    }
    return assetsPromise;
  }

  function resizeCanvasIfNeeded() {
    if (!gl || !canvasEl || !layerEl) {
      return;
    }
    const width = layerEl.clientWidth || window.innerWidth;
    const height = layerEl.clientHeight || window.innerHeight;
    if (width <= 0 || height <= 0) {
      return;
    }
    const dpr = Math.min(MAX_PIXEL_RATIO, window.devicePixelRatio || 1);
    const scale = width * dpr > MAX_CANVAS_WIDTH ? MAX_CANVAS_WIDTH / width : dpr;
    const pixelW = Math.max(1, Math.round(width * scale));
    const pixelH = Math.max(1, Math.round(height * scale));
    if (pixelW !== lastWidth || pixelH !== lastHeight) {
      lastWidth = pixelW;
      lastHeight = pixelH;
      canvasEl.width = pixelW;
      canvasEl.height = pixelH;
      gl.viewport(0, 0, pixelW, pixelH);
    }
  }

  function drawFrame() {
    if (!gl || !program || !assetsReady || !imageTexture || !flowTexture) {
      return;
    }
    resizeCanvasIfNeeded();
    const width = layerEl.clientWidth || window.innerWidth;
    const height = layerEl.clientHeight || window.innerHeight;
    const rect = computeSpriteRect(width, height);

    const targetDark = getTheme?.() === 'dark' ? 1 : 0;
    currentDarkMix += (targetDark - currentDarkMix) * 0.16;
    if (Math.abs(targetDark - currentDarkMix) < 0.005) {
      currentDarkMix = targetDark;
    }

    currentParallaxX += (targetParallaxX - currentParallaxX) * 0.08;
    currentParallaxY += (targetParallaxY - currentParallaxY) * 0.08;

    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.useProgram(program);

    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, imageTexture);
    gl.uniform1i(uniforms.image, 0);

    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, flowTexture);
    gl.uniform1i(uniforms.flow, 1);

    gl.uniform4f(uniforms.spriteRect, rect[0], rect[1], rect[2], rect[3]);
    gl.uniform1f(uniforms.time, animTime);
    gl.uniform1f(uniforms.darkMode, currentDarkMix);
    gl.uniform2f(uniforms.parallax, currentParallaxX, currentParallaxY);

    gl.drawArrays(gl.TRIANGLES, 0, 6);
  }

  function shouldAnimate() {
    return (
      !destroyed &&
      mode === 'animated' &&
      !webglFailed &&
      !prefersReducedMotion() &&
      isScreenActive &&
      isAppVisible &&
      isStandby
    );
  }

  function stopLoop() {
    if (rafId !== null) {
      cancelAnimationFrame(rafId);
      rafId = null;
    }
    lastFrameTs = 0;
  }

  function tick(ts) {
    if (!shouldAnimate()) {
      rafId = null;
      return;
    }
    rafId = requestAnimationFrame(tick);

    if (lastFrameTs > 0) {
      const dt = Math.min(0.08, (ts - lastFrameTs) / 1000);
      animTime += dt;
    }
    lastFrameTs = ts;
    drawFrame();
  }

  function syncPresentation() {
    const useStaticFallback = mode === 'static' || webglFailed || prefersReducedMotion();

    screenEl.classList.add('is-wallpaper-enabled');
    layerEl.hidden = false;
    if (heroEl) {
      heroEl.hidden = false;
    }
    syncModeButton();
    applyStandbyVisuals();

    if (isScreenActive && isAppVisible && isStandby) {
      startClock();
    } else {
      stopClock();
    }

    if (useStaticFallback) {
      stopLoop();
      if (fallbackImgEl && !fallbackImgEl.getAttribute('src')) {
        fallbackImgEl.src = waguriImageUrl;
      }
      canvasEl.hidden = true;
      fallbackImgEl.hidden = false;
      return;
    }

    fallbackImgEl.hidden = true;
    canvasEl.hidden = false;

    void ensureAssetsAndGl().then((ready) => {
      if (destroyed) {
        return;
      }
      if (!ready) {
        canvasEl.hidden = true;
        fallbackImgEl.hidden = false;
        stopLoop();
        return;
      }
      currentDarkMix = getTheme?.() === 'dark' ? 1 : 0;
      drawFrame();
      if (shouldAnimate() && rafId === null) {
        lastFrameTs = 0;
        rafId = requestAnimationFrame(tick);
      } else if (!shouldAnimate()) {
        stopLoop();
      }
    });
  }

  function requestEnterWorkspace() {
    if (!isStandby || !isScreenActive) {
      return;
    }
    onEnterWorkspace?.();
  }

  function handleResize() {
    applyStandbyVisuals();
    if (assetsReady && gl && mode === 'animated') {
      drawFrame();
    }
  }

  function handlePointerMove(event) {
    if (!shouldAnimate() || event.pointerType !== 'mouse') {
      return;
    }
    const w = window.innerWidth || 1;
    const h = window.innerHeight || 1;
    targetParallaxX = (event.clientX / w - 0.5) * 0.012;
    targetParallaxY = (event.clientY / h - 0.5) * 0.009;
  }

  // Cho phép vuốt dọc (lên hoặc xuống) trên Màn hình chờ để mở thẳng vào Thư viện mà không bị trôi quá đà
  function handleStandbyPointerDown(event) {
    if (!isStandby || !isScreenActive) {
      return;
    }
    if (event.target instanceof Element && event.target.closest('button, input, label, a')) {
      standbyPointer = null;
      return;
    }
    if (event.button !== undefined && event.button !== 0) {
      standbyPointer = null;
      return;
    }
    standbyPointer = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      triggered: false,
    };
  }

  function handleStandbyPointerMove(event) {
    if (!standbyPointer || standbyPointer.pointerId !== event.pointerId || standbyPointer.triggered) {
      return;
    }
    const dx = event.clientX - standbyPointer.startX;
    const dy = event.clientY - standbyPointer.startY;
    if (Math.abs(dy) >= STANDBY_SWIPE_THRESHOLD_PX && Math.abs(dy) > Math.abs(dx) * 1.25) {
      standbyPointer.triggered = true;
      requestEnterWorkspace();
    }
  }

  function handleStandbyPointerUp(event) {
    if (standbyPointer && standbyPointer.pointerId === event.pointerId) {
      standbyPointer = null;
    }
  }

  function normalizeWheelDeltaY(event) {
    if (event.deltaMode === 1) {
      return event.deltaY * 24;
    }
    if (event.deltaMode === 2) {
      return event.deltaY * (window.innerHeight || 600);
    }
    return event.deltaY;
  }

  function handleStandbyWheel(event) {
    if (!isStandby || !isScreenActive || event.ctrlKey) {
      return;
    }
    // Chặn quán tính cuộn của trackpad MacBook ngay sau khi vừa quay về Màn hình chờ
    if (performance.now() - standbyEnteredAt < STANDBY_WHEEL_COOLDOWN_MS) {
      event.preventDefault();
      wheelAccumY = 0;
      return;
    }
    if (Math.abs(event.deltaY) <= Math.abs(event.deltaX)) {
      return;
    }
    event.preventDefault();
    wheelAccumY += Math.abs(normalizeWheelDeltaY(event));
    if (wheelResetTimerId !== null) {
      clearTimeout(wheelResetTimerId);
    }
    wheelResetTimerId = setTimeout(() => {
      wheelAccumY = 0;
      wheelResetTimerId = null;
    }, 220);

    if (wheelAccumY >= STANDBY_WHEEL_THRESHOLD_PX) {
      wheelAccumY = 0;
      if (wheelResetTimerId !== null) {
        clearTimeout(wheelResetTimerId);
        wheelResetTimerId = null;
      }
      requestEnterWorkspace();
    }
  }

  function handleContextLost(event) {
    event.preventDefault();
    stopLoop();
    assetsReady = false;
    assetsPromise = null;
    gl = null;
  }

  function handleContextRestored() {
    if (!destroyed && mode === 'animated') {
      syncPresentation();
    }
  }

  function handleModeToggle() {
    const next = getNextMode(mode);
    mode = next;
    saveWallpaperMode(next);
    syncPresentation();
  }

  function handleReducedMotionChange() {
    syncPresentation();
  }

  heroEl?.addEventListener('pointerdown', handleStandbyPointerDown);
  heroEl?.addEventListener('pointermove', handleStandbyPointerMove);
  heroEl?.addEventListener('pointerup', handleStandbyPointerUp);
  heroEl?.addEventListener('pointercancel', handleStandbyPointerUp);
  heroEl?.addEventListener('wheel', handleStandbyWheel, { passive: false });
  window.addEventListener('resize', handleResize);
  window.addEventListener('pointermove', handlePointerMove, { passive: true });
  canvasEl?.addEventListener('webglcontextlost', handleContextLost);
  canvasEl?.addEventListener('webglcontextrestored', handleContextRestored);
  modeToggleBtn?.addEventListener('click', handleModeToggle);
  if (reducedMotionQuery?.addEventListener) {
    reducedMotionQuery.addEventListener('change', handleReducedMotionChange);
  }

  syncPresentation();

  return {
    setStandby(standby) {
      const nextStandby = Boolean(standby);
      if (isStandby === nextStandby) {
        applyStandbyVisuals();
        return;
      }
      isStandby = nextStandby;
      wheelAccumY = 0;
      standbyPointer = null;
      if (nextStandby) {
        standbyEnteredAt = performance.now();
      }
      syncPresentation();
    },
    isStandby: () => isStandby,
    setScreenActive(active) {
      isScreenActive = Boolean(active);
      if (!isScreenActive) {
        stopLoop();
        stopClock();
      } else {
        syncPresentation();
      }
    },
    setAppVisible(visible) {
      isAppVisible = Boolean(visible);
      if (!isAppVisible) {
        stopLoop();
        stopClock();
      } else if (isScreenActive) {
        syncPresentation();
      }
    },
    onThemeChanged() {
      if (mode === 'animated' && assetsReady && gl && !shouldAnimate()) {
        currentDarkMix = getTheme?.() === 'dark' ? 1 : 0;
        drawFrame();
      }
    },
    getMode: () => mode,
    destroy() {
      destroyed = true;
      stopLoop();
      stopClock();
      if (wheelResetTimerId !== null) {
        clearTimeout(wheelResetTimerId);
        wheelResetTimerId = null;
      }
      heroEl?.removeEventListener('pointerdown', handleStandbyPointerDown);
      heroEl?.removeEventListener('pointermove', handleStandbyPointerMove);
      heroEl?.removeEventListener('pointerup', handleStandbyPointerUp);
      heroEl?.removeEventListener('pointercancel', handleStandbyPointerUp);
      heroEl?.removeEventListener('wheel', handleStandbyWheel);
      window.removeEventListener('resize', handleResize);
      window.removeEventListener('pointermove', handlePointerMove);
      canvasEl?.removeEventListener('webglcontextlost', handleContextLost);
      canvasEl?.removeEventListener('webglcontextrestored', handleContextRestored);
      modeToggleBtn?.removeEventListener('click', handleModeToggle);
      if (reducedMotionQuery?.removeEventListener) {
        reducedMotionQuery.removeEventListener('change', handleReducedMotionChange);
      }
      releaseGlResources();
    },
  };
}
