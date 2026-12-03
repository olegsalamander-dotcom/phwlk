const CONFIG = {
    SEARCH_TAG: '#трамвай',                         // Тестовый тег; когда всё проверишь, замени на '#гуляйснимай'
    COPY_TAG: '#гуляйснимай',                   // Всегда копируется при клике на заголовок
    VK_SERVICE_TOKEN: 'fd7d3d50fd7d3d50fd7d3d509dfe3f6e27ffd7dfd7d3d50972b304c1aed3fc752b3ab93',   // <-- Сюда вставь свой сервисный ключ ВК между кавычками
    VK_PROXY_URL: '',                            // Оставь пустым, пока ключ прописан строкой выше
    STORAGE_KEY: 'gulyay_snimay_feed_v1'
};

const state = {
    sort: 'new',         // 'new' | 'popular'
    onlyPhotos: true,    // по умолчанию активно
    posts: [],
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
    scrollTopBtn: document.getElementById('scrollTopBtn'),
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

/* Извлекаем только фотографии из вложений поста ВК, игнорируя остальные медиа */
function extractPhotosFromVkPost(item) {
    const photos = [];
    if (!Array.isArray(item.attachments)) return photos;

    for (const att of item.attachments) {
        if (!att || att.type !== 'photo' || !att.photo || !Array.isArray(att.photo.sizes)) continue;
        const sortedSizes = [...att.photo.sizes].sort((a, b) => (b.width || 0) - (a.width || 0));
        const best = sortedSizes[0];
        if (best && best.url) {
            photos.push(best.url);
        }
    }
    return photos;
}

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

function fetchVkDirectJsonp(query, count, token) {
    return new Promise((resolve, reject) => {
        const callbackName = '__vkJsonpCb_' + Date.now() + '_' + Math.floor(Math.random() * 10000);
        const script = document.createElement('script');

        const cleanup = () => {
            delete window[callbackName];
            if (script.parentNode) script.parentNode.removeChild(script);
        };

        const timer = setTimeout(() => {
            cleanup();
            reject(new Error('VK_ERROR'));
        }, 10000);

        window[callbackName] = (data) => {
            clearTimeout(timer);
            cleanup();
            if (!data || data.error) {
                reject(new Error('VK_ERROR'));
                return;
            }
            resolve(data);
        };

        const params = new URLSearchParams({
            q: query,
            count: String(count),
            access_token: token,
            v: '5.199',
            callback: callbackName
        });

        script.src = `https://api.vk.com/method/newsfeed.search?${params.toString()}`;
        script.onerror = () => {
            clearTimeout(timer);
            cleanup();
            reject(new Error('VK_ERROR'));
        };

        document.body.appendChild(script);
    });
}

async function fetchPosts() {
    if (state.isLoading) return;
    state.isLoading = true;
    els.refreshFeedBtn.disabled = true;
    els.refreshFeedBtn.textContent = 'Загрузка...';

    try {
        if (!navigator.onLine) {
            throw new Error('OFFLINE');
        }

        let data;
        const hasToken = CONFIG.VK_SERVICE_TOKEN && CONFIG.VK_SERVICE_TOKEN !== 'ВСТАВЬ_СЮДА_СВОЙ_КЛЮЧ';

        if (hasToken) {
            data = await fetchVkDirectJsonp(CONFIG.SEARCH_TAG, 50, CONFIG.VK_SERVICE_TOKEN);
        } else if (CONFIG.VK_PROXY_URL) {
            const url = `${CONFIG.VK_PROXY_URL}?q=${encodeURIComponent(CONFIG.SEARCH_TAG)}&count=50`;
            const response = await fetch(url);
            if (!response.ok) {
                throw new Error('VK_ERROR');
            }
            data = await response.json();
        } else {
            throw new Error('NO_KEY');
        }

        const rawItems = Array.isArray(data)
            ? data
            : (data.items || (data.response && data.response.items) || []);
        const normalized = normalizePosts(rawItems);

        state.posts = normalized;
        state.updatedAt = new Date().toISOString();
        saveState();
        renderFeed();
    } catch (err) {
        if (!navigator.onLine || err.message === 'OFFLINE') {
            setNotice('Нет связи с сетью. Проверь подключение и попробуй снова.', true);
        } else if (err.message === 'NO_KEY') {
            setNotice('Вставь свой ключ в VK_SERVICE_TOKEN в начале файла feed.js.', true);
        } else {
            setNotice('ВКонтакте временно не отдал записи. Проверь ключ или попробуй обновить позже.', true);
        }
        renderFeed();
    } finally {
        state.isLoading = false;
        els.refreshFeedBtn.disabled = false;
        els.refreshFeedBtn.textContent = 'Обновить';
    }
}

/* Кнопка прокрутки вверх */
function getScrollTopValue() {
    return Math.max(
        window.scrollY || 0,
        window.pageYOffset || 0,
        document.documentElement.scrollTop || 0,
        document.body.scrollTop || 0
    );
}

function updateScrollTopButton() {
    if (!els.scrollTopBtn) return;
    els.scrollTopBtn.classList.toggle('visible', getScrollTopValue() > 220);
}

function scrollToTopSmooth() {
    window.scrollTo({ top: 0, behavior: 'smooth' });
    document.documentElement.scrollTo?.({ top: 0, behavior: 'smooth' });
    document.body.scrollTo?.({ top: 0, behavior: 'smooth' });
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

if (els.scrollTopBtn) {
    els.scrollTopBtn.addEventListener('click', scrollToTopSmooth);
}

window.addEventListener('scroll', updateScrollTopButton, { passive: true });
document.addEventListener('scroll', updateScrollTopButton, { passive: true, capture: true });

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
updateScrollTopButton();
fetchPosts();
