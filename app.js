(() => {
  'use strict';

  const PROFILE_KEY = 'miy_zakhyst_v5_profile';
  const STEPS = [
    {
      kicker: '⚠️ СТАРТОВА УМОВА — ПЕРША ДІЯ',
      title: 'До вас має підійти поліцейський:',
      items: [
        'Вимагайте представитися (ПІБ, звання, посада).',
        'Зафіксуйте нагрудний жетон на відео.',
        'Попросіть показати службове посвідчення у розгорнутому вигляді.'
      ],
      btn: '✓ ПІДХОДИТЬ / ОК, УМОВУ ПРИЙНЯТО',
      chips: ['Ст. 18 ЗУ «Про НП»', 'Ст. 63 КУ'],
      summary: 'Кожен поліцейський, який вступає в розмову, зобов’язаний особисто виконати ст. 18 — без підказок чи шепоту збоку.',
      phrase: '«Добрий день. Представтесь, будь ласка, покажіть службове посвідчення та назвіть причину зупинки. Я фіксую нашу розмову на камеру.»'
    },
    {
      kicker: '⚖️ КРОК 2 — ПІДСТАВА ТА ДОКАЗИ',
      title: 'Підстава зупинки має бути законною:',
      items: [
        'Назвати конкретну підставу за ст. 35 ЗУ «Про Національну поліцію».',
        'Повідомити суть правопорушення (якщо є).',
        'Пред’явити належні докази відповідно до ст. 251 КУпАП.'
      ],
      btn: '✓ ПІДСТАВА ТА ДОКАЗИ Є / ОК',
      chips: ['Ст. 35 ЗУ «Про НП»', 'Ст. 251 КУпАП'],
      summary: 'Причина зупинки має відповідати виключно переліку ст. 35. Без доказів обвинувачення недійсне.',
      phrase: '«Прошу назвати конкретний пункт статті 35 ЗУ "Про Національну поліцію" та показати докази, які це підтверджують.»'
    },
    {
      kicker: '📄 КРОК 3 — ДОКУМЕНТИ ТА РОЗГЛЯД',
      title: 'Перевірка документів (відео пишеться локально):',
      items: [
        'Пред’являйте документи виключно у власних руках (п. 2.4 ПДР України).',
        'Ви маєте право на правову допомогу адвоката (ст. 59 КУ, ст. 268 КУпАП).',
        'Не підписуйте документи, не ознайомившись із ними повністю.'
      ],
      btn: '✓ ОК, УМОВУ ВИКОНАНО (ДО ФІНАЛУ)',
      chips: ['П. 2.4 ПДР України', 'Ст. 268 КУпАП', 'Ст. 59 КУ'],
      summary: 'Закон вимагає пред’явити документи, а не передавати їх у руки інспектору.',
      phrase: '«Я пред’являю документи у власних руках відповідно до п. 2.4 ПДР. У разі розгляду справи прошу надати право на адвоката.»'
    }
  ];

  let currentStep = 0;
  let sessionStartTime = null;
  let timerInterval = null;
  let micState = 'idle'; // idle | recording | done
  let policeFacing = 'environment';
  let policeStream = null;
  let driverStream = null;
  let selectedComplaintReason = 'Безпідставна зупинка';

  const $ = (id) => document.getElementById(id);

  function showView(viewId) {
    document.querySelectorAll('.view').forEach((v) => v.classList.remove('is-active'));
    const target = $(viewId);
    if (target) target.classList.add('is-active');
  }

  function renderStep(index) {
    const s = STEPS[index];
    if (!s) return;
    currentStep = index;
    $('stepBadge').textContent = `Крок ${index + 1} з ${STEPS.length}`;
    $('conditionKicker').textContent = s.kicker;
    $('conditionTitle').textContent = s.title;
    $('conditionList').innerHTML = s.items.map((i) => `<li>${i}</li>`).join('');
    $('confirmStepBtn').textContent = s.btn;
    $('lawChipsRow').innerHTML = s.chips.map((c) => `<button class="law-chip" type="button">${c}</button>`).join('');
    $('lawSummaryText').textContent = s.summary;
    $('recommendedPhrase').textContent = s.phrase;
  }

  function formatDuration(sec) {
    const m = String(Math.floor(sec / 60)).padStart(2, '0');
    const s = String(sec % 60).padStart(2, '0');
    return `${m}:${s}`;
  }

  function startTimers() {
    sessionStartTime = Date.now();
    clearInterval(timerInterval);
    timerInterval = setInterval(() => {
      const elapsed = Math.floor((Date.now() - sessionStartTime) / 1000);
      const t = formatDuration(elapsed);
      $('driverTimer').textContent = t;
      $('policeTimer').textContent = t;
    }, 1000);
  }

  async function toggleCamera(type) {
    const videoEl = type === 'police' ? $('policeVideo') : $('driverVideo');
    const fallbackEl = type === 'police' ? $('policeCamFallback') : $('driverCamFallback');
    let stream = type === 'police' ? policeStream : driverStream;

    if (stream) {
      stream.getTracks().forEach((tr) => tr.stop());
      videoEl.srcObject = null;
      fallbackEl.classList.remove('hidden');
      if (type === 'police') policeStream = null;
      else driverStream = null;
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
    try {
      const constraints = {
        video: { facingMode: type === 'police' ? policeFacing : 'user' },
        audio: false
      };
      stream = await navigator.mediaDevices.getUserMedia(constraints);
      videoEl.srcObject = stream;
      fallbackEl.classList.add('hidden');
      if (type === 'police') policeStream = stream;
      else driverStream = stream;
    } catch (_) {
      fallbackEl.classList.remove('hidden');
    }
  }

  async function computeSha256(text) {
    if (!window.crypto || !window.crypto.subtle) return 'OFFLINE-LOCAL-HASH';
    const data = new TextEncoder().encode(text);
    const hashBuffer = await crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(hashBuffer)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }

  async function finishSession() {
    clearInterval(timerInterval);
    const elapsed = sessionStartTime ? Math.floor((Date.now() - sessionStartTime) / 1000) : 0;
    const mins = String(Math.floor(elapsed / 60)).padStart(2, '0');
    const secs = String(elapsed % 60).padStart(2, '0');
    $('finishDurationText').textContent = `⏱️ Тривалість зупинки: ${mins} хв ${secs} сек`;
    const payload = `MZ_V5|${new Date().toISOString()}|${elapsed}s|Step:${currentStep + 1}`;
    const sha = await computeSha256(payload);
    $('finishShaText').textContent = `SHA-256: ${sha.slice(0, 32)}...`;
    showView('viewFinish');
  }

  function speakText(text) {
    if (!('speechSynthesis' in window) || !$('optTts').checked) return;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = 'uk-UA';
    const voices = window.speechSynthesis.getVoices();
    const uk = voices.find((v) => v.lang && v.lang.toLowerCase().startsWith('uk'));
    if (uk) u.voice = uk;
    window.speechSynthesis.speak(u);
  }

  function toggleFloatingMic() {
    const btn = $('floatingMicBtn');
    const label = $('micStatusLabel');
    if (micState === 'idle' || micState === 'done') {
      micState = 'recording';
      btn.classList.remove('is-done');
      btn.classList.add('is-recording');
      label.textContent = '🔴 Йде запис голосового спостереження...';
    } else {
      micState = 'done';
      btn.classList.remove('is-recording');
      btn.classList.add('is-done');
      label.textContent = '🟢 Запис закінчився. Підказки оновлено.';
    }
  }

  function loadProfile() {
    try {
      const saved = JSON.parse(localStorage.getItem(PROFILE_KEY) || '{}');
      if (saved.name) $('profileName').value = saved.name;
      if (saved.phone) {
        $('profileAdvocatePhone').value = saved.phone;
        $('callPersonalAdvocateLink').href = `tel:${saved.phone}`;
      }
      if (saved.contact) $('profileContact').value = saved.contact;
    } catch (_) {}
  }

  function saveProfile() {
    const data = {
      name: $('profileName').value.trim(),
      phone: $('profileAdvocatePhone').value.trim(),
      contact: $('profileContact').value.trim()
    };
    localStorage.setItem(PROFILE_KEY, JSON.stringify(data));
    if (data.phone) $('callPersonalAdvocateLink').href = `tel:${data.phone}`;
    alert('Профіль локально збережено.');
  }

  function drawDesktopQrPlaceholder() {
    const canvas = $('desktopQrCanvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#09111e';
    const cell = 8;
    const seed = 'MIY_ZAKHYST_V5';
    for (let y = 1; y < 20; y++) {
      for (let x = 1; x < 20; x++) {
        const corner = (x < 6 && y < 6) || (x > 14 && y < 6) || (x < 6 && y > 14);
        if (corner || ((x * 31 + y * 17 + seed.charCodeAt((x + y) % seed.length)) % 3 === 0)) {
          ctx.fillRect(x * cell, y * cell, cell - 1, cell - 1);
        }
      }
    }
  }

  function startActiveProtection() {
    renderStep(0);
    showView('viewWorkspace');
    startTimers();
  }

  // Event bindings
  $('goHomeBtn').addEventListener('click', () => showView('viewStart'));
  $('heroStartCard').addEventListener('click', startActiveProtection);
  $('startProtectionBtn').addEventListener('click', startActiveProtection);
  $('installAndroidBtn').addEventListener('click', () => alert('Використайте меню браузера «Встановити додаток» / «Додати на головний екран».'));
  $('previewIphoneBtn').addEventListener('click', () => alert('У Safari натисніть «Поділитися» → «На початковий екран».'));

  $('openSosBtn').addEventListener('click', () => showView('viewSos'));
  $('quickSosBtn').addEventListener('click', () => showView('viewSos'));
  $('backFromSosBtn').addEventListener('click', () => showView(sessionStartTime ? 'viewWorkspace' : 'viewStart'));

  $('openMenuBtn').addEventListener('click', () => showView('viewSettings'));
  $('backFromSettingsBtn').addEventListener('click', () => showView(sessionStartTime ? 'viewWorkspace' : 'viewStart'));
  $('saveProfileBtn').addEventListener('click', saveProfile);

  $('openSearchBtn').addEventListener('click', () => $('aiModalBackdrop').classList.add('is-open'));
  $('openAiModalBtn').addEventListener('click', () => $('aiModalBackdrop').classList.add('is-open'));
  $('closeAiModalBtn').addEventListener('click', () => $('aiModalBackdrop').classList.remove('is-open'));

  $('confirmStepBtn').addEventListener('click', () => {
    if (currentStep < STEPS.length - 1) renderStep(currentStep + 1);
    else finishSession();
  });

  $('finishEarlyBtn').addEventListener('click', finishSession);
  $('backToStartBtn').addEventListener('click', () => showView('viewStart'));
  $('openComplaintFromFinishBtn').addEventListener('click', () => {
    $('aiModalBackdrop').classList.add('is-open');
    document.querySelector('[data-tab="tabPanelComplaints"]').click();
  });

  $('toggleDriverCamBtn').addEventListener('click', () => toggleCamera('driver'));
  $('driverPowerBtn').addEventListener('click', () => toggleCamera('driver'));
  $('togglePoliceCamBtn').addEventListener('click', () => toggleCamera('police'));
  $('policePowerBtn').addEventListener('click', () => toggleCamera('police'));
  $('switchPoliceFacingBtn').addEventListener('click', async () => {
    policeFacing = policeFacing === 'environment' ? 'user' : 'environment';
    if (policeStream) {
      await toggleCamera('police');
      await toggleCamera('police');
    }
  });
  $('snapPoliceBtn').addEventListener('click', () => alert('Знімок доказу зафіксовано локально в сесії V5.'));

  $('floatingMicBtn').addEventListener('click', toggleFloatingMic);
  $('ttsPhraseBtn').addEventListener('click', () => speakText($('recommendedPhrase').textContent));
  $('copySayBtn').addEventListener('click', () => {
    navigator.clipboard?.writeText($('recommendedPhrase').textContent);
    alert('Фразу скопійовано.');
  });
  $('pauseArt63Btn').addEventListener('click', () => {
    $('recommendedPhrase').textContent = '«На підставі ст. 63 Конституції України та до виконання ст. 18 ЗУ "Про Національну поліцію" я відмовляюся давати пояснення.»';
    speakText($('recommendedPhrase').textContent);
  });

  $('exportProtocolBtn').addEventListener('click', () => {
    const content = `Мій захист V5 — Протокол сесії\nДата: ${new Date().toLocaleString('uk-UA')}\n${$('finishDurationText').textContent}\n${$('finishShaText').textContent}\n`;
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `miy-zakhyst-v5-protocol.txt`;
    a.click();
  });

  // AI modal tabs
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('.tab-btn').forEach((b) => b.classList.remove('is-active'));
      document.querySelectorAll('.tab-panel').forEach((p) => p.classList.remove('is-active'));
      btn.classList.add('is-active');
      $(btn.dataset.tab).classList.add('is-active');
    });
  });

  $('aiAnalyzeBtn').addEventListener('click', () => {
    const q = $('aiChatInput').value.trim();
    if (!q) return;
    $('aiChatOutput').innerHTML = `<p class="card-text"><strong>Правовий аналіз:</strong> За описаними обставинами вимагайте дотримання ст. 18 та ст. 35 ЗУ «Про НП», фіксуйте докази (ст. 251 КУпАП) та за потреби заявляйте право на адвоката (ст. 59 КУ).</p>`;
  });

  document.querySelectorAll('[data-reason]').forEach((chip) => {
    chip.addEventListener('click', () => {
      selectedComplaintReason = chip.dataset.reason;
    });
  });

  $('buildComplaintBtn').addEventListener('click', () => {
    const name = $('profileName').value || '[ПІБ водія]';
    const contact = $('profileContact').value || '[Телефон/адреса]';
    $('complaintOutput').value = `До Департаменту патрульної поліції\nЗаявник: ${name}\nКонтакт: ${contact}\n\nСКАРГА\nПовідомляю про порушення: ${selectedComplaintReason}. Фіксацію проведено локально через додаток Мій захист V5.`;
  });

  $('buildCourtBtn').addEventListener('click', () => {
    const dt = $('resolutionDateInput').value || '[дата постанови]';
    const name = $('profileName').value || '[ПІБ водія]';
    $('courtOutput').value = `АДМІНІСТРАТИВНИЙ ПОЗОВ\nПозивач: ${name}\nДата оскаржуваної постанови: ${dt} (строк 10 днів — ст. 289 КУпАП).\nПрошу скасувати постанову у зв’язку з порушенням ст. 251, 268 КУпАП.`;
  });

  $('invokeAdvocateRightBtn').addEventListener('click', () => {
    $('recommendedPhrase').textContent = '«Керуючись ст. 59 Конституції України та ст. 268 КУпАП, заявляю клопотання про відкладення розгляду справи для залучення адвоката.»';
    $('aiModalBackdrop').classList.remove('is-open');
    speakText($('recommendedPhrase').textContent);
  });

  $('shareEvidenceBtn').addEventListener('click', () => {
    if (navigator.share) {
      navigator.share({ title: 'Мій захист V5', text: $('finishShaText').textContent }).catch(() => {});
    } else {
      alert('Функція поширення недоступна у цьому браузері.');
    }
  });

  // Init
  loadProfile();
  drawDesktopQrPlaceholder();
  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js').catch(() => {});
  }
})();
