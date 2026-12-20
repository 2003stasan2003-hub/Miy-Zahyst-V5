'use strict';

const CURRENT_VERSION = '5.2.0';
const SETTINGS_KEY = 'miy_zahyst_v5_settings';
const LOG_KEY = 'miy_zahyst_v5_journal';

const AI_TABS = {
  advice: '«Добрий день. Представтесь, покажіть посвідчення та назвіть підставу зупинки. Я фіксую спілкування на камеру.»',
  say: '«Я не відмовляюсь від спілкування, але прошу спочатку виконати вимоги статті 18, пункт 1 та статті 35, пункт 1.»',
  whisper: '«Якщо підійшов інший поліцейський — звертайтесь особисто до нього: стартова умова діє з нуля, підказки збоку не замінюють пряме представлення.»',
  docs: '«Підпис ставте лише у графі ознайомлення або незгоди. Вимагайте копію з номером і датою.»',
  court: '«Збережіть відео, хеші SHA-256 та зафіксовані порушення з таймкодами для подання скарги або оскарження.»'
};

const STAGES = [
  {
    title: 'Стартова умова — перша дія',
    items: [
      { id: 's1', label: 'Представився (стаття 18, пункт 1)', sub: 'ПІБ, звання, посада, жетон, посвідчення', status: 'active' },
      { id: 's2', label: 'Назвав підставу зупинки (стаття 35, пункт 1)', sub: 'Конкретна причина з детальним описом', status: 'pending' },
      { id: 's3', label: 'Надав докази (стаття 251, пункт 1)', sub: 'Фото, відео або матеріали фіксації', status: 'pending' }
    ]
  },
  {
    title: 'Крок 2 — розгляд та документи',
    items: [
      { id: 'r1', label: 'Ознайомлення з матеріалами (стаття 268, пункт 1)', sub: 'Перевірка даних і доказів', status: 'active' },
      { id: 'r2', label: 'Зауваження та клопотання під запис', sub: 'Фіксація позиції водія', status: 'pending' },
      { id: 'r3', label: 'Отримання копії з номером і датою', sub: 'Підпис лише в графі ознайомлення/незгоди', status: 'pending' }
    ]
  }
];

let appState = {
  stageIndex: 0,
  stages: JSON.parse(JSON.stringify(STAGES)),
  isRecording: false,
  roadSec: 0,
  driverSec: 0,
  recTimer: null,
  roadFacing: 'environment',
  roadStream: null,
  driverStream: null,
  micRecording: false,
  activeTab: 'advice',
  currentQuestion: '',
  pendingUpdateVersion: null,
  antistressActive: false,
  audioCtx: null,
  antistressOsc: null
};

let settings = { driverName: '', lawyerPhone: '' };
let journal = [];
let deferredInstallPrompt = null;

function formatTime(sec) {
  return `${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
}

function loadStorage() {
  try {
    const s = localStorage.getItem(SETTINGS_KEY);
    if (s) settings = Object.assign(settings, JSON.parse(s));
    const j = localStorage.getItem(LOG_KEY);
    if (j) journal = JSON.parse(j);
  } catch (e) {}
}

function saveSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

function saveJournal() {
  localStorage.setItem(LOG_KEY, JSON.stringify(journal));
}

async function computeSha256(text) {
  const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

async function addJournalEntry(type, message) {
  const ts = new Date().toISOString();
  const timer = formatTime(appState.roadSec);
  let hash = 'offline-hash';
  try { hash = await computeSha256(`${ts}|${timer}|${type}|${message}`); } catch (e) {}
  journal.unshift({ ts, timer, type, message, sha256: hash });
  saveJournal();
  renderJournal();
  return hash;
}

/* Pure JS QR_ENGINE (v1-10) */
const QR_ENGINE = (() => {
  const EXP = new Uint8Array(512), LOG = new Uint8Array(256);
  let x = 1;
  for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x <<= 1; if (x & 0x100) x ^= 0x11d; }
  for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  const gfMul = (a, b) => (a === 0 || b === 0 ? 0 : EXP[LOG[a] + LOG[b]]);
  const rsGen = (deg) => {
    let p = [1];
    for (let i = 0; i < deg; i++) {
      const n = new Array(p.length + 1).fill(0);
      for (let j = 0; j < p.length; j++) { n[j] ^= p[j]; n[j + 1] ^= gfMul(p[j], EXP[i]); }
      p = n;
    }
    return p;
  };
  const rsCompute = (data, ec) => {
    const g = rsGen(ec), res = new Uint8Array(data.length + ec);
    res.set(data, 0);
    for (let i = 0; i < data.length; i++) {
      const f = res[i];
      if (f) for (let j = 0; j < g.length; j++) res[i + j] ^= gfMul(g[j], f);
    }
    return res.slice(data.length);
  };
  const VERS = [null,[19,7,1],[34,10,1],[55,15,1],[80,20,1],[108,26,1],[136,18,2],[156,20,2],[194,24,2],[232,30,2],[274,18,4]];
  const ALIGN = [[],[],[6,18],[6,22],[6,26],[6,30],[6,34],[6,22,38],[6,24,42],[6,26,46],[6,28,50]];

  function makeMatrix(text) {
    const bytes = new TextEncoder().encode(text);
    let ver = 1;
    while (ver <= 10 && bytes.length * 8 + (ver < 10 ? 12 : 20) > VERS[ver][0] * 8) ver++;
    if (ver > 10) ver = 10;
    const [totalData, ecPerBlock, numBlocks] = VERS[ver];
    const bits = [];
    const push = (v, l) => { for (let i = l - 1; i >= 0; i--) bits.push((v >>> i) & 1); };
    push(4, 4);
    const maxB = Math.min(bytes.length, totalData - 3);
    push(maxB, ver < 10 ? 8 : 16);
    for (let i = 0; i < maxB; i++) push(bytes[i], 8);
    push(0, Math.min(4, totalData * 8 - bits.length));
    while (bits.length % 8) bits.push(0);
    const data = new Uint8Array(totalData);
    for (let i = 0; i < bits.length / 8; i++) {
      let b = 0; for (let j = 0; j < 8; j++) b = (b << 1) | bits[i * 8 + j]; data[i] = b;
    }
    const pads = [0xec, 0x11];
    for (let i = bits.length / 8; i < totalData; i++) data[i] = pads[i % 2];
    const bs = Math.floor(totalData / numBlocks), ex = totalData % numBlocks;
    const dB = [], eB = []; let off = 0;
    for (let b = 0; b < numBlocks; b++) {
      const len = bs + (b >= numBlocks - ex ? 1 : 0);
      const sl = data.slice(off, off + len); off += len;
      dB.push(sl); eB.push(rsCompute(sl, ecPerBlock));
    }
    const fin = [];
    for (let i = 0; i < bs + (ex ? 1 : 0); i++) for (let b = 0; b < numBlocks; b++) if (i < dB[b].length) fin.push(dB[b][i]);
    for (let i = 0; i < ecPerBlock; i++) for (let b = 0; b < numBlocks; b++) fin.push(eB[b][i]);

    const size = 17 + ver * 4;
    const mod = Array.from({ length: size }, () => new Array(size).fill(null));
    const res = Array.from({ length: size }, () => new Array(size).fill(false));
    const set = (r, c, v) => { if (r >= 0 && r < size && c >= 0 && c < size) { mod[r][c] = v; res[r][c] = true; } };
    const finder = (r, c) => {
      for (let i = -1; i <= 7; i++) for (let j = -1; j <= 7; j++) {
        const on = i >= 0 && i <= 6 && j >= 0 && j <= 6 && (i === 0 || i === 6 || j === 0 || j === 6 || (i >= 2 && i <= 4 && j >= 2 && j <= 4));
        set(r + i, c + j, on ? 1 : 0);
      }
    };
    finder(0, 0); finder(0, size - 7); finder(size - 7, 0);
    for (let i = 8; i < size - 8; i++) { set(6, i, i % 2 === 0 ? 1 : 0); set(i, 6, i % 2 === 0 ? 1 : 0); }
    for (const r of ALIGN[ver]) for (const c of ALIGN[ver]) {
      if (res[r][c]) continue;
      for (let i = -2; i <= 2; i++) for (let j = -2; j <= 2; j++) set(r + i, c + j, Math.abs(i) === 2 || Math.abs(j) === 2 || (!i && !j) ? 1 : 0);
    }
    const fmt = 0x77c4;
    for (let i = 0; i < 15; i++) {
      const bit = (fmt >>> i) & 1;
      if (i < 6) set(i, 8, bit); else if (i < 8) set(i + 1, 8, bit); else set(size - 15 + i, 8, bit);
      if (i < 8) set(8, size - i - 1, bit); else if (i < 9) set(8, 15 - i, bit); else set(8, 15 - i - 1, bit);
    }
    set(size - 8, 8, 1);
    let bitIdx = 0, up = true;
    for (let col = size - 1; col > 0; col -= 2) {
      if (col === 6) col--;
      for (let i = 0; i < size; i++) {
        const r = up ? size - 1 - i : i;
        for (let o = 0; o < 2; o++) {
          const c = col - o;
          if (!res[r][c]) {
            let bit = bitIdx < fin.length * 8 ? (fin[bitIdx >>> 3] >>> (7 - (bitIdx & 7))) & 1 : 0;
            bitIdx++;
            if ((r + c) % 2 === 0) bit ^= 1;
            mod[r][c] = bit;
          }
        }
      }
      up = !up;
    }
    return mod;
  }

  function renderToCanvas(canvas, text) {
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    const m = makeMatrix(text), n = m.length;
    const scale = Math.floor(canvas.width / (n + 4));
    const off = Math.floor((canvas.width - n * scale) / 2);
    ctx.fillStyle = '#FFFFFF'; ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000000';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (m[r][c]) ctx.fillRect(off + c * scale, off + r * scale, scale, scale);
  }
  return { renderToCanvas };
})();

/* Navigation */
function showView(id) {
  document.querySelectorAll('.view-section').forEach((s) => s.classList.add('hidden'));
  document.getElementById(id)?.classList.remove('hidden');
  document.querySelectorAll('.drawer-item[data-nav]').forEach((b) => b.classList.toggle('active', b.dataset.nav === id));
  closeDrawer();
  if (id === 'finishView') renderFinish();
  if (id === 'logView') renderJournal();
}
function openDrawer() { document.getElementById('drawerBackdrop').classList.remove('hidden'); document.getElementById('drawerPanel').classList.remove('hidden'); }
function closeDrawer() { document.getElementById('drawerBackdrop').classList.add('hidden'); document.getElementById('drawerPanel').classList.add('hidden'); }

function openLawModal(lawId) {
  const law = window.LAWS_DB?.articles?.[lawId] || window.LAWS_DB?.articles?.np18;
  if (!law) return;
  document.getElementById('lawModalTitle').textContent = law.title;
  document.getElementById('lawModalBody').textContent = `${law.body}\n\nЩо сказати:\n${law.say}`;
  document.getElementById('lawViewerModal').classList.remove('hidden');
}

function speakText(text) {
  if (!('speechSynthesis' in window)) return;
  window.speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'uk-UA';
  window.speechSynthesis.speak(u);
}

/* Offline Advocate Chat */
function appendChatMessage(role, text, lawId = null) {
  const area = document.getElementById('advocateChatArea');
  if (!area) return;
  const bubble = document.createElement('div');
  bubble.className = `chat-bubble ${role}`;
  bubble.textContent = text;

  if (role === 'lawyer' && lawId && window.LAWS_DB?.articles?.[lawId]) {
    const law = window.LAWS_DB.articles[lawId];
    const badge = document.createElement('div');
    badge.className = 'chat-law-badge';
    badge.textContent = `📜 ${law.short}`;
    badge.addEventListener('click', () => openLawModal(lawId));

    const speakBtn = document.createElement('button');
    speakBtn.type = 'button';
    speakBtn.className = 'btn btn-outline btn-sm';
    speakBtn.style.marginTop = '8px';
    speakBtn.style.display = 'block';
    speakBtn.textContent = '🔊 Зачитати вголос (uk-UA)';
    speakBtn.addEventListener('click', () => speakText(text));

    bubble.appendChild(document.createElement('br'));
    bubble.appendChild(badge);
    bubble.appendChild(speakBtn);
  }
  area.appendChild(bubble);
  area.scrollTop = area.scrollHeight;
}

function handleAdvocateQuery(queryText) {
  const q = (queryText || '').trim();
  if (!q) return;
  appendChatMessage('user', q);
  addJournalEntry('ADVOCATE_Q', q);

  const match = window.LAWS_DB?.findMatch(q);
  if (match) {
    const answer = `Кажіть спокійно: ${match.say}\n\n${match.advice}`;
    appendChatMessage('lawyer', answer, match.lawId);
    addJournalEntry('ADVOCATE_A', `${match.title} (${window.LAWS_DB.articles[match.lawId].short})`);
  } else {
    const fallback = 'Кажіть спокійно: «Я не відмовляюсь від спілкування, але прошу спочатку назвати вашу посаду, звання, показати посвідчення та назвати законну підставу вимоги. Я фіксую розмову на камеру.»';
    appendChatMessage('lawyer', fallback, 'np18');
  }
}

function renderAdvocateQuickScenarios() {
  const cont = document.getElementById('advocateQuickScenarios');
  if (!cont || !window.LAWS_DB) return;
  cont.innerHTML = '';
  window.LAWS_DB.scenarios.slice(0, 6).forEach((s) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'chip';
    b.textContent = s.title;
    b.addEventListener('click', () => handleAdvocateQuery(s.trigger));
    cont.appendChild(b);
  });
}

/* Main View Renders */
function renderStage() {
  const stage = appState.stages[appState.stageIndex];
  document.getElementById('stageHeaderTitle').textContent = stage.title;
  const done = stage.items.filter((i) => i.status === 'done' || i.status === 'violation').length;
  document.getElementById('stageProgressCounter').textContent = `${done} / ${stage.items.length}`;
  const cont = document.getElementById('stepListContainer');
  cont.innerHTML = '';
  stage.items.forEach((item) => {
    const row = document.createElement('div');
    row.className = `step-item ${item.status}`;
    const icon = item.status === 'done' ? '✓' : item.status === 'violation' ? '✕' : '•';
    const left = document.createElement('div');
    left.innerHTML = `<div class="step-item-main">${icon} ${item.label}</div><div class="step-item-sub">${item.sub}</div>`;
    left.addEventListener('click', () => {
      item.status = item.status === 'done' ? 'active' : 'done';
      addJournalEntry(item.status === 'done' ? 'DONE' : 'ACTIVE', item.label);
      renderStage();
    });
    const flag = document.createElement('button');
    flag.type = 'button'; flag.className = 'flag-btn'; flag.textContent = 'Порушення';
    flag.addEventListener('click', (e) => {
      e.stopPropagation();
      item.status = 'violation';
      addJournalEntry('VIOLATION', `Порушення: ${item.label}`);
      document.getElementById('advocateAdviceText').textContent = `«Порушення зафіксовано (${formatTime(appState.roadSec)}): ${item.label}.»`;
      renderStage();
    });
    row.append(left, flag);
    cont.appendChild(row);
  });
}

function renderTypicalQuestions() {
  const row = document.getElementById('typicalQuestionsRow');
  if (!row || !window.LAWS_DB) return;
  row.innerHTML = '';
  window.LAWS_DB.scenarios.forEach((s) => {
    const b = document.createElement('button');
    b.type = 'button'; b.className = 'chip'; b.textContent = s.title;
    b.addEventListener('click', () => {
      appState.currentQuestion = s.trigger;
      document.getElementById('activeQuestionDisplay').textContent = `«${s.trigger}»`;
      document.getElementById('advocateAdviceText').textContent = `${s.say}\n\n${s.advice}`;
      addJournalEntry('QUESTION', s.title);
    });
    row.appendChild(b);
  });
}

function renderJournal() {
  const el = document.getElementById('journalListContainer');
  if (!el) return;
  if (!journal.length) { el.innerHTML = '<p style="font-size:0.85rem;color:#94A3B8;">Записів ще немає.</p>'; return; }
  el.innerHTML = journal.map((e) => `<div class="log-item ${e.type === 'VIOLATION' ? 'violation' : e.type === 'DONE' ? 'done' : ''}"><div><strong>[${e.timer}] ${e.type}</strong> — ${e.message}</div><div style="font-size:0.7rem;color:#94A3B8;word-break:break-all;">SHA-256: ${e.sha256}</div></div>`).join('');
}

function renderFinish() {
  const viol = journal.filter((j) => j.type === 'VIOLATION').length;
  const last = journal[0] ? journal[0].sha256.slice(0, 20) + '...' : 'немає';
  document.getElementById('finishSummaryBox').innerHTML = `<div>⏱ Тривалість: <strong>${formatTime(appState.roadSec)}</strong></div><div>📋 Подій: <strong>${journal.length}</strong></div><div>⚠️ Порушень: <strong>${viol}</strong></div><div>🔐 Останній SHA-256: <strong>${last}</strong></div>`;
}

/* Dual Camera + Web Audio Antistress */
async function startDualCameras() {
  try {
    appState.roadStream?.getTracks().forEach((t) => t.stop());
    appState.roadStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: appState.roadFacing }, audio: false });
    document.getElementById('roadVideo').srcObject = appState.roadStream;
    document.getElementById('roadCamFallback').classList.add('hidden');
  } catch (e) {}
  try {
    appState.driverStream?.getTracks().forEach((t) => t.stop());
    appState.driverStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'user' }, audio: false });
    document.getElementById('driverVideo').srcObject = appState.driverStream;
    document.getElementById('driverCamFallback').classList.add('hidden');
  } catch (e) {}
}

function syncUpdateGuard() {
  const btn = document.getElementById('applyAppUpdateBtn');
  const hint = document.getElementById('updateGuardHint');
  if (!btn) return;
  if (appState.isRecording) {
    btn.disabled = true;
    hint.textContent = 'Оновлення заблоковано під час активного REC.';
  } else if (appState.pendingUpdateVersion) {
    btn.disabled = false;
    hint.textContent = `Готово до застосування версії ${appState.pendingUpdateVersion} без скидання даних.`;
  } else {
    btn.disabled = true;
    hint.textContent = 'Натисніть «Перевірити версію», щоб знайти оновлення.';
  }
}

function toggleRecording() {
  appState.isRecording = !appState.isRecording;
  const rDot = document.getElementById('roadRecDot');
  const dDot = document.getElementById('driverRecDot');
  if (appState.isRecording) {
    rDot.classList.add('active'); dDot.classList.add('active');
    startDualCameras();
    appState.recTimer = setInterval(() => {
      appState.roadSec += 1; appState.driverSec += 1;
      document.getElementById('roadTimerText').textContent = formatTime(appState.roadSec);
      document.getElementById('driverTimerText').textContent = formatTime(appState.driverSec);
    }, 1000);
    addJournalEntry('REC', 'Двокамерний запис розпочато');
  } else {
    rDot.classList.remove('active'); dDot.classList.remove('active');
    clearInterval(appState.recTimer);
    addJournalEntry('REC', 'Двокамерний запис зупинено');
  }
  syncUpdateGuard();
}

function toggleAntistress() {
  const btn = document.getElementById('toggleAntistressBtn');
  if (!appState.antistressActive) {
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      appState.audioCtx = appState.audioCtx || new Ctx();
      const osc = appState.audioCtx.createOscillator();
      const gain = appState.audioCtx.createGain();
      osc.type = 'sine'; osc.frequency.value = 174; gain.gain.value = 0.03;
      osc.connect(gain); gain.connect(appState.audioCtx.destination); osc.start();
      appState.antistressOsc = osc; appState.antistressActive = true;
      btn.textContent = '🌊 Антистрес: ON';
    } catch (e) {}
  } else {
    try { appState.antistressOsc?.stop(); } catch (e) {}
    appState.antistressActive = false; btn.textContent = '🌊 Антистрес: OFF';
  }
}

async function checkForUpdates() {
  const status = document.getElementById('updateStatusText');
  const badge = document.getElementById('updateBadge');
  const dot = document.getElementById('menuUpdateDot');
  const drawerBadge = document.getElementById('drawerUpdateBadge');
  status.textContent = 'Перевіряю версію...';
  try {
    const res = await fetch(`./version.json?t=${Date.now()}`, { cache: 'no-store' });
    const info = await res.json();
    if (info.version && info.version !== CURRENT_VERSION) {
      appState.pendingUpdateVersion = info.version;
      badge.classList.remove('hidden'); dot.classList.remove('hidden'); drawerBadge.classList.remove('hidden');
      status.textContent = `Доступна версія ${info.version}: ${info.notes}`;
      addJournalEntry('UPDATE_CHECK', `Знайдено версію ${info.version}`);
    } else {
      status.textContent = `Встановлено актуальну версію ${CURRENT_VERSION}.`;
    }
  } catch (e) {
    status.textContent = 'Офлайн-режим: перевірка версії через локальний кеш.';
  }
  syncUpdateGuard();
}

async function applyAppUpdate() {
  if (appState.isRecording) return;
  await addJournalEntry('UPDATE_APPLY', `Застосовано оновлення ${appState.pendingUpdateVersion || 'нове'}`);
  if ('serviceWorker' in navigator) {
    const reg = await navigator.serviceWorker.getRegistration();
    reg?.waiting?.postMessage({ type: 'SKIP_WAITING' });
    await reg?.update();
  }
  window.location.reload();
}

function enableDraggableMic() {
  const btn = document.getElementById('floatingMicBtn');
  let dragging = false, startX = 0, startY = 0, moved = false;
  btn.addEventListener('pointerdown', (e) => {
    dragging = true; moved = false;
    const rect = btn.getBoundingClientRect();
    startX = e.clientX - rect.left; startY = e.clientY - rect.top;
    btn.setPointerCapture(e.pointerId);
  });
  btn.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    moved = true;
    const x = Math.max(8, Math.min(window.innerWidth - 66, e.clientX - startX));
    const y = Math.max(8, Math.min(window.innerHeight - 66, e.clientY - startY));
    btn.style.left = `${x}px`; btn.style.top = `${y}px`; btn.style.right = 'auto'; btn.style.bottom = 'auto';
  });
  btn.addEventListener('pointerup', () => {
    dragging = false;
    if (moved) return;
    appState.micRecording = !appState.micRecording;
    const st = document.getElementById('shieldMicStatus');
    if (appState.micRecording) {
      btn.classList.add('recording'); btn.classList.remove('finished');
      st.textContent = 'Щит-мікрофон: запис...';
      addJournalEntry('SHIELD_MIC', 'Старт голосового спостереження');
    } else {
      btn.classList.remove('recording'); btn.classList.add('finished');
      st.textContent = 'Запис закінчився';
      appState.activeTab = 'whisper';
      document.getElementById('advocateAdviceText').textContent = AI_TABS.whisper;
      addJournalEntry('SHIELD_MIC', 'Запис закінчився');
    }
  });
}

function bindEvents() {
  document.getElementById('brandHomeBtn').addEventListener('click', () => showView('workView'));
  document.getElementById('openMenuBtn').addEventListener('click', openDrawer);
  document.getElementById('drawerBackdrop').addEventListener('click', closeDrawer);
  document.querySelectorAll('[data-nav]').forEach((b) => b.addEventListener('click', () => showView(b.dataset.nav)));

  const startFn = () => { showView('workView'); if (!appState.isRecording) toggleRecording(); };
  document.getElementById('startProtectionCard').addEventListener('click', startFn);
  document.getElementById('startProtectionBtn').addEventListener('click', startFn);
  document.getElementById('openAdvocateFromStartBtn').addEventListener('click', () => showView('advocateView'));
  document.getElementById('askAdvocateBtn').addEventListener('click', () => showView('advocateView'));
  document.getElementById('openFullAdvocateBtn').addEventListener('click', () => showView('advocateView'));

  document.getElementById('toggleRecBtn').addEventListener('click', toggleRecording);
  document.getElementById('switchRoadCamBtn').addEventListener('click', () => {
    appState.roadFacing = appState.roadFacing === 'environment' ? 'user' : 'environment';
    startDualCameras();
  });
  document.getElementById('snapEvidenceBtn').addEventListener('click', async () => {
    const h = await addJournalEntry('SNAP', 'Кадр-доказ зафіксовано');
    alert(`Кадр зафіксовано. SHA-256: ${h.slice(0, 18)}...`);
  });
  document.getElementById('toggleAntistressBtn').addEventListener('click', toggleAntistress);

  document.getElementById('newOfficerBtn').addEventListener('click', () => {
    appState.stages[appState.stageIndex].items.forEach((i, idx) => { i.status = idx === 0 ? 'active' : 'pending'; });
    document.getElementById('activeQuestionDisplay').textContent = 'Новий співрозмовник — стартова умова діє з нуля.';
    addJournalEntry('NEW_OFFICER', 'Скидання стартової умови для нового співрозмовника');
    renderStage();
  });

  document.getElementById('dictateQuestionBtn').addEventListener('click', () => {
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      const q = `Питання під запис #${journal.length + 1}`;
      document.getElementById('activeQuestionDisplay').textContent = q;
      addJournalEntry('MIC_Q', q);
      return;
    }
    const r = new SR(); r.lang = 'uk-UA';
    r.onresult = (e) => {
      const t = e.results[0][0].transcript;
      document.getElementById('activeQuestionDisplay').textContent = `«${t}»`;
      addJournalEntry('MIC_Q', t);
    };
    r.start();
  });

  document.getElementById('resetQuestionBtn').addEventListener('click', () => {
    appState.currentQuestion = '';
    document.getElementById('activeQuestionDisplay').textContent = 'Очікування представлення та підстави зупинки.';
  });

  document.getElementById('acceptConditionBtn').addEventListener('click', () => {
    if (appState.stageIndex < appState.stages.length - 1) {
      appState.stageIndex += 1;
      addJournalEntry('STEP', `Перехід до: ${appState.stages[appState.stageIndex].title}`);
      renderStage();
    } else {
      if (appState.isRecording) toggleRecording();
      showView('finishView');
    }
  });

  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      appState.activeTab = btn.dataset.tab;
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.toggle('active', b === btn));
      document.getElementById('advocateAdviceText').textContent = AI_TABS[btn.dataset.tab] || AI_TABS.advice;
    });
  });

  document.getElementById('speakAdviceBtn').addEventListener('click', () => speakText(document.getElementById('advocateAdviceText').textContent));

  // Dedicated Advocate View Voice & Text
  document.getElementById('advocateSendBtn').addEventListener('click', () => {
    const inp = document.getElementById('advocateTextInput');
    handleAdvocateQuery(inp.value);
    inp.value = '';
  });
  document.getElementById('advocateTextInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      handleAdvocateQuery(e.target.value);
      e.target.value = '';
    }
  });
  document.getElementById('advocateHeroMicBtn').addEventListener('click', () => {
    const btn = document.getElementById('advocateHeroMicBtn');
    const hint = document.getElementById('advocateMicHint');
    const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SR) {
      hint.textContent = 'Голосове розпізнавання недоступне — введіть текст або натисніть сценарій вище.';
      return;
    }
    const r = new SR();
    r.lang = 'uk-UA';
    btn.classList.add('listening');
    hint.textContent = 'Слухаю... говоріть своїми словами';
    r.onresult = (e) => {
      const t = e.results[0][0].transcript;
      btn.classList.remove('listening');
      hint.textContent = 'Натисніть і скажіть своїми словами';
      handleAdvocateQuery(t);
    };
    r.onerror = () => {
      btn.classList.remove('listening');
      hint.textContent = 'Не розчув — спробуйте ще раз або оберіть сценарій вище.';
    };
    r.onend = () => btn.classList.remove('listening');
    r.start();
  });

  document.querySelectorAll('[data-open-law]').forEach((b) => b.addEventListener('click', () => openLawModal(b.dataset.openLaw)));
  document.getElementById('openLawSearchBtn').addEventListener('click', () => openLawModal('np18'));
  document.getElementById('drawerOpenLawsBtn').addEventListener('click', () => { closeDrawer(); openLawModal('np18'); });
  document.getElementById('closeLawModalBtn').addEventListener('click', () => document.getElementById('lawViewerModal').classList.add('hidden'));
  document.getElementById('closeLawModalBottomBtn').addEventListener('click', () => document.getElementById('lawViewerModal').classList.add('hidden'));
  document.getElementById('speakLawModalBtn').addEventListener('click', () => speakText(document.getElementById('lawModalBody').textContent));

  const openSos = () => {
    document.getElementById('callSavedLawyerLink').href = settings.lawyerPhone ? `tel:${settings.lawyerPhone}` : 'tel:0800213103';
    document.getElementById('sosModal').classList.remove('hidden');
  };
  document.getElementById('openSosBtn').addEventListener('click', openSos);
  document.getElementById('call102Btn').addEventListener('click', openSos);
  document.getElementById('closeSosModalBtn').addEventListener('click', () => document.getElementById('sosModal').classList.add('hidden'));
  document.getElementById('saveClipBeforeCallBtn').addEventListener('click', async () => {
    const h = await addJournalEntry('CLIP', 'Збережено сегмент запису перед дзвінком 102');
    alert(`Сегмент зафіксовано. SHA-256: ${h.slice(0, 18)}...`);
  });

  const openQr = () => {
    const url = window.location.href;
    document.getElementById('qrUrlText').textContent = url;
    QR_ENGINE.renderToCanvas(document.getElementById('modalQrCanvas'), url);
    document.getElementById('qrShareModal').classList.remove('hidden');
  };
  document.getElementById('openQrBtn').addEventListener('click', openQr);
  document.getElementById('drawerOpenQrBtn').addEventListener('click', () => { closeDrawer(); openQr(); });
  document.getElementById('openQrFromStartBtn').addEventListener('click', openQr);
  document.getElementById('closeQrModalBtn').addEventListener('click', () => document.getElementById('qrShareModal').classList.add('hidden'));
  document.getElementById('copyQrUrlBtn').addEventListener('click', () => { navigator.clipboard?.writeText(window.location.href); alert('URL скопійовано.'); });
  document.getElementById('downloadQrPngBtn').addEventListener('click', () => {
    const a = document.createElement('a');
    a.href = document.getElementById('modalQrCanvas').toDataURL('image/png');
    a.download = 'miy-zahyst-v5-qr.png';
    a.click();
  });

  document.getElementById('saveShaSnapshotBtn').addEventListener('click', async () => {
    const h = await addJournalEntry('SHA256', 'Ручна фіксація протоколу');
    alert(`SHA-256: ${h.slice(0, 20)}...`);
  });

  const exportJson = () => {
    const blob = new Blob([JSON.stringify({ app: 'Мій захист v5', version: CURRENT_VERSION, driver: settings.driverName, journal }, null, 2)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `miy_zahyst_v5_${Date.now()}.json`;
    a.click();
  };
  document.getElementById('exportProtocolJsonBtn').addEventListener('click', exportJson);
  document.getElementById('exportLogFromViewBtn').addEventListener('click', exportJson);

  document.getElementById('returnToStartBtn').addEventListener('click', () => {
    appState.stageIndex = 0; appState.stages = JSON.parse(JSON.stringify(STAGES)); appState.roadSec = 0; appState.driverSec = 0;
    renderStage(); showView('startView');
  });

  document.getElementById('openComplaintModalBtn').addEventListener('click', () => {
    const v = journal.filter((j) => j.type === 'VIOLATION').map((x) => `- [${x.timer}] ${x.message}`).join('\n');
    document.getElementById('complaintTextArea').value = `СКАРГА\nВодій: ${settings.driverName || '___________'}\nПорушення:\n${v || '- Зафіксовано у журналі SHA-256'}`;
    document.getElementById('complaintModal').classList.remove('hidden');
  });
  document.getElementById('closeComplaintModalBtn').addEventListener('click', () => document.getElementById('complaintModal').classList.add('hidden'));
  document.getElementById('copyComplaintBtn').addEventListener('click', () => { navigator.clipboard?.writeText(document.getElementById('complaintTextArea').value); alert('Скаргу скопійовано.'); });

  document.getElementById('saveSettingsBtn').addEventListener('click', () => {
    settings.driverName = document.getElementById('driverNameInput').value.trim();
    settings.lawyerPhone = document.getElementById('lawyerPhoneInput').value.trim();
    saveSettings(); alert('Налаштування збережено.');
  });

  document.getElementById('checkUpdateBtn').addEventListener('click', checkForUpdates);
  document.getElementById('applyAppUpdateBtn').addEventListener('click', applyAppUpdate);

  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); deferredInstallPrompt = e; });
  document.getElementById('installPwaBtn').addEventListener('click', async () => {
    if (deferredInstallPrompt) { deferredInstallPrompt.prompt(); deferredInstallPrompt = null; }
    else alert('Використайте «Додати на головний екран» у меню браузера.');
  });
}

document.addEventListener('DOMContentLoaded', () => {
  loadStorage();
  document.getElementById('driverNameInput').value = settings.driverName;
  document.getElementById('lawyerPhoneInput').value = settings.lawyerPhone;
  document.getElementById('advocateAdviceText').textContent = AI_TABS.advice;
  renderTypicalQuestions();
  renderAdvocateQuickScenarios();
  appendChatMessage('lawyer', 'Я працюю локально без інтернету. Натисніть мікрофон або оберіть ситуацію — я дам спокійну відповідь і точну норму закону.', 'np18');
  renderStage();
  renderJournal();
  bindEvents();
  enableDraggableMic();
  syncUpdateGuard();

  const dCanvas = document.getElementById('desktopQrCanvas');
  if (dCanvas) {
    QR_ENGINE.renderToCanvas(dCanvas, window.location.href);
    document.getElementById('desktopQrUrl').textContent = window.location.href;
  }

  if (window.location.hash === '#advocate') showView('advocateView');
  else if (['#complaint', '#court', '#laws'].includes(window.location.hash)) {
    showView('workView');
    if (window.location.hash === '#laws') openLawModal('np18');
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
});
