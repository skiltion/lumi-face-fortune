import { createFortune } from './fortune_example.mjs';

const MEDIAPIPE_VERSION = '0.10.14';
const VISION_CDN = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/+esm`;
const WASM_CDN = `https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@${MEDIAPIPE_VERSION}/wasm`;
const FACE_MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/face_landmarker/face_landmarker/float16/1/face_landmarker.task';

const $ = (id) => document.getElementById(id);
const screens = ['home-screen', 'camera-screen', 'analysis-screen', 'result-screen'].map($);
const video = $('webcam');
const canvas = $('landmark-canvas');
const ctx = canvas.getContext('2d');
const cameraFrame = $('camera-frame');
const cameraHint = $('camera-hint');
const cameraStatusText = $('camera-status-text');
const statusDot = $('status-dot');
const landmarkCount = $('landmark-count');
const cameraOnButton = $('camera-on-button');
const analyzeButton = $('analyze-button');
const toast = $('toast');

let fortuneData = null;
let faceLandmarker = null;
let faceLandmarkerClass = null;
let faceLandmarkerPromise = null;
let cameraStream = null;
let animationFrameId = null;
let lastVideoTime = -1;
let hasDetectedFace = false;
let latestFortune = null;
let soundEnabled = false;
let audioContext = null;
let toastTimer = null;
let analysisTimerId = null;
let isAnalyzing = false;

function showScreen(screenId) {
  screens.forEach((screen) => screen.classList.toggle('active', screen.id === screenId));
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function showToast(message) {
  toast.textContent = message;
  toast.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => toast.classList.remove('show'), 2800);
}

function setCameraStatus(label, live = false) {
  cameraStatusText.textContent = label;
  statusDot.classList.toggle('live', live);
}

function setHasDetectedFace(value) {
  hasDetectedFace = value;
  analyzeButton.disabled = !value;
  cameraOnButton.hidden = Boolean(cameraStream);
  analyzeButton.hidden = !value;
  if (value) {
    cameraFrame.classList.add('tracking');
    cameraHint.textContent = '얼굴을 찾았어요! 준비가 끝났다면 오늘의 운세를 열어 보세요. ✦';
    setCameraStatus('FACE TRACKED', true);
  } else {
    cameraFrame.classList.remove('tracking');
    setCameraStatus(cameraStream ? 'SEARCHING FACE' : 'CAMERA STANDBY', Boolean(cameraStream));
  }
}

function makeStars() {
  const field = $('starfield');
  const fragment = document.createDocumentFragment();
  for (let i = 0; i < 62; i += 1) {
    const star = document.createElement('i');
    star.className = 'star';
    star.style.left = `${(Math.random() * 100).toFixed(2)}%`;
    star.style.top = `${(Math.random() * 100).toFixed(2)}%`;
    star.style.animationDelay = `${(Math.random() * 4).toFixed(2)}s`;
    star.style.animationDuration = `${(2 + Math.random() * 3).toFixed(2)}s`;
    const size = 1 + Math.random() * 2;
    star.style.width = `${size}px`;
    star.style.height = `${size}px`;
    fragment.appendChild(star);
  }
  field.appendChild(fragment);
}

async function loadFortuneData() {
  const response = await fetch('./fortune_dataset.json', { cache: 'no-store' });
  if (!response.ok) throw new Error(`운세 데이터 로딩 실패 (${response.status})`);
  const data = await response.json();
  const required = ['categories', 'fortunes', 'lucky_colors', 'lucky_numbers', 'lucky_items', 'characters'];
  if (required.some((key) => !Array.isArray(data[key]) || data[key].length === 0)) {
    throw new Error('운세 데이터 형식이 올바르지 않습니다.');
  }
  return data;
}

async function loadFaceLandmarker() {
  if (faceLandmarker) return faceLandmarker;
  if (faceLandmarkerPromise) return faceLandmarkerPromise;

  faceLandmarkerPromise = (async () => {
    const visionModule = await import(VISION_CDN);
    const { FaceLandmarker, FilesetResolver } = visionModule;
    faceLandmarkerClass = FaceLandmarker;
    const fileset = await FilesetResolver.forVisionTasks(WASM_CDN);
    let lastError;

    // GPU is attempted first; unsupported devices fall back to CPU.
    for (const delegate of ['GPU', 'CPU']) {
      try {
        faceLandmarker = await FaceLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: FACE_MODEL_URL, delegate },
          runningMode: 'VIDEO',
          numFaces: 1,
          minFaceDetectionConfidence: 0.5,
          minFacePresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
          outputFaceBlendshapes: false,
          outputFacialTransformationMatrixes: false
        });
        return faceLandmarker;
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error('얼굴 인식 모델을 불러오지 못했습니다.');
  })();

  try {
    return await faceLandmarkerPromise;
  } catch (error) {
    faceLandmarkerPromise = null;
    throw error;
  }
}

function drawFaceLandmarks(landmarks, landmarkerClass) {
  const rect = canvas.getBoundingClientRect();
  const width = rect.width;
  const height = rect.height;
  if (!width || !height || !video.videoWidth || !video.videoHeight) return;

  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const pixelWidth = Math.round(width * dpr);
  const pixelHeight = Math.round(height * dpr);
  if (canvas.width !== pixelWidth || canvas.height !== pixelHeight) {
    canvas.width = pixelWidth;
    canvas.height = pixelHeight;
  }

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, width, height);

  // Match object-fit: cover so the landmark overlay follows the visible camera crop.
  const scale = Math.max(width / video.videoWidth, height / video.videoHeight);
  const renderedWidth = video.videoWidth * scale;
  const renderedHeight = video.videoHeight * scale;
  const offsetX = (width - renderedWidth) / 2;
  const offsetY = (height - renderedHeight) / 2;
  const point = (landmark) => ({
    x: landmark.x * renderedWidth + offsetX,
    y: landmark.y * renderedHeight + offsetY
  });

  const connections = landmarkerClass.FACE_LANDMARKS_CONTOURS || [];
  ctx.lineWidth = 1.05;
  ctx.strokeStyle = 'rgba(222, 203, 255, 0.72)';
  ctx.shadowColor = 'rgba(192, 160, 255, 0.9)';
  ctx.shadowBlur = 5;
  ctx.beginPath();
  for (const edge of connections) {
    const start = landmarks[edge.start];
    const end = landmarks[edge.end];
    if (!start || !end) continue;
    const a = point(start);
    const b = point(end);
    ctx.moveTo(a.x, a.y);
    ctx.lineTo(b.x, b.y);
  }
  ctx.stroke();
  ctx.shadowBlur = 0;

  // Render a sparkling dot at each detected landmark.
  for (let i = 0; i < landmarks.length; i += 1) {
    const p = point(landmarks[i]);
    const major = i % 12 === 0;
    ctx.beginPath();
    ctx.arc(p.x, p.y, major ? 1.7 : 1.05, 0, Math.PI * 2);
    ctx.fillStyle = major ? 'rgba(255, 239, 190, 0.98)' : 'rgba(242, 224, 255, 0.82)';
    ctx.shadowColor = major ? '#ffe7a6' : '#c6aaff';
    ctx.shadowBlur = major ? 9 : 5;
    ctx.fill();
  }
  ctx.shadowBlur = 0;
}

function clearLandmarkCanvas() {
  const rect = canvas.getBoundingClientRect();
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  canvas.width = Math.max(1, Math.round(rect.width * dpr));
  canvas.height = Math.max(1, Math.round(rect.height * dpr));
  ctx.clearRect(0, 0, canvas.width, canvas.height);
}

function detectFrame() {
  if (!faceLandmarker || video.readyState < HTMLMediaElement.HAVE_CURRENT_DATA) {
    animationFrameId = requestAnimationFrame(detectFrame);
    return;
  }

  if (video.currentTime !== lastVideoTime) {
    lastVideoTime = video.currentTime;
    try {
      const results = faceLandmarker.detectForVideo(video, performance.now());
      const faces = results.faceLandmarks || [];
      if (faces.length > 0) {
        const points = faces[0];
        drawFaceLandmarks(points, faceLandmarkerClass);
        landmarkCount.textContent = `✦ ${points.length} POINTS`;
        $('camera-placeholder').classList.add('hidden');
        setHasDetectedFace(true);
      } else {
        clearLandmarkCanvas();
        landmarkCount.textContent = '✦ 0 POINTS';
        $('camera-placeholder').classList.add('hidden');
        if (hasDetectedFace) setHasDetectedFace(false);
        cameraHint.textContent = '아직 얼굴이 보이지 않아요. 화면 중앙을 바라봐 주세요.';
      }
    } catch (error) {
      console.warn('Face landmark frame skipped:', error);
    }
  }
  animationFrameId = requestAnimationFrame(detectFrame);
}

async function startCamera() {
  if (!navigator.mediaDevices?.getUserMedia) {
    cameraHint.textContent = '이 브라우저에서는 카메라를 사용할 수 없어요. HTTPS 주소 또는 최신 브라우저에서 다시 시도해 주세요.';
    showToast('카메라를 지원하는 브라우저와 HTTPS 연결이 필요해요.');
    return;
  }

  cameraOnButton.disabled = true;
  cameraOnButton.innerHTML = '<span>◌</span> 카메라 연결 중...';
  cameraHint.textContent = '카메라 권한을 허용해 주세요. 얼굴 인식 모델도 함께 준비하고 있어요.';
  setCameraStatus('CONNECTING', false);

  try {
    cameraStream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        facingMode: 'user',
        width: { ideal: 1280 },
        height: { ideal: 960 }
      }
    });
    video.srcObject = cameraStream;
    await new Promise((resolve, reject) => {
      if (video.readyState >= HTMLMediaElement.HAVE_METADATA) return resolve();
      video.addEventListener('loadedmetadata', resolve, { once: true });
      video.addEventListener('error', reject, { once: true });
    });
    await video.play();
    cameraFrame.classList.add('active-camera');
    $('camera-placeholder').classList.add('hidden');
    cameraHint.textContent = '얼굴 인식 모델을 불러오고 있어요. 잠시만 기다려 주세요.';
    setCameraStatus('LOADING MODEL', false);

    await loadFaceLandmarker();

    lastVideoTime = -1;
    setHasDetectedFace(false);
    setCameraStatus('SEARCHING FACE', true);
    cameraHint.textContent = '카메라를 정면으로 바라봐 주세요. 반짝이는 특징점이 얼굴을 따라가요.';
    if (animationFrameId) cancelAnimationFrame(animationFrameId);
    animationFrameId = requestAnimationFrame(detectFrame);
    cameraOnButton.hidden = true;
    analyzeButton.hidden = false;
  } catch (error) {
    console.error('Camera start failed:', error);
    stopCamera();
    cameraFrame.classList.remove('active-camera', 'tracking');
    $('camera-placeholder').classList.remove('hidden');
    cameraOnButton.hidden = false;
    analyzeButton.hidden = true;
    cameraOnButton.disabled = false;
    cameraOnButton.innerHTML = '<span>◎</span> 다시 연결하기';
    setCameraStatus('CAMERA STANDBY', false);

    if (error?.name === 'NotAllowedError' || error?.name === 'PermissionDeniedError') {
      cameraHint.textContent = '카메라 권한이 거부되었어요. 브라우저 주소창의 권한 설정에서 카메라를 허용해 주세요.';
    } else if (error?.name === 'NotFoundError' || error?.name === 'DevicesNotFoundError') {
      cameraHint.textContent = '사용할 수 있는 카메라를 찾지 못했어요. 카메라 연결을 확인해 주세요.';
    } else if (error?.name === 'NotReadableError') {
      cameraHint.textContent = '카메라가 다른 앱에서 사용 중일 수 있어요. 다른 앱을 닫고 다시 시도해 주세요.';
    } else if (!window.isSecureContext) {
      cameraHint.textContent = '카메라는 HTTPS 또는 localhost 환경에서만 사용할 수 있어요.';
    } else {
      cameraHint.textContent = '카메라 또는 얼굴 인식 모델을 준비하지 못했어요. 인터넷 연결을 확인하고 다시 시도해 주세요.';
    }
    showToast('카메라를 시작하지 못했어요. 안내 문구를 확인해 주세요.');
  } finally {
    cameraOnButton.disabled = false;
  }
}

function stopCamera() {
  if (animationFrameId) cancelAnimationFrame(animationFrameId);
  animationFrameId = null;
  if (cameraStream) {
    cameraStream.getTracks().forEach((track) => track.stop());
    cameraStream = null;
  }
  video.pause();
  video.srcObject = null;
  cameraFrame.classList.remove('active-camera', 'tracking');
  clearLandmarkCanvas();
  setHasDetectedFace(false);
  cameraOnButton.hidden = false;
  analyzeButton.hidden = true;
  analyzeButton.disabled = true;
  cameraOnButton.innerHTML = '<span>◎</span> 카메라 켜기';
  cameraOnButton.disabled = false;
  landmarkCount.textContent = '✦ 0 POINTS';
}

function playSparkle() {
  if (!soundEnabled) return;
  try {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;
    audioContext ||= new AudioContextClass();
    if (audioContext.state === 'suspended') audioContext.resume();
    const now = audioContext.currentTime;
    [660, 880, 1174].forEach((frequency, index) => {
      const oscillator = audioContext.createOscillator();
      const gain = audioContext.createGain();
      oscillator.type = 'sine';
      oscillator.frequency.setValueAtTime(frequency, now + index * 0.09);
      gain.gain.setValueAtTime(0, now + index * 0.09);
      gain.gain.linearRampToValueAtTime(0.045, now + index * 0.09 + 0.025);
      gain.gain.exponentialRampToValueAtTime(0.001, now + index * 0.09 + 0.42);
      oscillator.connect(gain);
      gain.connect(audioContext.destination);
      oscillator.start(now + index * 0.09);
      oscillator.stop(now + index * 0.09 + 0.45);
    });
  } catch (error) {
    console.warn('Audio unavailable:', error);
  }
}

const analysisMessages = [
  ['별빛 거울을 깨우는 중...', '오늘의 작은 반짝임을 모으고 있어요.'],
  ['행운의 별자리를 찾는 중...', '다섯 가지 운세의 별을 정렬하고 있어요.'],
  ['오늘의 메시지를 준비하는 중...', '당신을 위한 랜덤 행운을 고르고 있어요.'],
  ['마지막 별빛을 담는 중...', '곧 오늘의 운세가 도착합니다!']
];

function runAnalysis() {
  if (!hasDetectedFace || !fortuneData || isAnalyzing) return;
  isAnalyzing = true;
  if (analysisTimerId !== null) {
    window.clearInterval(analysisTimerId);
    analysisTimerId = null;
  }

  stopCamera(); // The camera is no longer needed once local face tracking is complete.
  progressReset();
  showScreen('analysis-screen');
  playSparkle();

  // Use a timer and the same clock source for start/end measurements. This avoids
  // negative first-frame percentages caused by comparing rAF timestamps with
  // performance.now() sampled inside a click handler on some browsers.
  const startedAt = Date.now();
  const duration = 4300;
  const progressFill = $('progress-fill');
  const progressNumber = $('progress-number');
  const progressLabel = $('progress-label');
  const message = $('analysis-message');

  const updateProgress = () => {
    const elapsed = Math.max(0, Date.now() - startedAt);
    const progress = Math.max(0, Math.min(100, (elapsed / duration) * 100));
    progressFill.style.width = `${progress}%`;
    progressNumber.textContent = `${Math.floor(progress)}%`;
    const messageIndex = Math.min(analysisMessages.length - 1, Math.floor(progress / 25));
    message.textContent = analysisMessages[messageIndex][1];
    progressLabel.textContent = analysisMessages[messageIndex][0];

    if (progress >= 100) {
      window.clearInterval(analysisTimerId);
      analysisTimerId = null;
      try {
        // Face landmarks are intentionally not passed to this generator.
        latestFortune = createFortune(fortuneData);
        renderFortune(latestFortune);
        isAnalyzing = false;
        showScreen('result-screen');
        playSparkle();
      } catch (error) {
        console.error('Fortune generation failed:', error);
        isAnalyzing = false;
        message.textContent = '운세를 준비하지 못했어요. 다시 시도해 주세요.';
        progressLabel.textContent = '운세 생성 오류';
        showToast('운세 생성 중 문제가 발생했어요. 다시 체험해 주세요.');
      }
    }
  };

  updateProgress();
  analysisTimerId = window.setInterval(updateProgress, 50);
}

const categoryIcons = {
  study: '📚',
  money: '🪙',
  friendship: '🫶',
  romance: '💗',
  luck: '🍀'
};

function renderFortune(fortune) {
  const grid = $('fortune-grid');
  grid.replaceChildren();
  const categoryIdByName = new Map(fortuneData.categories.map((item) => [item.name, item.id]));

  fortune.results.forEach((result, index) => {
    const categoryId = categoryIdByName.get(result.category);
    const card = document.createElement('article');
    card.className = 'fortune-card';
    card.style.animationDelay = `${index * 85}ms`;

    const icon = document.createElement('div');
    icon.className = 'fortune-icon';
    icon.textContent = categoryIcons[categoryId] || '✦';
    const name = document.createElement('span');
    name.className = 'fortune-name';
    name.textContent = result.category;
    const scoreRow = document.createElement('div');
    scoreRow.className = 'score-row';
    const score = document.createElement('b');
    score.className = 'score-number';
    score.textContent = result.score;
    const unit = document.createElement('span');
    unit.className = 'score-unit';
    unit.textContent = 'POINTS';
    scoreRow.append(score, unit);
    const band = document.createElement('span');
    band.className = 'score-band';
    band.textContent = result.band;
    const meter = document.createElement('div');
    meter.className = 'score-meter';
    const meterFill = document.createElement('span');
    meter.appendChild(meterFill);
    const text = document.createElement('p');
    text.className = 'fortune-message';
    text.textContent = result.message;
    card.append(icon, name, scoreRow, band, meter, text);
    grid.appendChild(card);
    requestAnimationFrame(() => { meterFill.style.width = `${result.score}%`; });
  });

  const luckyGrid = $('lucky-grid');
  luckyGrid.replaceChildren();
  const luckyItems = [
    { label: 'LUCKY COLOR', value: fortune.color.name, icon: 'color', hex: fortune.color.hex },
    { label: 'LUCKY NUMBER', value: String(fortune.number), icon: '🔢' },
    { label: 'LUCKY ITEM', value: fortune.item, icon: '🎁' },
    { label: 'TODAY CHARACTER', value: fortune.character, icon: '🪄' }
  ];
  luckyItems.forEach((item) => {
    const element = document.createElement('div');
    element.className = 'lucky-item';
    const symbol = document.createElement('span');
    symbol.className = 'lucky-symbol';
    if (item.icon === 'color') {
      const chip = document.createElement('i');
      chip.className = 'color-chip';
      chip.style.background = item.hex;
      chip.style.color = item.hex;
      symbol.appendChild(chip);
    } else {
      symbol.textContent = item.icon;
    }
    const copy = document.createElement('div');
    const label = document.createElement('small');
    label.textContent = item.label;
    const value = document.createElement('b');
    value.textContent = item.value;
    copy.append(label, value);
    element.append(symbol, copy);
    luckyGrid.appendChild(element);
  });

  $('result-notice').textContent = fortune.notice;
  $('result-date').textContent = new Intl.DateTimeFormat('ko-KR', {
    year: 'numeric', month: 'long', day: 'numeric', weekday: 'long'
  }).format(new Date());
}

function wrapText(context, text, x, y, maxWidth, lineHeight, maxLines = 2) {
  const words = Array.from(text);
  let line = '';
  let lineCount = 0;
  for (const char of words) {
    const next = line + char;
    if (context.measureText(next).width > maxWidth && line) {
      context.fillText(line, x, y + lineCount * lineHeight);
      line = char;
      lineCount += 1;
      if (lineCount >= maxLines) break;
    } else {
      line = next;
    }
  }
  if (line && lineCount < maxLines) context.fillText(line, x, y + lineCount * lineHeight);
}

function saveResultCard() {
  if (!latestFortune) return;
  const width = 1080;
  const height = 1400;
  const output = document.createElement('canvas');
  output.width = width;
  output.height = height;
  const c = output.getContext('2d');
  const bg = c.createLinearGradient(0, 0, width, height);
  bg.addColorStop(0, '#17112d');
  bg.addColorStop(0.56, '#29204a');
  bg.addColorStop(1, '#100d22');
  c.fillStyle = bg;
  c.fillRect(0, 0, width, height);

  // Decorative stars only; the downloaded card never contains the user's face or camera frame.
  for (let i = 0; i < 120; i += 1) {
    const x = Math.random() * width;
    const y = Math.random() * height;
    const radius = Math.random() * 2.4 + 0.5;
    c.beginPath();
    c.arc(x, y, radius, 0, Math.PI * 2);
    c.fillStyle = i % 4 === 0 ? 'rgba(255,232,177,.85)' : 'rgba(218,201,255,.65)';
    c.shadowColor = c.fillStyle;
    c.shadowBlur = 12;
    c.fill();
  }
  c.shadowBlur = 0;
  c.strokeStyle = 'rgba(255,226,172,.5)';
  c.lineWidth = 2;
  c.strokeRect(38, 38, width - 76, height - 76);
  c.strokeStyle = 'rgba(217,198,255,.2)';
  c.strokeRect(52, 52, width - 104, height - 104);

  c.textAlign = 'center';
  c.fillStyle = '#ffe8b0';
  c.font = '700 26px Manrope, sans-serif';
  c.fillText('✦  L U M I  ✦', width / 2, 112);
  c.fillStyle = '#f8efff';
  c.font = '700 59px sans-serif';
  c.fillText('오늘 당신에게 도착한', width / 2, 210);
  const titleGradient = c.createLinearGradient(260, 0, 820, 0);
  titleGradient.addColorStop(0, '#fff0b9');
  titleGradient.addColorStop(0.55, '#d7bdff');
  titleGradient.addColorStop(1, '#ffc8e9');
  c.fillStyle = titleGradient;
  c.font = '800 74px sans-serif';
  c.fillText('별빛 메시지', width / 2, 302);
  c.fillStyle = '#afa2c9';
  c.font = '24px sans-serif';
  c.fillText($('result-date').textContent, width / 2, 354);

  const startY = 415;
  const colWidth = 470;
  latestFortune.results.forEach((result, index) => {
    const col = index % 2;
    const row = Math.floor(index / 2);
    const x = 70 + col * 490;
    const y = startY + row * 178;
    c.fillStyle = 'rgba(255,255,255,.055)';
    c.strokeStyle = 'rgba(220,199,255,.23)';
    c.lineWidth = 1.5;
    roundedRect(c, x, y, colWidth, 148, 18);
    c.fill();
    c.stroke();
    c.textAlign = 'left';
    c.fillStyle = '#d9c8ff';
    c.font = '24px sans-serif';
    c.fillText(`${categoryIcons[fortuneData.categories.find((item) => item.name === result.category)?.id] || '✦'}  ${result.category}`, x + 24, y + 38);
    c.fillStyle = '#ffe8af';
    c.font = '800 52px Manrope, sans-serif';
    c.fillText(String(result.score), x + 24, y + 96);
    c.fillStyle = '#b6a8d1';
    c.font = '18px sans-serif';
    c.fillText(`${result.band} · ${result.message}`, x + 128, y + 83, 320);
  });

  const luckyY = 980;
  c.textAlign = 'center';
  c.fillStyle = '#ffe5a5';
  c.font = '700 29px sans-serif';
  c.fillText('✧  오늘의 행운 수집품  ✧', width / 2, luckyY);
  const lucks = [
    `행운의 색  ·  ${latestFortune.color.name}`,
    `행운의 숫자  ·  ${latestFortune.number}`,
    `행운의 아이템  ·  ${latestFortune.item}`,
    `오늘의 캐릭터  ·  ${latestFortune.character}`
  ];
  c.fillStyle = '#e8def7';
  c.font = '26px sans-serif';
  lucks.forEach((line, index) => c.fillText(line, width / 2, luckyY + 63 + index * 49));
  c.fillStyle = '#9f92b8';
  c.font = '19px sans-serif';
  c.fillText('얼굴 특징과 무관하게 무작위로 생성한 오락용 운세입니다.', width / 2, 1287);
  c.fillText('LUMI · A LITTLE MAGIC FOR YOUR DAY', width / 2, 1325);

  const link = document.createElement('a');
  link.download = `LUMI_오늘의_운세_${new Date().toISOString().slice(0, 10)}.png`;
  link.href = output.toDataURL('image/png');
  link.click();
  showToast('얼굴 사진 없이 운세 카드만 저장했어요. ✦');
}

function roundedRect(context, x, y, width, height, radius) {
  context.beginPath();
  context.moveTo(x + radius, y);
  context.arcTo(x + width, y, x + width, y + height, radius);
  context.arcTo(x + width, y + height, x, y + height, radius);
  context.arcTo(x, y + height, x, y, radius);
  context.arcTo(x, y, x + width, y, radius);
  context.closePath();
}

function resetExperience() {
  if (analysisTimerId !== null) {
    window.clearInterval(analysisTimerId);
    analysisTimerId = null;
  }
  isAnalyzing = false;
  latestFortune = null;
  progressReset();
  showScreen('camera-screen');
  cameraFrame.classList.remove('active-camera', 'tracking');
  $('camera-placeholder').classList.remove('hidden');
  cameraHint.textContent = '카메라를 켜면 얼굴 인식이 시작돼요.';
  setCameraStatus('CAMERA STANDBY', false);
  setHasDetectedFace(false);
  cameraOnButton.hidden = false;
  analyzeButton.hidden = true;
  cameraOnButton.disabled = false;
  cameraOnButton.innerHTML = '<span>◎</span> 카메라 켜기';
  startCamera();
}

function progressReset() {
  $('progress-fill').style.width = '0%';
  $('progress-number').textContent = '0%';
  $('progress-label').textContent = '별빛 수집 중';
  $('analysis-message').textContent = '작은 반짝임을 하나씩 모으고 있어요...';
}

$('begin-button').addEventListener('click', () => {
  showScreen('camera-screen');
  startCamera();
});
$('camera-on-button').addEventListener('click', startCamera);
$('analyze-button').addEventListener('click', runAnalysis);
$('back-home-button').addEventListener('click', () => {
  stopCamera();
  showScreen('home-screen');
});
$('retry-button').addEventListener('click', resetExperience);
$('save-card-button').addEventListener('click', saveResultCard);
$('sound-toggle').addEventListener('click', () => {
  soundEnabled = !soundEnabled;
  $('sound-toggle').setAttribute('aria-pressed', String(soundEnabled));
  $('sound-toggle').querySelector('.sound-label').textContent = soundEnabled ? 'SOUND ON' : 'SOUND OFF';
  if (soundEnabled) playSparkle();
});

window.addEventListener('pagehide', () => {
  stopCamera();
  if (analysisTimerId !== null) window.clearInterval(analysisTimerId);
  analysisTimerId = null;
  isAnalyzing = false;
});
window.addEventListener('resize', () => {
  if (cameraStream && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) clearLandmarkCanvas();
});

makeStars();
loadFortuneData()
  .then((data) => { fortuneData = data; })
  .catch((error) => {
    console.error(error);
    $('begin-button').disabled = true;
    $('begin-button').textContent = '운세 데이터를 불러오지 못했어요';
    showToast('운세 데이터를 불러오지 못했어요. 새로고침해 주세요.');
  });
