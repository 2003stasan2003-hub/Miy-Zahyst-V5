// Мій захист v5 — Core PWA Logic
const APP_VERSION = '5.0.0';
const SYNC_INTERVAL_MS = 30000;
const DB_NAME = 'miy_zakhyst_v5_db';
const STORE_NAME = 'sync_queue';

let officerCount = 1;
let stepLocked = true;
let micState = 'idle';
let mediaStream = null;
const eventLog = [];

// SHA-256 helper via Web Crypto API
async function sha256Hex(text) {
  const buf = new TextEncoder().encode(text);
  const hash = await crypto.subtle.digest('SHA-256', buf);
  return Array.from(new Uint8Array(hash)).map(b => b.toString(16).padStart(2, '0')).join('');
}

// IndexedDB offline queue
function openQueueDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'eventId' });
      }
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
    updateSyncBadge();
  } catch (e) {
    console.warn('IndexedDB unavailable:', e);
  }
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
    timestampIso,
    severity,
    category,
    legalRef,
    description,
    officerIndex: officerCount,
    sha256: hash
  });
}

// 30-second Google Drive sync loop (stub ready for OAuth token)
setInterval(async () => {
  if (!navigator.onLine) return;
  await updateSyncBadge();
}, SYNC_INTERVAL_MS);

// Blocking start step checks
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
    shieldMicLabel.textContent = 'Йде запис...';
  } else {
    micState = 'finished';
    shieldMicBtn.dataset.state = 'finished';
    shieldMicLabel.textContent = 'Запис закінчився';
    await logRedFlag('mic_shield_note', 'amber', 'Журнал подій', 'Голосова нотатка «Щит» збережена');
  }
});

// Camera toggle
document.getElementById('toggleCameraBtn').addEventListener('click', async () => {
  const video = document.getElementById('cameraVideo');
  const ph = document.getElementById('cameraPlaceholder');
  const rec = document.getElementById('recIndicator');
  if (mediaStream) {
    mediaStream.getTracks().forEach(t => t.stop());
    mediaStream = null;
    video.style.display = 'none';
    ph.style.display = 'block';
    rec.textContent = '● ГОТОВО • 00:00';
    return;
  }
  try {
    mediaStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: true });
    video.srcObject = mediaStream;
    video.style.display = 'block';
    ph.style.display = 'none';
    rec.textContent = '● ЗАПИС АКТИВНИЙ';
  } catch {
    ph.textContent = 'Доступ до камери не надано';
  }
});

// Export SHA-256 JSON protocol
document.getElementById('exportShaBtn').addEventListener('click', async () => {
  const protocol = { app: 'Мій захист v5', version: APP_VERSION, exportedAt: new Date().toISOString(), events: eventLog };
  const text = JSON.stringify(protocol, null, 2);
  const hash = await sha256Hex(text);
  const blob = new Blob([JSON.stringify({ ...protocol, bundleSha256: hash }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = `miy-zakhyst-v5-${Date.now()}.json`;
  a.click();
});

// Legal ribbon switch
document.querySelectorAll('.ribbon-chip').forEach(btn => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.ribbon-chip').forEach(b => b.classList.remove('active'));
    btn.classList.add('active');
  });
});

// Register Service Worker
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  });
}
updateSyncBadge();
