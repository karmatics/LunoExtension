/**
 * AiStudioCompanion: Trusted-Types-safe Shadow DOM navigator & code-block assistant
 * for Google AI Studio (aistudio.google.com).
 * - Rests as a centered circular moon button pinned to the nearest screen edge.
 * - Hover expands smoothly away from that edge to show reply/block counts.
 * - Drag keeps the full capsule open under your cursor and smoothly FLIP-glides the
 *   moon to whichever side is closest to the browser edge; shrinks back toward that edge on leave.
 * - Click opens an edge-aware drawer listing replies with code detection, LOC/size hints,
 *   Luno container chips, broken-fence stitching, and conditional scrollbar.
 */
class AiStudioCompanion {
  static VERSION = '1.2.0';
  static POS_KEY = 'luno_ais_companion_pos_v1';
  static _instance = null;

  static getInstance() {
    if (!this._instance) this._instance = new AiStudioCompanion();
    return this._instance;
  }

  static formatSize(chars) {
    const n = Number(chars) || 0;
    if (n < 1024) return `${n} B`;
    return `${(n / 1024).toFixed(1)} KB`;
  }

  static parseContainers(codeText) {
    const src = String(codeText || '');
    const out = [];
    const tagRe = /<(script|template|style|svg)\b([^>]*)>/gi;
    let m;
    while ((m = tagRe.exec(src)) !== null) {
      const tag = m[1].toLowerCase();
      const attrStr = m[2] || '';
      const getAttr = (name) => {
        const am = attrStr.match(new RegExp(`\\b${name}\\s*=\\s*["']([^"']+)["']`, 'i'));
        return am ? am[1] : null;
      };
      const file = getAttr('data-file');
      const type = getAttr('type');
      const action = getAttr('data-action');
      const method = getAttr('data-method');
      const kind = getAttr('data-kind');
      if (!file && type !== 'application/luno-request') continue;

      const shortName = file ? (file.includes('/') ? file.split('/').pop() : file) : 'request';
      let badge = '📄';
      if (type === 'application/luno-request') badge = '🤖';
      else if (action === 'run-server' || file === 'RUN: SERVER') badge = '⚡';
      else if (action === 'run-luno' || file === 'RUN: LUNO') badge = '🌙';
      else if (action === 'run-app' || /^RUN:\s*APP/i.test(file || '')) badge = '📱';
      else if (action === 'patch') badge = '🔧';
      else if (tag === 'template') badge = '🧩';
      else if (tag === 'style') badge = '🎨';

      out.push({ tag, file, shortName, action, method, kind, type, badge });
    }
    return out;
  }

  static analyzeCodeBlock(codeText, meta = {}) {
    const raw = String(codeText || '').trim();
    const lines = raw ? raw.split(/\r?\n/).length : 0;
    const openScripts = (raw.match(/<script\b[^>]*>/gi) || []).length;
    const closeScripts = (raw.match(new RegExp('</' + 'script>', 'gi')) || []).length;
    const openTemplates = (raw.match(/<template\b[^>]*>/gi) || []).length;
    const closeTemplates = (raw.match(/<\/template>/gi) || []).length;
    const openStyles = (raw.match(/<style\b[^>]*>/gi) || []).length;
    const closeStyles = (raw.match(/<\/style>/gi) || []).length;

    const unbalanced = (openScripts !== closeScripts) || (openTemplates !== closeTemplates) || (openStyles !== closeStyles);
    const containers = AiStudioCompanion.parseContainers(raw);

    return {
      ...meta,
      raw,
      lines,
      chars: raw.length,
      containers,
      hasLunoContainer: containers.length > 0,
      isBroken: unbalanced,
      brokenReason: unbalanced
        ? `Unbalanced tags (script ${openScripts}/${closeScripts}, template ${openTemplates}/${closeTemplates}, style ${openStyles}/${closeStyles})`
        : null
    };
  }

  static stitchTurnSegments(segments = []) {
    const FENCE = '`'.repeat(3);
    const closeTagRe = new RegExp('</' + '(?:script|template|style)>', 'i');
    const openContainerRe = /<(?:script|template|style|svg)\b[^>]*\b(?:data-file|data-action|type)\s*=\s*["'][^"']+["']/i;
    const fenceLineRe = new RegExp('^\\s*' + FENCE + '[a-z0-9_-]*\\s*$', 'i');

    const analyzedBlocks = [];
    let hasProseLeak = false;
    let firstContainerSeg = -1;
    let lastContainerSeg = -1;

    segments.forEach((seg, idx) => {
      const txt = String(seg?.text || '').trim();
      if (!txt) return;
      if (seg.kind === 'code') {
        const info = AiStudioCompanion.analyzeCodeBlock(txt, { segIdx: idx, lang: seg.lang || '' });
        analyzedBlocks.push(info);
        if (info.hasLunoContainer || info.isBroken || closeTagRe.test(txt)) {
          if (firstContainerSeg === -1) firstContainerSeg = idx;
          lastContainerSeg = idx;
        }
      } else {
        const leaked = openContainerRe.test(txt) || closeTagRe.test(txt);
        if (leaked) {
          hasProseLeak = true;
          if (firstContainerSeg === -1) firstContainerSeg = idx;
          lastContainerSeg = idx;
        }
      }
    });

    const brokenBlock = analyzedBlocks.some(b => b.isBroken);
    const isBroken = brokenBlock || hasProseLeak;

    let stitched = '';
    if (isBroken && firstContainerSeg !== -1 && lastContainerSeg >= firstContainerSeg) {
      const parts = [];
      for (let i = firstContainerSeg; i <= lastContainerSeg; i++) {
        const raw = String(segments[i]?.text || '').trim();
        if (!raw) continue;
        const cleaned = raw
          .split(/\r?\n/)
          .filter(line => !fenceLineRe.test(line))
          .join('\n')
          .trim();
        if (cleaned) parts.push(cleaned);
      }
      stitched = parts.join('\n\n');
    } else if (analyzedBlocks.length) {
      stitched = analyzedBlocks.map(b => b.raw).join('\n\n');
    }

    const stitchedCheck = AiStudioCompanion.analyzeCodeBlock(stitched);
    return {
      isBroken,
      hasProseLeak,
      blocks: analyzedBlocks,
      stitched,
      stitchedClean: Boolean(stitched && !stitchedCheck.isBroken),
      containers: stitchedCheck.containers.length
        ? stitchedCheck.containers
        : analyzedBlocks.flatMap(b => b.containers)
    };
  }

  constructor() {
    this.hostEl = null;
    this.shadow = null;
    this.pillEl = null;
    this.moonEl = null;
    this.pillLabelEl = null;
    this.pillTextEl = null;
    this.pillBrokenEl = null;
    this.brokenDotEl = null;
    this.drawerEl = null;
    this.listEl = null;
    this.tokenEl = null;
    this.collapseOldBtn = null;
    this._open = false;
    this._modelOnly = true;
    this._oldCollapsed = false;
    this._turns = [];
    this._observer = null;
    this._refreshTimer = 0;
    this._started = false;
    this._pos = this._loadPos();
    this._visualEdge = this._pos.hEdge;
    this._dragging = false;
    this._suppressClick = false;
    this._flipTimer = 0;
    this._onResize = null;
  }

  _defaultPos() {
    return { hEdge: 'right', hOffset: 18, vEdge: 'top', vOffset: 120 };
  }

  _loadPos() {
    const def = this._defaultPos();
    try {
      if (typeof localStorage === 'undefined') return def;
      const raw = localStorage.getItem(AiStudioCompanion.POS_KEY);
      if (!raw) return def;
      const p = JSON.parse(raw);
      const hEdge = p.hEdge === 'left' ? 'left' : 'right';
      const vEdge = p.vEdge === 'bottom' ? 'bottom' : 'top';
      const hOffset = Number.isFinite(Number(p.hOffset)) ? Math.max(6, Math.round(Number(p.hOffset))) : def.hOffset;
      const vOffset = Number.isFinite(Number(p.vOffset)) ? Math.max(6, Math.round(Number(p.vOffset))) : def.vOffset;
      return { hEdge, hOffset, vEdge, vOffset };
    } catch (_) {
      return def;
    }
  }

  _savePos() {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(AiStudioCompanion.POS_KEY, JSON.stringify(this._pos));
      }
    } catch (_) {}
  }

  _setEdgeClass(edge) {
    if (!this.pillEl) return;
    this.pillEl.classList.toggle('edge-left', edge === 'left');
    this.pillEl.classList.toggle('edge-right', edge !== 'left');
  }

  _flipMoonSide(nextEdge, animate = true) {
    if (!this.pillEl) return;
    if (this._visualEdge === nextEdge) {
      this._setEdgeClass(nextEdge);
      return;
    }

    const moonEl = this.moonEl;
    const lblEl = this.pillLabelEl;
    const canFlip = animate && moonEl && lblEl && this.pillEl.isConnected;
    const mOld = canFlip ? moonEl.getBoundingClientRect() : null;
    const lOld = canFlip ? lblEl.getBoundingClientRect() : null;

    this._visualEdge = nextEdge;
    this._setEdgeClass(nextEdge);

    if (!canFlip || !mOld || mOld.width === 0) return;

    const mNew = moonEl.getBoundingClientRect();
    const lNew = lblEl.getBoundingClientRect();
    const mdx = mOld.left - mNew.left;
    const ldx = lOld.left - lNew.left;

    if (Math.abs(mdx) < 1 && Math.abs(ldx) < 1) return;

    if (this._flipTimer) {
      clearTimeout(this._flipTimer);
      this._flipTimer = 0;
    }

    moonEl.style.transition = 'none';
    moonEl.style.transform = `translateX(${mdx.toFixed(1)}px)`;
    lblEl.style.transition = 'none';
    lblEl.style.transform = `translateX(${ldx.toFixed(1)}px)`;
    void this.pillEl.offsetWidth;

    requestAnimationFrame(() => {
      moonEl.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)';
      moonEl.style.transform = 'translateX(0)';
      lblEl.style.transition = 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)';
      lblEl.style.transform = 'translateX(0)';
      this._flipTimer = setTimeout(() => {
        this._flipTimer = 0;
        moonEl.style.transition = '';
        moonEl.style.transform = '';
        lblEl.style.transition = '';
        lblEl.style.transform = '';
      }, 240);
    });
  }

  _applyPos(animateFlip = false) {
    if (!this.hostEl || typeof window === 'undefined') return;
    const pad = 8;
    const pillSz = 36;
    const vw = window.innerWidth || 1280;
    const vh = window.innerHeight || 800;
    const p = this._pos || this._defaultPos();

    const maxH = Math.max(pad, vw - pillSz - pad);
    const maxV = Math.max(pad, vh - pillSz - pad);
    const hOff = Math.max(pad, Math.min(maxH, p.hOffset));
    const vOff = Math.max(pad, Math.min(maxV, p.vOffset));

    if (p.hEdge === 'left') {
      this.hostEl.style.left = `${hOff}px`;
      this.hostEl.style.right = 'auto';
      this.hostEl.style.alignItems = 'flex-start';
    } else {
      this.hostEl.style.right = `${hOff}px`;
      this.hostEl.style.left = 'auto';
      this.hostEl.style.alignItems = 'flex-end';
    }

    if (p.vEdge === 'bottom') {
      this.hostEl.style.bottom = `${vOff}px`;
      this.hostEl.style.top = 'auto';
      this.hostEl.style.flexDirection = 'column-reverse';
    } else {
      this.hostEl.style.top = `${vOff}px`;
      this.hostEl.style.bottom = 'auto';
      this.hostEl.style.flexDirection = 'column';
    }

    this._flipMoonSide(p.hEdge, animateFlip);

    if (this.drawerEl) {
      const availH = Math.max(180, vh - vOff - pillSz - 24);
      this.drawerEl.style.maxHeight = `${Math.min(Math.round(vh * 0.72), availH)}px`;
      this.drawerEl.style.maxWidth = `${Math.max(260, vw - 20)}px`;
    }
  }

  start() {
    if (this._started || typeof document === 'undefined') return;
    this._started = true;
    this._injectPageStyles();
    this._buildUi();
    this._applyPos(false);
    this.refresh();
    this._installObserver();
    if (typeof window !== 'undefined') {
      this._onResize = () => this._applyPos(false);
      window.addEventListener('resize', this._onResize, { passive: true });
    }
  }

  _injectPageStyles() {
    if (document.getElementById('luno-ais-turn-styles')) return;
    const style = document.createElement('style');
    style.id = 'luno-ais-turn-styles';
    style.textContent = `
      ms-chat-turn.luno-ais-turn-collapsed {
        content-visibility: auto !important;
        contain-intrinsic-size: 48px !important;
        max-height: 52px !important;
        overflow: hidden !important;
        opacity: 0.52 !important;
        border-left: 3px solid rgba(56, 189, 248, 0.65) !important;
        border-radius: 6px !important;
        cursor: pointer !important;
        transition: opacity 160ms ease !important;
      }
      ms-chat-turn.luno-ais-turn-collapsed:hover {
        opacity: 0.88 !important;
      }
      ms-chat-turn.luno-ais-jump-flash {
        outline: 2px solid #00f2fe !important;
        box-shadow: 0 0 24px rgba(0, 242, 254, 0.35) !important;
        border-radius: 8px !important;
      }
    `;
    (document.head || document.documentElement).appendChild(style);
  }

  _el(tag, cls = '', text = null) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== null && text !== undefined) e.textContent = String(text);
    return e;
  }

  _buildUi() {
    const old = document.getElementById('luno-ais-companion-host');
    if (old) old.remove();

    this.hostEl = document.createElement('div');
    this.hostEl.id = 'luno-ais-companion-host';
    this.hostEl.setAttribute('data-style-exclude', 'true');
    this.hostEl.setAttribute('data-aardvark-ignore', 'true');
    this.hostEl.style.cssText = 'position:fixed;z-index:2147483635;display:flex;flex-direction:column;align-items:flex-end;gap:8px;pointer-events:none;';

    this.shadow = this.hostEl.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      :host { all: initial; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; color: #e2e8f0; }
      * { box-sizing: border-box; }
      .pill {
        pointer-events: auto;
        position: relative;
        height: 36px;
        min-width: 36px;
        padding: 0;
        border-radius: 999px;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        background: rgba(9, 13, 24, 0.90);
        border: 1.5px solid rgba(56, 189, 248, 0.62);
        color: #e2e8f0;
        font: inherit;
        font-size: 11.5px;
        font-weight: 700;
        cursor: grab;
        user-select: none;
        touch-action: none;
        box-shadow: 0 8px 24px rgba(0,0,0,0.55), 0 0 16px rgba(56,189,248,0.18);
        backdrop-filter: blur(12px);
        transition: border-color 140ms ease, box-shadow 140ms ease, background 140ms ease;
      }
      .pill.edge-left { flex-direction: row; }
      .pill.edge-right { flex-direction: row-reverse; }
      .pill:hover, .pill.dragging, .pill.open {
        border-color: #00f2fe;
        background: rgba(11, 18, 34, 0.96);
        box-shadow: 0 10px 28px rgba(0,0,0,0.68), 0 0 20px rgba(0,242,254,0.28);
      }
      .pill.dragging { cursor: grabbing; }
      .moon {
        width: 34px;
        height: 34px;
        flex-shrink: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        font-size: 16px;
        line-height: 1;
        text-align: center;
        pointer-events: none;
      }
      .pill-label {
        display: inline-flex;
        align-items: center;
        gap: 6px;
        max-width: 0;
        opacity: 0;
        padding: 0;
        overflow: hidden;
        white-space: nowrap;
        pointer-events: none;
        transition: max-width 210ms cubic-bezier(0.22, 1, 0.36, 1), opacity 160ms ease, padding 190ms ease;
      }
      .pill:hover .pill-label,
      .pill.dragging .pill-label,
      .pill.open .pill-label {
        max-width: 240px;
        opacity: 1;
      }
      .pill.edge-left:hover .pill-label,
      .pill.edge-left.dragging .pill-label,
      .pill.edge-left.open .pill-label {
        padding: 0 11px 0 2px;
      }
      .pill.edge-right:hover .pill-label,
      .pill.edge-right.dragging .pill-label,
      .pill.edge-right.open .pill-label {
        padding: 0 2px 0 11px;
      }
      .pill-broken {
        background: rgba(245,158,11,0.22);
        border: 1px solid #f59e0b;
        color: #fde68a;
        border-radius: 999px;
        padding: 1px 6px;
        font-size: 10px;
      }
      .broken-dot {
        position: absolute;
        top: 1px;
        right: 1px;
        width: 9px;
        height: 9px;
        border-radius: 50%;
        background: #f59e0b;
        border: 1.5px solid #090d18;
        box-shadow: 0 0 8px rgba(245,158,11,0.85);
        display: none;
        pointer-events: none;
      }
      .pill:hover .broken-dot,
      .pill.dragging .broken-dot,
      .pill.open .broken-dot {
        display: none !important;
      }
      .drawer {
        pointer-events: auto;
        width: 368px;
        max-height: 70vh;
        display: none;
        flex-direction: column;
        background: rgba(9, 13, 24, 0.96);
        border: 1.5px solid rgba(56, 189, 248, 0.65);
        border-radius: 12px;
        box-shadow: 0 20px 54px rgba(0,0,0,0.82), 0 0 24px rgba(56,189,248,0.16);
        backdrop-filter: blur(16px);
        overflow: hidden;
      }
      .drawer.open { display: flex; }
      .hdr {
        display: flex; align-items: center; gap: 6px;
        padding: 8px 10px;
        background: rgba(15, 23, 42, 0.94);
        border-bottom: 1px solid rgba(255,255,255,0.09);
      }
      .hdr-title { font-size: 12px; font-weight: 800; color: #38bdf8; flex: 1; }
      .tokens { font-size: 10px; color: #94a3b8; }
      .bar {
        display: flex; flex-wrap: wrap; gap: 5px;
        padding: 7px 10px;
        background: rgba(12, 18, 32, 0.85);
        border-bottom: 1px solid rgba(255,255,255,0.07);
      }
      .btn {
        display: inline-flex; align-items: center; gap: 4px;
        padding: 4px 8px; border-radius: 6px;
        border: 1px solid rgba(255,255,255,0.15);
        background: rgba(255,255,255,0.06);
        color: #e2e8f0; font: inherit; font-size: 10.5px; font-weight: 700;
        cursor: pointer; transition: background 120ms ease, border-color 120ms ease;
      }
      .btn:hover { background: rgba(56,189,248,0.18); border-color: #38bdf8; color: #fff; }
      .btn.pri { background: rgba(14,165,233,0.22); border-color: rgba(56,189,248,0.7); color: #7dd3fc; }
      .btn.warn { background: rgba(245,158,11,0.22); border-color: rgba(245,158,11,0.75); color: #fde68a; }
      .btn.ok { background: rgba(16,185,129,0.24); border-color: rgba(52,211,153,0.75); color: #6ee7b7; }
      .btn.active { background: rgba(56,189,248,0.28); border-color: #00f2fe; color: #fff; }
      .list {
        flex: 1;
        min-height: 0;
        overflow-y: auto;
        padding: 8px 10px;
        display: flex;
        flex-direction: column;
        gap: 7px;
        scrollbar-width: thin;
        scrollbar-color: rgba(56,189,248,0.38) transparent;
      }
      .list::-webkit-scrollbar { width: 6px; }
      .list::-webkit-scrollbar-track { background: transparent; }
      .list::-webkit-scrollbar-thumb { background: rgba(56,189,248,0.35); border-radius: 999px; }
      .list::-webkit-scrollbar-thumb:hover { background: rgba(0,242,254,0.65); }
      .card {
        background: rgba(17, 24, 39, 0.88);
        border: 1px solid rgba(255,255,255,0.09);
        border-radius: 9px; padding: 8px 9px;
        display: flex; flex-direction: column; gap: 6px;
        transition: border-color 140ms ease, background 140ms ease;
      }
      .card:hover { border-color: rgba(56,189,248,0.45); background: rgba(20, 30, 50, 0.94); }
      .card.has-code { border-left: 3px solid #38bdf8; }
      .card.broken { border-color: rgba(245, 158, 11, 0.72); border-left: 3px solid #f59e0b; background: rgba(45, 29, 8, 0.45); }
      .card-top {
        display: flex; align-items: center; gap: 6px; font-size: 11px;
        cursor: pointer;
      }
      .role { font-weight: 800; color: #38bdf8; }
      .role.user { color: #a78bfa; }
      .meta-badge {
        margin-left: auto;
        font-size: 10px;
        padding: 1px 6px;
        border-radius: 999px;
        background: rgba(148,163,184,0.12);
        border: 1px solid rgba(148,163,184,0.25);
        color: #94a3b8;
        white-space: nowrap;
      }
      .meta-badge.code {
        background: rgba(14,165,233,0.16);
        border-color: rgba(56,189,248,0.45);
        color: #7dd3fc;
      }
      .snippet {
        font-size: 10.5px; color: #cbd5e1; line-height: 1.35;
        overflow: hidden; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical;
        cursor: pointer;
      }
      .chips { display: flex; flex-wrap: wrap; gap: 4px; }
      .chip {
        font-size: 10px; padding: 2px 6px; border-radius: 5px;
        background: rgba(56,189,248,0.12); border: 1px solid rgba(56,189,248,0.32);
        color: #bae6fd; max-width: 100%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
      }
      .chip.warn { background: rgba(245,158,11,0.18); border-color: rgba(245,158,11,0.55); color: #fde68a; }
      .actions { display: flex; flex-wrap: wrap; gap: 5px; }
      .empty { color: #64748b; font-size: 11px; text-align: center; padding: 18px 8px; }
    `;

    this.pillEl = this._el('button', 'pill');
    this.pillEl.type = 'button';
    this.pillEl.title = 'AI Studio Companion — Hover for counts · Click to expand · Drag anywhere to move';
    this._setEdgeClass(this._visualEdge);

    this.moonEl = this._el('span', 'moon', '🌙');
    this.pillLabelEl = this._el('span', 'pill-label');
    this.pillTextEl = this._el('span', '', '0 replies · 0 blk');
    this.pillBrokenEl = this._el('span', 'pill-broken', '');
    this.pillBrokenEl.style.display = 'none';
    this.pillLabelEl.append(this.pillTextEl, this.pillBrokenEl);

    this.brokenDotEl = this._el('span', 'broken-dot');
    this.pillEl.append(this.moonEl, this.pillLabelEl, this.brokenDotEl);

    this._attachDrag(this.pillEl);
    this.pillEl.addEventListener('click', (e) => {
      if (this._suppressClick) {
        this._suppressClick = false;
        e.preventDefault();
        e.stopPropagation();
        return;
      }
      this.toggleDrawer();
    });

    this.drawerEl = this._el('div', 'drawer');

    const hdr = this._el('div', 'hdr');
    const title = this._el('span', 'hdr-title', '🌙 AI Studio Companion');
    this.tokenEl = this._el('span', 'tokens', '');
    const refreshBtn = this._el('button', 'btn', '🔄');
    refreshBtn.type = 'button';
    refreshBtn.title = 'Rescan turns & code blocks';
    refreshBtn.onclick = () => this.refresh();
    const closeBtn = this._el('button', 'btn', '✕');
    closeBtn.type = 'button';
    closeBtn.onclick = () => this.toggleDrawer(false);
    hdr.append(title, this.tokenEl, refreshBtn, closeBtn);

    const bar = this._el('div', 'bar');
    const copyLatestBtn = this._el('button', 'btn pri', '📋 Copy Latest');
    copyLatestBtn.type = 'button';
    copyLatestBtn.title = 'Copy latest model code block (auto-fixes broken fences without opening)';
    copyLatestBtn.onclick = () => this._copyLatestCode(copyLatestBtn);

    this.collapseOldBtn = this._el('button', 'btn', '⚡ Collapse Old');
    this.collapseOldBtn.type = 'button';
    this.collapseOldBtn.title = 'Collapse older turns (keeps latest 4 open) to eliminate AI Studio lag';
    this.collapseOldBtn.onclick = () => this.toggleCollapseOldTurns();

    const filterBtn = this._el('button', 'btn active', '🤖 Models');
    filterBtn.type = 'button';
    filterBtn.title = 'Toggle between Model responses only vs All turns';
    filterBtn.onclick = () => {
      this._modelOnly = !this._modelOnly;
      filterBtn.textContent = this._modelOnly ? '🤖 Models' : '💬 All';
      filterBtn.classList.toggle('active', this._modelOnly);
      this._renderList();
    };

    bar.append(copyLatestBtn, this.collapseOldBtn, filterBtn);

    this.listEl = this._el('div', 'list');
    this.drawerEl.append(hdr, bar, this.listEl);
    this.shadow.append(style, this.pillEl, this.drawerEl);
    (document.body || document.documentElement).appendChild(this.hostEl);
  }

  _attachDrag(handle) {
    let drag = null;

    const onMove = (e) => {
      if (!drag || !this.hostEl || !this.pillEl) return;
      const dx = e.clientX - drag.sx;
      const dy = e.clientY - drag.sy;
      if (!drag.moved && Math.hypot(dx, dy) < 4) return;
      if (!drag.moved) {
        drag.moved = true;
        this._dragging = true;
        this.pillEl.classList.add('dragging');
        this.pillEl.style.width = `${Math.round(drag.pillW)}px`;
        this.hostEl.style.left = `${Math.round(drag.origHostLeft)}px`;
        this.hostEl.style.top = `${Math.round(drag.origHostTop)}px`;
        this.hostEl.style.right = 'auto';
        this.hostEl.style.bottom = 'auto';
      }

      const pad = 8;
      const vw = window.innerWidth || 1280;
      const vh = window.innerHeight || 800;
      const hr = this.hostEl.getBoundingClientRect();
      const nx = Math.max(pad, Math.min(vw - hr.width - pad, drag.origHostLeft + dx));
      const ny = Math.max(pad, Math.min(vh - hr.height - pad, drag.origHostTop + dy));
      this.hostEl.style.left = `${Math.round(nx)}px`;
      this.hostEl.style.top = `${Math.round(ny)}px`;

      const pr = this.pillEl.getBoundingClientRect();
      const cx = pr.left + pr.width / 2;
      const hyst = 24;
      if (this._visualEdge === 'right' && cx < vw / 2 - hyst) {
        this._flipMoonSide('left', true);
      } else if (this._visualEdge === 'left' && cx > vw / 2 + hyst) {
        this._flipMoonSide('right', true);
      }
    };

    const onUp = () => {
      if (!drag) return;
      const didMove = drag.moved;
      drag = null;
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onUp);
      window.removeEventListener('blur', onUp);
      this._dragging = false;
      if (this.pillEl) {
        this.pillEl.classList.remove('dragging');
        this.pillEl.style.width = '';
      }
      if (didMove && this.pillEl && this.hostEl) {
        this._suppressClick = true;
        setTimeout(() => { this._suppressClick = false; }, 120);
        const vw = window.innerWidth || 1280;
        const vh = window.innerHeight || 800;
        const pr = this.pillEl.getBoundingClientRect();
        const cx = pr.left + pr.width / 2;
        const cy = pr.top + pr.height / 2;
        const hEdge = cx < vw / 2 ? 'left' : 'right';
        const vEdge = cy < vh / 2 ? 'top' : 'bottom';
        const hOffset = hEdge === 'left' ? Math.round(pr.left) : Math.round(vw - pr.right);
        const vOffset = vEdge === 'top' ? Math.round(pr.top) : Math.round(vh - pr.bottom);
        this._pos = { hEdge, hOffset, vEdge, vOffset };
        this._savePos();
        this._applyPos(true);
      }
    };

    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const hr = this.hostEl.getBoundingClientRect();
      const pr = this.pillEl.getBoundingClientRect();
      drag = {
        sx: e.clientX,
        sy: e.clientY,
        origHostLeft: hr.left,
        origHostTop: hr.top,
        pillW: pr.width,
        moved: false
      };
      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
      window.addEventListener('blur', onUp);
    });
  }

  toggleDrawer(force = null) {
    this._open = force === null ? !this._open : Boolean(force);
    this.drawerEl?.classList.toggle('open', this._open);
    this.pillEl?.classList.toggle('open', this._open);
    this._applyPos(false);
    if (this._open) this.refresh();
  }

  _installObserver() {
    if (this._observer || typeof MutationObserver === 'undefined') return;
    const schedule = () => {
      if (this._refreshTimer) return;
      this._refreshTimer = setTimeout(() => {
        this._refreshTimer = 0;
        this.refresh();
      }, 900);
    };
    this._observer = new MutationObserver((muts) => {
      for (const m of muts) {
        if (m.target && (m.target === this.hostEl || this.hostEl?.contains(m.target))) continue;
        schedule();
        break;
      }
    });
    this._observer.observe(document.body || document.documentElement, { childList: true, subtree: true });
  }

  _collectTurnSegments(turnEl) {
    const segments = [];
    const codeNodes = [...turnEl.querySelectorAll('ms-code-block')];
    const cmarkNodes = [...turnEl.querySelectorAll('ms-cmark-node')];

    if (cmarkNodes.length) {
      const seenCode = new Set();
      for (const cm of cmarkNodes) {
        for (const child of cm.children) {
          if (child.tagName === 'MS-CODE-BLOCK' || child.querySelector?.('ms-code-block')) {
            const cbs = child.tagName === 'MS-CODE-BLOCK' ? [child] : [...child.querySelectorAll('ms-code-block')];
            for (const cb of cbs) {
              if (seenCode.has(cb)) continue;
              seenCode.add(cb);
              const body = cb.querySelector('pre code, pre') || cb;
              segments.push({
                kind: 'code',
                lang: cb.getAttribute('data-test-language') || '',
                text: body.textContent || ''
              });
            }
          } else {
            const clone = child.cloneNode(true);
            clone.querySelectorAll('ms-code-block, .inline-code, code').forEach(n => n.remove());
            const t = (clone.textContent || '').trim();
            if (t) segments.push({ kind: 'prose', text: t });
          }
        }
      }
      for (const cb of codeNodes) {
        if (seenCode.has(cb)) continue;
        const body = cb.querySelector('pre code, pre') || cb;
        segments.push({
          kind: 'code',
          lang: cb.getAttribute('data-test-language') || '',
          text: body.textContent || ''
        });
      }
    } else {
      for (const cb of codeNodes) {
        const body = cb.querySelector('pre code, pre') || cb;
        segments.push({
          kind: 'code',
          lang: cb.getAttribute('data-test-language') || '',
          text: body.textContent || ''
        });
      }
    }
    return segments;
  }

  scanTurns() {
    const turnEls = [...document.querySelectorAll('ms-chat-turn')];
    const out = [];

    turnEls.forEach((el, idx) => {
      const isThoughtOnly = Boolean(
        (el.classList.contains('thought-activity-host') || el.querySelector('ms-thought-chunk, ms-agent-activity-steps')) &&
        !el.querySelector('ms-code-block, ms-text-chunk p')
      );
      if (isThoughtOnly) return;

      const role = el.classList.contains('user-turn')
        ? 'User'
        : (el.classList.contains('agent-turn')
            ? 'Model'
            : (el.getAttribute('data-turn-role') || el.querySelector('[data-turn-role]')?.getAttribute('data-turn-role') || 'Model'));

      const segments = this._collectTurnSegments(el);
      const analysis = AiStudioCompanion.stitchTurnSegments(segments);
      const totalLoc = analysis.blocks.reduce((sum, b) => sum + b.lines, 0);
      const codeChars = analysis.blocks.reduce((sum, b) => sum + b.chars, 0);

      const clone = el.cloneNode(true);
      clone.querySelectorAll('ms-code-block, pre, ms-thought-chunk, ms-agent-activity-steps, .turn-footer, button, mat-icon').forEach(n => n.remove());
      const prose = (clone.textContent || '').replace(/\s+/g, ' ').trim();

      out.push({
        num: out.length + 1,
        domIndex: idx,
        id: el.id || `turn-${idx}`,
        el,
        role,
        prose,
        blockCount: analysis.blocks.length,
        hasCode: analysis.blocks.length > 0 || analysis.containers.length > 0,
        totalLoc,
        codeChars,
        isBroken: analysis.isBroken,
        containers: analysis.containers,
        stitched: analysis.stitched,
        blocks: analysis.blocks,
        collapsed: el.classList.contains('luno-ais-turn-collapsed')
      });
    });

    this._turns = out;
    return out;
  }

  refresh() {
    const turns = this.scanTurns();
    const modelTurns = turns.filter(t => t.role !== 'User');
    const totalBlocks = turns.reduce((s, t) => s + t.blockCount, 0);
    const brokenCount = turns.filter(t => t.isBroken).length;

    if (this.pillTextEl) {
      this.pillTextEl.textContent = `${modelTurns.length} replies · ${totalBlocks} blk`;
    }
    if (this.pillBrokenEl) {
      this.pillBrokenEl.textContent = `🩹 ${brokenCount}`;
      this.pillBrokenEl.style.display = brokenCount > 0 ? 'inline-block' : 'none';
    }
    if (this.brokenDotEl) {
      this.brokenDotEl.style.display = brokenCount > 0 ? 'block' : 'none';
    }

    if (this.tokenEl) {
      const tok = document.querySelector('ms-header ms-token-count')?.textContent?.replace(/\s+/g, ' ').trim() || '';
      this.tokenEl.textContent = tok;
    }

    if (this._open) this._renderList();
  }

  _flashBtn(btn, label) {
    if (!btn) return;
    const orig = btn.textContent;
    btn.textContent = label;
    btn.classList.add('ok');
    setTimeout(() => {
      btn.textContent = orig;
      btn.classList.remove('ok');
    }, 1200);
  }

  async _copyToClipboard(text, btn, okLabel = '✓ Copied') {
    if (!text) return false;
    try {
      await navigator.clipboard.writeText(text);
      this._flashBtn(btn, okLabel);
      return true;
    } catch (_) {
      try {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.cssText = 'position:fixed;top:-9999px;left:-9999px;';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        this._flashBtn(btn, okLabel);
        return true;
      } catch (e) {
        return false;
      }
    }
  }

  _copyLatestCode(btn) {
    this.refresh();
    for (let i = this._turns.length - 1; i >= 0; i--) {
      const t = this._turns[i];
      if (t.role !== 'User' && t.stitched) {
        this._copyToClipboard(t.stitched, btn, t.isBroken ? '🩹 Fixed!' : '✓ Copied');
        return;
      }
    }
    this._flashBtn(btn, 'No code');
  }

  _formatTurnMarkdown(turn) {
    const FENCE = '`'.repeat(3);
    const parts = [];
    if (turn.prose) parts.push(turn.prose);
    if (turn.isBroken && turn.stitched) {
      parts.push(`${FENCE}html\n${turn.stitched}\n${FENCE}`);
    } else {
      for (const b of turn.blocks) {
        parts.push(`${FENCE}${b.lang || 'html'}\n${b.raw}\n${FENCE}`);
      }
    }
    return parts.join('\n\n');
  }

  _setTurnCollapsed(turnEl, collapsed) {
    if (!turnEl) return;
    if (collapsed) {
      turnEl.classList.add('luno-ais-turn-collapsed');
      if (!turnEl.__lunoExpandClickBound) {
        turnEl.__lunoExpandClickBound = true;
        turnEl.addEventListener('click', (e) => {
          if (turnEl.classList.contains('luno-ais-turn-collapsed')) {
            e.stopPropagation();
            turnEl.classList.remove('luno-ais-turn-collapsed');
            this.refresh();
          }
        }, true);
      }
    } else {
      turnEl.classList.remove('luno-ais-turn-collapsed');
    }
  }

  toggleCollapseOldTurns(keepRecent = 4) {
    this._oldCollapsed = !this._oldCollapsed;
    const all = [...document.querySelectorAll('ms-chat-turn')];
    const cutoff = Math.max(0, all.length - keepRecent);
    all.forEach((el, idx) => {
      this._setTurnCollapsed(el, this._oldCollapsed && idx < cutoff);
    });
    if (this.collapseOldBtn) {
      this.collapseOldBtn.textContent = this._oldCollapsed ? '📖 Expand All' : '⚡ Collapse Old';
      this.collapseOldBtn.classList.toggle('active', this._oldCollapsed);
    }
    this.refresh();
  }

  _jumpToTurn(turnEl) {
    if (!turnEl || !turnEl.isConnected) return;
    this._setTurnCollapsed(turnEl, false);
    turnEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    turnEl.classList.add('luno-ais-jump-flash');
    setTimeout(() => turnEl.classList.remove('luno-ais-jump-flash'), 1600);
  }

  _renderList() {
    if (!this.listEl) return;
    this.listEl.textContent = '';

    const filtered = (this._modelOnly ? this._turns.filter(t => t.role !== 'User') : this._turns).slice().reverse();
    if (!filtered.length) {
      this.listEl.append(this._el('div', 'empty', 'No turns found yet.'));
      return;
    }

    for (const turn of filtered) {
      const cls = 'card' + (turn.isBroken ? ' broken' : (turn.hasCode ? ' has-code' : ''));
      const card = this._el('div', cls);

      const top = this._el('div', 'card-top');
      top.title = 'Click to jump to this turn';
      top.onclick = () => this._jumpToTurn(turn.el);

      const roleEl = this._el('span', 'role' + (turn.role === 'User' ? ' user' : ''), `${turn.role === 'User' ? '👤' : '🤖'} #${turn.num}`);
      const badgeTxt = turn.blockCount > 0
        ? `💻 ${turn.blockCount} blk · ${turn.totalLoc} LOC · ${AiStudioCompanion.formatSize(turn.codeChars)}`
        : (turn.hasCode
            ? '💻 Code detected'
            : `📝 ${AiStudioCompanion.formatSize(turn.prose.length)}`);
      const metaEl = this._el('span', 'meta-badge' + (turn.hasCode ? ' code' : ''), badgeTxt);
      top.append(roleEl, metaEl);
      card.append(top);

      if (turn.prose) {
        const snip = this._el('div', 'snippet', turn.prose.slice(0, 140));
        snip.onclick = () => this._jumpToTurn(turn.el);
        card.append(snip);
      }

      if (turn.containers.length || turn.isBroken) {
        const chips = this._el('div', 'chips');
        if (turn.isBroken) {
          chips.append(this._el('span', 'chip warn', '🩹 Broken fence — stitch ready'));
        }
        const seen = new Set();
        for (const c of turn.containers) {
          const label = `${c.badge} ${c.shortName}${c.action === 'patch' ? ' [patch]' : ''}`;
          if (seen.has(label)) continue;
          seen.add(label);
          chips.append(this._el('span', 'chip', label));
          if (seen.size >= 6) break;
        }
        card.append(chips);
      }

      const actions = this._el('div', 'actions');
      if (turn.stitched) {
        const copyBtn = this._el('button', 'btn ' + (turn.isBroken ? 'warn' : 'pri'), turn.isBroken ? '🩹 Copy Fixed' : '📋 Copy Code');
        copyBtn.type = 'button';
        copyBtn.onclick = () => this._copyToClipboard(turn.stitched, copyBtn, turn.isBroken ? '🩹 Copied!' : '✓ Copied');
        actions.append(copyBtn);
      }

      const mdBtn = this._el('button', 'btn', '📝 Md');
      mdBtn.type = 'button';
      mdBtn.title = 'Copy whole turn Markdown';
      mdBtn.onclick = () => this._copyToClipboard(this._formatTurnMarkdown(turn), mdBtn);

      const jumpBtn = this._el('button', 'btn', '🎯 Jump');
      jumpBtn.type = 'button';
      jumpBtn.onclick = () => this._jumpToTurn(turn.el);

      const eyeBtn = this._el('button', 'btn', turn.collapsed ? '📖' : '👁️');
      eyeBtn.type = 'button';
      eyeBtn.title = turn.collapsed ? 'Expand this turn' : 'Collapse this turn to save layout cost';
      eyeBtn.onclick = () => {
        this._setTurnCollapsed(turn.el, !turn.el.classList.contains('luno-ais-turn-collapsed'));
        this.refresh();
      };

      actions.append(mdBtn, jumpBtn, eyeBtn);
      card.append(actions);
      this.listEl.append(card);
    }
  }
}

globalThis.AiStudioCompanion = AiStudioCompanion;
if (typeof module !== 'undefined' && module.exports) module.exports = AiStudioCompanion;

if (typeof window !== 'undefined' && typeof document !== 'undefined' && location?.hostname?.includes('aistudio.google.com')) {
  if (!window.__lunoAiStudioCompanionBooted) {
    window.__lunoAiStudioCompanionBooted = true;
    const boot = () => AiStudioCompanion.getInstance().start();
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot, { once: true });
    else boot();
  }
}