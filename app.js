/* Конфигурация шага рандомного интервала (30 или 15 секунд) */
const INTERVAL_STEP_SEC = 30;
const HOLD_STOP_DURATION_MS = 1500;
const MODE_STORAGE_KEY = 'gulyai_snimai_selected_mode';

/* SVG-иконки состояний главной кнопки */
const ICON_PLAY = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M8 5.5v13l11-6.5-11-6.5z"></path></svg>';
const ICON_NEXT = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M4 6.5v11l8.5-5.5L4 6.5zm9.5 0v11L22 12l-8.5-5.5z"></path></svg>';
const ICON_STOP = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="1.5"></rect></svg>';

/* Элементы интерфейса */
const btn = document.getElementById('btn');
const btnIcon = document.getElementById('btnIcon');
const statusBox = document.getElementById('statusBox');
const statusProgress = document.getElementById('statusProgress');
const statusEl = document.getElementById('status');
const unitToggle = document.getElementById('unitToggle');
const clearCacheBtn = document.getElementById('clearCacheBtn');
const copyTagHeader = document.getElementById('copyTagHeader');
const copyToast = document.getElementById('copyToast');

/* Копирование #гуляйснимай при нажатии на шапку */
let toastTimeout = null;

function showCopyToast(clientX, clientY) {
    if (!copyToast) return;

    const padding = 12;
    const toastWidth = 132;
    const toastHeight = 30;

    let left = (typeof clientX === 'number' && clientX > 0) ? clientX + 12 : 22;
    let top = (typeof clientY === 'number' && clientY > 0) ? clientY - 38 : 24;

    if (left + toastWidth > window.innerWidth - padding) {
        left = window.innerWidth - toastWidth - padding;
    }
    if (left < padding) left = padding;
    if (top < padding) top = (typeof clientY === 'number' && clientY > 0) ? clientY + 18 : 60;
    if (top + toastHeight > window.innerHeight - padding) {
        top = window.innerHeight - toastHeight - padding;
    }

    copyToast.style.left = left + 'px';
    copyToast.style.top = top + 'px';
    copyToast.classList.add('is-visible');

    clearTimeout(toastTimeout);
    toastTimeout = setTimeout(function() {
        copyToast.classList.remove('is-visible');
    }, 1600);
}

function copyHashtag(event) {
    const tag = '#гуляйснимай';
    const x = event && typeof event.clientX === 'number' ? event.clientX : 0;
    const y = event && typeof event.clientY === 'number' ? event.clientY : 0;

    if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(tag).then(function() {
            showCopyToast(x, y);
        }).catch(function() {
            fallbackCopyText(tag, x, y);
        });
    } else {
        fallbackCopyText(tag, x, y);
    }
}

function fallbackCopyText(text, x, y) {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try {
        document.execCommand('copy');
        showCopyToast(x, y);
    } catch (e) {}
    document.body.removeChild(ta);
}

if (copyTagHeader) {
    copyTagHeader.onclick = copyHashtag;
    copyTagHeader.onkeydown = function(e) {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            const rect = copyTagHeader.getBoundingClientRect();
            copyHashtag({ clientX: rect.left + rect.width / 2, clientY: rect.top });
        }
    };
}

/* Принудительный сброс кэша приложения */
if (clearCacheBtn) {
    clearCacheBtn.onclick = function() {
        if (confirm('Приложение сбросит кэш и перезагрузится для загрузки последней версии. Продолжить?')) {
            const bustUrl = new URL(window.location.href);
            bustUrl.searchParams.set('_u', Date.now().toString());

            const reloadFresh = function() {
                try {
                    sessionStorage.clear();
                } catch (e) {}
                window.location.replace(bustUrl.toString());
            };

            const clearCachesAndSW = function() {
                const cachePromise = ('caches' in window)
                    ? caches.keys().then(function(names) {
                        return Promise.all(names.map(function(name) { return caches.delete(name); }));
                    }).catch(function() {})
                    : Promise.resolve();

                const swPromise = ('serviceWorker' in navigator)
                    ? navigator.serviceWorker.getRegistrations().then(function(regs) {
                        return Promise.all(regs.map(function(reg) { return reg.unregister(); }));
                    }).catch(function() {})
                    : Promise.resolve();

                Promise.all([cachePromise, swPromise]).then(reloadFresh).catch(reloadFresh);
            };

            clearCachesAndSW();
        }
    };
}

/* Переключение пресетов (режимов прогулки) */
function setPreset(min, max, activeId, saveToStorage = true) {
    if (state !== 'idle') return;

    const minInput = document.getElementById('minR');
    const maxInput = document.getElementById('maxR');
    const activeBtn = document.getElementById(activeId);
    if (!minInput || !maxInput || !activeBtn) return;

    minInput.value = min;
    maxInput.value = max;

    updateUI();

    document.querySelectorAll('.mode-btn').forEach(function(item) {
        item.classList.remove('active');
    });
    activeBtn.classList.add('active');

    if (saveToStorage) {
        try {
            localStorage.setItem(MODE_STORAGE_KEY, JSON.stringify({
                min: Number(min),
                max: Number(max),
                activeId: activeId
            }));
        } catch (e) {}
    }
}

/* Восстановление сохранённого режима при старте */
function restoreSavedPreset() {
    try {
        const raw = localStorage.getItem(MODE_STORAGE_KEY);
        if (!raw) return;

        const saved = JSON.parse(raw);
        if (
            saved &&
            typeof saved.min === 'number' &&
            typeof saved.max === 'number' &&
            typeof saved.activeId === 'string' &&
            document.getElementById(saved.activeId)
        ) {
            setPreset(saved.min, saved.max, saved.activeId, false);
        }
    } catch (e) {}
}

/* Переменные состояния */
let audioCtx = null;
let backgroundNode = null;
let dummyAudio = null;
let fModInterval = null;
let state = 'idle'; // 'idle' | 'walk' | 'shot'
let running = false;
let isMinutes = true;
let lastBeepTime = 0;
let holdTimer = null;
let holdStartTime = 0;
let holdCompleted = false;
let isHoldingStop = false;
let currentStatusText = 'По готовности нажми СТАРТ';
let skipShotOnClick = false;

function setStatusText(text) {
    currentStatusText = text;
    if (!isHoldingStop && statusEl) {
        statusEl.textContent = text;
    }
}

function setStatusProgress(ratio) {
    if (!statusProgress) return;
    const clamped = Math.max(0, Math.min(1, ratio));
    statusProgress.style.width = (clamped * 100) + '%';
}

function syncButtonAppearance() {
    if (!btn) return;
    if (state === 'idle') {
        btn.className = 'state-idle';
        btn.setAttribute('aria-label', 'Старт');
        if (btnIcon) btnIcon.innerHTML = ICON_PLAY;
    } else if (state === 'walk') {
        btn.className = 'state-walk';
        btn.setAttribute('aria-label', 'Удерживайте для остановки');
        if (btnIcon) btnIcon.innerHTML = ICON_STOP;
    } else if (state === 'shot') {
        btn.className = 'state-shot';
        btn.setAttribute('aria-label', 'Кадр сделан');
        if (btnIcon) btnIcon.innerHTML = ICON_NEXT;
    }
}

/* Оптимизированный воркер таймера */
const workerCode = `
    let timer = null;
    self.onmessage = function(e) {
        if (e.data.action === 'start') {
            clearInterval(timer);
            const endTime = e.data.endTime;
            timer = setInterval(() => {
                const now = Date.now();
                const timeLeft = Math.max(0, Math.round((endTime - now) / 1000));
                self.postMessage({ action: 'tick', timeLeft: timeLeft, phase: e.data.phase });
                if (timeLeft <= 0) clearInterval(timer);
            }, 200);
        } else if (e.data.action === 'stop') {
            clearInterval(timer);
        }
    };
`;
const worker = new Worker(URL.createObjectURL(new Blob([workerCode], { type: 'application/javascript' })));

/* Инициализация аудио-замка */
function startBackgroundAudio() {
    if (audioCtx) return;
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (!AudioContextClass) return;

    audioCtx = new AudioContextClass();

    audioCtx.onstatechange = function() {
        if (audioCtx && audioCtx.state === 'suspended') {
            audioCtx.resume();
        }
    };

    const destination = audioCtx.createMediaStreamDestination();
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();

    osc.frequency.setValueAtTime(22, audioCtx.currentTime);

    let fMod = 0;
    fModInterval = setInterval(function() {
        if (audioCtx && backgroundNode) {
            fMod = fMod === 0 ? 2 : 0;
            backgroundNode.frequency.setValueAtTime(20 + fMod, audioCtx.currentTime);
        }
    }, 100);

    gain.gain.value = 0.001;
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    gain.connect(destination);
    osc.start();
    backgroundNode = osc;

    if (!dummyAudio) {
        dummyAudio = new Audio();
        dummyAudio.srcObject = destination.stream;
        dummyAudio.loop = true;
    }
    dummyAudio.play().catch(function() {});

    if ('mediaSession' in navigator) {
        navigator.mediaSession.metadata = new MediaMetadata({
            title: 'Гуляй снимай (активно)',
            artist: 'Олег Романов'
        });
        navigator.mediaSession.playbackState = 'playing';
        navigator.mediaSession.setActionHandler('play', function() {
            if (dummyAudio) dummyAudio.play().catch(function() {});
            if (audioCtx) audioCtx.resume();
        });
        navigator.mediaSession.setActionHandler('pause', function() {
            if (dummyAudio) dummyAudio.play().catch(function() {});
        });
    }
}

function createBeepNode(freq, duration, startTimeOffset) {
    if (!audioCtx) return;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();

    osc.type = 'square';
    osc.frequency.value = freq;

    gain.gain.setValueAtTime(2.0, audioCtx.currentTime + startTimeOffset);
    gain.gain.exponentialRampToValueAtTime(0.001, audioCtx.currentTime + startTimeOffset + duration);
    osc.connect(gain);
    gain.connect(audioCtx.destination);
    osc.start(audioCtx.currentTime + startTimeOffset);
    osc.stop(audioCtx.currentTime + startTimeOffset + duration);
}

function playSignal(type) {
    if (!audioCtx) return;

    if (type === 'start') {
        createBeepNode(600, 0.1, 0.0);
        createBeepNode(750, 0.1, 0.12);
        createBeepNode(900, 0.15, 0.24);
    } else if (type === 'countdown') {
        createBeepNode(880, 0.08, 0.0);
    } else if (type === 'shot') {
        createBeepNode(1200, 0.6, 0.0);
    } else if (type === 'walk') {
        createBeepNode(440, 0.2, 0.0);
        createBeepNode(440, 0.2, 0.35);
    }
}

function stopBackgroundAudio() {
    if (fModInterval) {
        clearInterval(fModInterval);
        fModInterval = null;
    }
    if (backgroundNode) {
        try { backgroundNode.stop(); } catch (e) {}
        backgroundNode = null;
    }
    if (dummyAudio) {
        try {
            dummyAudio.pause();
            dummyAudio.srcObject = null;
            dummyAudio = null;
        } catch (e) {}
    }
    if (audioCtx) {
        try { audioCtx.close(); } catch (e) {}
        audioCtx = null;
    }
}

/* Обработка таймера воркера */
worker.onmessage = function(e) {
    if (!running) return;
    const timeLeft = e.data.timeLeft;
    const phase = e.data.phase;
    const timerDisplay = document.getElementById('timerDisplay');

    if (phase === 'walk') {
        if (timerDisplay) {
            const displayTime = isMinutes && timeLeft >= 60
                ? `${Math.floor(timeLeft / 60)}м ${timeLeft % 60}с`
                : `${timeLeft}с`;
            timerDisplay.textContent = `До сигнала: ${displayTime}`;
        }

        if (timeLeft <= 4 && timeLeft > 0) {
            if (lastBeepTime !== timeLeft) {
                lastBeepTime = timeLeft;
                playSignal('countdown');
            }
        }

        if (timeLeft <= 0) {
            worker.postMessage({ action: 'stop' });
            triggerShot();
        }
    } else if (phase === 'shot') {
        setStatusText(`ДЕЛАЙ КАДР! (${timeLeft}с)`);
        if (timeLeft <= 0) {
            worker.postMessage({ action: 'stop' });
            nextPhase();
        }
    }
};

/* Обновление значений интервала */
function updateUI() {
    const min = document.getElementById('minR');
    const max = document.getElementById('maxR');
    const fill = document.getElementById('trackFill');
    const val = document.getElementById('val');
    if (!min || !max) return;

    if (+min.value > +max.value) min.value = max.value;
    if (val) val.textContent = `${min.value} - ${max.value}`;

    if (fill) {
        const minP = (min.value - min.min) / (min.max - min.min) * 100;
        const maxP = (max.value - max.min) / (max.max - max.min) * 100;
        fill.style.left = minP + '%';
        fill.style.width = (maxP - minP) + '%';
    }
}

document.getElementById('minR').oninput = document.getElementById('maxR').oninput = updateUI;
if (unitToggle) {
    unitToggle.onclick = function() {
        isMinutes = !isMinutes;
        unitToggle.textContent = isMinutes ? 'Интервал (мин)' : 'Интервал (сек)';
        updateUI();
    };
}
updateUI();
restoreSavedPreset();

/* Нажатие и удержание круглой кнопки (прогресс на статус-баре) */
function cancelHold() {
    clearInterval(holdTimer);
    holdTimer = null;
    holdStartTime = 0;

    if (isHoldingStop) {
        isHoldingStop = false;
        setStatusProgress(0);
        if (statusBox) statusBox.classList.remove('is-holding');
        if (statusEl) statusEl.textContent = currentStatusText;
    }
}

if (btn) {
    btn.onpointerdown = function() {
        holdCompleted = false;
        skipShotOnClick = false;

        if (state === 'idle') {
            const modesBlock = document.getElementById('modesBlock');
            if (modesBlock) {
                modesBlock.style.opacity = '0.4';
                modesBlock.style.pointerEvents = 'none';
            }

            state = 'walk';
            running = true;
            syncButtonAppearance();
            startBackgroundAudio();
            playSignal('start');
            cycle();
            return;
        }

        cancelHold();
        isHoldingStop = true;
        holdStartTime = Date.now();
        if (statusBox) statusBox.classList.add('is-holding');
        if (statusEl) statusEl.textContent = 'Держите для остановки';
        setStatusProgress(0);

        holdTimer = setInterval(function() {
            const elapsed = Date.now() - holdStartTime;
            setStatusProgress(elapsed / HOLD_STOP_DURATION_MS);

            if (elapsed >= HOLD_STOP_DURATION_MS) {
                holdCompleted = true;
                clearInterval(holdTimer);
                holdTimer = null;
                running = false;
                worker.postMessage({ action: 'stop' });
                stopBackgroundAudio();
                location.reload();
            }
        }, 25);
    };

    btn.onpointerup = function() {
        const wasHolding = Boolean(holdTimer);
        cancelHold();

        if (!holdCompleted && wasHolding && state === 'shot') {
            skipShotOnClick = true;
            worker.postMessage({ action: 'stop' });
            nextPhase();
        }
    };

    btn.onclick = function() {
        if (skipShotOnClick) {
            skipShotOnClick = false;
            return;
        }
        if (!holdCompleted && running && state === 'shot') {
            worker.postMessage({ action: 'stop' });
            nextPhase();
        }
    };

    btn.onpointercancel = btn.onpointerleave = function() {
        cancelHold();
    };
}

/* Циклы работы приложения */
function cycle() {
    if (!running) return;
    const minVal = +document.getElementById('minR').value;
    const maxVal = +document.getElementById('maxR').value;

    const unitSec = isMinutes ? 60 : 1;
    const minTotalSec = minVal * unitSec;
    const maxTotalSec = maxVal * unitSec;
    const effectiveStep = isMinutes
        ? INTERVAL_STEP_SEC
        : Math.max(1, Math.min(INTERVAL_STEP_SEC, (maxTotalSec - minTotalSec) || 1));

    const minSteps = Math.ceil(minTotalSec / effectiveStep);
    const maxSteps = Math.max(minSteps, Math.floor(maxTotalSec / effectiveStep));
    const randomStep = Math.floor(Math.random() * (maxSteps - minSteps + 1) + minSteps);
    const delaySec = Math.min(maxTotalSec, Math.max(minTotalSec, randomStep * effectiveStep));

    const endTime = Date.now() + delaySec * 1000;
    setStatusText('Идёт прогулка');
    lastBeepTime = 0;
    worker.postMessage({ action: 'start', endTime: endTime, phase: 'walk' });
}

function triggerShot() {
    if (!running) return;
    state = 'shot';
    syncButtonAppearance();
    playSignal('shot');
    setStatusText('ДЕЛАЙ КАДР! (60с)');
    worker.postMessage({ action: 'start', endTime: Date.now() + 60000, phase: 'shot' });
}

function nextPhase() {
    if (!running) return;
    state = 'walk';
    syncButtonAppearance();
    playSignal('walk');
    cycle();
}

syncButtonAppearance();

if ('serviceWorker' in navigator) {
    window.addEventListener('load', function() {
        navigator.serviceWorker.register('./service-worker.js').catch(function(err) {
            console.log('SW error', err);
        });
    });
}
