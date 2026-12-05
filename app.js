/* Конфигурация шага рандомного интервала (30 или 15 секунд) */
const INTERVAL_STEP_SEC = 30;
const HOLD_STOP_DURATION_MS = 1500;
const RING_CIRCUMFERENCE = 2 * Math.PI * 27;

/* SVG-иконки состояний главной кнопки */
const ICON_PLAY = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M8 5.5v13l11-6.5-11-6.5z"></path></svg>';
const ICON_NEXT = '<svg viewBox="0 0 24 24" width="18" height="18" fill="currentColor"><path d="M4 6.5v11l8.5-5.5L4 6.5zm9.5 0v11L22 12l-8.5-5.5z"></path></svg>';
const ICON_STOP = '<svg viewBox="0 0 24 24" width="15" height="15" fill="currentColor"><rect x="6" y="6" width="12" height="12" rx="1.5"></rect></svg>';

/* Элементы интерфейса */
const btn = document.getElementById('btn');
const btnIcon = document.getElementById('btnIcon');
const holdRingCircle = document.getElementById('holdRingCircle');
const stopInstr = document.getElementById('stopInstruction');
const statusEl = document.getElementById('status');
const unitToggle = document.getElementById('unitToggle');
const clearCacheBtn = document.getElementById('clearCacheBtn');

/* Принудительный сброс кэша приложения */
if (clearCacheBtn) {
    clearCacheBtn.onclick = function() {
        if (confirm('Приложение сбросит кэш и перезагрузится для загрузки последней версии. Продолжить?')) {
            const finishReload = function() {
                sessionStorage.clear();
                location.reload();
            };

            const unregisterSW = function() {
                if ('serviceWorker' in navigator) {
                    navigator.serviceWorker.getRegistrations().then(function(regs) {
                        Promise.all(regs.map(function(r) { return r.unregister(); }))
                            .then(finishReload)
                            .catch(finishReload);
                    }).catch(finishReload);
                } else {
                    finishReload();
                }
            };

            if ('caches' in window) {
                caches.keys().then(function(names) {
                    return Promise.all(names.map(function(name) { return caches.delete(name); }));
                }).then(unregisterSW).catch(unregisterSW);
            } else {
                unregisterSW();
            }
        }
    };
}

/* Переключение пресетов (режимов прогулки) */
function setPreset(min, max, activeId) {
    if (state !== 'idle') return;

    document.getElementById('minR').value = min;
    document.getElementById('maxR').value = max;

    updateUI();

    document.querySelectorAll('.mode-btn').forEach(function(item) {
        item.classList.remove('active');
    });
    document.getElementById(activeId).classList.add('active');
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
let skipShotOnClick = false;

if (holdRingCircle) {
    holdRingCircle.style.strokeDasharray = RING_CIRCUMFERENCE;
    holdRingCircle.style.strokeDashoffset = RING_CIRCUMFERENCE;
}

function setRingProgress(ratio) {
    if (!holdRingCircle) return;
    const clamped = Math.max(0, Math.min(1, ratio));
    holdRingCircle.style.strokeDashoffset = RING_CIRCUMFERENCE * (1 - clamped);
}

function syncButtonAppearance() {
    if (!btn) return;
    if (state === 'idle') {
        btn.className = 'state-idle';
        btn.setAttribute('aria-label', 'Старт');
        if (btnIcon) btnIcon.innerHTML = ICON_PLAY;
        if (stopInstr) stopInstr.classList.remove('is-visible');
    } else if (state === 'walk') {
        btn.className = 'state-walk';
        btn.setAttribute('aria-label', 'Удерживайте для остановки');
        if (btnIcon) btnIcon.innerHTML = ICON_STOP;
        if (stopInstr) stopInstr.classList.add('is-visible');
    } else if (state === 'shot') {
        btn.className = 'state-shot';
        btn.setAttribute('aria-label', 'Кадр сделан');
        if (btnIcon) btnIcon.innerHTML = ICON_NEXT;
        if (stopInstr) stopInstr.classList.add('is-visible');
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
            title: 'ГУЛЯЙ.СНИМАЙ (активно)',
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
        if (statusEl) {
            statusEl.textContent = `ДЕЛАЙ КАДР! (${timeLeft}с)`;
        }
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
        const maxP = (max.value - max.min) / (max.max - min.min) * 100;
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

/* Нажатие и удержание круглой кнопки */
function cancelHold() {
    clearInterval(holdTimer);
    holdTimer = null;
    holdStartTime = 0;
    setRingProgress(0);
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
        holdStartTime = Date.now();
        holdTimer = setInterval(function() {
            const elapsed = Date.now() - holdStartTime;
            setRingProgress(elapsed / HOLD_STOP_DURATION_MS);

            if (elapsed >= HOLD_STOP_DURATION_MS) {
                holdCompleted = true;
                cancelHold();
                running = false;
                worker.postMessage({ action: 'stop' });
                stopBackgroundAudio();
                location.reload();
            }
        }, 30);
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
    if (statusEl) statusEl.textContent = 'Идёт прогулка';
    lastBeepTime = 0;
    worker.postMessage({ action: 'start', endTime: endTime, phase: 'walk' });
}

function triggerShot() {
    if (!running) return;
    state = 'shot';
    syncButtonAppearance();
    playSignal('shot');
    if (statusEl) statusEl.textContent = 'ДЕЛАЙ КАДР! (60с)';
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
