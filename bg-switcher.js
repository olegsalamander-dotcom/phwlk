(function () {
    const BG_STORAGE_KEY = 'gulyay_snimay_bg_v1';
    const BACKGROUNDS = [
        { id: 'fog', label: 'туман', file: 'background.jpg' },
        { id: 'tree', label: 'дерево', file: 'background2.jpg' },
        { id: 'temple', label: 'храм', file: 'background3.jpg' }
    ];

    function getSavedBgId() {
        try {
            const saved = localStorage.getItem(BG_STORAGE_KEY);
            if (BACKGROUNDS.some(item => item.id === saved)) {
                return saved;
            }
        } catch (e) {}
        return 'fog';
    }

    function applyBackground(bgId) {
        const chosen = BACKGROUNDS.find(item => item.id === bgId) || BACKGROUNDS[0];
        document.body.style.backgroundImage =
            `linear-gradient(rgba(28, 28, 31, 0.72), rgba(28, 28, 31, 0.72)), url("${chosen.file}")`;

        try {
            localStorage.setItem(BG_STORAGE_KEY, chosen.id);
        } catch (e) {}

        document.querySelectorAll('.bg-option-btn').forEach(btn => {
            const isActive = btn.dataset.bgId === chosen.id;
            btn.classList.toggle('active', isActive);
            btn.setAttribute('aria-pressed', isActive ? 'true' : 'false');
        });
    }

    function initBackgroundSwitcher() {
        const container = document.getElementById('bgSwitcher');
        if (!container) return;

        container.innerHTML = '';

        const prefix = document.createElement('span');
        prefix.className = 'bg-switcher-label';
        prefix.textContent = 'фон:';
        container.appendChild(prefix);

        BACKGROUNDS.forEach((item, idx) => {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'bg-option-btn';
            btn.dataset.bgId = item.id;
            btn.textContent = item.label;
            btn.addEventListener('click', () => applyBackground(item.id));
            container.appendChild(btn);

            if (idx < BACKGROUNDS.length - 1) {
                const sep = document.createElement('span');
                sep.className = 'bg-switcher-sep';
                sep.textContent = ',';
                container.appendChild(sep);
            }
        });

        applyBackground(getSavedBgId());
    }

    function initScrollTopButton() {
        const scrollBtn = document.getElementById('scrollTopBtn');
        if (!scrollBtn) return;

        function toggleVisibility() {
            const shouldShow = window.scrollY > 280;
            scrollBtn.hidden = !shouldShow;
        }

        scrollBtn.addEventListener('click', () => {
            window.scrollTo({ top: 0, behavior: 'smooth' });
        });

        window.addEventListener('scroll', toggleVisibility, { passive: true });
        toggleVisibility();
    }

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', () => {
            initBackgroundSwitcher();
            initScrollTopButton();
        });
    } else {
        initBackgroundSwitcher();
        initScrollTopButton();
    }
})();
