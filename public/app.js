/* ==========================================================================
   BAS Kita — Mesin Pencari Kode Akun
   Client-side Search, Hierarchy Tracing, CSV Export & PWA Controller
   ========================================================================== */

(() => {
  'use strict';

  const PER_PAGE = 30;
  const DEBOUNCE_MS = 180;
  const NOTE_CLAMP_CHARS = 145;
  const LEVEL_LABELS = {
    1: 'Kelompok',
    2: 'Golongan',
    3: 'Jenis',
    4: 'Objek',
    5: 'Rincian',
    6: 'Sub-Rincian'
  };

  // Application State
  const state = {
    akrual: [],
    kas: [],
    akrualMap: new Map(),
    kasMap: new Map(),
    level: '6',
    kasPage: 1,
    akrualPage: 1,
    lastKas: [],
    lastAkrual: [],
    loaded: false,
    searchTimer: null,
    toastTimer: null
  };

  // DOM References
  const $ = (id) => document.getElementById(id);
  const el = {
    brandHome: $('brandHome'),
    form: $('searchForm'),
    inputKode: $('inputKode'),
    inputKata: $('inputKata'),
    kbdSlash: $('kbdSlash'),
    selectDB: $('selectDB'),
    selectGrup: $('selectGrup'),
    selectStatus: $('selectStatus'),
    levelTabs: $('levelTabs'),
    btnSearch: $('btnSearch'),
    btnReset: $('btnReset'),
    btnExport: $('btnExport'),
    statsBar: $('statsBar'),
    statTotal: $('statTotal'),
    statKas: $('statKas'),
    statAkrual: $('statAkrual'),
    statInfo: $('statInfo'),
    loadingState: $('loadingState'),
    resultsGrid: $('resultsGrid'),
    footerCount: $('footerCount'),
    btnRef: $('btnRef'),
    refOverlay: $('refOverlay'),
    refList: $('refList'),
    btnCloseRef: $('btnCloseRef'),
    btnInstall: $('btnInstall'),
    iosOverlay: $('iosInstallOverlay'),
    btnCloseIos: $('btnCloseIos'),
    btnOkIos: $('btnOkIos'),
    toast: $('toast')
  };

  // ── UTILITIES ─────────────────────────────────────────────────────────────

  function escHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function normalizeKode(raw) {
    return String(raw || '').trim().replace(/[\s.\-_]/g, '');
  }

  function tokenizeQuery(raw) {
    const cleaned = String(raw || '').trim().toLowerCase();
    if (!cleaned) return [];
    return cleaned.split(/\s+/).filter(Boolean);
  }

  /**
   * Safe multi-token highlighting:
   * Matches tokens against raw plain text BEFORE escaping HTML, so entities
   * like "&amp;" can never be corrupted by regex substitution.
   */
  function highlightSafe(rawText, tokens) {
    const text = String(rawText ?? '');
    if (!text) return '';
    if (!tokens || tokens.length === 0) return escHtml(text);

    // Longest tokens first to prevent partial overlap shadowing
    const escapedTokens = [...new Set(tokens)]
      .sort((a, b) => b.length - a.length)
      .map((t) => t.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));

    const re = new RegExp(escapedTokens.join('|'), 'gi');
    let out = '';
    let lastIndex = 0;
    let match;

    while ((match = re.exec(text)) !== null) {
      if (match.index > lastIndex) {
        out += escHtml(text.slice(lastIndex, match.index));
      }
      out += `<mark class="hl">${escHtml(match[0])}</mark>`;
      lastIndex = match.index + match[0].length;
      if (match[0].length === 0) re.lastIndex++;
    }
    if (lastIndex < text.length) {
      out += escHtml(text.slice(lastIndex));
    }
    return out;
  }

  function buildAncestors(kode, map) {
    const list = [];
    for (let len = 1; len < kode.length; len++) {
      const prefix = kode.slice(0, len);
      const name = map.get(prefix);
      if (name) list.push({ k: prefix, u: name });
    }
    return list;
  }

  function showToast(message) {
    el.toast.textContent = message;
    el.toast.hidden = false;
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      el.toast.hidden = true;
    }, 2100);
  }

  async function copyToClipboard(text, label) {
    try {
      if (navigator.clipboard && navigator.clipboard.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      showToast(label || `Disalin: ${text}`);
    } catch {
      showToast('Gagal menyalin ke clipboard');
    }
  }

  function formatNum(n) {
    return n.toLocaleString('id-ID');
  }

  function updateClearButtons() {
    document.querySelectorAll('.input-clear').forEach((btn) => {
      const target = $(btn.dataset.clear);
      const hasVal = target && target.value.length > 0;
      btn.hidden = !hasVal;
    });
    if (el.kbdSlash) {
      el.kbdSlash.style.display = el.inputKata.value.length > 0 ? 'none' : '';
    }
  }

  // ── URL STATE SYNC ────────────────────────────────────────────────────────

  function readUrlParams() {
    const params = new URLSearchParams(window.location.search);
    if (params.has('kode')) el.inputKode.value = params.get('kode') || '';
    if (params.has('q')) el.inputKata.value = params.get('q') || '';
    if (params.has('db')) {
      const db = params.get('db');
      if (['both', 'kas', 'akrual'].includes(db)) el.selectDB.value = db;
    }
    if (params.has('status')) {
      const st = params.get('status');
      if (['all', 'active', 'nw', 'rv', 'x'].includes(st)) el.selectStatus.value = st;
    }
    if (params.has('level')) {
      const lvl = params.get('level');
      if (['all', '1', '2', '3', '4', '5', '6'].includes(lvl)) state.level = lvl;
    }
    return params.get('grup') || '';
  }

  function syncUrlParams() {
    const params = new URLSearchParams();
    const kode = el.inputKode.value.trim();
    const q = el.inputKata.value.trim();
    const db = el.selectDB.value;
    const grup = el.selectGrup.value;
    const status = el.selectStatus.value;

    if (kode) params.set('kode', kode);
    if (q) params.set('q', q);
    if (db !== 'both') params.set('db', db);
    if (grup) params.set('grup', grup);
    if (status !== 'all') params.set('status', status);
    if (state.level !== '6') params.set('level', state.level);

    const qs = params.toString();
    const nextUrl = qs ? `${window.location.pathname}?${qs}` : window.location.pathname;
    try {
      window.history.replaceState(null, '', nextUrl);
    } catch {
      // Ignore in restricted iframe/file contexts
    }
  }

  // ── DATA LOADING & INDEXING ───────────────────────────────────────────────

  function prepareDataset(rawList) {
    const map = new Map();
    for (let i = 0; i < rawList.length; i++) {
      const item = rawList[i];
      map.set(item.k, item.u);
      // Precompute lowercase searchable string once for fast multi-token scans
      item._hay = `${item.k} ${item.u} ${item.p || ''} ${item.g || ''}`.toLowerCase();
      item._gLow = (item.g || '').toLowerCase();
      item._pLow = (item.p || '').toLowerCase();
    }
    return map;
  }

  function renderReferensiList(items) {
    if (!el.refList || !Array.isArray(items) || items.length === 0) return;
    el.refList.innerHTML = items.map((item) => {
      const judul = escHtml(item.judul || '');
      const kode = item.kode ? ` <code>${escHtml(item.kode)}</code>` : '';
      const ket = item.keterangan ? ` ${escHtml(item.keterangan)}` : '';
      // If judul already contains the kode (e.g. KEPDIRJEN Nomor KEP-311/PB/2021), highlight it inline
      if (item.kode && (item.judul || '').includes(item.kode)) {
        const parts = String(item.judul).split(item.kode);
        const formattedJudul = parts.map(escHtml).join(`<code>${escHtml(item.kode)}</code>`);
        return `<li><strong>${formattedJudul}</strong>${ket}</li>`;
      }
      return `<li>${judul}${kode}${ket}</li>`;
    }).join('');
  }

  async function loadDatasets() {
    el.loadingState.hidden = false;
    try {
      const [akrualRes, kasRes, refRes] = await Promise.all([
        fetch('/data/akrual.json'),
        fetch('/data/kas.json'),
        fetch('/data/referensi.json').catch(() => null)
      ]);
      if (!akrualRes.ok || !kasRes.ok) {
        throw new Error('Gagal mengunduh file data BAS');
      }
      const [akrualData, kasData] = await Promise.all([
        akrualRes.json(),
        kasRes.json()
      ]);
      if (refRes && refRes.ok) {
        refRes.json().then(renderReferensiList).catch(() => {});
      }

      state.akrual = akrualData;
      state.kas = kasData;
      state.akrualMap = prepareDataset(state.akrual);
      state.kasMap = prepareDataset(state.kas);
      state.loaded = true;

      el.footerCount.textContent = `${formatNum(state.kas.length + state.akrual.length)} akun (${formatNum(state.kas.length)} Kas · ${formatNum(state.akrual.length)} Akrual)`;

      const initialGrup = readUrlParams();
      buildGroupOptions(initialGrup);
      setActiveLevelButton(state.level);
      updateClearButtons();

      el.loadingState.hidden = true;
      executeSearch(false);
    } catch (err) {
      el.loadingState.hidden = true;
      el.resultsGrid.className = 'results-grid';
      el.resultsGrid.innerHTML = `
        <div class="empty-state">
          <h2>Data Tidak Dapat Dimuat</h2>
          <p>Terjadi kendala saat mengambil indeks Bagan Akun Standar. Muat ulang halaman untuk mencoba lagi.</p>
        </div>`;
      console.error('[BAS Kita] Load error:', err);
    }
  }

  function buildGroupOptions(preserveValue = '') {
    const db = el.selectDB.value;
    const prev = preserveValue || el.selectGrup.value;
    const source = db === 'kas'
      ? state.kas
      : db === 'akrual'
        ? state.akrual
        : state.akrual.concat(state.kas);

    const groupSet = new Set();
    for (let i = 0; i < source.length; i++) {
      if (source[i].g) groupSet.add(source[i].g);
    }
    const sorted = [...groupSet].sort((a, b) => a.localeCompare(b, 'id'));

    const frag = document.createDocumentFragment();
    const def = document.createElement('option');
    def.value = '';
    def.textContent = 'Semua Grup';
    frag.appendChild(def);

    for (const g of sorted) {
      const opt = document.createElement('option');
      opt.value = g;
      opt.textContent = g;
      frag.appendChild(opt);
    }

    el.selectGrup.replaceChildren(frag);
    if (prev && groupSet.has(prev)) {
      el.selectGrup.value = prev;
    } else {
      el.selectGrup.value = '';
    }
  }

  function setActiveLevelButton(lvl) {
    state.level = lvl;
    el.levelTabs.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.level === lvl);
    });
  }

  // ── SEARCH ENGINE ─────────────────────────────────────────────────────────

  function scheduleSearch() {
    updateClearButtons();
    clearTimeout(state.searchTimer);
    state.searchTimer = setTimeout(() => executeSearch(true), DEBOUNCE_MS);
  }

  function filterList(list, kode, tokens, grupLow, status, levelInt) {
    const out = [];
    for (let i = 0; i < list.length; i++) {
      const item = list[i];
      if (levelInt !== null && item.l !== levelInt) continue;
      if (kode && !item.k.startsWith(kode)) continue;
      if (grupLow && item._gLow !== grupLow) continue;

      if (status === 'active' && item.x) continue;
      else if (status === 'nw' && !item.nw) continue;
      else if (status === 'rv' && !item.rv) continue;
      else if (status === 'x' && !item.x) continue;

      if (tokens.length > 0) {
        let matched = true;
        for (let t = 0; t < tokens.length; t++) {
          if (!item._hay.includes(tokens[t])) {
            matched = false;
            break;
          }
        }
        if (!matched) continue;
      }

      out.push(item);
    }
    return out;
  }

  function executeSearch(updateUrl = true) {
    if (!state.loaded) return;

    const kode = normalizeKode(el.inputKode.value);
    const tokens = tokenizeQuery(el.inputKata.value);
    const db = el.selectDB.value;
    const grupLow = el.selectGrup.value.toLowerCase();
    const status = el.selectStatus.value;
    const levelInt = state.level === 'all' ? null : parseInt(state.level, 10);

    state.lastKas = db === 'akrual' ? [] : filterList(state.kas, kode, tokens, grupLow, status, levelInt);
    state.lastAkrual = db === 'kas' ? [] : filterList(state.akrual, kode, tokens, grupLow, status, levelInt);
    state.kasPage = 1;
    state.akrualPage = 1;

    if (updateUrl) syncUrlParams();
    renderResults(tokens);
  }

  // ── RENDERING ─────────────────────────────────────────────────────────────

  function updateStatsBar() {
    const kasCount = state.lastKas.length;
    const akrualCount = state.lastAkrual.length;
    const total = kasCount + akrualCount;

    el.statsBar.hidden = false;
    el.statTotal.textContent = `${formatNum(total)} akun ditemukan`;
    el.statKas.querySelector('.metric-val').textContent = `Kas: ${formatNum(kasCount)}`;
    el.statAkrual.querySelector('.metric-val').textContent = `Akrual: ${formatNum(akrualCount)}`;

    if (total === 0) {
      el.statInfo.textContent = 'Coba perlonggar filter atau ubah level digit';
      return;
    }

    const parts = [];
    if (kasCount > 0) {
      const s = (state.kasPage - 1) * PER_PAGE + 1;
      const e = Math.min(state.kasPage * PER_PAGE, kasCount);
      parts.push(`Kas ${formatNum(s)}–${formatNum(e)}`);
    }
    if (akrualCount > 0) {
      const s = (state.akrualPage - 1) * PER_PAGE + 1;
      const e = Math.min(state.akrualPage * PER_PAGE, akrualCount);
      parts.push(`Akrual ${formatNum(s)}–${formatNum(e)}`);
    }
    const shownCount =
      (kasCount > 0 ? Math.min(PER_PAGE, kasCount - (state.kasPage - 1) * PER_PAGE) : 0) +
      (akrualCount > 0 ? Math.min(PER_PAGE, akrualCount - (state.akrualPage - 1) * PER_PAGE) : 0);

    el.statInfo.textContent = total > shownCount
      ? `Menampilkan ${parts.join(' · ')} dari ${formatNum(total)}`
      : `Menampilkan seluruh ${formatNum(total)} hasil`;
  }

  function renderResults(tokens) {
    const kasRes = state.lastKas;
    const akrualRes = state.lastAkrual;
    const total = kasRes.length + akrualRes.length;
    const db = el.selectDB.value;

    updateStatsBar();

    if (total === 0) {
      el.resultsGrid.className = 'results-grid';
      el.resultsGrid.innerHTML = `
        <div class="empty-state">
          <h2>Tidak ada akun yang cocok</h2>
          <p>Periksa kembali awalan kode akun, ejaan kata kunci, atau pilih level <strong>Semua</strong> untuk mencari di seluruh hierarki 1–6 digit.</p>
        </div>`;
      return;
    }

    const showKas = kasRes.length > 0;
    const showAkrual = akrualRes.length > 0;

    if (db === 'kas' || !showAkrual) {
      el.resultsGrid.className = 'results-grid single';
      el.resultsGrid.innerHTML = buildColumnShell('kas', 'Database Kas — Lampiran I', kasRes.length);
    } else if (db === 'akrual' || !showKas) {
      el.resultsGrid.className = 'results-grid single';
      el.resultsGrid.innerHTML = buildColumnShell('akrual', 'Database Akrual', akrualRes.length);
    } else {
      el.resultsGrid.className = 'results-grid';
      el.resultsGrid.innerHTML =
        buildColumnShell('kas', 'Kas — Lampiran I', kasRes.length) +
        buildColumnShell('akrual', 'Akrual', akrualRes.length);
    }

    renderColumnCards('kas', kasRes, state.kasPage, tokens);
    renderColumnCards('akrual', akrualRes, state.akrualPage, tokens);
  }

  function buildColumnShell(type, title, count) {
    const totalPages = Math.max(1, Math.ceil(count / PER_PAGE));
    return `
      <div class="results-col" id="col-${type}">
        <div class="col-header ${type}">
          <span class="col-title"><span class="dot dot-${type}"></span>${escHtml(title)}</span>
          <span class="col-meta" id="meta-${type}">${formatNum(count)} akun${totalPages > 1 ? ` · Hal. 1/${formatNum(totalPages)}` : ''}</span>
        </div>
        <div class="cards-stack" id="cards-${type}"></div>
        <div id="paging-${type}"></div>
      </div>`;
  }

  function renderColumnCards(type, data, page, tokens) {
    const container = $(`cards-${type}`);
    const paging = $(`paging-${type}`);
    const meta = $(`meta-${type}`);
    if (!container) return;

    const totalPages = Math.max(1, Math.ceil(data.length / PER_PAGE));
    const start = (page - 1) * PER_PAGE;
    const slice = data.slice(start, start + PER_PAGE);
    const map = type === 'kas' ? state.kasMap : state.akrualMap;

    if (meta) {
      meta.textContent = `${formatNum(data.length)} akun${totalPages > 1 ? ` · Hal. ${formatNum(page)}/${formatNum(totalPages)}` : ''}`;
    }

    let html = '';
    for (let i = 0; i < slice.length; i++) {
      html += buildCardHtml(slice[i], type, start + i, map, tokens);
    }
    container.innerHTML = html;

    if (paging) {
      paging.innerHTML = totalPages <= 1 ? '' : buildPaginationHtml(type, page, totalPages);
    }
  }

  function buildCardHtml(item, type, idx, map, tokens) {
    const levelLabel = LEVEL_LABELS[item.l] || `Level ${item.l}`;
    const ancestors = buildAncestors(item.k, map);

    let crumbsHtml = '';
    if (ancestors.length > 0) {
      crumbsHtml = `<div class="crumb-trail" aria-label="Hierarki induk">${ancestors.map((a, i) =>
        `${i > 0 ? '<span class="crumb-sep" aria-hidden="true">/</span>' : ''}<button type="button" class="crumb-btn" data-trace="${escHtml(a.k)}" title="Telusuri awalan ${escHtml(a.k)}"><strong>${escHtml(a.k)}</strong> ${escHtml(a.u)}</button>`
      ).join('')}</div>`;
    }

    let noteHtml = '';
    if (item.p) {
      // Auto-expand when a keyword matches inside penjelasan so the hit is immediately visible
      const hitInNote = tokens.length > 0 && tokens.some((t) => item._pLow.includes(t));
      const needsToggle = item.p.length > NOTE_CLAMP_CHARS;
      const isClamped = needsToggle && !hitInNote;
      noteHtml = `
        <div class="entry-note-wrap">
          <div class="entry-note${isClamped ? ' clamped' : ''}" id="note-${type}-${idx}">${highlightSafe(item.p, tokens)}</div>
          ${needsToggle ? `<button type="button" class="note-toggle" data-toggle-note="note-${type}-${idx}">${isClamped ? 'Selengkapnya' : 'Ringkas'}</button>` : ''}
        </div>`;
    }

    const statusBadge = item.x
      ? '<span class="badge badge-nonaktif">Nonaktif</span>'
      : item.nw
        ? '<span class="badge badge-baru">Baru 2025</span>'
        : item.rv
          ? '<span class="badge badge-ubah">Diperbarui 2025</span>'
          : '';

    const bcBadge = item.bc === 'advisory'
      ? '<span class="badge badge-bc badge-bc-advisory" title="Budget Control Advisory (ND-1479/PB.2/2024): boleh melampaui pagu DIPA mendahului Revisi Anggaran (PMK 62/2023 Ps. 180 ayat 4–5)">BC: Advisory</span>'
      : item.bc === 'absolut'
        ? '<span class="badge badge-bc badge-bc-absolut" title="Budget Control Absolut (ND-1479/PB.2/2024): tidak boleh melampaui pagu DIPA, wajib Revisi DIPA terlebih dahulu (PMK 62/2023 Ps. 180 ayat 2)">BC: Absolut</span>'
        : '';

    return `
      <article class="entry-card ${type}${item.x ? ' inactive' : ''}">
        <div class="entry-top">
          <button type="button" class="code-btn" data-copy-code="${escHtml(item.k)}" data-copy-full="${escHtml(`${item.k} - ${item.u}`)}" title="Klik: salin kode · Shift+Klik: salin kode &amp; uraian">
            <span>${escHtml(item.k)}</span>
            <svg class="code-copy-ic" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
              <rect x="9" y="9" width="13" height="13" rx="2"/>
              <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>
            </svg>
          </button>
          <h3 class="entry-title">${highlightSafe(item.u, tokens)}</h3>
        </div>
        <div class="entry-meta">
          ${statusBadge}
          ${bcBadge}
          <span class="badge badge-level">${escHtml(levelLabel)}</span>
          ${item.g ? `<button type="button" class="badge badge-grup" data-filter-grup="${escHtml(item.g)}" title="Filter grup ini">${escHtml(item.g)}</button>` : ''}
        </div>
        ${crumbsHtml}
        ${noteHtml}
      </article>`;
  }

  function getPageRange(cur, total) {
    if (total <= 7) return Array.from({ length: total }, (_, i) => i + 1);
    if (cur <= 4) return [1, 2, 3, 4, 5, '...', total];
    if (cur >= total - 3) return [1, '...', total - 4, total - 3, total - 2, total - 1, total];
    return [1, '...', cur - 1, cur, cur + 1, '...', total];
  }

  function buildPaginationHtml(type, page, totalPages) {
    const range = getPageRange(page, totalPages);
    let html = '<nav class="pagination" aria-label="Navigasi halaman">';
    html += `<button type="button" class="pg-btn" data-page-type="${type}" data-page="${page - 1}" ${page === 1 ? 'disabled' : ''}>&lsaquo; Prev</button>`;
    for (const p of range) {
      if (p === '...') {
        html += '<button type="button" class="pg-btn" disabled>&hellip;</button>';
      } else {
        html += `<button type="button" class="pg-btn${p === page ? ' active' : ''}" data-page-type="${type}" data-page="${p}" ${p === page ? 'aria-current="page"' : ''}>${p}</button>`;
      }
    }
    html += `<button type="button" class="pg-btn" data-page-type="${type}" data-page="${page + 1}" ${page === totalPages ? 'disabled' : ''}>Next &rsaquo;</button>`;
    html += '</nav>';
    return html;
  }

  // ── RESET & CSV EXPORT ────────────────────────────────────────────────────

  function resetAll() {
    el.inputKode.value = '';
    el.inputKata.value = '';
    el.selectDB.value = 'both';
    el.selectStatus.value = 'all';
    buildGroupOptions('');
    setActiveLevelButton('all');
    updateClearButtons();

    state.kasPage = 1;
    state.akrualPage = 1;
    state.lastKas = [];
    state.lastAkrual = [];
    el.statsBar.hidden = true;
    syncUrlParams();

    el.resultsGrid.className = 'results-grid';
    el.resultsGrid.innerHTML = `
      <div class="empty-state">
        <h2>BAS Kita Siap Digunakan</h2>
        <p>Masukkan awalan kode akun, kata kunci uraian, atau pilih level digit untuk menelusuri <strong>${formatNum(state.kas.length)} akun Kas</strong> dan <strong>${formatNum(state.akrual.length)} akun Akrual</strong>.</p>
      </div>`;
  }

  function csvEscape(val) {
    const s = String(val ?? '');
    return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  }

  function exportFilteredCsv() {
    const total = state.lastKas.length + state.lastAkrual.length;
    if (total === 0) {
      showToast('Tidak ada hasil untuk diekspor');
      return;
    }

    const rows = [['Basis', 'Kode Akun', 'Level', 'Uraian', 'Grup', 'Status', 'Budget Control', 'Penjelasan']];
    const appendRows = (basis, list) => {
      for (const item of list) {
        const status = item.x ? 'Nonaktif' : item.nw ? 'Baru 2025' : item.rv ? 'Diperbarui 2025' : 'Aktif';
        const bc = item.bc === 'advisory' ? 'Advisory' : item.bc === 'absolut' ? 'Absolut' : '';
        rows.push([
          basis,
          item.k,
          LEVEL_LABELS[item.l] || item.l,
          item.u,
          item.g || '',
          status,
          bc,
          item.p || ''
        ]);
      }
    };

    appendRows('Kas', state.lastKas);
    appendRows('Akrual', state.lastAkrual);

    // UTF-8 BOM for seamless Excel compatibility on Windows
    const csv = '\uFEFF' + rows.map((r) => r.map(csvEscape).join(',')).join('\r\n');
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `bas-kita-export-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    showToast(`Diekspor: ${formatNum(total)} baris CSV`);
  }

  // ── EVENT WIRING ──────────────────────────────────────────────────────────

  el.form.addEventListener('submit', (e) => {
    e.preventDefault();
    executeSearch(true);
  });

  el.inputKode.addEventListener('input', scheduleSearch);
  el.inputKata.addEventListener('input', scheduleSearch);

  el.selectDB.addEventListener('change', () => {
    buildGroupOptions();
    executeSearch(true);
  });
  el.selectGrup.addEventListener('change', () => executeSearch(true));
  el.selectStatus.addEventListener('change', () => executeSearch(true));

  el.btnSearch.addEventListener('click', () => executeSearch(true));
  el.btnReset.addEventListener('click', resetAll);
  el.btnExport.addEventListener('click', exportFilteredCsv);

  el.brandHome.addEventListener('click', (e) => {
    e.preventDefault();
    el.inputKode.value = '';
    el.inputKata.value = '';
    el.selectDB.value = 'both';
    el.selectStatus.value = 'all';
    buildGroupOptions('');
    setActiveLevelButton('6');
    updateClearButtons();
    executeSearch(true);
  });

  document.querySelectorAll('.input-clear').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = $(btn.dataset.clear);
      if (target) {
        target.value = '';
        target.focus();
        updateClearButtons();
        executeSearch(true);
      }
    });
  });

  el.levelTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('.seg-btn');
    if (!btn) return;
    setActiveLevelButton(btn.dataset.level);
    executeSearch(true);
  });

  // Delegated interactions inside results grid (copy, breadcrumbs, group filter, note toggle, pagination)
  el.resultsGrid.addEventListener('click', (e) => {
    const copyBtn = e.target.closest('[data-copy-code]');
    if (copyBtn) {
      const text = e.shiftKey ? copyBtn.dataset.copyFull : copyBtn.dataset.copyCode;
      copyToClipboard(text, `Disalin: ${text}`);
      return;
    }

    const traceBtn = e.target.closest('[data-trace]');
    if (traceBtn) {
      el.inputKode.value = traceBtn.dataset.trace;
      setActiveLevelButton('all');
      updateClearButtons();
      executeSearch(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }

    const grupBtn = e.target.closest('[data-filter-grup]');
    if (grupBtn) {
      const targetGrup = grupBtn.dataset.filterGrup;
      if ([...el.selectGrup.options].some((o) => o.value === targetGrup)) {
        el.selectGrup.value = targetGrup;
        executeSearch(true);
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }
      return;
    }

    const toggleBtn = e.target.closest('[data-toggle-note]');
    if (toggleBtn) {
      const note = $(toggleBtn.dataset.toggleNote);
      if (note) {
        const collapsed = note.classList.toggle('clamped');
        toggleBtn.textContent = collapsed ? 'Selengkapnya' : 'Ringkas';
      }
      return;
    }

    const pgBtn = e.target.closest('[data-page-type]');
    if (pgBtn && !pgBtn.disabled) {
      const type = pgBtn.dataset.pageType;
      const nextPage = parseInt(pgBtn.dataset.page, 10);
      const tokens = tokenizeQuery(el.inputKata.value);
      if (type === 'kas') {
        state.kasPage = nextPage;
        renderColumnCards('kas', state.lastKas, state.kasPage, tokens);
      } else {
        state.akrualPage = nextPage;
        renderColumnCards('akrual', state.lastAkrual, state.akrualPage, tokens);
      }
      updateStatsBar();
      const col = $(`col-${type}`);
      if (col) col.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  });

  // Modals & Keyboard Shortcuts
  function closeModals() {
    el.refOverlay.hidden = true;
    el.iosOverlay.hidden = true;
  }

  el.btnRef.addEventListener('click', () => { el.refOverlay.hidden = false; });
  el.btnCloseRef.addEventListener('click', closeModals);
  el.btnCloseIos.addEventListener('click', closeModals);
  el.btnOkIos.addEventListener('click', closeModals);

  el.refOverlay.addEventListener('click', (e) => { if (e.target === el.refOverlay) closeModals(); });
  el.iosOverlay.addEventListener('click', (e) => { if (e.target === el.iosOverlay) closeModals(); });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeModals();
      return;
    }
    if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
      const tag = document.activeElement?.tagName;
      if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
        e.preventDefault();
        el.inputKata.focus();
      }
    }
  });

  // ── PWA & SERVICE WORKER ──────────────────────────────────────────────────

  function initPwa() {
    let deferredPrompt = null;
    const isStandalone = () =>
      window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
    const isIOS = () =>
      /iphone|ipad|ipod/i.test(window.navigator.userAgent) && !window.MSStream;

    if ('serviceWorker' in navigator) {
      window.addEventListener('load', () => {
        navigator.serviceWorker.register('/sw.js').catch((err) => {
          console.warn('[BAS Kita] SW registration failed:', err);
        });
      });
    }

    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      deferredPrompt = e;
      if (!isStandalone()) el.btnInstall.hidden = false;
    });

    window.addEventListener('appinstalled', () => {
      deferredPrompt = null;
      el.btnInstall.hidden = true;
    });

    if (isIOS() && !isStandalone()) {
      el.btnInstall.hidden = false;
    }

    el.btnInstall.addEventListener('click', () => {
      if (deferredPrompt) {
        deferredPrompt.prompt();
        deferredPrompt.userChoice.finally(() => { deferredPrompt = null; });
      } else if (isIOS()) {
        el.iosOverlay.hidden = false;
      }
    });
  }

  // Boot
  initPwa();
  loadDatasets();
})();
