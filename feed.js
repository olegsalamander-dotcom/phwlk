const CONFIG = {
    SEARCH_TAG: '#трамвай',          // Тестовый тег; при запуске замени на '#гуляйснимай'
    COPY_TAG: '#гуляйснимай',    // Всегда копируется этот тег даже при тестах
    VK_PROXY_URL: '',            // URL твоего Cloudflare Worker / прокси, например: 'https://your-worker.workers.dev'
    USE_MOCK_DATA: true,         // Поставь false, когда подключишь VK_PROXY_URL
    STORAGE_KEY: 'gulyay_snimay_feed_v1'
};

const state = {
    sort: 'new',         // 'new' | 'popular'
    onlyPhotos: true,    // по умолчанию активно
    posts: [],           // нормализованный массив постов
    updatedAt: null,
    isLoading: false
};

const lightboxState = {
    photos: [],
    index: 0,
    touchStartX: 0
};

const els = {
    copyTagHeading: document.getElementById('copyTagHeading'),
    sortNewBtn: document.getElementById('sortNewBtn'),
    sortPopularBtn: document.getElementById('sortPopularBtn'),
    onlyPhotosToggle: document.getElementById('onlyPhotosToggle'),
    refreshFeedBtn: document.getElementById('refreshFeedBtn'),
    feedMetaBar: document.getElementById('feedMetaBar'),
    feedNotice: document.getElementById('feedNotice'),
    feedList: document.getElementById('feedList'),
    lightbox: document.getElementById('lightbox'),
    lightboxImg: document.getElementById('lightboxImg'),
    lightboxCounter: document.getElementById('lightboxCounter'),
    lightboxClose: document.getElementById('lightboxClose'),
    lightboxPrev: document.getElementById('lightboxPrev'),
    lightboxNext: document.getElementById('lightboxNext'),
    lightboxStage: document.getElementById('lightboxStage'),
    toast: document.getElementById('toast')
};

let toastTimer = null;

function showToast(message) {
    if (!els.toast) return;
    els.toast.textContent = message;
    els.toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        els.toast.classList.remove('show');
    }, 2200);
}

async function copyHashtag() {
    const text = CONFIG.COPY_TAG;
    try {
        if (navigator.clipboard && navigator.clipboard.writeText) {
            await navigator.clipboard.writeText(text);
        } else {
            fallbackCopyText(text);
        }
        showToast(`Скопировано: ${text}`);
    } catch (e) {
        fallbackCopyText(text);
        showToast(`Скопировано: ${text}`);
    }
}

function fallbackCopyText(text) {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    document.execCommand('copy');
    document.body.removeChild(area);
}

function loadSavedState() {
    try {
        const raw = localStorage.getItem(CONFIG.STORAGE_KEY);
        if (!raw) return;
        const parsed = JSON.parse(raw);
        if (parsed.sort === 'new' || parsed.sort === 'popular') {
            state.sort = parsed.sort;
        }
        if (typeof parsed.onlyPhotos === 'boolean') {
            state.onlyPhotos = parsed.onlyPhotos;
        }
        if (Array.isArray(parsed.posts)) {
            state.posts = parsed.posts;
        }
        if (parsed.updatedAt) {
            state.updatedAt = parsed.updatedAt;
        }
    } catch (e) {
        // Игнорируем повреждённый кэш
    }
}

function saveState() {
    try {
        localStorage.setItem(CONFIG.STORAGE_KEY, JSON.stringify({
            sort: state.sort,
            onlyPhotos: state.onlyPhotos,
            posts: state.posts,
            updatedAt: state.updatedAt
        }));
    } catch (e) {
        // Игнорируем переполнение хранилища
    }
}

function formatDate(timestampSec) {
    if (!timestampSec) return '';
    const d = new Date(timestampSec * 1000);
    return d.toLocaleDateString('ru-RU', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric'
    });
}

function formatTimeShort(isoOrTs) {
    if (!isoOrTs) return '—';
    const d = new Date(isoOrTs);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
}

/* Извлекаем только фотографии из вложений поста ВК, игнорируя видео/аудио/доки/ссылки */
function extractPhotosFromVkPost(item) {
    const photos = [];
    if (!Array.isArray(item.attachments)) return photos;

    for (const att of item.attachments) {
        if (!att || att.type !== 'photo' || !att.photo || !Array.isArray(att.photo.sizes)) continue;
        // Берём размер с наибольшей шириной
        const sortedSizes = [...att.photo.sizes].sort((a, b) => (b.width || 0) - (a.width || 0));
        const best = sortedSizes[0];
        if (best && best.url) {
            photos.push(best.url);
        }
    }
    return photos;
}

/* Приводим ответ ВК или прокси к единому формату поста */
function normalizePosts(rawItems) {
    if (!Array.isArray(rawItems)) return [];
    return rawItems.map((item, idx) => {
        if (Array.isArray(item.photos)) {
            return {
                id: item.id ?? idx,
                ownerId: item.ownerId ?? 0,
                text: item.text || '',
                date: item.date || 0,
                likes: Number(item.likes) || 0,
                views: Number(item.views) || 0,
                photos: item.photos.filter(Boolean),
                vkUrl: item.vkUrl || (item.ownerId && item.id ? `https://vk.com/wall${item.ownerId}_${item.id}` : 'https://vk.com')
            };
        }

        const ownerId = item.owner_id ?? item.source_id ?? 0;
        const postId = item.id ?? item.post_id ?? idx;
        return {
            id: postId,
            ownerId: ownerId,
            text: item.text || '',
            date: Number(item.date) || 0,
            likes: Number(item.likes && item.likes.count) || 0,
            views: Number(item.views && item.views.count) || 0,
            photos: extractPhotosFromVkPost(item),
            vkUrl: ownerId && postId ? `https://vk.com/wall${ownerId}_${postId}` : 'https://vk.com'
        };
    });
}

function getMockPosts() {
    const now = Math.floor(Date.now() / 1000);
    return [
        {
            id: 101,
            ownerId: -123456,
            text: 'Трамвайные пути после дождя и вечерний свет. #фото #гуляйснимай',
            date: now - 3600,
            likes: 42,
            views: 1280,
            photos: [
                'https://images.unsplash.com/photo-1519501025264-65ba15a82390?auto=format&fit=crop&w=1080&q=80'
            ],
            vkUrl: 'https://vk.com'
        },
        {
            id: 102,
            ownerId: -123456,
            text: 'Серия кадров с прогулки по дворам: три ракурса одной лестницы.',
            date: now - 10800,
            likes: 97,
            views: 3410,
            photos: [
                'https://images.unsplash.com/photo-1477959858617-67f85cf4f1df?auto=format&fit=crop&w=1080&q=80',
                'https://images.unsplash.com/photo-1449824913935-59a10b8d2000?auto=format&fit=crop&w=900&q=80',
                'https://images.unsplash.com/photo-1480714378408-67cf0d13bc1b?auto=format&fit=crop&w=900&q=80'
            ],
            vkUrl: 'https://vk.com'
        },
        {
            id: 103,
            ownerId: -123456,
            text: 'Короткая заметка без фото для проверки фильтра «Только с фото».',
            date: now - 18000,
            likes: 11,
            views: 420,
            photos: [],
            vkUrl: 'https://vk.com'
        }
    ];
}

function setNotice(message, isError = false) {
    if (!els.feedNotice) return;
    if (!message) {
        els.feedNotice.hidden = true;
        els.feedNotice.textContent = '';
        els.feedNotice.classList.remove('error');
        return;
    }
    els.feedNotice.hidden = false;
    els.feedNotice.textContent = message;
    els.feedNotice.classList.toggle('error', isError);
}

function getSortedAndFilteredPosts() {
    let list = [...state.posts];

    if (state.onlyPhotos) {
        list = list.filter(post => Array.isArray(post.photos) && post.photos.length > 0);
    }

    if (state.sort === 'popular') {
        list.sort((a, b) => (b.likes - a.likes) || (b.date - a.date));
    } else {
        list.sort((a, b) => b.date - a.date);
    }

    return list;
}

function buildMediaGrid(photos) {
    const count = photos.length;
    const grid = document.createElement('div');
    grid.className = 'post-media';

    if (count === 1) grid.classList.add('count-1');
    else if (count === 2) grid.classList.add('count-2');
    else if (count === 3) grid.classList.add('count-3');
    else if (count === 4) grid.classList.add('count-4');
    else grid.classList.add('count-many');

    const visibleCount = count > 4 ? 4 : count;

    for (let i = 0; i < visibleCount; i++) {
        const photoBtn = document.createElement('button');
        photoBtn.type = 'button';
        photoBtn.className = 'post-photo-btn';
        photoBtn.setAttribute('aria-label', `Открыть фото ${i + 1} из ${count}`);

        const img = document.createElement('img');
        img.src = photos[i];
        img.alt = `Кадр ${i + 1}`;
        img.loading = 'lazy';

        photoBtn.appendChild(img);

        if (count > 4 && i === 3) {
            const badge = document.createElement('span');
            badge.className = 'more-photos-badge';
            badge.textContent = `+${count - 4}`;
            photoBtn.appendChild(badge);
        }

        photoBtn.addEventListener('click', () => openLightbox(photos, i));
        grid.appendChild(photoBtn);
    }

    return grid;
}

function renderFeed() {
    els.sortNewBtn.classList.toggle('active', state.sort === 'new');
    els.sortPopularBtn.classList.toggle('active', state.sort === 'popular');
    els.onlyPhotosToggle.checked = state.onlyPhotos;

    const updatedLabel = formatTimeShort(state.updatedAt);
    els.feedMetaBar.textContent = `Тег: ${CONFIG.SEARCH_TAG} · Обновлено: ${updatedLabel}`;

    const items = getSortedAndFilteredPosts();
    els.feedList.innerHTML = '';

    if (items.length === 0 && !state.isLoading) {
        if (state.posts.length === 0 && !state.updatedAt) {
            setNotice('Загружаем записи по тегу...');
        } else {
            setNotice('Постов по тегу с выбранными условиями пока нет.');
        }
        return;
    }

    setNotice('');

    for (const post of items) {
        const card = document.createElement('article');
        card.className = 'post-card';

        if (post.photos && post.photos.length > 0) {
            card.appendChild(buildMediaGrid(post.photos));
        }

        const body = document.createElement('div');
        body.className = 'post-body';

        if (post.text) {
            const textEl = document.createElement('div');
            textEl.className = 'post-text';
            textEl.textContent = post.text;
            body.appendChild(textEl);
        }

        const footer = document.createElement('div');
        footer.className = 'post-footer';

        const stats = document.createElement('div');
        stats.className = 'post-stats';

        const dateSpan = document.createElement('span');
        dateSpan.textContent = formatDate(post.date);

        const likesSpan = document.createElement('span');
        likesSpan.textContent = `♥ ${post.likes}`;

        const viewsSpan = document.createElement('span');
        viewsSpan.textContent = `👁 ${post.views}`;

        stats.appendChild(dateSpan);
        stats.appendChild(likesSpan);
        stats.appendChild(viewsSpan);

        const vkLink = document.createElement('a');
        vkLink.className = 'post-vk-link';
        vkLink.href = post.vkUrl;
        vkLink.target = '_blank';
        vkLink.rel = 'noopener noreferrer';
        vkLink.textContent = 'Открыть в ВК ↗';

        footer.appendChild(stats);
        footer.appendChild(vkLink);

        body.appendChild(footer);
        card.appendChild(body);
        els.feedList.appendChild(card);
    }
}

async function fetchPosts() {
    if (state.isLoading) return;
    state.isLoading = true;
    els.refreshFeedBtn.disabled = true;
    els.refreshFeedBtn.textContent = 'Загрузка...';

    try {
        let normalized = [];

        if (CONFIG.USE_MOCK_DATA) {
            await new Promise(resolve => setTimeout(resolve, 250));
            normalized = normalizePosts(getMockPosts());
        } else {
            if (!CONFIG.VK_PROXY_URL) {
                throw new Error('NO_PROXY');
            }
            if (!navigator.onLine) {
                throw new Error('OFFLINE');
            }

            const url = `${CONFIG.VK_PROXY_URL}?q=${encodeURIComponent(CONFIG.SEARCH_TAG)}&count=50`;
            const response = await fetch(url);
            if (!response.ok) {
                throw new Error('VK_ERROR');
            }
            const data = await response.json();
            const rawItems = Array.isArray(data)
                ? data
                : (data.items || (data.response && data.response.items) || []);
            normalized = normalizePosts(rawItems);
        }

        state.posts = normalized;
        state.updatedAt = new Date().toISOString();
        saveState();
        renderFeed();
    } catch (err) {
        if (!navigator.onLine || err.message === 'OFFLINE') {
            setNotice('Нет связи с сетью. Проверь подключение и попробуй снова.', true);
        } else if (err.message === 'NO_PROXY') {
            setNotice('Не указан адрес прокси для VK API. Настрой VK_PROXY_URL в feed.js или включи тестовые данные.', true);
        } else {
            setNotice('ВКонтакте временно не отдал записи. Попробуй обновить чуть позже.', true);
        }
        renderFeed();
    } finally {
        state.isLoading = false;
        els.refreshFeedBtn.disabled = false;
        els.refreshFeedBtn.textContent = 'Обновить';
    }
}

/* Внутренний просмотрщик */
function openLightbox(photos, startIndex) {
    if (!Array.isArray(photos) || photos.length === 0) return;
    lightboxState.photos = photos;
    lightboxState.index = Math.max(0, Math.min(startIndex, photos.length - 1));
    updateLightboxView();
    els.lightbox.hidden = false;
}

function closeLightbox() {
    els.lightbox.hidden = true;
    els.lightboxImg.src = '';
    lightboxState.photos = [];
}

function updateLightboxView() {
    const total = lightboxState.photos.length;
    if (!total) return;
    const current = lightboxState.index;
    els.lightboxImg.src = lightboxState.photos[current];
    els.lightboxCounter.textContent = `${current + 1} / ${total}`;
    els.lightboxPrev.style.visibility = total > 1 ? 'visible' : 'hidden';
    els.lightboxNext.style.visibility = total > 1 ? 'visible' : 'hidden';
}

function stepLightbox(delta) {
    const total = lightboxState.photos.length;
    if (total <= 1) return;
    lightboxState.index = (lightboxState.index + delta + total) % total;
    updateLightboxView();
}

/* События */
els.copyTagHeading.addEventListener('click', copyHashtag);

els.sortNewBtn.addEventListener('click', () => {
    state.sort = 'new';
    saveState();
    renderFeed();
});

els.sortPopularBtn.addEventListener('click', () => {
    state.sort = 'popular';
    saveState();
    renderFeed();
});

els.onlyPhotosToggle.addEventListener('change', (e) => {
    state.onlyPhotos = e.target.checked;
    saveState();
    renderFeed();
});

els.refreshFeedBtn.addEventListener('click', () => {
    fetchPosts();
});

els.lightboxClose.addEventListener('click', closeLightbox);
els.lightboxPrev.addEventListener('click', (e) => {
    e.stopPropagation();
    stepLightbox(-1);
});
els.lightboxNext.addEventListener('click', (e) => {
    e.stopPropagation();
    stepLightbox(1);
});

els.lightboxStage.addEventListener('touchstart', (e) => {
    if (e.touches.length === 1) {
        lightboxState.touchStartX = e.touches[0].clientX;
    }
}, { passive: true });

els.lightboxStage.addEventListener('touchend', (e) => {
    const endX = e.changedTouches[0]?.clientX ?? lightboxState.touchStartX;
    const diff = endX - lightboxState.touchStartX;
    if (Math.abs(diff) > 40) {
        stepLightbox(diff < 0 ? 1 : -1);
    }
});

document.addEventListener('keydown', (e) => {
    if (els.lightbox.hidden) return;
    if (e.key === 'Escape') closeLightbox();
    else if (e.key === 'ArrowLeft') stepLightbox(-1);
    else if (e.key === 'ArrowRight') stepLightbox(1);
});

/* Старт при открытии страницы */
loadSavedState();
renderFeed();
fetchPosts();
