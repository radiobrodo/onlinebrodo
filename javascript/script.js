document.addEventListener('DOMContentLoaded', () => {

    // ==========================================
    // 0. SETTINGS: the things you're most likely to change
    // ==========================================
    // Links: leave one empty ('') to hide it everywhere on the site.
    // TODO(switch-over): the Instagram, Mixcloud, donate and email below are still Radio Mantis's.
    // Change them here when the Radio Brodo accounts exist (see README, "Switching over").
    const SETTINGS = {
        name: 'Radio Brodo',
        // The schedule sheet's Start/End times are wall-clock times in this timezone.
        // (Rome and Copenhagen share the same clock all year, so old rows stay correct.)
        timezone: 'Europe/Rome',
        // The Google Sheet with the "Schedule" and "Residents" tabs
        sheetId: '1OhiyukdiE9ZdmLHTI0nnnKosPXwnOXUJ4t5uh5c4HYE',
        // AzuraCast: the live stream and the now-playing API (station 2)
        stream: '/listen/radiomantis/radio.mp3',
        nowPlaying: '/api/nowplaying/2',
        // Mixcloud account the archive comes from: mixcloud.com/<this>
        mixcloudUser: 'radiobrodo',
        // Live video from Owncast (see video/README.md). page: Owncast's address, for the player.
        // status: the address on this site that Nginx Proxy Manager forwards to Owncast's
        // /api/status. Set page to '' to switch the video off.
        video: {
            page: 'https://video.radiobrodo.com',
            status: '/owncast-status',
        },
        // Guests: their face shows on the schedule (and on the phone's on-air card while they
        // play), but they get no page under residents. `name` must match how they're written in
        // the sheet's DJ column (capitals and accents don't matter); add other spellings in
        // `aliases`, separated by commas. Photos go in css/pictures/guests/ (square, ~400×400).
        guests: [
            { name: 'Bobo', photo: 'bobo.jpg' },
            { name: 'SARA XXX', photo: 'sara-xxx.jpg' },
        ],
        links: {
            instagram: 'https://www.instagram.com/radiobrodo',
            mixcloud: 'https://www.mixcloud.com/radiobrodo/',
            donate: 'https://buymeacoffee.com/radiobrodo',
            email: 'play@radiobrodo.com',
        },
    };

    // ==========================================
    // 1. CONSTANTS & GLOBAL STATE
    // ==========================================
    // The Google Sheet is the single source of truth for show/DJ names.
    // Tabs: "Schedule" (the shows) and "Residents". If you rename a tab, change it here too.
    const SHEET_URL = `https://opensheet.elk.sh/${SETTINGS.sheetId}/Schedule`;
    const RESIDENTS_URL = `https://opensheet.elk.sh/${SETTINGS.sheetId}/Residents`;
    const MIXCLOUD_URL = `https://api.mixcloud.com/${encodeURIComponent(SETTINGS.mixcloudUser)}/cloudcasts/?limit=100`;

    const SCHEDULE_MAX_AGE_MS = 10 * 60 * 1000; // re-fetch the sheet at most every 10 minutes
    const SET_BREAK_MS = 30 * 60 * 1000;         // a break this short between two sets still counts as on air
    const PAST_SHOWS_PAGE = 24;                  // how many past shows to show at a time

    let masterScheduleData = [];
    let scheduleFetchedAt = 0;
    let schedulePromise = null;
    let scheduleError = false;
    let chatInitialized = false;

    // Used until the Residents tab exists in the sheet. Same columns as the tab.
    const RESIDENTS_FALLBACK = [
        { Name: 'Bee Suave',   Slug: 'beesuave',    City: 'Turin',       Aliases: 'bee suave, beesuave, sangwich' },
        { Name: 'biancah',     Slug: 'biancah',     City: 'São Paulo',   Aliases: 'biancah, bianca abad' },
        { Name: 'darbydarby',  Slug: 'darbydarby',  City: 'New York',    Aliases: 'darbydarby, critical conditioner' },
        { Name: 'Fodongophon', Slug: 'fodongophon', City: 'Hamburg',     Aliases: 'fodongophon, trip recovery service, sunday service, kraüt & ruben, kraut ruben, krautruben' },
        { Name: 'heatsink',    Slug: 'heatsink',    City: 'Los Angeles', Aliases: 'heatsink, rhythmism' },
        { Name: 'luca',        Slug: 'luca',        City: 'São Paulo',   Aliases: 'luca' },
        { Name: 'shweiri',     Slug: 'shweiri',     City: 'Boston',      Aliases: 'shweiri, dj shweiri, watercast' },
        { Name: 'Sideroom',    Slug: 'sideroom',    City: 'Bangalore',   Aliases: 'sideroom, side room, in too deep' },
        { Name: 'splenda',     Slug: 'splenda',     City: 'Los Angeles', Aliases: 'splenda, wyd' },
    ];

    const GUESTS = (SETTINGS.guests || []).map(toGuest);
    let archive = [];              // every Mixcloud upload, newest first (cached for the whole visit)
    let archivePromise = null;
    let residents = null;          // normalised resident records
    let residentsPromise = null;
    let pastShowsShown = 0;        // how many cards the past-shows page is showing

    let widget = null;             // Mixcloud widget API object, when available
    let widgetApiPromise = null;
    let dockedKey = '';            // the archived show open in the bottom player

    // On air or off air, worked out in renderStrip(). live: true / false / null (not known yet)
    let liveState = { live: null, current: null, next: null, streamer: '' };
    let azuracastLive = null;      // { name } while a DJ is connected to AzuraCast, else null
    let azuracastChecked = false;
    let videoLive = false;         // is Owncast showing a live video?
    let videoTitle = '';           // the stream title set in Owncast
    let shownPath = location.pathname + location.search;   // the page #app-frame is showing
    let scheduleInView = false;    // home page: is this week's schedule on screen?
    let scheduleObserver = null;

    const PLAY_ICONS =
        '<svg class="i-play" viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5 L18.5 12 L8 18.5 Z" fill="currentColor" stroke="currentColor" stroke-width="2.5" stroke-linejoin="round"></path></svg>' +
        '<svg class="i-pause" viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="4" width="5" height="16" rx="1.5" fill="currentColor"></rect><rect x="14" y="4" width="5" height="16" rx="1.5" fill="currentColor"></rect></svg>';
    const LOGO = 'css/pictures/logo-gold.svg';
    // Where the pasta letters of the show's name float in the bowl: left %, top %, size, tilt
    const SPOTS = [[70.6, 64.1, 8.33, -13], [16.6, 54.8, 8.33, 1], [74.5, 20.1, 7.92, -20], [51.4, 75.4, 8.33, 6],
        [27, 27.4, 7.5, -20], [89, 51.3, 8.75, -1], [30.3, 66.9, 9.38, -34], [54, 17.4, 9.17, -34], [73.2, 82.5, 8.54, -28],
        [22.7, 44.2, 8.13, 28], [78.7, 33.1, 9.38, 31], [39, 86.1, 9.38, 31], [62, 47, 8.5, -8], [36, 45, 8.8, 14]];


    // ==========================================
    // 2. INITIALIZATION
    // ==========================================

    initOnce();
    init();

    // Poll now-playing every 15s, but not while the tab is in the background.
    setInterval(() => {
        if (document.visibilityState === 'visible') updateRadioData();
    }, 15000);
    document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible') updateRadioData();
    });

    // Things outside #app-frame (header, menu, footer, chat, players): set up once per visit
    function initOnce() {
        applyLinks(document);
        initMenu();
        initAudioPlayer();
        initDock();
        initChat();
        document.addEventListener('click', onDocumentClick);
        loadResidents().then(() => renderStrip());   // residents' photos go in the schedule and the on-air card
        updateRadioData();
    }

    // Things inside #app-frame: set up again after every page change
    function init() {
        const frame = document.getElementById('app-frame');
        applyLinks(frame);
        watchSchedule();
        setCurrentNav();
        renderStrip();             // draws the home page's bowl and card with what we already know
        loadGlobalSchedule();
        loadPastShows();
        loadLatestShows();
        loadResidentsGrid();
        loadResidentPage();
    }

    // Underline the menu link for where we are. On the home page that's "schedule"
    // while the schedule is on screen, and "home" the rest of the time.
    function setCurrentNav() {
        const here = normalizePath(window.location.pathname);
        const onSchedule = here === '/' && scheduleInView;
        document.querySelectorAll('.site-nav a[href^="/"]').forEach((link) => {
            const url = new URL(link.href);
            let current = false;
            if (url.hash === '#schedule') current = onSchedule ? 'location' : false;
            else if (!url.hash && normalizePath(url.pathname) === here) current = onSchedule ? false : 'page';
            if (current) link.setAttribute('aria-current', current);
            else link.removeAttribute('aria-current');
        });
    }

    // Notice when the schedule scrolls into the middle of the screen (home page only)
    function watchSchedule() {
        if (scheduleObserver) { scheduleObserver.disconnect(); scheduleObserver = null; }
        const card = document.getElementById('schedule');
        scheduleInView = !!card && location.hash === '#schedule';
        if (!card || !('IntersectionObserver' in window)) return;
        scheduleObserver = new IntersectionObserver((entries) => {
            const inView = entries[entries.length - 1].isIntersecting;
            if (inView === scheduleInView) return;
            scheduleInView = inView;
            setCurrentNav();
        }, { rootMargin: '-35% 0px -35% 0px' });
        scheduleObserver.observe(card);
    }
    function normalizePath(path) {
        if (/^\/resident(\.html)?$/.test(path)) return '/residents';
        return path.replace(/\/index\.html$/, '/').replace(/\.html$/, '').replace(/(.)\/$/, '$1') || '/';
    }

    // Fill every [data-link] from SETTINGS.links; hide the ones left empty
    function applyLinks(root) {
        if (!root) return;
        root.querySelectorAll('[data-link]').forEach((node) => {
            const key = node.dataset.link;
            const value = String(SETTINGS.links[key] || '').trim();
            node.hidden = !value;
            if (!value) return;
            const a = node.tagName === 'A' ? node : node.querySelector('a');
            if (!a) return;
            if (key === 'email') { a.href = `mailto:${value}`; a.textContent = value; }
            else a.href = value;
        });
    }

    // Phone menu: a full-screen sheet
    function initMenu() {
        const toggle = document.getElementById('menu-toggle');
        const close = document.getElementById('menu-close');
        if (!toggle || !close) return;
        toggle.addEventListener('click', () => setMenuOpen(true));
        close.addEventListener('click', () => setMenuOpen(false, true));
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && isMenuOpen()) setMenuOpen(false, true);
        });
        // Growing the window past the phone layout closes it
        const wide = window.matchMedia('(min-width: 900px)');
        const onWide = (m) => { if (m.matches) setMenuOpen(false); };
        if (wide.addEventListener) wide.addEventListener('change', onWide);
        else if (wide.addListener) wide.addListener(onWide);
    }
    function isMenuOpen() {
        const sheet = document.getElementById('menu-sheet');
        return !!sheet && !sheet.hidden;
    }
    function setMenuOpen(open, returnFocus) {
        const sheet = document.getElementById('menu-sheet');
        const toggle = document.getElementById('menu-toggle');
        if (!sheet || !toggle || open === isMenuOpen()) return;
        sheet.hidden = !open;
        toggle.setAttribute('aria-expanded', String(open));
        document.documentElement.classList.toggle('menu-open', open);
        // Keep keyboard focus inside the sheet while it's open
        const site = document.querySelector('.site');
        if (site) site.inert = open;
        if (open) document.getElementById('menu-close').focus();
        else if (returnFocus) toggle.focus();
    }

    // One click handler for the whole page: buttons and links come and go with page changes
    function onDocumentClick(e) {
        const t = e.target instanceof Element ? e.target : null;
        if (!t) return;
        let n;
        if (t.closest('[data-listen]')) { toggleLive(); return; }
        if (t.closest('[data-watch]')) { startVideo(); return; }
        if ((n = t.closest('[data-key]'))) {
            const key = n.dataset.key;
            if (dockedKey && dockedKey === key) closeDock();
            else {
                const show = archive.find((s) => s.key === key);
                if (show) playArchived(show);
            }
            return;
        }
        if ((n = t.closest('a[href]'))) onLinkClick(e, n);
    }

    // ==========================================
    // 3. RADIO PLAYER FUNCTIONS
    // ==========================================

    function initAudioPlayer() {
        const audioStream = document.getElementById('radio-stream');
        if (!audioStream) return;
        // The OS (lock screen, headphones) can pause or play it too
        audioStream.addEventListener('pause', syncButtons);
        audioStream.addEventListener('playing', syncButtons);
        syncButtons();
    }

    function toggleLive() {
        const audioStream = document.getElementById('radio-stream');
        if (!audioStream) return;
        if (audioStream.paused) {
            pauseArchived(); // one thing at a time
            stopVideo();
            // Re-attach the stream URL right BEFORE playing to guarantee the live edge
            audioStream.src = SETTINGS.stream;
            audioStream.load();
            audioStream.play()
                .catch((err) => console.error("Couldn't start the stream:", err))
                .finally(syncButtons);
        } else {
            audioStream.pause();
            // Completely wipe the source so the browser stops downloading dead data
            audioStream.removeAttribute('src');
            audioStream.load();
        }
        syncButtons();
    }

    // Keep every play button's look and screen-reader label in step with what's playing
    function syncButtons() {
        const audioStream = document.getElementById('radio-stream');
        const playing = !!audioStream && !audioStream.paused;
        document.querySelectorAll('[data-listen]').forEach((b) => {
            b.setAttribute('aria-pressed', String(playing));
            if (b.classList.contains('disc')) b.setAttribute('aria-label', playing ? 'Pause the live stream' : 'Listen live');
        });
        // Lets the page react while the stream plays (bubbles and steam in the bowl)
        document.documentElement.toggleAttribute('data-playing', playing);
        document.querySelectorAll('[data-key]').forEach((b) => {
            b.setAttribute('aria-pressed', String(!!dockedKey && b.dataset.key === dockedKey));
        });
    }

    // The site is "on air" only:
    //  - while a show in the schedule sheet is running (from its Start to its End), or
    //  - while a DJ is connected to AzuraCast (even outside the schedule), or
    //  - while the Owncast video is live.
    // A short break between two sets (up to SET_BREAK_MS) still counts as on air, so the
    // site doesn't flicker between back-to-back shows. The rest of the time it's "off air",
    // with when the next live is and a countdown.
    async function updateRadioData() {
        await Promise.all([checkAzuracast(), checkVideo()]);
        azuracastChecked = true;
        renderStrip();
    }

    async function checkAzuracast() {
        try {
            const response = await fetch(SETTINGS.nowPlaying, { cache: 'no-store' });
            const radioData = await response.json();
            azuracastLive = (radioData.live && radioData.live.is_live)
                ? { name: radioData.live.streamer_name || '' } : null;
        } catch (error) {
            console.error("Couldn't fetch radio data.", error);
            azuracastLive = null;
        }
    }

    // Is the Owncast video live? Any problem counts as "no video".
    async function checkVideo() {
        const video = SETTINGS.video || {};
        if (!video.page || !video.status) { videoLive = false; return; }
        try {
            const response = await fetch(video.status, { cache: 'no-store' });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const status = await response.json();
            videoLive = status.online === true;
            videoTitle = String(status.streamTitle || '').trim();
        } catch (error) {
            videoLive = false;
        }
    }

    function renderStrip() {
        const upcoming = getUpcomingShows(10, 120);
        const current = upcoming.find((o) => o.live) || null;
        const now = Date.now();
        const nearby = getOccurrences(-1, 1);
        const justEnded = nearby.some((o) => o.end <= now && now - o.end <= SET_BREAK_MS);
        const startingSoon = nearby.find((o) => o.start > now && o.start - now <= SET_BREAK_MS) || null;
        const inBreak = !current && justEnded && !!startingSoon;   // between two back-to-back sets
        const scheduleKnown = !!scheduleFetchedAt || scheduleError;

        let live;
        if (azuracastLive || videoLive || current || inBreak) live = true;
        else if (scheduleKnown && azuracastChecked) live = false;
        else live = null;  // still loading: show neither on air nor off air yet

        const next = live ? (inBreak ? startingSoon : null) : (upcoming.find((o) => !o.live) || null);
        const streamer = (azuracastLive && azuracastLive.name) || (videoLive ? (videoTitle || SETTINGS.name) : '');
        liveState = { live, current, next, streamer };

        const root = document.documentElement;
        if (live === null) root.removeAttribute('data-live');
        else root.dataset.live = String(live);
        root.dataset.video = String(videoLive);
        if (!videoLive) stopVideo();

        // Off air. Only stop a listener's stream once we actually know the
        // schedule (so a slow or failed sheet never cuts anyone off).
        if (live === false && scheduleFetchedAt) stopLive();
        if (live) setMediaSession(current ? current.show : null, liveState.streamer);

        renderBarTitle();
        renderHero();
        renderScheduleViews();
    }

    // The top bar: what's on, or when the next live is
    function renderBarTitle() {
        const bar = document.getElementById('main-player-text');
        if (!bar) return;
        const { live, current, next, streamer } = liveState;
        let main = '', small = '';
        if (live) {
            const focus = current || next;
            if (current || !streamer) {
                if (focus) {
                    main = showTitle(focus.show);
                    small = [focus.show.Show && focus.show.DJ ? `w/ ${focus.show.DJ}` : '',
                        current ? '' : `from ${hm(focus.start)}`].filter(Boolean).join(' · ');
                }
            } else main = streamer;
        } else if (live === false) {
            main = next ? `next live ${relDay(next.start)}${isWithinTwoDays(next.start) ? ` at ${hm(next.start)}` : ''}` : 'back soon';
        }
        const sig = `${main}|${small}`;
        if (bar.dataset.sig === sig) return;
        bar.dataset.sig = sig;
        bar.textContent = main ? `${main} ` : '';
        if (small) bar.appendChild(el('small', '', small));
        bar.title = `${main} ${small}`.trim();
    }

    // Home page: the bowl (wide screens) and the on-air card (phones)
    function renderHero() {
        const { live, current, next, streamer } = liveState;
        if (live === null || !document.getElementById('oncard-img')) return;
        const focus = live ? (current || (streamer ? null : next)) : null;
        renderStage(focus);

        if (live) {
            const title = focus ? showTitle(focus.show) : (streamer || SETTINGS.name);
            const by = focus && focus.show.Show && focus.show.DJ ? `w/ ${focus.show.DJ}` : '';
            const time = focus ? (current ? `${hm(focus.start)} – ${hm(focus.end)}` : `from ${hm(focus.start)}`) : '';
            fill('title', title);
            fill('meta', [by, time].filter(Boolean).join(' · ') || (streamer ? 'live from the studio' : ''));
            renderLetters(title);
            fill('date', focus ? `${dayMonth(focus.start)}\n${hm(focus.start)} – ${hm(focus.end)}` : 'live now');
            fill('headline', title);
            fill('with', by);
        } else {
            fill('next', next ? `next live ${relDay(next.start)}, ${hm(next.start)}` : 'new shows coming soon');
            fill('date', next ? `next live\n${dayMonth(next.start)} · ${hm(next.start)}` : '');
            fill('headline', 'the broth is resting');
            fill('with', next
                ? `Next on the schedule: ${showLabel(next.show)}.`
                : 'New shows are on the way. Follow us to hear about the next one.');
        }

        // The card's picture: the resident hosting, or the logo
        const who = live ? focus : next;
        const host = who ? facesOf(`${who.show.DJ || ''} ${who.show.Show || ''}`)[0] : null;
        const img = document.getElementById('oncard-img');
        const src = host ? host.photo : LOGO;
        if (img.getAttribute('src') !== src) img.setAttribute('src', src);
        img.alt = host ? host.name : '';
        img.classList.toggle('is-logo', !host);
        renderCountdown();
    }

    // Home page, while the video is live: the label under the screen and the still before play
    function renderStage(focus) {
        if (!videoLive || !document.getElementById('video-player')) return;
        const { current, streamer } = liveState;
        fill('stage-when', current ? `on air now · ${hm(current.start)} – ${hm(current.end)}` : 'live from the studio');
        fill('stage-title', focus ? showTitle(focus.show) : (streamer || SETTINGS.name));
        fill('stage-by', focus && focus.show.Show && focus.show.DJ ? `w/ ${focus.show.DJ}` : '');

        const people = focus ? facesOf(`${focus.show.DJ || ''} ${focus.show.Show || ''}`).slice(0, 2) : [];
        const faces = document.getElementById('stage-faces');
        const sig = people.map((r) => r.photo).join('|');
        if (faces && faces.dataset.sig !== sig) {
            faces.dataset.sig = sig;
            faces.textContent = '';
            people.forEach((r) => {
                const img = el('img', 'ava');
                img.src = r.photo; img.alt = ''; img.width = 64; img.height = 64;
                faces.appendChild(img);
            });
        }

        // A still from the live video, refreshed every minute; the logo if there isn't one yet
        const still = document.getElementById('facade-img');
        const src = `${SETTINGS.video.page}/thumbnail.jpg?t=${Math.floor(Date.now() / 60000)}`;
        if (still && still.dataset.src !== src) {
            still.dataset.src = src;
            still.onerror = () => { still.onerror = null; still.src = LOGO; still.classList.add('is-logo'); };
            still.onload = () => { if (!still.src.endsWith(LOGO)) still.classList.remove('is-logo'); };
            still.src = src;
        }
    }

    // Load Owncast's player in the screen (only when someone presses play), and stop
    // the radio stream and the archive player so there's one sound at a time.
    function startVideo() {
        const box = document.getElementById('video-player');
        if (!box || !videoLive) return;
        pauseLive();
        pauseArchived();
        if (!box.firstChild) {
            const frame = el('iframe');
            frame.src = `${SETTINGS.video.page}/embed/video?autoplay=always`;
            frame.title = `${SETTINGS.name}: live video`;
            frame.allow = 'autoplay; fullscreen; picture-in-picture';
            frame.allowFullscreen = true;
            frame.referrerPolicy = 'origin';
            box.appendChild(frame);
        }
        box.closest('.screen').classList.add('is-playing');
    }
    function stopVideo() {
        const box = document.getElementById('video-player');
        if (!box || !box.firstChild) return;
        box.textContent = '';
        box.closest('.screen').classList.remove('is-playing');
    }

    function renderCountdown() {
        const { live, next } = liveState;
        if (live !== false) return;
        if (!next) { fill('countdown', ''); return; }
        const diff = next.start - Date.now();
        if (diff <= 60000) { fill('countdown', 'back on air any minute'); return; }
        const d = Math.floor(diff / 864e5), h = Math.floor(diff / 36e5) % 24, m = Math.floor(diff / 6e4) % 60;
        fill('countdown', 'back on air in ' + (d
            ? plural(d, 'day', 'days') + (h ? ', ' + plural(h, 'hour', 'hours') : '')
            : h ? plural(h, 'hour', 'hours') + (m ? `, ${m} min` : '') : `${m} min`));
    }

    // The show's name, in pasta letters floating in the bowl (positions: SPOTS, at the top)
    function renderLetters(title) {
        const box = document.getElementById('hero-letters');
        if (!box || box.dataset.title === title) return;   // don't restart the animation every 15s
        box.dataset.title = title;
        box.querySelectorAll('.letter').forEach((n) => n.remove());
        const letters = normalize(title).toUpperCase().replace(/[^A-Z]/g, '').slice(0, SPOTS.length).split('');
        letters.forEach((c, i) => {
            const s = SPOTS[i];
            const n = el('span', 'letter float', c);
            n.style.left = `${s[0]}%`;
            n.style.top = `${s[1]}%`;
            n.style.fontSize = `${s[2]}cqi`;
            n.style.setProperty('--r', `${s[3]}deg`);
            n.style.animationDelay = `${(-(i * 0.47) % 6).toFixed(2)}s`;
            box.insertBefore(n, box.firstChild);
        });
    }

    // Lock-screen / headphone controls info
    function setMediaSession(show, streamer) {
        if (!('mediaSession' in navigator) || typeof MediaMetadata === 'undefined') return;
        const host = (show && show.DJ) || streamer || SETTINGS.name;
        navigator.mediaSession.metadata = new MediaMetadata({
            title: (show && (show.Show || show.DJ)) || streamer || SETTINGS.name,
            artist: show && show.Show ? host : SETTINGS.name,
            artwork: [{ src: '/css/pictures/maskable-icon.png', sizes: '512x512', type: 'image/png' }],
        });
    }

    function stopLive() {
        const audioStream = document.getElementById('radio-stream');
        if (audioStream && !audioStream.paused) {
            audioStream.pause();
            audioStream.removeAttribute('src');
            audioStream.load();
        }
        syncButtons();
    }

    // "sangwich show w/ splenda", or just the DJ when there's no show name
    function showLabel(show) {
        return show.Show ? `${show.Show} w/ ${show.DJ || ''}`.trim() : (show.DJ || '');
    }
    // "sangwich show", or the DJ when there's no show name
    function showTitle(show) {
        return show.Show || show.DJ || '';
    }

    // "today 18:00", "tomorrow 21:00", "friday 20:00" in the listener's timezone
    function formatWhen(date) {
        const time = hm(date);
        const today = new Date(); today.setHours(0, 0, 0, 0);
        const that = new Date(date); that.setHours(0, 0, 0, 0);
        const days = Math.round((that - today) / 86400000);
        if (days === 0) return `today ${time}`;
        if (days === 1) return `tomorrow ${time}`;
        if (days === -1) return `yesterday ${time}`;
        if (days > 6) return dayMonth(date) + ` ${time}`;
        return `${date.toLocaleDateString('en-US', { weekday: 'long' }).toLowerCase()} ${time}`;
    }

    // ==========================================
    // 4. SCHEDULE FUNCTIONS
    // ==========================================
    // Fetches the sheet once and reuses it across page changes; refreshes when older
    // than SCHEDULE_MAX_AGE_MS. Concurrent callers share one request.
    function loadGlobalSchedule() {
        const fresh = scheduleFetchedAt && (Date.now() - scheduleFetchedAt < SCHEDULE_MAX_AGE_MS);
        if (fresh) {
            renderScheduleViews();
            return Promise.resolve(masterScheduleData);
        }
        if (!schedulePromise) {
            schedulePromise = fetch(SHEET_URL)
                .then((response) => {
                    if (!response.ok) throw new Error(`HTTP ${response.status}`);
                    return response.json();
                })
                .then((rows) => {
                    masterScheduleData = Array.isArray(rows) ? rows : [];
                    scheduleFetchedAt = Date.now();
                    scheduleError = false;
                })
                .catch((error) => {
                    scheduleError = true;
                    console.error("Schedule fetch error:", error);
                })
                .finally(() => {
                    schedulePromise = null;
                    // The bar, the bowl and the schedule may have been drawn before the sheet arrived
                    renderStrip();
                });
        }
        return schedulePromise.then(() => masterScheduleData);
    }

    // Every scheduled slot between two day offsets (from today in the radio's timezone), as real
    // moments in time, sorted. Sheet times are wall-clock times in SETTINGS.timezone.
    function getOccurrences(fromOffset, toOffset) {
        const now = new Date();
        const here = getNowInRadioTz();
        const occurrences = [];
        for (let offset = fromOffset; offset <= toOffset; offset++) {
            const day = new Date(here.getFullYear(), here.getMonth(), here.getDate() + offset);
            const y = day.getFullYear(), m = day.getMonth(), d = day.getDate();
            const dayName = day.toLocaleDateString('en-US', { weekday: 'long' });
            const dateString = localDateString(day);
            masterScheduleData.forEach((show) => {
                if (!show.Start || !show.End) return;
                const dated = show.Date && show.Date.trim() !== '';
                if (dated ? show.Date.trim() !== dateString : show.Day !== dayName) return;
                const [sh, sm] = show.Start.split(':').map(Number);
                const [eh, em] = show.End.split(':').map(Number);
                if ([sh, sm, eh, em].some(Number.isNaN)) return;
                const start = wallToDate(y, m, d, sh, sm);
                // An end at or before the start (23:00–01:00, 22:00–00:00) is the next morning
                const endsNextDay = eh * 60 + em <= sh * 60 + sm;
                const end = wallToDate(y, m, d + (endsNextDay ? 1 : 0), eh, em);
                occurrences.push({ show, start, end, live: start <= now && end > now, past: end <= now });
            });
        }
        occurrences.sort((a, b) => a.start - b.start);
        return occurrences;
    }

    // Shows that haven't finished yet, from yesterday up to `days` ahead
    function getUpcomingShows(limit = 3, days = 7) {
        const now = new Date();
        return getOccurrences(-1, days).filter((o) => o.end > now).slice(0, limit);
    }

    // Every show this week, Monday to Sunday in the listener's timezone, finished ones included
    function getThisWeekShows() {
        const [monday, nextMonday] = weekBounds();
        return getOccurrences(-8, 8).filter((o) => o.start >= monday && o.start < nextMonday);
    }

    function renderScheduleViews() {
        const list = document.getElementById('schedule-list');
        if (list) renderSchedule(list);
    }

    // Home: this week's schedule while the week still has a show to come.
    // Otherwise the next few shows ("coming up"), or a note when nothing is planned.
    function renderSchedule(list) {
        if (!scheduleFetchedAt && !scheduleError) return;      // keep "Loading the schedule…"
        const week = getThisWeekShows();
        const thisWeek = week.some((o) => !o.past);
        const items = thisWeek ? week : getUpcomingShows(6, 120);
        const anyLive = items.some((o) => o.live);
        const nextOne = anyLive ? null : items.find((o) => !o.past);

        // Redraw only when something changed (this runs every 15 seconds)
        const sig = [thisWeek, scheduleError, residents ? residents.length : 0,
            ...items.map((o) => `${+o.start}${o.live ? 'L' : ''}${o.past ? 'P' : ''}${o === nextOne ? 'N' : ''}`)].join('|');
        if (list.dataset.sig === sig) return;
        list.dataset.sig = sig;

        const heading = document.getElementById('schedule-h');
        const range = document.getElementById('schedule-range');
        list.textContent = '';
        if (heading) heading.textContent = thisWeek || !items.length ? "this week's schedule" : 'coming up';

        if (!items.length) {
            if (range) range.textContent = '';
            list.appendChild(el('p', 'empty', scheduleError
                ? "The schedule didn't load. Try again in a minute."
                : 'No shows on the schedule yet. Follow us on Instagram to hear about the next one.'));
            return;
        }
        const [monday, nextMonday] = weekBounds();
        if (range) range.textContent = (thisWeek ? `${rangeText(monday, nextMonday - 1)} · ` : '')
            + `times in your timezone (${tzName()})`;

        let ol = null, day = '';
        items.forEach((o) => {
            const key = o.start.toDateString();
            if (key !== day) {
                day = key;
                list.appendChild(el('p', 'day', (thisWeek ? dayShort(o.start) : dayMonth(o.start)) + (isToday(o.start) ? ' · today' : '')));
                ol = el('ol', 'slots');
                list.appendChild(ol);
            }
            ol.appendChild(buildSlot(o, o === nextOne));
        });
    }

    function buildSlot(o, isNext) {
        const { show, start, live, past } = o;
        const li = el('li', 'slot');
        if (live || isNext) li.classList.add('rb', live ? 'is-now' : 'is-next');
        if (past) li.classList.add('is-past');

        const photos = facesOf(`${show.DJ || ''} ${show.Show || ''}`).map((r) => r.photo).slice(0, 2);
        if (photos.length) {
            const faces = el('span', 'faces');
            photos.forEach((src) => {
                const img = el('img', 'ava');
                img.src = src; img.alt = ''; img.width = 64; img.height = 64; img.loading = 'lazy';
                faces.appendChild(img);
            });
            li.appendChild(faces);
        }
        const txt = el('span', 'slot-txt');
        txt.appendChild(el('span', 'slot-what', showTitle(show)));
        if (show.Show && show.DJ) txt.appendChild(el('span', 'slot-by', `w/ ${show.DJ}`));
        li.appendChild(txt);

        if (live) {
            const pill = el('span', 'pill pill-live pill-sm');
            pill.append(el('span', 'dot'), 'on air');
            li.appendChild(pill);
        } else {
            if (isNext) li.appendChild(el('span', 'pill pill-next pill-sm', 'next'));
            li.appendChild(el('span', 'when', hm(start)));
        }
        return li;
    }

    // Is this moment on today's date, in the listener's timezone?
    function isToday(date) {
        return new Date(date).toDateString() === new Date().toDateString();
    }

    // "25th of October, 2026" in the listener's timezone
    function longDate(date) {
        const d = date.getDate();
        const suffix = (d % 100 >= 11 && d % 100 <= 13) ? 'th'
            : ({ 1: 'st', 2: 'nd', 3: 'rd' }[d % 10] || 'th');
        const month = date.toLocaleDateString('en-US', { month: 'long' });
        return `${d}${suffix} of ${month}, ${date.getFullYear()}`;
    }

    // ==========================================
    // 5. UTILITY FUNCTIONS
    // ==========================================

    function el(tag, cls, text) {
        const e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text != null) e.textContent = text;
        return e;
    }
    function fill(name, text) {
        document.querySelectorAll(`[data-fill="${name}"]`).forEach((n) => {
            if (n.textContent !== text) n.textContent = text;
        });
    }
    function plural(n, one, many) { return `${n} ${n === 1 ? one : many}`; }

    // Dates and times, always in the listener's own timezone, 24h, lower case
    function parts(date, opts) {
        const o = {};
        new Intl.DateTimeFormat('en-GB', opts).formatToParts(new Date(date)).forEach((x) => { o[x.type] = x.value; });
        return o;
    }
    function hm(date) { const p = parts(date, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }); return `${p.hour}:${p.minute}`; }
    function dayShort(date) { const p = parts(date, { weekday: 'short', day: 'numeric' }); return `${p.weekday} ${p.day}`.toLowerCase(); }
    function dayMonth(date) { const p = parts(date, { weekday: 'short', day: 'numeric', month: 'short' }); return `${p.weekday} ${p.day} ${p.month}`.toLowerCase(); }
    // "today", "tomorrow", or "saturday 12 december"
    function relDay(date) {
        const days = calendarDaysFromToday(date);
        return days === 0 ? 'today' : days === 1 ? 'tomorrow' : dayLong(date);
    }
    function isWithinTwoDays(date) { const d = calendarDaysFromToday(date); return d === 0 || d === 1; }
    function calendarDaysFromToday(date) {
        const a = new Date(); a.setHours(0, 0, 0, 0);
        const b = new Date(date); b.setHours(0, 0, 0, 0);
        return Math.round((b - a) / 864e5);
    }
    function dayLong(date) { const p = parts(date, { weekday: 'long', day: 'numeric', month: 'long' }); return `${p.weekday} ${p.day} ${p.month}`.toLowerCase(); }
    function tzName() { return String(parts(Date.now(), { timeZoneName: 'short' }).timeZoneName || '').toLowerCase(); }
    function rangeText(a, b) {
        const pa = parts(a, { day: 'numeric', month: 'short' }), pb = parts(b, { day: 'numeric', month: 'long' });
        const sameMonth = parts(a, { month: 'long' }).month === pb.month;
        return `${sameMonth ? pa.day : `${pa.day} ${pa.month.toLowerCase()}`} – ${pb.day} ${pb.month.toLowerCase()}`;
    }
    // Monday 00:00 to next Monday 00:00, in the listener's timezone
    function weekBounds() {
        const d = new Date();
        d.setHours(0, 0, 0, 0);
        d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
        const monday = new Date(d);
        d.setDate(d.getDate() + 7);
        return [monday, d];
    }
    // 7260 seconds -> "2h 1m"
    function fmtLength(sec) {
        let h = Math.floor(sec / 3600), m = Math.round((sec % 3600) / 60);
        if (m === 60) { h += 1; m = 0; }
        return h ? `${h}h${m ? ` ${m}m` : ''}` : `${m}m`;
    }

    // "2026-04-06" from a Date's local fields
    function localDateString(d) {
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
    }

    // The schedule sheet's Start/End are wall-clock times in SETTINGS.timezone. These helpers
    // convert them to the viewer's local timezone, correctly across DST (CET vs CEST).

    // Minutes to ADD to a UTC instant to get the wall-clock time in `tz`.
    function tzOffsetMinutes(date, tz) {
        const dtf = new Intl.DateTimeFormat('en-US', {
            timeZone: tz, hour12: false,
            year: 'numeric', month: '2-digit', day: '2-digit',
            hour: '2-digit', minute: '2-digit', second: '2-digit'
        });
        const p = {};
        for (const part of dtf.formatToParts(date)) p[part.type] = part.value;
        const hour = p.hour === '24' ? 0 : Number(p.hour);
        const asUTC = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), hour, Number(p.minute), Number(p.second));
        return (asUTC - date.getTime()) / 60000;
    }

    // Absolute Date for a wall-clock time in the radio's timezone on a given calendar day.
    function wallToDate(year, monthIndex, day, hh, mm) {
        const guessUTC = Date.UTC(year, monthIndex, day, hh, mm);
        const offset = tzOffsetMinutes(new Date(guessUTC), SETTINGS.timezone);
        return new Date(guessUTC - offset * 60000);
    }
    // The current time in the radio's timezone. Both schedule lookups key off this.
    function getNowInRadioTz() {
        return new Date(new Date().toLocaleString('en-US', { timeZone: SETTINGS.timezone }));
    }


    // ==========================================
    // 6. NAVIGATION
    // ==========================================
    // Internal links swap #app-frame for the new page's, so the <audio>, the archive
    // player and the chat outside it keep going.

    window.addEventListener('popstate', () => {
        if (location.pathname + location.search === shownPath) scrollToHash(location.hash, false);
        else loadPage({ focus: false });
    });

    function onLinkClick(e, link) {
        const href = link.getAttribute('href') || '';
        if (!href.startsWith('/') || href.startsWith('//')) return;
        // Let the browser handle new-tab / new-window clicks and downloads
        if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
        if (link.target && link.target !== '_self') return;
        e.preventDefault();
        setMenuOpen(false);
        const url = new URL(link.href);
        if (url.pathname + url.search === shownPath) {
            // Same page: just scroll (to the section, or back to the top)
            if (url.href !== location.href) history.pushState(null, '', url.href);
            scrollToHash(url.hash, true);
            return;
        }
        history.pushState(null, '', url.href);
        loadPage();
    }

    function scrollToHash(hash, smooth) {
        const reduce = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
        const behavior = smooth && !reduce ? 'smooth' : 'auto';
        const target = hash && hash.length > 1 ? document.getElementById(decodeURIComponent(hash.slice(1))) : null;
        if (target) target.scrollIntoView({ behavior, block: 'start' });
        else window.scrollTo({ top: 0, behavior });
    }

    async function loadPage({ focus = true } = {}) {
        const url = window.location.href;
        let newDocument;
        try {
            // Always check with the server: a browser's saved copy of a page can be
            // from an older version of the site and would mix old content into the new layout
            const response = await fetch(url, { cache: 'no-cache' });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const html = await response.text();
            newDocument = new DOMParser().parseFromString(html, 'text/html');
        } catch (error) {
            // Anything unexpected: fall back to a normal page load
            window.location.href = url;
            return;
        }
        const newFrame = newDocument.querySelector('#app-frame');
        if (newFrame === null) {
            window.location.href = url;
            return;
        }
        const oldFrame = document.querySelector('#app-frame');
        oldFrame.replaceWith(document.importNode(newFrame, true));
        shownPath = location.pathname + location.search;
        document.title = newDocument.title;
        document.documentElement.dataset.page = newDocument.documentElement.dataset.page || '';
        init();
        syncButtons();

        if (focus) {
            // Move keyboard / screen-reader focus to the new page's heading (the one showing on this screen)
            const frame = document.getElementById('app-frame');
            const heading = [...frame.querySelectorAll('h1')].find((h) => h.getClientRects().length) || frame;
            heading.setAttribute('tabindex', '-1');
            heading.focus({ preventScroll: true });
        }
        if (focus || location.hash) scrollToHash(location.hash, false);
    }

    // ==========================================
    // 7. ARCHIVE, RESIDENTS AND THE SHOW PLAYER
    // ==========================================
    // Past shows come from Mixcloud. Residents come from the "Residents" tab of the
    // schedule sheet (falling back to the list above until that tab exists). A show
    // belongs to every resident whose name (or one of their aliases) appears in its
    // title, so b2b shows land on both pages.

    // "Kraüt & Ruben!" -> "kraut ruben": lower case, no accents, words only
    function normalize(text) {
        return String(text || '').normalize('NFD').replace(/[̀-ͯ]/g, '')
            .toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    }
    function containsName(text, alias) {
        return alias && (' ' + normalize(text) + ' ').includes(' ' + alias + ' ');
    }

    // ---- data ----

    function loadArchive() {
        if (archivePromise) return archivePromise;
        archivePromise = (async () => {
            let url = MIXCLOUD_URL;
            const all = [];
            for (let page = 0; url && page < 20; page++) {
                const response = await fetch(url);
                if (!response.ok) throw new Error(`HTTP ${response.status}`);
                const data = await response.json();
                if (Array.isArray(data.data)) all.push(...data.data);
                url = (data.paging && data.paging.next) || null;
            }
            archive = all;
            return archive;
        })().catch((error) => {
            archivePromise = null;          // allow a retry on the next page view
            throw error;
        });
        return archivePromise;
    }

    function loadResidents() {
        if (residentsPromise) return residentsPromise;
        residentsPromise = fetch(RESIDENTS_URL)
            .then((response) => (response.ok ? response.json() : null))
            .catch(() => null)
            .then((rows) => {
                const usable = Array.isArray(rows) ? rows.filter((r) => r && r.Name && String(r.Name).trim()) : [];
                residents = (usable.length ? usable : RESIDENTS_FALLBACK).map(toResident);
                return residents;
            });
        return residentsPromise;
    }

    function toResident(row) {
        const name = String(row.Name).trim();
        const slug = normalize(row.Slug || name).replace(/ /g, '');
        const aliases = String(row.Aliases || '').split(',').map(normalize).filter(Boolean);
        if (!aliases.includes(normalize(name))) aliases.unshift(normalize(name));
        const photo = String(row.Photo || '').trim();
        return {
            name, slug, aliases,
            city: String(row.City || '').trim(),
            photo: !photo ? `css/pictures/residents/${slug}.avif`
                : /^https?:\/\//.test(photo) || photo.includes('/') ? photo : `css/pictures/residents/${photo}`,
            instagram: profileUrl(row.Instagram, 'https://www.instagram.com/'),
            mixcloud: profileUrl(row.Mixcloud, 'https://www.mixcloud.com/'),
            bio: String(row.Bio || '').trim(),
        };
    }
    // Accept "@handle", "handle" or a full link
    function profileUrl(value, base) {
        const v = String(value || '').trim();
        if (!v) return '';
        if (/^https?:\/\//.test(v)) return v;
        return base + v.replace(/^@/, '').replace(/^\/+|\/+$/g, '') + '/';
    }

    // Which residents host this upload / schedule row?
    function guestsOf(text) {
        return GUESTS.filter((g) => g.photo && g.aliases.some((a) => containsName(text, a)));
    }
    // Everyone with a photo playing in this schedule row: residents first, then guests
    function facesOf(text) {
        return [...hostsOf(text), ...guestsOf(text)];
    }
    function toGuest(g) {
        const name = String((g && g.name) || '').trim();
        const aliases = [name, ...String((g && g.aliases) || '').split(',')].map(normalize).filter(Boolean);
        const photo = String((g && g.photo) || '').trim();
        return {
            name, aliases,
            photo: !photo ? '' : /^https?:\/\//.test(photo) || photo.includes('/') ? photo : `css/pictures/guests/${photo}`,
        };
    }

    function hostsOf(text) {
        if (!residents) return [];
        return residents.filter((r) => r.aliases.some((a) => containsName(text, a)));
    }

    // ---- show cards ----

    // "Rhythmism w/ heatsink - 27 September 2026" -> title "Rhythmism", date "27 September 2026"
    function splitTitle(name) {
        const [main, ...rest] = String(name || '').split(' - ');
        const date = rest.join(' - ');
        const title = main.split(/\s+(?:w\/|with)\s+/i)[0].trim() || main.trim();
        return { title, date };
    }

    // One card, built with textContent so show names can't inject HTML.
    // The cover plays the show in the bottom player; host names link to resident pages.
    function buildShowCard(show) {
        const { title, date } = splitTitle(show.name);
        const hosts = hostsOf(show.name);

        const card = el('article', 'show');
        const cover = el('button', 'cover');
        cover.type = 'button';
        cover.dataset.key = show.key || '';
        cover.setAttribute('aria-pressed', String(!!dockedKey && dockedKey === show.key));
        cover.setAttribute('aria-label', `Play ${show.name}`);
        const pic = show.pictures || {};
        const img = el('img');
        img.src = pic['640wx640h'] || pic.extra_large || pic.large || pic.medium || LOGO;
        img.alt = ''; img.loading = 'lazy'; img.width = 520; img.height = 520;
        const disc = el('span', 'disc');
        disc.setAttribute('aria-hidden', 'true');
        disc.innerHTML = PLAY_ICONS;    // fixed icon markup, no show data
        cover.append(img, disc);
        card.append(cover, el('h3', '', hosts.length ? title : (show.name || '').split(' - ')[0]));

        if (hosts.length) {
            const by = el('p', 'by');
            by.append('w/ ');
            hosts.forEach((r, i) => {
                if (i) by.append(i === hosts.length - 1 ? ' & ' : ', ');
                const a = el('a', '', r.name);
                a.href = `/resident?r=${encodeURIComponent(r.slug)}`;
                by.appendChild(a);
            });
            card.appendChild(by);
        }
        const created = Date.parse(show.created_time || '');
        const when = [date || (created ? dayMonth(created) : ''), show.audio_length ? fmtLength(show.audio_length) : '']
            .filter(Boolean).join(' · ');
        if (when) card.appendChild(el('p', 'when', when));
        return card;
    }

    function showMessage(container, text) {
        container.textContent = '';
        container.appendChild(el('p', 'past-shows-loading', text));
    }

    // ---- past shows page ----

    async function loadPastShows() {
        const container = document.getElementById('past-shows-container');
        if (!container) return;
        if (!archive.length) showMessage(container, 'loading sets…');
        try {
            await Promise.all([loadArchive(), loadResidents()]);
        } catch (error) {
            console.error("Couldn't fetch past shows from Mixcloud:", error);
            if (container.isConnected) showMessage(container, "Couldn't load the archive. Listen back on our Mixcloud page instead.");
            return;
        }
        if (!container.isConnected) return;
        container.textContent = '';
        if (!archive.length) { showMessage(container, 'No sets in the archive yet.'); return; }
        pastShowsShown = 0;
        showMorePastShows(container);
    }

    function showMorePastShows(container) {
        archive.slice(pastShowsShown, pastShowsShown + PAST_SHOWS_PAGE)
            .forEach((show) => container.appendChild(buildShowCard(show)));
        pastShowsShown = Math.min(archive.length, pastShowsShown + PAST_SHOWS_PAGE);
        const old = document.getElementById('past-shows-more');
        if (old) old.remove();
        if (pastShowsShown >= archive.length) return;
        const button = el('button', 'btn btn-line load-more', 'load more');
        button.id = 'past-shows-more';
        button.type = 'button';
        button.addEventListener('click', () => showMorePastShows(container));
        container.after(button);
    }

    // ---- home: the four newest, and the "play the latest set" button ----

    async function loadLatestShows() {
        const container = document.getElementById('latest-shows');
        if (!container) return;
        try {
            await Promise.all([loadArchive(), loadResidents()]);
        } catch (error) {
            console.error("Couldn't fetch latest shows from Mixcloud:", error);
        }
        if (!container.isConnected) return;
        container.textContent = '';
        if (!archive.length) {
            container.appendChild(el('p', '', 'Listen back to past sets on our Mixcloud page.'));
            return;
        }
        archive.slice(0, 4).forEach((show) => container.appendChild(buildShowCard(show)));
        const latest = archive.find((s) => s.key);
        document.querySelectorAll('[data-latest]').forEach((b) => {
            b.hidden = !latest;
            if (latest) b.dataset.key = latest.key;
        });
        syncButtons();
    }

    // ---- residents page ----

    async function loadResidentsGrid() {
        const grid = document.getElementById('residents-grid');
        if (!grid) return;
        await loadResidents();
        if (!grid.isConnected) return;
        grid.textContent = '';
        residents.forEach((r) => {
            const a = el('a', 'resident');
            a.href = `/resident?r=${encodeURIComponent(r.slug)}`;
            const frame = el('span', 'resident-frame');
            const img = el('img');
            img.src = r.photo; img.alt = ''; img.loading = 'lazy'; img.width = 1000; img.height = 1334;
            frame.appendChild(img);
            a.append(frame, el('span', 'resident-name', r.name), el('span', 'resident-place', r.city));
            grid.appendChild(a);
        });
    }

    // ---- one resident's page: /resident?r=heatsink ----

    async function loadResidentPage() {
        const view = document.getElementById('resident-view');
        if (!view) return;
        const slug = normalize(new URLSearchParams(location.search).get('r') || '').replace(/ /g, '');
        await loadResidents();
        if (!view.isConnected) return;
        const r = residents.find((x) => x.slug === slug);
        const nameEl = document.getElementById('resident-name');

        if (!r) {
            nameEl.textContent = 'resident not found';
            document.title = `Residents · ${SETTINGS.name}`;
            const wrap = el('div', 'wrap');
            const p = el('p', 'page-intro', "We couldn't find that resident. ");
            const back = el('a', '', 'See all residents');
            back.href = '/residents';
            p.appendChild(back);
            wrap.appendChild(p);
            view.replaceChildren(wrap);
            return;
        }

        nameEl.textContent = r.name;
        document.title = `${r.name} · ${SETTINGS.name}`;
        const photo = document.getElementById('resident-photo');
        photo.src = r.photo;
        photo.alt = r.name;
        photo.hidden = false;

        const info = document.getElementById('resident-info');
        info.textContent = '';
        const add = (cls, text) => {
            if (!text) return null;
            const p = el('p', cls, text);
            info.appendChild(p);
            return p;
        };
        add('resident-city', r.city);
        const genresEl = add('resident-genres', ' ');
        genresEl.hidden = true;
        const nextEl = add('pill pill-next resident-next', ' ');
        nextEl.hidden = true;
        add('resident-bio', r.bio);
        if (r.instagram || r.mixcloud) {
            const ul = el('ul', 'resident-links');
            [['Instagram', r.instagram], ['Mixcloud', r.mixcloud]].forEach(([label, url]) => {
                if (!url) return;
                const li = el('li');
                const a = el('a', 'btn btn-line btn-xs', label);
                a.href = url; a.target = '_blank'; a.rel = 'noopener';
                li.appendChild(a); ul.appendChild(li);
            });
            info.appendChild(ul);
        }

        // Next time on air, from the schedule sheet
        loadGlobalSchedule().then(() => {
            if (!nextEl.isConnected) return;
            const next = getUpcomingShows(200, 120).find((o) => hostsOf(`${o.show.DJ || ''} ${o.show.Show || ''}`).includes(r));
            nextEl.textContent = '';
            if (next) {
                nextEl.className = next.live ? 'pill pill-live resident-next' : 'pill pill-next resident-next';
                nextEl.append(el('span', 'dot'), next.live ? 'on air now' : `next on air: ${formatWhen(next.start)}`);
            }
            nextEl.hidden = !next;
        });

        // Their sets, from Mixcloud
        const list = document.getElementById('resident-shows');
        const count = document.getElementById('resident-count');
        showMessage(list, 'loading sets…');
        try {
            await loadArchive();
        } catch (error) {
            console.error("Couldn't fetch shows from Mixcloud:", error);
            if (list.isConnected) showMessage(list, "Couldn't load the sets. Listen back on our Mixcloud page instead.");
            return;
        }
        if (!list.isConnected) return;
        const theirs = archive.filter((show) => hostsOf(show.name).includes(r));
        count.textContent = theirs.length ? String(theirs.length) : '';
        list.textContent = '';
        if (!theirs.length) showMessage(list, 'No sets in the archive yet.');
        theirs.forEach((show) => list.appendChild(buildShowCard(show)));

        // Genres: the Mixcloud tags they use most
        const tally = new Map();
        theirs.forEach((show) => (show.tags || []).forEach((t) => {
            const name = String(t.name || '').toLowerCase().trim();
            if (name) tally.set(name, (tally.get(name) || 0) + 1);
        }));
        const top = [...tally.entries()].sort((a, b) => b[1] - a[1]).slice(0, 4).map(([n]) => n);
        genresEl.textContent = top.join(', ');
        genresEl.hidden = !top.length;
    }

    // ---- the show player: Mixcloud's widget, docked at the bottom ----
    // Lives outside #app-frame, so a show keeps playing while you browse.
    // Starting a show pauses the live stream, and starting the stream pauses the show.

    function loadWidgetApi() {
        if (window.Mixcloud) return Promise.resolve(window.Mixcloud);
        if (widgetApiPromise) return widgetApiPromise;
        widgetApiPromise = new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = 'https://widget.mixcloud.com/media/js/widgetApi.js';
            s.async = true;
            s.onload = () => (window.Mixcloud ? resolve(window.Mixcloud) : reject(new Error('no widget API')));
            s.onerror = () => reject(new Error('widget API failed to load'));
            document.head.appendChild(s);
        });
        widgetApiPromise.catch(() => { widgetApiPromise = null; });
        return widgetApiPromise;
    }

    function playArchived(show) {
        const dock = document.getElementById('mc-dock');
        const frame = document.getElementById('mc-frame');
        if (!dock || !frame || !show.key) { if (show.url) window.open(show.url, '_blank', 'noopener'); return; }

        pauseLive();
        stopVideo();
        frame.src = 'https://player-widget.mixcloud.com/widget/iframe/?hide_cover=1&mini=1&autoplay=1&feed='
            + encodeURIComponent(show.key);
        frame.title = `Mixcloud player: ${show.name || ''}`;
        const label = document.getElementById('mc-dock-label');
        if (label) label.textContent = show.name || '';
        const link = document.getElementById('mc-dock-link');
        if (link) link.href = show.url || SETTINGS.links.mixcloud || 'https://www.mixcloud.com/';
        dock.hidden = false;
        document.documentElement.setAttribute('data-dock', '');
        dockedKey = show.key;
        syncButtons();

        widget = null;
        loadWidgetApi().then((Mixcloud) => {
            const w = Mixcloud.PlayerWidget(frame);
            return w.ready.then(() => {
                if (dockedKey !== show.key) return;
                widget = w;
                w.events.play.on(pauseLive);
            });
        }).catch(() => { /* the player still works, it just won't pause the stream by itself */ });
    }

    function closeDock() {
        const dock = document.getElementById('mc-dock');
        const frame = document.getElementById('mc-frame');
        if (frame) frame.src = 'about:blank';
        if (dock) dock.hidden = true;
        widget = null;
        dockedKey = '';
        document.documentElement.removeAttribute('data-dock');
        syncButtons();
    }

    function pauseArchived() {
        if (widget) { try { widget.pause(); } catch (e) { /* ignore */ } }
    }

    function pauseLive() {
        const audioStream = document.getElementById('radio-stream');
        if (!audioStream || audioStream.paused) return;
        audioStream.pause();
        audioStream.removeAttribute('src');
        audioStream.load();
        syncButtons();
    }

    function initDock() {
        const close = document.getElementById('mc-dock-close');
        if (close) close.addEventListener('click', closeDock);
    }

    // ==========================================
    // 8. LIVE CHAT (WebSocket)
    // ==========================================
    // The drawer lives outside #app-frame, so it survives page swaps. This runs once
    // (guarded by chatInitialized) and keeps a single WebSocket alive across navigation.

    function initChat() {
        if (chatInitialized) return; // don't re-bind / reconnect on every page nav
        const drawer = document.getElementById('chat-drawer');
        const toggles = [...document.querySelectorAll('[data-chat-toggle]')];
        if (!drawer || !toggles.length) return;
        chatInitialized = true;

        // Saved names and moderator tokens from the Radio Mantis days still work
        const NICK_KEY = 'radiobrodo-chat-nick';
        const ADMIN_KEY = 'radiobrodo-chat-admin';
        const log = document.getElementById('chat-log');
        const status = document.getElementById('chat-status');
        const msgForm = document.getElementById('chat-form');
        const msgInput = document.getElementById('chat-input');
        const nickForm = document.getElementById('chat-nick-form');
        const nickInput = document.getElementById('chat-nick-input');
        const closeBtn = document.getElementById('chat-close');
        let lastToggle = toggles[0];

        const store = (area, key, value) => { try { area.setItem(key, value); } catch (e) { /* private mode */ } };
        const read = (area, key) => { try { return area.getItem(key); } catch (e) { return null; } };
        const forget = (area, key) => { try { area.removeItem(key); } catch (e) { /* ignore */ } };

        // Moderator access: visit the site with ?admin=<token> once; it's kept in
        // sessionStorage so it survives page swaps (which drop the query string).
        const urlAdmin = new URLSearchParams(location.search).get('admin');
        if (urlAdmin) store(sessionStorage, ADMIN_KEY, urlAdmin);
        const adminToken = read(sessionStorage, ADMIN_KEY) || read(sessionStorage, 'radiomantis-chat-admin');

        const isLocal = ['localhost', '127.0.0.1'].includes(location.hostname);
        const base = isLocal
            ? `ws://${location.hostname}:8081/chat`
            : `wss://${location.host}/chat`;
        const CHAT_URL = adminToken ? `${base}?token=${encodeURIComponent(adminToken)}` : base;

        let ws = null;
        let nick = read(localStorage, NICK_KEY) || read(localStorage, 'radiomantis-chat-nick') || '';
        let reconnectDelay = 1000;

        // ---- rendering (always textContent — never innerHTML — so messages can't inject) ----
        function atBottom() {
            return log.scrollHeight - log.scrollTop - log.clientHeight < 40;
        }
        function trimLog() {
            while (log.childNodes.length > 200) log.removeChild(log.firstChild);
        }
        function addMessage(nickName, text, ts) {
            const stick = atBottom();
            const row = el('div', 'chat-msg');
            const time = el('span', 'chat-msg-time');
            if (ts) {
                const d = new Date(ts);
                // Viewer's local timezone, 24h — ts is absolute.
                time.textContent = hm(d);
                time.title = d.toLocaleString();
            }
            const who = el('span', 'chat-msg-nick', `${nickName}:`);
            if (nickName === nick) who.classList.add('chat-msg-nick--me');
            row.append(time, who, el('span', 'chat-msg-text', text));
            log.appendChild(row);
            trimLog();
            if (stick) log.scrollTop = log.scrollHeight;
        }
        function addSystem(text) {
            const stick = atBottom();
            log.appendChild(el('div', 'chat-msg chat-msg--system', text));
            trimLog();
            if (stick) log.scrollTop = log.scrollHeight;
        }

        // ---- nickname gate ----
        function applyNickState() {
            drawer.classList.toggle('needs-nick', !nick);
            document.getElementById('chat-title').textContent = nick ? `chat as ${nick}` : 'chat';
        }
        function setNick(value) {
            const v = value.trim().slice(0, 24);
            if (!v) return false;
            nick = v;
            store(localStorage, NICK_KEY, nick);
            applyNickState();
            if (ws && ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ type: 'join', nick }));
            return true;
        }
        function logout() {
            nick = '';
            forget(localStorage, NICK_KEY);
            forget(localStorage, 'radiomantis-chat-nick');
            applyNickState(); // reopens the "pick a name" gate
            if (nickInput) nickInput.focus();
        }

        // ---- connection ----
        function connect() {
            status.textContent = 'connecting…';
            try {
                ws = new WebSocket(CHAT_URL);
            } catch (err) {
                scheduleReconnect();
                return;
            }
            ws.addEventListener('open', () => {
                reconnectDelay = 1000;
                status.textContent = '';
                status.classList.add('is-hidden');
                if (nick) ws.send(JSON.stringify({ type: 'join', nick }));
            });
            ws.addEventListener('message', (e) => {
                let data;
                try { data = JSON.parse(e.data); } catch { return; }
                if (data.type === 'history' && Array.isArray(data.messages)) {
                    log.textContent = '';
                    data.messages.forEach((m) => addMessage(m.nick, m.text, m.ts));
                    log.scrollTop = log.scrollHeight;
                } else if (data.type === 'msg') {
                    addMessage(data.nick, data.text, data.ts);
                } else if (data.type === 'system') {
                    addSystem(data.text);
                } else if (data.type === 'clear') {
                    log.textContent = '';
                }
            });
            ws.addEventListener('close', scheduleReconnect);
            ws.addEventListener('error', () => { try { ws.close(); } catch (e) { /* ignore */ } });
        }
        function scheduleReconnect() {
            status.classList.remove('is-hidden');
            status.textContent = 'reconnecting…';
            setTimeout(connect, reconnectDelay);
            reconnectDelay = Math.min(reconnectDelay * 2, 15000);
        }

        // ---- mobile keyboard: keep the drawer sized to the visible viewport so the
        // input sits just above the on-screen keyboard (a fixed 100dvh element would
        // otherwise be overlapped, hiding the input and showing the page behind it) ----
        function fitViewport() {
            const vv = window.visualViewport;
            if (!vv) return;
            if (drawer.classList.contains('open')) {
                drawer.style.height = vv.height + 'px';
                drawer.style.top = vv.offsetTop + 'px';
                log.scrollTop = log.scrollHeight;
            } else {
                drawer.style.height = '';
                drawer.style.top = '';
            }
        }
        if (window.visualViewport) {
            window.visualViewport.addEventListener('resize', fitViewport);
            window.visualViewport.addEventListener('scroll', fitViewport);
        }

        // ---- events ----
        // `inert` keeps keyboard focus out of the drawer while it's slid off-screen
        function setDrawerOpen(open) {
            drawer.classList.toggle('open', open);
            drawer.setAttribute('aria-hidden', String(!open));
            drawer.inert = !open;
            toggles.forEach((t) => {
                t.setAttribute('aria-expanded', String(open));
                t.setAttribute('aria-label', open ? 'Close the chat' : 'Open the chat');
            });
            fitViewport();
            if (open) (nick ? msgInput : nickInput).focus();
        }
        drawer.inert = !drawer.classList.contains('open');

        toggles.forEach((t) => t.addEventListener('click', () => {
            lastToggle = t;
            setDrawerOpen(!drawer.classList.contains('open'));
        }));
        closeBtn.addEventListener('click', () => {
            setDrawerOpen(false);
            lastToggle.focus();
        });
        document.addEventListener('keydown', (e) => {
            if (e.key === 'Escape' && drawer.classList.contains('open')) {
                setDrawerOpen(false);
                lastToggle.focus();
            }
        });
        nickForm.addEventListener('submit', (e) => {
            e.preventDefault();
            if (setNick(nickInput.value)) msgInput.focus();
        });
        msgForm.addEventListener('submit', (e) => {
            e.preventDefault();
            const text = msgInput.value.trim();
            if (!text) return;
            msgInput.value = '';

            // Self-service commands, handled locally (never sent as chat)
            if (text === '/logout') { logout(); return; }
            const rename = text.match(/^\/nick\s+(.+)$/i);
            if (rename) {
                if (setNick(rename[1])) addSystem(`you're now ${nick}`);
                return;
            }

            if (!nick) return;
            if (ws && ws.readyState === WebSocket.OPEN) {
                ws.send(JSON.stringify({ type: 'msg', text }));
            }
        });

        // Discoverability hint for the self-service commands (injected so the drawer
        // markup stays identical across pages)
        const nickGate = document.getElementById('chat-nick-gate');
        if (nickGate && !nickGate.querySelector('.chat-hint')) {
            nickGate.appendChild(el('p', 'chat-hint', 'change it later with /nick <name>, or /logout to reset'));
        }

        applyNickState();
        connect();
    }
});
