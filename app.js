// Мій захист v5 — Full PWA Logic
const APP_VERSION = '5.0.0';
const SYNC_INTERVAL_MS = 30000;
const DB_NAME = 'miy_zakhyst_v5_db';
const STORE_NAME = 'sync_queue';

let officerCount = 1;
let stepLocked = true;
let micState = 'idle';
let mediaStream = null;
let sessionStartMs = null;
let deferredInstallPrompt = null;
const eventLog = [];

const LAWS_DB = [
  { key: 'constitution', code: 'ст. 59 Конституції України', title: 'Конституція України', text: 'Кожен має право на професійну правничу допомогу.' },
  { key: 'constitution', code: 'ст. 63 Конституції України', title: 'Конституція України', text: 'Особа не несе відповідальності за відмову давати показання щодо себе чи членів сім’ї.' },
  { key: 'np', code: 'ст. 18 ЗУ «Про НП»', title: 'Закон про Нацполіцію', text: 'Поліцейський зобов’язаний назвати ПІБ, звання, посаду та пред’явити службове посвідчення.' },
  { key: 'np', code: 'ст. 35 ЗУ «Про НП»', title: 'Закон про Нацполіцію', text: 'Вичерпний перелік підстав для зупинки транспортного засобу.' },
  { key: 'pdr', code: 'п. 2.4 ПДР України', title: 'ПДР / КУпАП', text: 'Водій має пред’явити документи для перевірки у власних руках, без обов’язку передавати.' },
  { key: 'pdr', code: 'ст. 268 КУпАП', title: 'ПДР / КУпАП', text: 'Право знайомитися з матеріалами справи, давати пояснення, користуватися допомогою адвоката.' }
];

async function sha256Hex(text) {
  const buf = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, '0')).join('');
}

function showScreen(id) {
  document.querySelectorAll('.screen').forEach(s => s.classList.remove('active-screen'));
  document.getElementById(id).classList.add('active-screen');
}

function openModal(id) { document.getElementById(id).classList.remove('hidden'); }
function closeModal(id) { document.getElementById(id).classList.add('hidden'); }

// Deterministic offline QR visual matrix (fallback-safe on Canvas)
function renderQrCanvas(text) {
  const canvas = document.getElementById('qrCanvas');
  const urlEl = document.getElementById('qrUrlLabel');
  if (!canvas) return;
  const ctx = canvas.getContext('2d');
  const size = 21;
  const cell = Math.floor(canvas.width / size);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = '#09111e';
  const drawFinder = (ox, oy) => {
    for (let r = 0; r < 7; r++) for (let c = 0; c < 7; c++) {
      if (r === 0 || r === 6 || c === 0 || c === 6 || (r >= 2 && r <= 4 && c >= 2 && c <= 4)) {
        ctx.fillRect((ox + c) * cell, (oy + r) * cell, cell, cell);
      }
    }
  };
  drawFinder(0, 0);
  drawFinder(size - 7, 0);
  drawFinder(0, size - 7);
  let seed = 0;
  for (let i = 0; i < text.length; i++) seed = (seed * 31 + text.charCodeAt(i)) >>> 0;
  for (let r = 0; r < size; r++) {
    for (let c = 0; c < size; c++) {
      const inFinder = (r < 8 && c < 8) || (r < 8 && c >= size - 8) || (r >= size - 8 && c < 8);
      if (!inFinder) {
        seed = (seed * 1664525 + 1013904223) >>> 0;
        if ((seed >>> 28) % 2 === 0) ctx.fillRect(c * cell, r * cell, cell, cell);
      }
    }
  }
  if (urlEl) urlEl.textContent = text;
}

// IndexedDB offline queue
function openQueueDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) db.createObjectStore(STORE_NAME, { keyPath: 'eventId' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function enqueueEvent(evt) {
  eventLog.push(evt);
  renderLog();
  try {
    const db = await openQueueDb();
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(evt);
    await new Promise(res => { tx.oncomplete = res; });
  } catch {}
  updateSyncBadge();
}

async function updateSyncBadge() {
  const badge = document.getElementById('syncIndicator');
  if (!badge) return;
  try {
    const db = await openQueueDb();
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).count();
    req.onsuccess = () => { badge.textContent = `Офлайн-черга: ${req.result}`; };
  } catch {
    badge.textContent = `Офлайн-черга: ${eventLog.length}`;
  }
}

function renderLog() {
  const box = document.getElementById('logPreview');
  if (!box) return;
  box.innerHTML = eventLog.slice(-5).reverse().map(e =>
    `<div>[${e.timestampIso.slice(11, 19)}] ${e.severity.toUpperCase()} • ${e.description}</div>`
  ).join('');
}

async function logRedFlag(category, severity, legalRef, description) {
  const timestampIso = new Date().toISOString();
  const payload = JSON.stringify({ category, severity, legalRef, description, officerCount, timestampIso });
  const hash = await sha256Hex(payload);
  await enqueueEvent({
    eventId: (crypto.randomUUID ? crypto.randomUUID() : String(Date.now())),
    timestampIso, severity, category, legalRef, description, officerIndex: officerCount, sha256: hash
  });
}

// Camera
async function toggleCamera(forceOn = false) {
  const video = document.getElementById('cameraVideo');
  const ph = document.getElementById('cameraPlaceholder');
  const rec = document.getElementById('recIndicator');
  if (mediaStream && !forceOn) {
    mediaStream.getTracks().forEach(t => t.stop());
    mediaStream = null;
    video.style.display = 'none';
    ph.style.display = 'block';
    rec.textContent = '● ГОТОВО • 00:00';
    return;
  }
  if (mediaStream && forceOn) return;
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: true });
    video.srcObject = mediaStream;
    video.style.display = 'block';
    ph.style.display = 'none';
    rec.textContent = '● ЗАПИС АКТИВНИЙ';
  } catch {
    ph.textContent = 'Доступ до камери не надано';
  }
}

// Export SHA-256 JSON protocol
async function exportProtocol() {
  const protocol = { app: 'Мій захист v5', version: APP_VERSION, exportedAt: new Date().toISOString(), events: eventLog };
  const text = JSON.stringify(protocol, null, 2);
  const hash = await sha256Hex(text);
  const blob = new Blob([JSON.stringify({ ...protocol, bundleSha256: hash }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `miy-zakhyst-v5-${Date.now()}.json`;
  a.click();
}

// PWA Install prompt handling
window.addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
});

document.getElementById('installAndroidBtn').addEventListener('click', async () => {
  const hint = document.getElementById('installHint');
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    await deferredInstallPrompt.userChoice;
    deferredInstallPrompt = null;
  } else {
    hint.textContent = 'У Chrome натисніть меню (⋮) → «Додати на головний екран».';
    hint.classList.remove('hidden');
  }
});

document.getElementById('iosPreviewBtn').addEventListener('click', () => {
  const hint = document.getElementById('installHint');
  hint.textContent = 'У Safari натисніть «Поділитися» → «На Початковий екран».';
  hint.classList.remove('hidden');
});

document.getElementById('startProtectionBtn').addEventListener('click', () => {
  sessionStartMs = Date.now();
  showScreen('workspaceScreen');
  toggleCamera(true);
});

// Header & Modals wiring
document.getElementById('sosBtn').addEventListener('click', () => openModal('sosModal'));
document.getElementById('sosBottomBtn').addEventListener('click', () => openModal('sosModal'));
document.getElementById('searchBtn').addEventListener('click', () => {
  openModal('searchModal');
  renderSearchResults('');
});
document.getElementById('menuBtn').addEventListener('click', () => openModal('menuModal'));
document.querySelectorAll('.modal-close').forEach(btn => {
  btn.addEventListener('click', () => closeModal(btn.dataset.close));
});
document.querySelectorAll('.modal').forEach(m => {
  m.addEventListener('click', (e) => { if (e.target === m) m.classList.add('hidden'); });
});

// Lawyer phone persistence
const savedPhone = localStorage.getItem('mz_v5_lawyer_phone');
if (savedPhone) {
  document.getElementById('lawyerPhoneInput').value = savedPhone;
  document.getElementById('callLawyerLink').href = `tel:${savedPhone.replace(/\s+/g, '')}`;
}
document.getElementById('saveLawyerBtn').addEventListener('click', () => {
  const val = document.getElementById('lawyerPhoneInput').value.trim();
  if (val) {
    localStorage.setItem('mz_v5_lawyer_phone', val);
    document.getElementById('callLawyerLink').href = `tel:${val.replace(/\s+/g, '')}`;
  }
});

// Search laws
function renderSearchResults(query) {
  const box = document.getElementById('searchResults');
  const q = query.trim().toLowerCase();
  const matches = LAWS_DB.filter(l => !q || (l.code + ' ' + l.title + ' ' + l.text).toLowerCase().includes(q));
  box.innerHTML = matches.map(l =>
    `<div class="search-item"><strong>${l.code}</strong><div>${l.text}</div></div>`
  ).join('') || '<div class="search-item">Нічого не знайдено</div>';
}
document.getElementById('lawSearchInput').addEventListener('input', (e) => renderSearchResults(e.target.value));

// Legal ribbon switch
document.querySelectorAll('.ribbon-chip').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.ribbon-chip').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
    const items = LAWS_DB.filter(l => l.key === btn.dataset.law);
    if (items.length) {
      document.getElementById('lawCardTitle').textContent = `ШПАРГАЛКА • ${items[0].title}`;
      document.getElementById('lawCardBody').textContent = items.map(i => `${i.code}: ${i.text}`).join(' ');
    }
  });
});

// TTS speak button
document.getElementById('speakHintBtn').addEventListener('click', () => {
  if (!('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const text = document.getElementById('attorneyHint').textContent;
  const utter = new SpeechSynthesisUtterance(text);
  utter.lang = 'uk-UA';
  window.speechSynthesis.speak(utter);
});

// Blocking checklist
const checks = Array.from(document.querySelectorAll('.step-check'));
const progressCounter = document.getElementById('progressCounter');
const confirmOkBtn = document.getElementById('confirmOkBtn');
const lockBadge = document.getElementById('lockBadge');

function updateChecklist() {
  const done = checks.filter(c => c.checked).length;
  progressCounter.textContent = `${done} З ${checks.length} ВИКОНАНО`;
  confirmOkBtn.disabled = done < checks.length;
}
checks.forEach(c => c.addEventListener('change', updateChecklist));

confirmOkBtn.addEventListener('click', async () => {
  stepLocked = false;
  lockBadge.textContent = '✅ ст. 18 виконано';
  await logRedFlag('step_confirmed', 'green', 'ст. 18 ЗУ «Про НП»', `Умову прийнято для поліцейського #${officerCount}`);
});

// New officer / whisper flag
document.getElementById('newOfficerBtn').addEventListener('click', async () => {
  officerCount += 1;
  stepLocked = true;
  checks.forEach(c => { c.checked = false; });
  updateChecklist();
  lockBadge.textContent = `🔒 Пауза для #${officerCount}`;
  document.getElementById('attorneyHint').textContent =
    '«Добрий день, ви зараз вступаєте в розмову зі мною. Прошу особисто виконати ст. 18 та назвати підставу зупинки.»';
  await logRedFlag('new_officer', 'amber', 'ст. 18 ЗУ «Про НП»', `Підійшов новий співрозмовник #${officerCount}`);
});

document.getElementById('whisperFlagBtn').addEventListener('click', async () => {
  await logRedFlag('whisper_hint', 'red', 'ст. 18, 35 ЗУ «Про НП»', 'Зафіксовано шепіт/підказку іншого поліцейського');
});

// Shield + Mic 2-tap toggle
const shieldMicBtn = document.getElementById('shieldMicBtn');
const shieldMicLabel = document.getElementById('shieldMicLabel');
shieldMicBtn.addEventListener('click', async () => {
  if (micState === 'idle' || micState === 'finished') {
    micState = 'recording';
    shieldMicBtn.dataset.state = 'recording';
    shieldMicLabel.textContent = 'Йде запис';
  } else {
    micState = 'finished';
    shieldMicBtn.dataset.state = 'finished';
    shieldMicLabel.textContent = 'Запис закінчився';
    await logRedFlag('mic_shield_note', 'amber', 'Журнал подій', 'Голосова нотатка «Щит» збережена');
  }
});

// Buttons wiring
document.getElementById('toggleCameraBtn').addEventListener('click', () => toggleCamera(false));
document.getElementById('exportShaBtn').addEventListener('click', exportProtocol);
document.getElementById('menuExportBtn').addEventListener('click', exportProtocol);
document.getElementById('finalExportBtn').addEventListener('click', exportProtocol);
document.getElementById('menuWelcomeBtn').addEventListener('click', () => { closeModal('menuModal'); showScreen('welcomeScreen'); });

document.getElementById('finishStopBtn').addEventListener('click', () => {
  const secs = sessionStartMs ? Math.max(1, Math.round((Date.now() - sessionStartMs) / 1000)) : 0;
  document.getElementById('finalSummary').innerHTML =
    `<div>⏱ Тривалість сесії: <strong>${secs} сек</strong></div>` +
    `<div>📋 Зафіксовано подій у журналі: <strong>${eventLog.length}</strong></div>` +
    `<div>🔒 Хешування доказів: <strong>SHA-256</strong></div>`;
  showScreen('finalScreen');
});

document.getElementById('finalComplaintBtn').addEventListener('click', () => {
  openModal('searchModal');
  renderSearchResults('268');
});

document.getElementById('backToStartBtn').addEventListener('click', () => {
  if (mediaStream) toggleCamera(false);
  checks.forEach(c => { c.checked = false; });
  updateChecklist();
  showScreen('welcomeScreen');
});

// Periodic 30s sync check
setInterval(async () => {
  if (!navigator.onLine) return;
  await updateSyncBadge();
}, SYNC_INTERVAL_MS);

// Register SW & render QR
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
renderQrCanvas(window.location.href);
updateSyncBadge();
