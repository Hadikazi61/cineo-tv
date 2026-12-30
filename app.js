/* ==========================================================================
   Cineo TV — application logic
   - Real HLS playback via self-hosted hls.js (with native HLS fallback)
   - Full Android TV D-pad focus model: nav <-> hero buttons <-> curved ribbon
   - Search overlay + fullscreen player + favorites/recent in localStorage
   ========================================================================== */

(function () {
  'use strict';

  /* ------------------------------------------------------------------------
     Small helpers
     ------------------------------------------------------------------------ */

  const $id = function (id) { return document.getElementById(id); };

  function toFaDigits(value) {
    const fa = '۰۱۲۳۴۵۶۷۸۹';
    return String(value).replace(/\d/g, function (d) { return fa[Number(d)]; });
  }

  function clamp(value, min, max) {
    return Math.min(Math.max(value, min), max);
  }

  function mod(value, length) {
    if (!length) return 0;
    return ((value % length) + length) % length;
  }

  function escapeHtml(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizeFa(value) {
    const digits = '۰۱۲۳۴۵۶۷۸۹';
    return String(value == null ? '' : value)
      .toLowerCase()
      .replace(/[يى]/g, 'ی')
      .replace(/ك/g, 'ک')
      .replace(/[ۀة]/g, 'ه')
      .replace(/[أإآ]/g, 'ا')
      .replace(/ؤ/g, 'و')
      .replace(/[\u200c\u200e\u200f]/g, ' ')
      .replace(/[۰-۹]/g, function (d) { return String(digits.indexOf(d)); })
      .replace(/[\u064B-\u065F\u0670]/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function cleanChannelName(name) {
    return toFaDigits(String(name || '')
      .replace(/\s*group-title=.*$/i, '')
      .replace(/\s*\((?:1080|720|576|480|360|240)p\)/gi, '')
      .replace(/\s*\[Not 24\/7\]/gi, '')
      .replace(/\s+/g, ' ')
      .trim());
  }

  function makeMonogram(name, isRadio) {
    const text = String(name || '').trim();
    if (!text) return '?';

    const network = text.match(/^شبکه\s*([0-9۰-۹]+|[^\s]+)/);
    if (network) {
      const token = network[1];
      if (/[0-9۰-۹]/.test(token)) {
        const ascii = token.replace(/[۰-۹]/g, function (d) { return String('۰۱۲۳۴۵۶۷۸۹'.indexOf(d)); });
        return 'ش' + toFaDigits(ascii.slice(0, 2));
      }
      return token.slice(0, 2);
    }

    const radio = text.match(/^رادیو\s+(.+)/);
    if (radio) {
      return radio[1].split(/\s+/)[0].slice(0, 2);
    }

    if (/^[\x00-\x7F]+$/.test(text)) {
      const words = text.split(/\s+/).filter(Boolean);
      if (words.length >= 2) {
        return words.slice(0, 3).map(function (w) { return w.charAt(0); }).join('').toUpperCase();
      }
      const word = (words[0] || text).replace(/[^A-Za-z0-9]/g, '');
      return (word.length <= 4 ? word : word.slice(0, 3)).toUpperCase();
    }

    const first = text.split(/\s+/)[0] || text;
    return first.slice(0, 2);
  }

  function hostOf(url) {
    try {
      return new URL(url).hostname.replace(/^www\./i, '');
    } catch (err) {
      return '';
    }
  }

  function sourceLabel(ch, isRadio) {
    const host = ch.host || '';
    if (isRadio) return 'پخش صوتی';
    if (host.indexOf('telewebion') !== -1) return 'تلوبیون';
    if (host.indexOf('persiana') !== -1) return 'Persiana';
    if (host.indexOf('wns.live') !== -1) return 'WNS Live';
    if (host.indexOf('akamaized') !== -1) return 'Akamai';
    if (host.indexOf('presstv') !== -1) return 'Press TV';
    if (host.indexOf('bbc') !== -1) return 'BBC';
    if (ch.sourceKey === 'fas') return 'Farsi TV';
    if (ch.sourceKey === 'darknama') return 'پخش مستقیم';
    const short = host.split('.')[0] || 'Live';
    return short.charAt(0).toUpperCase() + short.slice(1);
  }

  /* ------------------------------------------------------------------------
     Static config
     ------------------------------------------------------------------------ */

  const FAV_KEY = 'cineo:favorites:v1';
  const RECENT_KEY = 'cineo:recent:v1';

  const NAV_ITEMS = [
    { key: 'home', label: 'خانه', icon: 'i-home' },
    { key: 'tv', label: 'تلویزیون', icon: 'i-tv' },
    { key: 'movies', label: 'فیلم و سریال', icon: 'i-film' },
    { key: 'news', label: 'خبر', icon: 'i-news' },
    { key: 'sport', label: 'ورزش', icon: 'i-sport' },
    { key: 'music', label: 'موسیقی', icon: 'i-music' },
    { key: 'kids', label: 'کودک', icon: 'i-kids' },
    { key: 'radio', label: 'رادیو', icon: 'i-radio' },
    { key: 'favorites', label: 'علاقه‌مندی‌ها', icon: 'i-heart' }
  ];

  const NAV_LABELS = {
    home: 'همه کانال‌ها',
    tv: 'تلویزیون',
    movies: 'فیلم و سریال',
    news: 'خبر',
    sport: 'ورزش',
    music: 'موسیقی',
    kids: 'کودک',
    radio: 'رادیو',
    favorites: 'علاقه‌مندی‌ها'
  };

  const PALETTES = [
    { g1: '#1f3bff', g2: '#7b2dff', glow: 'rgba(64, 72, 255, 0.6)' },
    { g1: '#ff2a6d', g2: '#ff8a1e', glow: 'rgba(255, 70, 110, 0.48)' },
    { g1: '#00b7ff', g2: '#1554ff', glow: 'rgba(24, 145, 255, 0.5)' },
    { g1: '#00c98e', g2: '#00706b', glow: 'rgba(0, 190, 140, 0.4)' },
    { g1: '#9a45ff', g2: '#ff37c8', glow: 'rgba(190, 70, 255, 0.5)' },
    { g1: '#ff7b00', g2: '#d61f3f', glow: 'rgba(255, 95, 40, 0.46)' },
    { g1: '#2155ff', g2: '#00d4ff', glow: 'rgba(30, 130, 255, 0.5)' },
    { g1: '#ff365e', g2: '#6e0cff', glow: 'rgba(230, 45, 120, 0.46)' },
    { g1: '#60c21d', g2: '#009f74', glow: 'rgba(90, 200, 50, 0.38)' },
    { g1: '#ffb400', g2: '#ff4200', glow: 'rgba(255, 140, 10, 0.42)' },
    { g1: '#47c9ff', g2: '#3949ff', glow: 'rgba(55, 160, 255, 0.5)' },
    { g1: '#ff5fa2', g2: '#7938ff', glow: 'rgba(255, 90, 180, 0.48)' },
    { g1: '#00d4b5', g2: '#144cff', glow: 'rgba(0, 190, 190, 0.4)' },
    { g1: '#7a5cff', g2: '#ffb347', glow: 'rgba(145, 90, 255, 0.48)' }
  ];

  const CLOSE_BACK_KEYS = ['BrowserBack', 'GoBack', 'XF86Back'];

  /* ------------------------------------------------------------------------
     DOM references
     ------------------------------------------------------------------------ */

  const els = {
    app: $id('app'),
    nav: $id('mainNav'),
    searchTrigger: $id('searchTrigger'),

    hero: $id('hero'),
    heroTitle: $id('heroTitle'),
    heroSubtitle: $id('heroSubtitle'),
    heroLiveText: $id('heroLiveText'),
    heroCategory: $id('heroCategory'),
    heroSource: $id('heroSource'),
    heroFormat: $id('heroFormat'),
    heroCountLabel: $id('heroCountLabel'),
    heroPlay: $id('heroPlay'),
    heroSave: $id('heroSave'),
    heroSaveLabel: $id('heroSaveLabel'),
    heroArt: $id('heroArt'),
    heroMonogram: $id('heroMonogram'),
    heroOrbTag: $id('heroOrbTag'),
    heroArtCaption: $id('heroArtCaption'),
    heroEmpty: $id('heroEmpty'),
    emptyGoHome: $id('emptyGoHome'),
    heroEmptyTitle: document.querySelector('#heroEmpty h1'),
    heroEmptyText: document.querySelector('#heroEmpty p'),

    ribbon: $id('ribbon'),
    ribbonEmpty: $id('ribbonEmpty'),
    dockTitle: $id('dockTitle'),
    dockCount: $id('dockCount'),
    toast: $id('toast'),

    searchOverlay: $id('searchOverlay'),
    searchInput: $id('searchInput'),
    searchClear: $id('searchClear'),
    searchClose: $id('searchClose'),
    searchResults: $id('searchResults'),
    searchEmpty: $id('searchEmpty'),
    searchCount: $id('searchCount'),

    player: $id('player'),
    playerVideo: $id('playerVideo'),
    playerRadioBg: $id('playerRadioBg'),
    playerRadioMono: $id('playerRadioMono'),
    playerHud: $id('playerHud'),
    playerTitle: $id('playerTitle'),
    playerCategory: $id('playerCategory'),
    playerLiveText: $id('playerLiveText'),
    playerMeta: $id('playerMeta'),
    playerFav: $id('playerFav'),
    playerMute: $id('playerMute'),
    playerClose: $id('playerClose'),
    playerLoading: $id('playerLoading'),
    playerLoadingText: $id('playerLoadingText'),
    playerError: $id('playerError'),
    playerErrorText: $id('playerErrorText'),
    playerRetry: $id('playerRetry'),
    playerPrev: $id('playerPrev'),
    playerNext: $id('playerNext'),
    playerPrevName: $id('playerPrevName'),
    playerNextName: $id('playerNextName')
  };

  /* ------------------------------------------------------------------------
     State
     ------------------------------------------------------------------------ */

  const ALL = [];
  const BY_ID = new Map();

  const state = {
    navKey: 'home',
    region: 'ribbon', // ribbon | hero | nav
    list: [],
    focusIndex: -1,
    heroFocus: 0,
    navFocus: 0,
    cardEls: [],
    favorites: new Set(),
    recent: [],
    searchOpen: false,
    searchFocus: -1,
    searchQuery: '',
    searchResults: [],
    searchReturnRegion: 'ribbon',
    player: {
      open: false,
      queue: [],
      index: 0,
      channel: null,
      hls: null,
      loading: false,
      error: null,
      needsGesture: false,
      muted: false,
      retried: false,
      hudVisible: true,
      wasFullscreen: false,
      hudTimer: null,
      watchdog: null,
      retryTimer: null,
      playTimer: null,
      ignoreVideoErrorUntil: 0,
      token: 0
    }
  };

  let toastTimer = null;
  let wheelLock = 0;
  let resizeTimer = null;
  let historyGuardOpen = false;

  /* ------------------------------------------------------------------------
     Storage
     ------------------------------------------------------------------------ */

  function loadIds(key) {
    try {
      const parsed = JSON.parse(localStorage.getItem(key) || '[]');
      return Array.isArray(parsed) ? parsed.filter(function (x) { return typeof x === 'string'; }) : [];
    } catch (err) {
      return [];
    }
  }

  function saveJson(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (err) {
      /* storage may be unavailable in private mode; browsing still works */
    }
  }

  function loadStoredState() {
    const known = new Set(ALL.map(function (ch) { return ch.id; }));
    const favs = loadIds(FAV_KEY).filter(function (id) { return known.has(id); });
    state.favorites = new Set(favs);
    state.recent = loadIds(RECENT_KEY).filter(function (id) { return known.has(id); }).slice(0, 12);
  }

  function persistFavorites() {
    saveJson(FAV_KEY, Array.from(state.favorites));
  }

  function persistRecent() {
    saveJson(RECENT_KEY, state.recent);
  }

  function updateRecent(channelId) {
    state.recent = [channelId].concat(state.recent.filter(function (id) { return id !== channelId; })).slice(0, 12);
    persistRecent();
  }

  /* ------------------------------------------------------------------------
     Channel normalization
     ------------------------------------------------------------------------ */

  function prepareChannels() {
    const raw = Array.isArray(window.PLAYBOX_CHANNELS) ? window.PLAYBOX_CHANNELS : [];

    raw.forEach(function (item, index) {
      if (!item || !item.u) return;
      const name = cleanChannelName(item.n || 'کانال ' + (index + 1));
      const nonTvRadio = /رادیو/.test(name) && !/(?:\bTV\b|تی‌وی|تیوی|تلویزیون)/i.test(name);
      const radio = item.k === 'radio' || item.c === 'رادیو' || nonTvRadio;
      const category = radio ? 'رادیو' : (item.c || 'سرگرمی');
      const host = hostOf(item.u);
      const palette = PALETTES[index % PALETTES.length];

      const channel = {
        id: String(item.id || 'ch_' + (index + 1)),
        rawName: item.n || '',
        name: name,
        category: category,
        originalCategory: item.c || '',
        kind: radio ? 'radio' : 'tv',
        radio: radio,
        url: item.u,
        sourceKey: item.s || '',
        host: host,
        source: '',
        palette: palette,
        mono: makeMonogram(name, radio),
        searchText: ''
      };

      channel.source = sourceLabel(channel, radio);
      channel.searchText = normalizeFa(
        [channel.name, channel.category, channel.source, channel.rawName].join(' ')
      );

      ALL.push(channel);
      BY_ID.set(channel.id, channel);
    });
  }

  /* ------------------------------------------------------------------------
     Channel list & current channel
     ------------------------------------------------------------------------ */

  function currentChannel() {
    if (state.focusIndex < 0 || state.focusIndex >= state.list.length) return null;
    return state.list[state.focusIndex] || null;
  }

  function uniqueConcat(groups) {
    const seen = new Set();
    const out = [];
    groups.forEach(function (group) {
      group.forEach(function (ch) {
        if (!ch || seen.has(ch.id)) return;
        seen.add(ch.id);
        out.push(ch);
      });
    });
    return out;
  }

  function buildList() {
    const key = state.navKey;
    let list = [];

    if (key === 'home') {
      const recentChannels = state.recent.map(function (id) { return BY_ID.get(id); }).filter(Boolean);
      const favoriteChannels = ALL.filter(function (ch) { return state.favorites.has(ch.id); });
      list = uniqueConcat([recentChannels, favoriteChannels, ALL]);
    } else if (key === 'tv') {
      list = ALL.filter(function (ch) { return !ch.radio; });
    } else if (key === 'movies') {
      list = ALL.filter(function (ch) { return !ch.radio && ch.category === 'فیلم و سریال'; });
    } else if (key === 'news') {
      list = ALL.filter(function (ch) { return !ch.radio && ch.category === 'خبر'; });
    } else if (key === 'sport') {
      list = ALL.filter(function (ch) { return !ch.radio && ch.category === 'ورزش'; });
    } else if (key === 'music') {
      list = ALL.filter(function (ch) { return !ch.radio && ch.category === 'موسیقی'; });
    } else if (key === 'kids') {
      list = ALL.filter(function (ch) { return !ch.radio && ch.category === 'کودک'; });
    } else if (key === 'radio') {
      list = ALL.filter(function (ch) { return ch.radio; });
    } else if (key === 'favorites') {
      list = ALL.filter(function (ch) { return state.favorites.has(ch.id); });
    } else {
      list = ALL.slice();
    }

    state.list = list;
  }

  function heroCountText() {
    if (state.navKey === 'home') return toFaDigits(ALL.length) + ' کانال زنده';
    if (state.navKey === 'favorites') return toFaDigits(state.list.length) + ' کانال ذخیره‌شده';
    return toFaDigits(state.list.length) + ' کانال در این بخش';
  }

  /* ------------------------------------------------------------------------
     Rendering: nav
     ------------------------------------------------------------------------ */

  function buildNav() {
    const frag = document.createDocumentFragment();
    NAV_ITEMS.forEach(function (item) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'nav-btn';
      btn.dataset.key = item.key;
      btn.setAttribute('aria-label', item.label);
      btn.innerHTML = '<svg class="ico" aria-hidden="true"><use href="#' + item.icon + '"/></svg><span class="nav-label">' + escapeHtml(item.label) + '</span>';
      btn.addEventListener('click', function () { activateNav(item.key); });
      frag.appendChild(btn);
    });
    els.nav.innerHTML = '';
    els.nav.appendChild(frag);
    renderNavActive();
  }

  function renderNavActive() {
    const buttons = els.nav.querySelectorAll('.nav-btn');
    buttons.forEach(function (btn) {
      const active = btn.dataset.key === state.navKey;
      btn.classList.toggle('is-active', active);
      if (active) btn.setAttribute('aria-current', 'page');
      else btn.removeAttribute('aria-current');
    });
  }

  function getNavFocusEls() {
    return Array.prototype.slice.call(els.nav.querySelectorAll('.nav-btn')).concat([els.searchTrigger]);
  }

  function activeNavFocusIndex() {
    const items = getNavFocusEls();
    for (let i = 0; i < items.length; i++) {
      if (items[i].dataset && items[i].dataset.key === state.navKey) return i;
    }
    return 0;
  }

  /* ------------------------------------------------------------------------
     Rendering: ribbon cards
     ------------------------------------------------------------------------ */

  function updateRibbonLayout() {
    const len = state.list.length;
    if (!len) return;

    const w = window.innerWidth || 1280;
    const h = window.innerHeight || 720;
    const spacing = Math.min(158, Math.max(66, Math.min(w * 0.068, h * 0.14)));
    const archUnit = clamp(h / 930, 0.72, 1.16);
    const visibleRange = w < 600 ? 5 : 6;
    const current = state.focusIndex;

    for (let i = 0; i < state.cardEls.length; i++) {
      const card = state.cardEls[i];
      const delta = i - current; // delta > 0 => visually left (RTL next channels)
      const abs = Math.abs(delta);

      if (abs > visibleRange) {
        if (card.style.display !== 'none') {
          card.style.display = 'none';
          card.setAttribute('aria-hidden', 'true');
        }
        continue;
      }

      if (card.style.display !== 'block') card.style.display = 'block';
      card.removeAttribute('aria-hidden');

      const isCurrent = delta === 0;
      const x = -delta * spacing;
      const y = isCurrent ? -17 * archUnit : Math.pow(abs, 1.55) * 7.4 * archUnit;
      const rotation = -delta * 3.15;
      const scale = isCurrent ? 1.16 : Math.max(0.69, 1 - abs * 0.047);
      const opacity = abs >= visibleRange ? Math.max(0.2, 1 - abs * 0.105) : 1;

      card.style.transform =
        'translateX(-50%) translateY(' + y.toFixed(2) + 'px) rotate(' + rotation.toFixed(2) + 'deg) scale(' + scale.toFixed(4) + ')';
      card.style.zIndex = String(isCurrent ? 500 : 300 - abs);
      card.style.opacity = String(opacity.toFixed(3));
      card.classList.toggle('is-current', isCurrent);
      card.setAttribute('aria-selected', isCurrent ? 'true' : 'false');
    }
  }

  function buildRibbonDom() {
    state.cardEls = [];
    els.ribbon.innerHTML = '';
    els.ribbonEmpty.hidden = state.list.length > 0;

    const frag = document.createDocumentFragment();

    state.list.forEach(function (ch, index) {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'ch-card';
      card.dataset.index = String(index);
      card.dataset.id = ch.id;
      card.dataset.radio = ch.radio ? 'true' : 'false';
      card.setAttribute('role', 'option');
      card.setAttribute('aria-label', ch.name + ' — ' + ch.category + ' — ' + ch.source);
      card.style.setProperty('--g1', ch.palette.g1);
      card.style.setProperty('--g2', ch.palette.g2);
      card.style.setProperty('--glow', ch.palette.glow);
      card.style.display = 'none';
      card.innerHTML =
        '<span class="card-art"></span>' +
        '<span class="card-glass"></span>' +
        '<span class="card-live-tag"><i></i>LIVE</span>' +
        '<span class="card-icon-wrap"><b class="card-monogram">' + escapeHtml(ch.mono) + '</b></span>' +
        '<span class="card-bottom">' +
          '<span class="card-name">' + escapeHtml(ch.name) + '</span>' +
          '<span class="card-cat">' + escapeHtml(ch.category) + ' · ' + escapeHtml(ch.source) + '</span>' +
        '</span>';

      card.addEventListener('click', function () {
        const idx = Number(card.dataset.index);
        setFocusIndex(idx);
        state.region = 'ribbon';
        syncFocusClasses();
        playCurrentFromList();
      });

      state.cardEls.push(card);
      frag.appendChild(card);
    });

    els.ribbon.appendChild(frag);
    updateRibbonLayout();
  }

  /* ------------------------------------------------------------------------
     Rendering: hero
     ------------------------------------------------------------------------ */

  function updateHero() {
    const ch = currentChannel();

    els.dockTitle.textContent = NAV_LABELS[state.navKey] || 'همه کانال‌ها';
    els.dockCount.textContent = toFaDigits(state.list.length) + ' کانال';

    if (!ch) {
      els.hero.classList.add('is-empty');
      els.heroEmpty.hidden = false;
      els.heroPlay.disabled = true;
      els.heroPlay.classList.add('is-disabled');
      els.heroSave.disabled = true;
      els.heroSave.classList.add('is-disabled');
      els.heroSave.setAttribute('aria-pressed', 'false');

      if (state.navKey === 'favorites') {
        els.heroEmptyTitle.textContent = 'هنوز کانالی ذخیره نکرده‌اید';
        els.heroEmptyText.textContent = 'روی هر کانالی که دوست دارید دکمهٔ ذخیره را بزنید تا همیشه اینجا در دسترس باشد.';
      } else {
        els.heroEmptyTitle.textContent = 'کانالی برای نمایش نیست';
        els.heroEmptyText.textContent = 'دستهٔ دیگری را انتخاب کنید یا همهٔ کانال‌ها را ببینید.';
      }
      document.title = 'Cineo TV — پخش زنده تلویزیون فارسی';
      return;
    }

    els.hero.classList.remove('is-empty');
    els.heroEmpty.hidden = true;
    els.heroPlay.disabled = false;
    els.heroPlay.classList.remove('is-disabled');
    els.heroSave.disabled = false;
    els.heroSave.classList.remove('is-disabled');

    const name = ch.name;
    els.heroTitle.textContent = name;
    els.heroTitle.dir = 'auto';
    els.heroTitle.className = 'hero-title' +
      (name.length > 34 ? ' is-xlong' : name.length > 20 ? ' is-long' : '');

    els.heroSubtitle.textContent = ch.radio
      ? 'پخش زندهٔ صوتی — موسیقی و برنامه‌های رادیویی، بدون ثبت‌نام روی تلویزیون شما.'
      : 'پخش زنده و بی‌وقفه از دستهٔ «' + ch.category + '» — بدون ثبت‌نام، با کیفیت تطبیقی روی تلویزیون شما.';

    els.heroLiveText.textContent = ch.radio ? 'پخش زندهٔ صوتی' : 'پخش زنده';
    els.heroCategory.textContent = ch.category;
    els.heroSource.textContent = ch.source;
    els.heroFormat.textContent = ch.radio
      ? 'صدا · استریم مستقیم'
      : (/\.m3u8/i.test(ch.url) ? 'HLS · کیفیت تطبیقی' : 'پخش مستقیم');
    els.heroCountLabel.textContent = heroCountText();

    const saved = state.favorites.has(ch.id);
    els.heroSave.classList.toggle('is-saved', saved);
    els.heroSave.setAttribute('aria-pressed', saved ? 'true' : 'false');
    els.heroSave.setAttribute('aria-label', saved ? 'حذف از علاقه‌مندی‌ها' : 'ذخیره در علاقه‌مندی‌ها');
    els.heroSaveLabel.textContent = saved ? 'ذخیره‌شده' : 'ذخیره';

    els.heroArt.style.setProperty('--h-g1', ch.palette.g1);
    els.heroArt.style.setProperty('--h-g2', ch.palette.g2);
    els.heroArt.style.setProperty('--h-glow', ch.palette.glow);
    els.heroMonogram.textContent = ch.mono;
    els.heroOrbTag.textContent = ch.radio ? 'RADIO' : 'LIVE';
    els.heroArtCaption.textContent = 'CINEO · ' + ch.source;

    document.title = name + ' · Cineo TV';
  }

  /* ------------------------------------------------------------------------
     Rendering: focus rings
     ------------------------------------------------------------------------ */

  function syncFocusClasses() {
    const empty = state.list.length === 0;
    const onRibbon = state.region === 'ribbon';

    for (let i = 0; i < state.cardEls.length; i++) {
      state.cardEls[i].classList.toggle('is-focused', onRibbon && i === state.focusIndex);
    }

    els.heroPlay.classList.toggle('is-focused', state.region === 'hero' && !empty && state.heroFocus === 0);
    els.heroSave.classList.toggle('is-focused', state.region === 'hero' && !empty && state.heroFocus === 1);
    els.emptyGoHome.classList.toggle('is-focused', state.region === 'hero' && empty);

    const navEls = getNavFocusEls();
    navEls.forEach(function (el, i) {
      el.classList.toggle('is-focused', state.region === 'nav' && i === state.navFocus);
    });

    els.app.dataset.region = state.region;
  }

  function setRegion(region) {
    state.region = region;
    syncFocusClasses();
    if (region === 'nav') {
      const navEls = getNavFocusEls();
      const el = navEls[state.navFocus];
      if (el && el.scrollIntoView) {
        try { el.scrollIntoView({ block: 'nearest', inline: 'center' }); } catch (err) { /* no-op */ }
      }
    }
  }

  function setFocusIndex(index) {
    const len = state.list.length;
    if (!len) return;
    const next = mod(index, len);
    if (next === state.focusIndex) {
      syncFocusClasses();
      return;
    }
    state.focusIndex = next;
    updateRibbonLayout();
    updateHero();
    syncFocusClasses();
  }

  function activateNav(key) {
    if (key === 'search') {
      openSearch();
      return;
    }
    if (!Object.prototype.hasOwnProperty.call(NAV_LABELS, key)) key = 'home';

    state.navKey = key;
    state.region = 'ribbon';
    state.heroFocus = 0;
    buildList();
    state.focusIndex = state.list.length ? 0 : -1;

    renderNavActive();
    buildRibbonDom();
    updateHero();
    syncFocusClasses();
  }

  /* ------------------------------------------------------------------------
     Favorites
     ------------------------------------------------------------------------ */

  function toggleFavorite(channel) {
    const ch = channel || currentChannel();
    if (!ch) return;

    const wasSaved = state.favorites.has(ch.id);
    if (wasSaved) state.favorites.delete(ch.id);
    else state.favorites.add(ch.id);
    persistFavorites();

    if (state.player.open && state.player.channel && state.player.channel.id === ch.id) {
      updatePlayerHud();
    }

    if (state.navKey === 'favorites') {
      const oldIndex = state.focusIndex;
      buildList();
      state.focusIndex = state.list.length ? clamp(oldIndex, 0, state.list.length - 1) : -1;
      if (!state.list.length && state.region !== 'nav') {
        state.region = 'hero';
        state.heroFocus = 0;
      }
      buildRibbonDom();
      updateHero();
      syncFocusClasses();
    } else {
      updateHero();
      if (currentChannel() && currentChannel().id === ch.id) {
        syncFocusClasses();
      }
    }

    showToast(wasSaved ? 'از علاقه‌مندی‌ها حذف شد' : 'به علاقه‌مندی‌ها اضافه شد');
  }

  /* ------------------------------------------------------------------------
     Toast
     ------------------------------------------------------------------------ */

  function showToast(text) {
    if (!els.toast) return;
    els.toast.textContent = text;
    els.toast.classList.add('is-visible');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () {
      els.toast.classList.remove('is-visible');
    }, 2400);
  }

  /* ------------------------------------------------------------------------
     Search overlay
     ------------------------------------------------------------------------ */

  function normalizeSearch(query) {
    return normalizeFa(query).replace(/\s+/g, ' ').trim();
  }

  function getSearchCols() {
    try {
      const template = window.getComputedStyle(els.searchResults).gridTemplateColumns;
      if (!template || template === 'none') {
        return window.innerWidth <= 820 ? 2 : window.innerWidth >= 1500 ? 5 : 4;
      }
      return Math.max(1, template.split(' ').filter(Boolean).length);
    } catch (err) {
      return 4;
    }
  }

  function renderSearchResults() {
    const q = normalizeSearch(state.searchQuery);
    let results;

    if (!q) {
      results = ALL.slice();
    } else {
      const tokens = q.split(' ').filter(Boolean);
      results = ALL.filter(function (ch) {
        for (let i = 0; i < tokens.length; i++) {
          if (ch.searchText.indexOf(tokens[i]) === -1) return false;
        }
        return true;
      });
    }

    state.searchResults = results;

    if (!results.length) {
      els.searchResults.innerHTML = '';
      els.searchResults.hidden = true;
      els.searchEmpty.hidden = false;
    } else {
      els.searchEmpty.hidden = true;
      els.searchResults.hidden = false;
      let html = '';
      for (let i = 0; i < results.length; i++) {
        const ch = results[i];
        html +=
          '<button type="button" class="result-card" role="option" data-index="' + i + '" data-id="' + escapeHtml(ch.id) + '" aria-label="' + escapeHtml(ch.name + ' — ' + ch.category) + '">' +
            '<span class="result-thumb" style="--g1:' + ch.palette.g1 + ';--g2:' + ch.palette.g2 + '">' +
              '<span class="result-live"></span>' +
              '<b class="result-mono">' + escapeHtml(ch.mono) + '</b>' +
            '</span>' +
            '<span class="result-info">' +
              '<span class="result-name">' + escapeHtml(ch.name) + '</span>' +
              '<span class="result-sub">' + escapeHtml(ch.category) + ' · ' + escapeHtml(ch.source) + '</span>' +
            '</span>' +
          '</button>';
      }
      els.searchResults.innerHTML = html;
    }

    const rawQuery = state.searchQuery.trim();
    els.searchCount.textContent = q
      ? toFaDigits(results.length) + ' نتیجه برای «' + rawQuery + '»'
      : toFaDigits(results.length) + ' کانال آمادهٔ پخش';
    els.searchClear.hidden = els.searchInput.value.length === 0;

    if (state.searchFocus >= results.length) {
      state.searchFocus = results.length ? results.length - 1 : -1;
    }
    syncSearchFocus();
  }

  function syncSearchFocus() {
    if (!state.searchOpen) return;
    const cards = els.searchResults.querySelectorAll('.result-card');
    cards.forEach(function (card, i) {
      card.classList.toggle('is-focused', i === state.searchFocus);
    });

    if (state.searchFocus >= 0) {
      const active = els.searchResults.querySelector('.result-card.is-focused');
      if (active) {
        const top = active.offsetTop;
        const bottom = top + active.offsetHeight;
        const viewTop = els.searchResults.scrollTop;
        const viewBottom = viewTop + els.searchResults.clientHeight;
        if (top < viewTop + 8) els.searchResults.scrollTop = Math.max(0, top - 12);
        else if (bottom > viewBottom - 8) els.searchResults.scrollTop = bottom - els.searchResults.clientHeight + 12;
      }
    }
  }

  function setSearchFocus(index) {
    if (index < 0) {
      state.searchFocus = -1;
      syncSearchFocus();
      return;
    }
    if (!state.searchResults.length) {
      state.searchFocus = -1;
      syncSearchFocus();
      return;
    }
    state.searchFocus = clamp(index, 0, state.searchResults.length - 1);
    if (document.activeElement === els.searchInput) {
      els.searchInput.blur();
    }
    syncSearchFocus();
  }

  function openSearch() {
    if (state.player.open) return;
    if (state.searchOpen) return;

    state.searchReturnRegion = state.region;
    state.searchOpen = true;
    state.searchFocus = -1;
    state.searchQuery = '';

    els.searchInput.value = '';
    els.searchOverlay.hidden = false;
    renderSearchResults();
    syncHistoryGuard();

    setTimeout(function () {
      if (!state.searchOpen) return;
      try { els.searchInput.focus({ preventScroll: true }); } catch (err) { els.searchInput.focus(); }
      els.searchInput.select();
    }, 40);
  }

  function closeSearch(options) {
    if (!state.searchOpen) return;
    const fromHistory = !!(options && options.fromHistory);

    state.searchOpen = false;
    state.searchFocus = -1;
    els.searchOverlay.hidden = true;
    if (document.activeElement === els.searchInput) els.searchInput.blur();

    if (!state.player.open) {
      if (state.searchReturnRegion === 'nav') {
        state.region = 'nav';
        state.navFocus = getNavFocusEls().length - 1; // search trigger
      } else {
        state.region = state.searchReturnRegion || 'ribbon';
      }
      syncFocusClasses();
    }

    if (!fromHistory) syncHistoryGuard();
  }

  function dismissSearchForPlayer() {
    state.searchOpen = false;
    state.searchFocus = -1;
    els.searchOverlay.hidden = true;
    if (document.activeElement === els.searchInput) els.searchInput.blur();
  }

  function playSearchResult(index) {
    const ch = state.searchResults[index];
    if (!ch) return;
    const queue = state.searchResults.slice();
    const queueIndex = index;
    dismissSearchForPlayer();
    openPlayer(ch, { queue: queue, index: queueIndex });
  }

  function handleSearchKey(e) {
    if (e.isComposing) return;

    const key = e.key;
    const isInput = document.activeElement === els.searchInput;

    if (key === 'Escape' || CLOSE_BACK_KEYS.indexOf(key) !== -1) {
      e.preventDefault();
      e.stopPropagation();
      closeSearch();
      return;
    }

    if (key === 'Backspace') {
      if (isInput && els.searchInput.value.length > 0) return; // normal deletion
      e.preventDefault();
      e.stopPropagation();
      closeSearch();
      return;
    }

    if (key === 'ArrowDown') {
      e.preventDefault();
      e.stopPropagation();
      if (!state.searchResults.length) return;
      if (state.searchFocus < 0) {
        setSearchFocus(0);
        return;
      }
      const cols = getSearchCols();
      const next = state.searchFocus + cols;
      if (next < state.searchResults.length) setSearchFocus(next);
      return;
    }

    if (key === 'ArrowUp') {
      e.preventDefault();
      e.stopPropagation();
      if (state.searchFocus < 0) return;
      const cols = getSearchCols();
      const prev = state.searchFocus - cols;
      if (prev >= 0) {
        setSearchFocus(prev);
      } else {
        state.searchFocus = -1;
        els.searchInput.focus();
        syncSearchFocus();
      }
      return;
    }

    if (key === 'ArrowLeft' || key === 'ArrowRight') {
      if (isInput) return; // caret movement while typing
      e.preventDefault();
      e.stopPropagation();
      if (!state.searchResults.length) return;
      if (state.searchFocus < 0) {
        setSearchFocus(0);
        return;
      }
      const cols = getSearchCols();
      const col = state.searchFocus % cols;
      if (key === 'ArrowLeft') {
        // RTL: left moves visually left => next item in DOM order
        if (col < cols - 1) setSearchFocus(state.searchFocus + 1);
      } else {
        if (col > 0) setSearchFocus(state.searchFocus - 1);
      }
      return;
    }

    if (key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();
      if (isInput) {
        if (state.searchResults.length) {
          setSearchFocus(0);
        }
      } else if (state.searchFocus >= 0) {
        playSearchResult(state.searchFocus);
      } else if (state.searchResults.length) {
        playSearchResult(0);
      }
      return;
    }

    if (key === ' ' && !isInput && state.searchFocus >= 0) {
      e.preventDefault();
      e.stopPropagation();
      playSearchResult(state.searchFocus);
    }
  }

  /* ------------------------------------------------------------------------
     History guard for overlay / player (Back button friendly)
     ------------------------------------------------------------------------ */

  function isOverlayOpen() {
    return state.player.open || state.searchOpen;
  }

  function syncHistoryGuard() {
    try {
      if (isOverlayOpen()) {
        if (!historyGuardOpen) {
          history.pushState({ cineoGuard: true }, '', window.location.href);
          historyGuardOpen = true;
        }
      } else if (historyGuardOpen) {
        historyGuardOpen = false;
        if (history.state && history.state.cineoGuard) history.back();
      }
    } catch (err) {
      /* history may be restricted; keyboard back handling still works */
    }
  }

  /* ------------------------------------------------------------------------
     Fullscreen player: HUD & stream handling
     ------------------------------------------------------------------------ */

  function isFullscreenActive() {
    return !!(document.fullscreenElement || document.webkitFullscreenElement);
  }

  function requestPlayerFullscreen() {
    if (isFullscreenActive()) return;
    const el = els.player;
    try {
      let result;
      if (el.requestFullscreen) result = el.requestFullscreen({ navigationUI: 'hide' });
      else if (el.webkitRequestFullscreen) result = el.webkitRequestFullscreen();
      if (result && result.catch) result.catch(function () { /* stays as fixed full-viewport overlay */ });
    } catch (err) {
      /* fullscreen is an enhancement; the player still covers the viewport */
    }
  }

  function exitPlayerFullscreen() {
    try {
      if (document.fullscreenElement && document.exitFullscreen) {
        const result = document.exitFullscreen();
        if (result && result.catch) result.catch(function () {});
      } else if (document.webkitFullscreenElement && document.webkitExitFullscreen) {
        document.webkitExitFullscreen();
      }
    } catch (err) {
      /* no-op */
    }
  }

  function updatePlayerHud() {
    const p = state.player;
    const ch = p.channel;
    if (!ch) return;

    els.playerTitle.textContent = ch.name;
    els.playerTitle.dir = 'auto';
    els.playerCategory.textContent = ch.category;
    els.playerLiveText.textContent = ch.radio ? 'پخش زندهٔ صوتی' : 'پخش زنده';
    els.playerMeta.textContent = ch.source + ' · ' +
      (ch.radio ? 'صدا · استریم مستقیم' : (/\.m3u8/i.test(ch.url) ? 'HLS · کیفیت تطبیقی' : 'پخش مستقیم'));

    const saved = state.favorites.has(ch.id);
    els.playerFav.classList.toggle('is-saved', saved);
    els.playerFav.setAttribute('aria-pressed', saved ? 'true' : 'false');
    els.playerFav.setAttribute('aria-label', saved ? 'حذف از علاقه‌مندی‌ها' : 'ذخیره در علاقه‌مندی‌ها');

    const len = p.queue.length;
    if (len > 1) {
      const prev = p.queue[mod(p.index - 1, len)];
      const next = p.queue[mod(p.index + 1, len)];
      els.playerPrevName.textContent = prev ? prev.name : '—';
      els.playerNextName.textContent = next ? next.name : '—';
      els.playerPrev.disabled = false;
      els.playerNext.disabled = false;
    } else {
      els.playerPrevName.textContent = '—';
      els.playerNextName.textContent = '—';
      els.playerPrev.disabled = true;
      els.playerNext.disabled = true;
    }
  }

  function updateMuteButton() {
    const muted = state.player.muted;
    els.playerMute.innerHTML = '<svg class="ico" aria-hidden="true"><use href="#' + (muted ? 'i-mute' : 'i-volume') + '"/></svg>';
    els.playerMute.setAttribute('aria-label', muted ? 'باصدا کردن' : 'بی‌صدا');
    els.playerMute.title = muted ? 'باصدا' : 'بی‌صدا';
  }

  function showHud(resetTimer) {
    const p = state.player;
    if (!p.open) return;
    p.hudVisible = true;
    els.player.classList.remove('hud-hidden');
    if (resetTimer) scheduleHudHide();
  }

  function scheduleHudHide() {
    const p = state.player;
    clearTimeout(p.hudTimer);
    if (!p.open || p.error || p.loading || p.needsGesture) return;
    p.hudTimer = setTimeout(function () {
      if (state.player.open && !state.player.error && !state.player.loading && !state.player.needsGesture) {
        state.player.hudVisible = false;
        els.player.classList.add('hud-hidden');
      }
    }, 4200);
  }

  function setPlayerLoading(show, text) {
    const p = state.player;
    p.loading = !!show;
    if (show) {
      els.playerLoadingText.textContent = text || 'در حال اتصال به پخش زنده…';
      els.playerLoading.hidden = false;
      els.playerError.hidden = true;
      els.player.classList.remove('is-error');
      showHud(false);
    } else {
      els.playerLoading.hidden = true;
    }
  }

  function clearPlayerError() {
    const p = state.player;
    p.error = null;
    p.needsGesture = false;
    els.playerError.hidden = true;
    els.player.classList.remove('is-error');
  }

  function showPlayerError(message) {
    const p = state.player;
    if (!p.open) return;
    p.error = message || 'این کانال در حال حاضر در دسترس نیست.';
    p.loading = false;
    clearTimeout(p.watchdog);
    clearTimeout(p.playTimer);
    els.playerLoading.hidden = true;
    els.playerErrorText.textContent = p.error;
    els.playerError.hidden = false;
    els.player.classList.add('is-error');
    showHud(false);
  }

  function buildHlsErrorText(data) {
    const code = data && data.response && data.response.code;
    if (code === 403 || code === 401) {
      return 'این جریان در منطقهٔ شبکهٔ فعلی مسدود شده یا اجازهٔ دسترسی ندارد (کد ' + toFaDigits(code) + '). کانال دیگری را امتحان کنید.';
    }
    if (code === 404) {
      return 'نشانی این کانال دیگر در دسترس نیست (کد ۴۰۴). کانال دیگری را امتحان کنید.';
    }
    if (data && data.type === 'networkError') {
      return 'اتصال به سرور این کانال برقرار نشد؛ ممکن است موقتاً قطع باشد یا شبکهٔ فعلی آن را مسدود کند.';
    }
    if (data && data.type === 'mediaError') {
      return 'جریان این کانال قابل پخش نیست یا فرمت آن پشتیبانی نمی‌شود. کانال دیگری را امتحان کنید.';
    }
    return 'این کانال در حال حاضر از شبکهٔ فعلی در دسترس نیست. کانال دیگری را امتحان کنید.';
  }

  function handleHlsError(data) {
    const p = state.player;
    if (!p.open || !data || !data.fatal) return;

    if (!p.retried && data.type === 'networkError') {
      p.retried = true;
      try { if (p.hls) p.hls.startLoad(); } catch (err) { /* no-op */ }
      clearTimeout(p.retryTimer);
      p.retryTimer = setTimeout(function () {
        if (state.player.open && state.player.loading && !state.player.error) {
          showPlayerError(buildHlsErrorText(data));
        }
      }, 2800);
      return;
    }

    if (!p.retried && data.type === 'mediaError') {
      p.retried = true;
      try {
        if (p.hls) {
          p.hls.recoverMediaError();
          return;
        }
      } catch (err) {
        /* fall through to error */
      }
    }

    showPlayerError(buildHlsErrorText(data));
  }

  function handlePlayRejection(err) {
    const p = state.player;
    if (!p.open) return;

    if (err && err.name === 'NotAllowedError') {
      p.needsGesture = true;
      showPlayerError('مرورگر برای شروع صدا اجازهٔ تأیید می‌خواهد؛ OK یا دکمهٔ «تلاش دوباره» را بزنید.');
      return;
    }

    if (err && err.name !== 'AbortError' && p.loading && !p.error) {
      clearTimeout(p.playTimer);
      p.playTimer = setTimeout(function () {
        if (state.player.open && state.player.loading && !state.player.error) {
          showPlayerError('پخش آغاز نشد. دوباره تلاش کنید یا کانال دیگری را امتحان کنید.');
        }
      }, 3000);
    }
  }

  function attemptPlay() {
    const p = state.player;
    if (!p.open) return;
    p.needsGesture = false;

    let promise;
    try {
      promise = els.playerVideo.play();
    } catch (err) {
      handlePlayRejection(err);
      return;
    }
    if (promise && promise.catch) promise.catch(handlePlayRejection);
  }

  function cleanupStream() {
    const p = state.player;
    clearTimeout(p.watchdog);
    clearTimeout(p.retryTimer);
    clearTimeout(p.playTimer);
    clearTimeout(p.hudTimer);

    if (p.hls) {
      try { p.hls.destroy(); } catch (err) { /* no-op */ }
      p.hls = null;
    }

    const video = els.playerVideo;
    try { video.pause(); } catch (err) { /* no-op */ }
    video.removeAttribute('src');
    try { video.load(); } catch (err) { /* no-op */ }
    p.ignoreVideoErrorUntil = Date.now() + 350;
  }

  function startStream(ch) {
    const p = state.player;
    if (!p.open || !ch) return;

    p.token += 1;
    const token = p.token;

    cleanupStream();
    p.channel = ch;
    p.retried = false;
    p.needsGesture = false;
    p.error = null;

    els.playerTitle.textContent = ch.name;
    els.playerTitle.dir = 'auto';
    updatePlayerHud();
    setPlayerLoading(true, ch.radio ? 'در حال اتصال به رادیو…' : 'در حال اتصال به پخش زنده…');
    clearPlayerError();
    p.loading = true;
    showHud(false);

    const video = els.playerVideo;
    video.muted = p.muted;
    video.volume = 1;
    video.style.display = ch.radio ? 'none' : 'block';
    els.playerRadioBg.hidden = !ch.radio;

    if (ch.radio) {
      els.playerRadioMono.textContent = ch.mono;
      els.playerRadioBg.style.setProperty('--p-g1', ch.palette.g1);
      els.playerRadioBg.style.setProperty('--p-g2', ch.palette.g2);
      els.playerRadioBg.style.setProperty('--p-glow', ch.palette.glow);
    }

    const HlsClass = window.Hls;
    const isHls = /\.m3u8/i.test(ch.url);

    if (isHls && HlsClass && typeof HlsClass.isSupported === 'function' && HlsClass.isSupported()) {
      try {
        const hls = new HlsClass({
          enableWorker: true,
          lowLatencyMode: false,
          backBufferLength: 30,
          manifestLoadingTimeOut: 14000,
          manifestLoadingMaxRetry: 1,
          manifestLoadingRetryDelay: 600,
          levelLoadingTimeOut: 14000,
          fragLoadingTimeOut: 20000,
          startFragPrefetch: true
        });
        p.hls = hls;

        hls.on(HlsClass.Events.MANIFEST_PARSED, function () {
          if (state.player.token === token && state.player.open) attemptPlay();
        });

        hls.on(HlsClass.Events.ERROR, function (event, data) {
          if (state.player.token === token && state.player.open) handleHlsError(data);
        });

        hls.loadSource(ch.url);
        hls.attachMedia(video);
      } catch (err) {
        showPlayerError('راه‌اندازی پخش HLS ممکن نشد. دوباره تلاش کنید یا کانال دیگری را امتحان کنید.');
        return;
      }
    } else if (isHls && video.canPlayType && video.canPlayType('application/vnd.apple.mpegurl')) {
      video.src = ch.url;
      video.load();
      attemptPlay();
    } else {
      video.src = ch.url;
      video.load();
      attemptPlay();
    }

    clearTimeout(p.watchdog);
    p.watchdog = setTimeout(function () {
      if (state.player.open && state.player.token === token && state.player.loading && !state.player.error) {
        showPlayerError('اتصال به این جریان بیش از حد طول کشید. اتصال شبکه را بررسی کنید یا دوباره تلاش کنید.');
      }
    }, 18000);
  }

  function syncHeroToChannel(ch) {
    if (!ch) return;
    const idx = state.list.findIndex(function (item) { return item.id === ch.id; });
    if (idx >= 0 && idx !== state.focusIndex) {
      state.focusIndex = idx;
      updateRibbonLayout();
      updateHero();
      syncFocusClasses();
    }
  }

  function openPlayer(ch, options) {
    if (!ch) return;
    const opts = options || {};
    const p = state.player;

    let queue = Array.isArray(opts.queue) && opts.queue.length ? opts.queue.slice() : state.list.slice();
    let idx = -1;
    if (Array.isArray(opts.queue) && typeof opts.index === 'number' && opts.index >= 0 && opts.index < queue.length && queue[opts.index].id === ch.id) {
      idx = opts.index;
    } else {
      idx = queue.findIndex(function (item) { return item.id === ch.id; });
    }
    if (idx < 0) {
      queue = [ch].concat(queue.filter(function (item) { return item.id !== ch.id; }));
      idx = 0;
    }

    p.open = true;
    p.queue = queue;
    p.index = idx;
    p.channel = ch;
    p.retried = false;
    p.loading = true;
    p.error = null;
    p.needsGesture = false;
    p.hudVisible = true;
    p.wasFullscreen = false;

    els.player.hidden = false;
    els.player.classList.remove('hud-hidden', 'is-error');
    document.body.classList.add('player-open');

    updateRecent(ch.id);
    syncHeroToChannel(ch);
    updatePlayerHud();
    updateMuteButton();
    syncHistoryGuard();

    requestPlayerFullscreen();
    startStream(ch);
    showHud(false);
  }

  function retryPlayerPlayback() {
    const p = state.player;
    if (!p.open || !p.channel) return;

    if (p.needsGesture) {
      clearPlayerError();
      p.loading = true;
      setPlayerLoading(true, 'در حال شروع پخش…');
      showHud(false);
      let promise;
      try {
        promise = els.playerVideo.play();
      } catch (err) {
        handlePlayRejection(err);
        return;
      }
      if (promise && promise.catch) promise.catch(handlePlayRejection);
      return;
    }

    startStream(p.channel);
    showHud(true);
  }

  function zapPlayer(step) {
    const p = state.player;
    if (!p.open || p.queue.length < 2) return;

    p.index = mod(p.index + step, p.queue.length);
    const ch = p.queue[p.index];
    if (!ch) return;

    updateRecent(ch.id);
    syncHeroToChannel(ch);
    startStream(ch);
    showHud(true);
  }

  function toggleMute() {
    const p = state.player;
    if (!p.open) return;
    p.muted = !p.muted;
    els.playerVideo.muted = p.muted;
    updateMuteButton();
    showToast(p.muted ? 'صدا قطع شد' : 'صدا روشن شد');
    showHud(true);
  }

  function closePlayer(options) {
    const p = state.player;
    if (!p.open) return;

    const fromHistory = !!(options && options.fromHistory);
    const lastChannel = p.channel;

    p.open = false;
    p.token += 1;
    p.wasFullscreen = false;
    cleanupStream();

    els.player.hidden = true;
    els.player.classList.remove('hud-hidden', 'is-error');
    document.body.classList.remove('player-open');
    exitPlayerFullscreen();

    if (!fromHistory) syncHistoryGuard();

    if (lastChannel) {
      const idx = state.list.findIndex(function (item) { return item.id === lastChannel.id; });
      if (idx >= 0) {
        state.focusIndex = idx;
        state.region = 'ribbon';
        updateRibbonLayout();
        updateHero();
        syncFocusClasses();
      } else {
        // Played from search and the channel isn't in the current category:
        // show it as the first item of the personalized home view.
        state.navKey = 'home';
        state.region = 'ribbon';
        buildList();
        const found = state.list.findIndex(function (item) { return item.id === lastChannel.id; });
        state.focusIndex = found >= 0 ? found : (state.list.length ? 0 : -1);
        renderNavActive();
        buildRibbonDom();
        updateHero();
        syncFocusClasses();
      }
    } else {
      state.region = 'ribbon';
      syncFocusClasses();
    }
  }

  function handlePlayerKey(e) {
    const key = e.key;
    const handled = key === 'Escape' || key === 'Backspace' || CLOSE_BACK_KEYS.indexOf(key) !== -1 ||
      key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown' ||
      key === 'Enter' || key === ' ' || key === 'm' || key === 'M';

    if (handled) {
      e.preventDefault();
      e.stopPropagation();
    }

    if (key === 'Escape' || key === 'Backspace' || CLOSE_BACK_KEYS.indexOf(key) !== -1) {
      closePlayer();
      return;
    }
    if (key === 'ArrowLeft') {
      zapPlayer(1); // RTL natural zapping: left = next channel
      return;
    }
    if (key === 'ArrowRight') {
      zapPlayer(-1); // right = previous channel
      return;
    }
    if (key === 'm' || key === 'M') {
      toggleMute();
      return;
    }
    if (key === 'Enter' || key === ' ') {
      if (state.player.error || state.player.needsGesture) {
        retryPlayerPlayback();
      } else {
        showHud(true);
      }
      return;
    }
    if (key === 'ArrowUp' || key === 'ArrowDown') {
      showHud(true);
    }
  }

  /* ------------------------------------------------------------------------
     Global keyboard / D-pad handling
     ------------------------------------------------------------------------ */

  function moveHorizontal(dir) {
    // dir === +1 means ArrowLeft (forward visually in RTL)
    if (state.region === 'ribbon') {
      if (!state.list.length) return;
      setFocusIndex(state.focusIndex + dir);
      return;
    }

    if (state.region === 'hero') {
      if (!state.list.length) return;
      state.heroFocus = clamp(state.heroFocus + dir, 0, 1);
      syncFocusClasses();
      return;
    }

    if (state.region === 'nav') {
      const items = getNavFocusEls();
      if (!items.length) return;
      state.navFocus = mod(state.navFocus + dir, items.length);
      setRegion('nav');
    }
  }

  function moveVertical(dir) {
    // dir === -1 means ArrowUp, +1 means ArrowDown
    if (dir < 0) {
      if (state.region === 'ribbon') {
        state.heroFocus = 0;
        setRegion('hero');
      } else if (state.region === 'hero') {
        state.navFocus = activeNavFocusIndex();
        setRegion('nav');
      }
      return;
    }

    if (state.region === 'nav') {
      if (!state.list.length && state.navKey !== 'favorites') return;
      state.heroFocus = 0;
      setRegion('hero');
    } else if (state.region === 'hero') {
      setRegion('ribbon');
    }
  }

  function activateFocused() {
    if (state.region === 'ribbon') {
      playCurrentFromList();
      return;
    }

    if (state.region === 'hero') {
      if (!state.list.length) {
        els.emptyGoHome.click();
        return;
      }
      if (state.heroFocus === 0) playCurrentFromList();
      else toggleFavorite(currentChannel());
      return;
    }

    if (state.region === 'nav') {
      const items = getNavFocusEls();
      const el = items[state.navFocus];
      if (!el) return;
      if (el === els.searchTrigger) openSearch();
      else if (el.dataset && el.dataset.key) activateNav(el.dataset.key);
    }
  }

  function playCurrentFromList() {
    const ch = currentChannel();
    if (!ch) return;
    openPlayer(ch, {
      queue: state.list,
      index: state.focusIndex
    });
  }

  function handleGlobalKey(e) {
    if (e.altKey || e.ctrlKey || e.metaKey) return;

    if (state.player.open) {
      handlePlayerKey(e);
      return;
    }

    if (state.searchOpen) {
      handleSearchKey(e);
      return;
    }

    const key = e.key;
    const backLike = key === 'Escape' || key === 'Backspace' || CLOSE_BACK_KEYS.indexOf(key) !== -1;

    if (backLike) {
      e.preventDefault();
      e.stopPropagation();
      if (state.region !== 'ribbon') {
        setRegion('ribbon');
      } else if (document.activeElement && document.activeElement.blur) {
        document.activeElement.blur();
      }
      return;
    }

    if (key === 'ArrowLeft' || key === 'ArrowRight' || key === 'ArrowUp' || key === 'ArrowDown' || key === 'Enter') {
      e.preventDefault();
      e.stopPropagation();

      if (key === 'ArrowLeft') moveHorizontal(1);
      else if (key === 'ArrowRight') moveHorizontal(-1);
      else if (key === 'ArrowUp') moveVertical(-1);
      else if (key === 'ArrowDown') moveVertical(1);
      else if (key === 'Enter') activateFocused();
    }
  }

  /* ------------------------------------------------------------------------
     Event binding
     ------------------------------------------------------------------------ */

  function bindEvents() {
    els.searchTrigger.addEventListener('click', function () { openSearch(); });
    els.emptyGoHome.addEventListener('click', function () { activateNav('home'); });

    els.heroPlay.addEventListener('click', function () { playCurrentFromList(); });
    els.heroSave.addEventListener('click', function () { toggleFavorite(currentChannel()); });

    els.searchInput.addEventListener('input', function () {
      state.searchQuery = els.searchInput.value;
      state.searchFocus = -1;
      renderSearchResults();
    });

    els.searchInput.addEventListener('focus', function () {
      state.searchFocus = -1;
      syncSearchFocus();
    });

    els.searchClear.addEventListener('click', function () {
      els.searchInput.value = '';
      state.searchQuery = '';
      state.searchFocus = -1;
      renderSearchResults();
      els.searchInput.focus();
    });

    els.searchClose.addEventListener('click', function () { closeSearch(); });

    els.searchOverlay.addEventListener('click', function (e) {
      if (e.target === els.searchOverlay) closeSearch();
    });

    els.searchResults.addEventListener('click', function (e) {
      const card = e.target.closest ? e.target.closest('.result-card') : null;
      if (!card) return;
      const idx = Number(card.dataset.index);
      if (!Number.isNaN(idx)) playSearchResult(idx);
    });

    els.playerClose.addEventListener('click', function () { closePlayer(); });
    els.playerRetry.addEventListener('click', function () { retryPlayerPlayback(); });
    els.playerPrev.addEventListener('click', function () { zapPlayer(-1); showHud(true); });
    els.playerNext.addEventListener('click', function () { zapPlayer(1); showHud(true); });
    els.playerFav.addEventListener('click', function () {
      const ch = state.player.channel;
      if (ch) {
        toggleFavorite(ch);
        updatePlayerHud();
        showHud(true);
      }
    });
    els.playerMute.addEventListener('click', function () { toggleMute(); });

    els.playerVideo.addEventListener('playing', function () {
      const p = state.player;
      if (!p.open) return;
      p.loading = false;
      p.needsGesture = false;
      p.error = null;
      clearTimeout(p.watchdog);
      clearTimeout(p.playTimer);
      clearTimeout(p.retryTimer);
      els.playerLoading.hidden = true;
      els.playerError.hidden = true;
      els.player.classList.remove('is-error');
      showHud(true);
    });

    els.playerVideo.addEventListener('waiting', function () {
      const p = state.player;
      if (!p.open || p.error || p.needsGesture) return;
      if (!p.loading) setPlayerLoading(true, 'در حال بارگذاری…');
      clearTimeout(p.hudTimer);
    });

    els.playerVideo.addEventListener('error', function () {
      const p = state.player;
      if (!p.open || p.error || Date.now() < p.ignoreVideoErrorUntil) return;
      const hasSource = !!(els.playerVideo.getAttribute('src') || p.hls);
      if (!hasSource) return;
      showPlayerError('پخش این جریان در دسترس نیست یا مرورگر نمی‌تواند آن را پخش کند. کانال دیگری را امتحان کنید.');
    });

    els.playerVideo.addEventListener('click', function () {
      if (state.player.open) showHud(true);
    });
    els.playerRadioBg.addEventListener('click', function () {
      if (state.player.open) showHud(true);
    });

    els.player.addEventListener('mousemove', function () {
      if (state.player.open) showHud(true);
    });

    window.addEventListener('keydown', handleGlobalKey, true);

    document.addEventListener('fullscreenchange', onFullscreenChange);
    document.addEventListener('webkitfullscreenchange', onFullscreenChange);

    window.addEventListener('popstate', function () {
      if (!state.player.open && !state.searchOpen) {
        historyGuardOpen = false;
        return;
      }
      historyGuardOpen = false;
      if (state.player.open) closePlayer({ fromHistory: true });
      else if (state.searchOpen) closeSearch({ fromHistory: true });
    });

    window.addEventListener('resize', function () {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(function () {
        updateRibbonLayout();
        if (state.searchOpen) syncSearchFocus();
        syncFocusClasses();
      }, 120);
    });

    const ribbonZone = document.querySelector('.ribbon-zone');
    if (ribbonZone) {
      ribbonZone.addEventListener('wheel', function (e) {
        if (state.player.open || state.searchOpen) return;
        const now = Date.now();
        if (now < wheelLock) return;
        const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        if (Math.abs(delta) < 8) return;
        if (state.region !== 'ribbon') {
          if (state.list.length) state.region = 'ribbon';
          syncFocusClasses();
        }
        wheelLock = now + 160;
        setFocusIndex(state.focusIndex + (delta > 0 ? -1 : 1));
        e.preventDefault();
      }, { passive: false });
    }
  }

  function onFullscreenChange() {
    const fullscreen = isFullscreenActive();
    if (fullscreen) {
      if (state.player.open) state.player.wasFullscreen = true;
      return;
    }

    const wasFullscreen = state.player.wasFullscreen;
    state.player.wasFullscreen = false;
    if (wasFullscreen && state.player.open) {
      closePlayer();
    }
  }

  /* ------------------------------------------------------------------------
     Init
     ------------------------------------------------------------------------ */

  function init() {
    prepareChannels();
    loadStoredState();
    buildNav();
    bindEvents();

    state.navKey = 'home';
    state.region = 'ribbon';
    state.heroFocus = 0;
    state.navFocus = 0;

    buildList();
    state.focusIndex = state.list.length ? 0 : -1;

    buildRibbonDom();
    updateHero();
    syncFocusClasses();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
