var SiteBridge = globalThis.SiteBridge = class SiteBridge {
  static VERSION = '2.0.0';
  static DEFAULT_LUNO_URL = 'http://localhost:8080/Luno/';
  static _instance = null;

  constructor(options = {}) {
    this.lunoUrl = options.lunoUrl || SiteBridge.DEFAULT_LUNO_URL;
    this._watches = new Map();
    this._overlays = new Map();
    this._started = false;
    this._hudEl = null;
    this._lunoWin = null;
  }

  static getInstance() {
    if (!this._instance || !(this._instance instanceof SiteBridge)) {
      this._instance = new SiteBridge();
    }
    return this._instance;
  }

  static connectToLuno(lunoUrl = null) {
    const inst = this.getInstance();
    if (lunoUrl) inst.lunoUrl = lunoUrl;
    inst.start();
    inst.openLunoWindow();
    return inst;
  }

  static scrapeAndCopyStructure() {
    const inst = this.getInstance();
    const data = inst.scrapeStructure();
    const frameworks = [];
    if (document.querySelector('[data-reactroot], [id^="__next"]')) frameworks.push('React/Next');
    if (document.querySelector('[ng-version], ms-autosize-textarea')) frameworks.push('Angular');
    if (document.querySelector('.ProseMirror')) frameworks.push('ProseMirror');
    if (document.querySelector('[data-lexical-editor]')) frameworks.push('Lexical');
    if (document.querySelector('.public-DraftEditor-content')) frameworks.push('Draft.js');
    if (data.editables.some(e => e.inShadowDom)) frameworks.push('ShadowDOM');
    data.detectedFrameworks = frameworks;

    const promptText = [
      `# Site Structure Scrape for LunoExtension (${data.host})`,
      `URL: ${data.url}`,
      `Title: ${data.title}`,
      `Detected Frameworks: ${frameworks.length ? frameworks.join(', ') : 'Standard DOM'}`,
      '',
      'Use this scraped blueprint to add or optimize a site adapter in `LunoExtension/features/TargetTether.js` (`TargetTether.getSiteAdapter`):',
      '',
      JSON.stringify(data, null, 2)
    ].join('\n');

    if (navigator.clipboard?.writeText) {
      navigator.clipboard.writeText(promptText).then(() => {
        inst._toast(`📋 Copied LLM scrape (${data.editables.length} fields, ${data.buttons.length} buttons)`);
      }).catch(() => {});
    }
    return data;
  }

  start() {
    if (this._started) return;
    this._started = true;
    window.addEventListener('message', async (ev) => {
      const msg = ev.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'LUNO_SITE_RPC' || msg.type === 'QUORA_BRIDGE_RPC') {
        const res = await this._handleRpc(msg);
        try {
          ev.source?.postMessage({ type: msg.type + '_RES', id: msg.id, ...res }, '*');
        } catch (_) {}
        return;
      }
      if (ev.source === window && msg.type === 'LUNO_EXT_RPC_REQ' && typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
        const requestId = msg.requestId || ('rpc_' + Date.now());
        chrome.runtime.sendMessage({
          action: 'LUNO_TAB_RPC',
          tabId: msg.tabId || null,
          urlMatch: msg.urlMatch || null,
          op: msg.op,
          args: msg.args || {}
        }, (resp) => {
          const err = chrome.runtime.lastError ? chrome.runtime.lastError.message : null;
          window.postMessage({
            type: 'LUNO_EXT_RPC_RES',
            requestId,
            ...(err ? { ok: false, error: err } : (resp || { ok: false, error: 'No response' }))
          }, '*');
        });
      }
    });
    if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener((req, _sender, sendResponse) => {
        if (req && req.action === 'scrapeSiteStructure') {
          sendResponse({ ok: true, data: this.scrapeStructure() });
          return true;
        }
        if (req && req.action === 'siteBridgeRpc') {
          this._handleRpc(req).then(res => sendResponse(res));
          return true;
        }
      });
    }
  }

  openLunoWindow() {
    this._lunoWin = window.open(this.lunoUrl, 'LunoWorkspace');
    return this._lunoWin;
  }

  async _handleRpc(req) {
    try {
      const op = req.op || req.method;
      const args = req.args || req.params || {};
      if (op === 'getPageSummary') return { ok: true, result: this.getPageSummary() };
      if (op === 'walkDom') return { ok: true, result: this.walkDom(args) };
      if (op === 'outline') return { ok: true, result: this.outline(args) };
      if (op === 'tree') return { ok: true, result: this.tree(args) };
      if (op === 'ancestors') return { ok: true, result: this.ancestors(args) };
      if (op === 'findText') return { ok: true, result: this.findText(args) };
      if (op === 'queryElements') return { ok: true, result: this.queryElements(args) };
      if (op === 'findEditables') return { ok: true, result: this.findEditables() };
      if (op === 'watchMutations') return { ok: true, result: this.watchMutations(args) };
      if (op === 'stopWatch') return { ok: true, result: this.stopWatch(args.watchId) };
      if (op === 'getAardvarkSelection') return { ok: true, result: this.getAardvarkSelection() };
      if (op === 'triggerTool') return { ok: true, result: this.triggerTool(args) };
      if (op === 'fillTextField') return { ok: true, result: this.fillTextField(args) };
      if (op === 'clickElement') return { ok: true, result: this.clickElement(args) };
      if (op === 'scroll') return { ok: true, result: this.scroll(args) };
      if (op === 'highlight') return { ok: true, result: this.highlight(args) };
      if (op === 'unhighlight') return { ok: true, result: this.unhighlight(args) };
      if (op === 'scrapeStructure') return { ok: true, result: this.scrapeStructure() };
      if (op === 'scanResponsesAndHtml') return { ok: true, result: this.scanResponsesAndHtml(args) };
      if (op === 'extractTurns') return { ok: true, result: this.extractTurns(args) };
      if (op === 'pipe') return { ok: true, result: await this.pipe(args) };
      return { ok: false, error: `Unknown RPC op: ${op}` };
    } catch (err) {
      return { ok: false, error: err?.message || String(err) };
    }
  }

  getPageSummary() {
    return {
      bridgeVersion: SiteBridge.VERSION,
      url: location.href,
      host: location.hostname,
      title: document.title,
      viewport: { w: window.innerWidth, h: window.innerHeight },
      scroll: { x: Math.round(window.scrollX), y: Math.round(window.scrollY), h: document.documentElement.scrollHeight },
      editablesCount: this.findEditables().length,
      adapter: typeof TargetTether !== 'undefined' ? TargetTether.getSiteAdapter(location.hostname) : null
    };
  }

  _resolvePrioritySelector(selector) {
    if (!selector || typeof selector !== 'string') return document.body;
    const parts = selector.split(',').map(s => s.trim()).filter(Boolean);
    for (const part of parts) {
      try {
        const hit = document.querySelector(part);
        if (hit) return hit;
      } catch (_) {}
    }
    return document.body;
  }

  _isNoiseNode(el, ignoreSelector = null) {
    if (!el || el.nodeType !== 1) return true;
    const tag = el.tagName;
    if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT' || tag === 'LINK' || tag === 'META') return true;
    if (el.hasAttribute('data-style-exclude') || el.hasAttribute('data-aardvark-ignore')) return true;
    if (el.id && (el.id.startsWith('__luno_ext_') || el.id.startsWith('cdk-describedby'))) return true;
    if (ignoreSelector) {
      try { if (el.matches(ignoreSelector)) return true; } catch (_) {}
    }
    return false;
  }

  _isVisibleEl(el) {
    if (!el || !el.isConnected) return false;
    const cs = window.getComputedStyle(el);
    if (!cs || cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') return false;
    const r = el.getBoundingClientRect();
    return r.width > 2 && r.height > 2;
  }

  _cssPath(el) {
    if (!el || el.nodeType !== 1) return '';
    if (el.id && !/^cdk-/.test(el.id) && !/[0-9]{6,}/.test(el.id)) {
      return `#${CSS.escape ? CSS.escape(el.id) : el.id}`;
    }
    const parts = [];
    let cur = el;
    while (cur && cur.nodeType === 1 && cur !== document.body && parts.length < 5) {
      let seg = cur.tagName.toLowerCase();
      const aria = cur.getAttribute('aria-label');
      if (aria && aria.length < 40) {
        seg += `[aria-label="${aria.replace(/"/g, '\\"')}"]`;
        parts.unshift(seg);
        break;
      }
      const cls = typeof cur.className === 'string'
        ? cur.className.trim().split(/\s+/).filter(c => c && !/^(?:ng-|mat-|mdc-)|^[0-9]|active|focus|hover/.test(c)).slice(0, 2)
        : [];
      if (cls.length) seg += '.' + cls.join('.');
      parts.unshift(seg);
      cur = cur.parentElement;
    }
    return parts.join(' > ');
  }

  _xpath(el) {
    if (!el || el.nodeType !== 1) return '';
    if (el === document.body) return '/html/body';
    let idx = 1;
    let sib = el.previousElementSibling;
    while (sib) {
      if (sib.tagName === el.tagName) idx++;
      sib = sib.previousElementSibling;
    }
    return `${this._xpath(el.parentElement)}/${el.tagName.toLowerCase()}[${idx}]`;
  }

  _describeNode(el, opts = {}) {
    if (!el || el.nodeType !== 1) return null;
    const r = el.getBoundingClientRect();
    const maxText = typeof opts.maxText === 'number' ? opts.maxText : 80;
    const clsRaw = typeof el.className === 'string' ? el.className.trim() : '';
    const out = {
      tag: el.tagName.toLowerCase(),
      id: el.id || null,
      role: el.getAttribute('role') || null,
      ariaLabel: el.getAttribute('aria-label') || null,
      placeholder: el.getAttribute('placeholder') || el.getAttribute('data-placeholder') || null,
      contentEditable: Boolean(el.isContentEditable),
      css: this._cssPath(el),
      rect: { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) },
      visible: r.width > 4 && r.height > 4,
      textSample: maxText > 0 ? (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, maxText) : ''
    };
    if (opts.includeXpath !== false) out.xpath = this._xpath(el);
    if (opts.includeClasses && clsRaw) {
      out.cls = clsRaw.split(/\s+/).filter(c => !/^ng-tns-|^ng-star-inserted/.test(c)).slice(0, 6).join(' ');
    }
    if (opts.includeChildCount) out.childCount = el.children ? el.children.length : 0;
    if (opts.includeScroll && el.scrollHeight > el.clientHeight + 10) {
      out.scrollable = { h: el.clientHeight, sh: el.scrollHeight, sy: Math.round(el.scrollTop) };
    }
    if (opts.includeAttrs) {
      const attrs = {};
      for (const a of el.attributes) {
        if (/^(id|role|type|name|placeholder|disabled|aria-|data-)/i.test(a.name)) {
          attrs[a.name] = String(a.value || '').slice(0, 80);
        }
      }
      out.attrs = attrs;
    }
    return out;
  }

  walkDom({
    selector = 'body',
    maxDepth = 4,
    maxNodes = 120,
    visibleOnly = true,
    pierceShadow = true,
    includeClasses = true,
    includeScroll = true,
    maxText = 60,
    ignoreSelector = '.cdk-overlay-container, [id^="cdk-describedby"], .cdk-visually-hidden'
  } = {}) {
    const root = this._resolvePrioritySelector(selector);
    const out = [];
    const visit = (node, depth, inShadow = false) => {
      if (!node || node.nodeType !== 1 || out.length >= maxNodes || depth > maxDepth) return;
      if (this._isNoiseNode(node, ignoreSelector)) return;
      if (visibleOnly && !this._isVisibleEl(node)) return;
      const desc = this._describeNode(node, {
        includeXpath: false,
        includeClasses,
        includeChildCount: true,
        includeScroll,
        maxText
      });
      if (desc) {
        desc.depth = depth;
        if (inShadow) desc.inShadow = true;
        out.push(desc);
      }
      for (const child of node.children) visit(child, depth + 1, inShadow);
      if (pierceShadow && node.shadowRoot) {
        for (const sc of node.shadowRoot.children) visit(sc, depth + 1, true);
      }
    };
    visit(root, 0, false);
    return out;
  }

  outline({
    selector = 'ms-app, main, body',
    maxDepth = 8,
    maxNodes = 100,
    visibleOnly = true,
    ignoreSelector = '.cdk-overlay-container, [id^="cdk-describedby"], .cdk-visually-hidden'
  } = {}) {
    const root = this._resolvePrioritySelector(selector);
    const out = [];
    const interestingTags = new Set([
      'MAIN', 'HEADER', 'NAV', 'SECTION', 'FOOTER', 'FORM', 'DIALOG', 'TEXTAREA', 'INPUT', 'BUTTON', 'H1', 'H2', 'H3',
      'MS-APP', 'MS-PROMPT-RENDERER', 'MS-CHUNK-EDITOR', 'MS-AUTOSCROLL-CONTAINER', 'MS-CHAT-SESSION',
      'MS-CHAT-TURN', 'MS-PROMPT-BOX', 'MS-PLAYGROUND-TOOLBAR', 'MS-CODE-BLOCK', 'MS-TEXT-CHUNK'
    ]);
    const visit = (el, depth) => {
      if (!el || el.nodeType !== 1 || out.length >= maxNodes) return;
      if (this._isNoiseNode(el, ignoreSelector)) return;
      if (visibleOnly && !this._isVisibleEl(el)) return;

      const role = el.getAttribute('role') || '';
      const isScroll = el.scrollHeight > el.clientHeight + 20 && el.clientHeight > 60;
      const isEdit = Boolean(el.isContentEditable || el.tagName === 'TEXTAREA' || el.tagName === 'INPUT');
      const isCustom = el.tagName.includes('-');
      const keep = interestingTags.has(el.tagName) || Boolean(role) || isEdit || isScroll ||
        (isCustom && !/^MAT-|^CDK-/.test(el.tagName));

      let nextDepth = depth;
      if (keep) {
        const desc = this._describeNode(el, { includeXpath: false, includeClasses: true, includeScroll: true, maxText: 60 });
        if (desc) {
          desc.d = depth;
          out.push(desc);
        }
        nextDepth = depth + 1;
      }
      if (nextDepth <= maxDepth) {
        for (const c of el.children) visit(c, nextDepth);
        if (el.shadowRoot) {
          for (const sc of el.shadowRoot.children) visit(sc, nextDepth);
        }
      }
    };
    visit(root, 0);
    return { rootTag: root.tagName.toLowerCase(), count: out.length, truncated: out.length >= maxNodes, nodes: out };
  }

  tree({ selector = 'body', depth = 4, maxNodes = 90, pierceShadow = true, maxText = 70 } = {}) {
    const root = this._resolvePrioritySelector(selector);
    let count = 0;
    const build = (el, d) => {
      if (!el || el.nodeType !== 1 || count >= maxNodes || this._isNoiseNode(el)) return null;
      count++;
      const node = {
        tag: el.tagName.toLowerCase(),
        css: this._cssPath(el),
        rect: (() => { const r = el.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; })()
      };
      if (el.id) node.id = el.id;
      const aria = el.getAttribute('aria-label');
      if (aria) node.aria = aria;
      const role = el.getAttribute('role');
      if (role) node.role = role;
      if (el.disabled) node.disabled = true;
      if (el.scrollHeight > el.clientHeight + 20) node.scrollable = { h: el.clientHeight, sh: el.scrollHeight };
      if (el.children.length === 0 && maxText > 0) {
        const t = (el.textContent || '').replace(/\s+/g, ' ').trim().slice(0, maxText);
        if (t) node.text = t;
      }
      if (d < depth) {
        const kids = [];
        for (const c of el.children) {
          if (count >= maxNodes) break;
          const k = build(c, d + 1);
          if (k) kids.push(k);
        }
        if (pierceShadow && el.shadowRoot) {
          for (const sc of el.shadowRoot.children) {
            if (count >= maxNodes) break;
            const k = build(sc, d + 1);
            if (k) { k.shadow = true; kids.push(k); }
          }
        }
        if (kids.length) node.children = kids;
      } else if (el.children.length > 0) {
        node.childCount = el.children.length;
      }
      return node;
    };
    return { nodeCount: count, truncated: count >= maxNodes, tree: build(root, 0) };
  }

  ancestors({ selector, depth = 8 } = {}) {
    const el = selector ? document.querySelector(selector) : null;
    if (!el) return { ok: false, error: `Element not found: ${selector}` };
    const chain = [];
    let cur = el;
    for (let i = 0; i <= depth && cur && cur.nodeType === 1 && cur !== document.documentElement; i++) {
      chain.push(this._describeNode(cur, { includeXpath: false, includeClasses: true, includeScroll: true, includeAttrs: true, maxText: 40 }));
      cur = cur.parentElement;
    }
    return { count: chain.length, chain };
  }

  findText({ pattern, selector = 'body', visibleOnly = true, limit = 20, maxText = 120 } = {}) {
    if (!pattern) return [];
    const root = this._resolvePrioritySelector(selector);
    const m = typeof pattern === 'string' ? pattern.match(/^\/(.+)\/([gimsuy]*)$/) : null;
    const rx = m ? new RegExp(m[1], m[2] || 'i') : null;
    const needle = String(pattern).toLowerCase();
    const matchesText = (s) => s ? (rx ? rx.test(s) : s.toLowerCase().includes(needle)) : false;
    const out = [];

    const visit = (rootNode) => {
      if (!rootNode || out.length >= limit) return;
      for (const el of rootNode.querySelectorAll('*')) {
        if (out.length >= limit) break;
        if (this._isNoiseNode(el)) continue;
        if (visibleOnly && !this._isVisibleEl(el)) continue;
        const txt = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
        if (!matchesText(txt)) continue;
        const childHit = [...el.children].some(c => (!visibleOnly || this._isVisibleEl(c)) && matchesText((c.innerText || c.textContent || '').replace(/\s+/g, ' ').trim()));
        if (childHit) continue;
        const item = this._describeNode(el, { includeXpath: false, includeClasses: true, includeAttrs: true, maxText });
        if (item) {
          const crumbs = [];
          let anc = el.parentElement;
          for (let a = 0; a < 3 && anc && anc !== document.body; a++) {
            crumbs.push(anc.tagName.toLowerCase() + (anc.id ? `#${anc.id}` : ''));
            anc = anc.parentElement;
          }
          item.ancestors = crumbs;
          out.push(item);
        }
      }
      for (const el of rootNode.querySelectorAll('*')) {
        if (el.shadowRoot && out.length < limit) visit(el.shadowRoot);
      }
    };
    visit(root);
    return out;
  }

  queryElements({ selector, limit = 30, includeAttrs = false, includeClasses = false, includeScroll = false, maxText = 80, pierceShadow = true } = {}) {
    if (!selector) return [];
    const out = [];
    const seen = new Set();
    const scan = (root) => {
      if (!root || out.length >= limit) return;
      try {
        for (const el of root.querySelectorAll(selector)) {
          if (out.length >= limit) break;
          if (seen.has(el) || this._isNoiseNode(el)) continue;
          seen.add(el);
          const desc = this._describeNode(el, { includeAttrs, includeClasses, includeScroll, maxText });
          if (desc) out.push(desc);
        }
      } catch (_) {}
      if (pierceShadow) {
        for (const el of root.querySelectorAll('*')) {
          if (el.shadowRoot && out.length < limit) scan(el.shadowRoot);
        }
      }
    };
    scan(document);
    return out;
  }

  findEditables() {
    const selector = 'textarea, input[type="text"], input[type="search"], input:not([type]), [contenteditable="true"], [contenteditable=""], [role="textbox"]';
    const seen = new Set();
    const out = [];

    const scanRoot = (root, inShadow = false) => {
      if (!root) return;
      const nodes = [...root.querySelectorAll(selector)];
      for (const n of nodes) {
        if (n.closest?.('[data-style-exclude], [data-aardvark-ignore], .ls-root, .ls-shell')) continue;
        let target = n;
        if (n.isContentEditable) {
          while (target.parentElement?.isContentEditable) target = target.parentElement;
        }
        if (seen.has(target)) continue;
        seen.add(target);
        const desc = this._describeNode(target);
        if (desc && desc.visible) {
          if (inShadow) desc.inShadowDom = true;
          out.push(desc);
        }
      }
      for (const el of root.querySelectorAll('*')) {
        if (el.shadowRoot) scanRoot(el.shadowRoot, true);
      }
    };

    scanRoot(document, false);
    return out;
  }

  watchMutations({ selector = 'body', durationMs = 15000, watchId = null } = {}) {
    const id = watchId || ('w_' + Date.now());
    const root = this._resolvePrioritySelector(selector);
    const events = [];
    const obs = new MutationObserver((muts) => {
      for (const m of muts) {
        if (events.length < 60) {
          events.push({ type: m.type, target: this._cssPath(m.target), added: m.addedNodes.length, removed: m.removedNodes.length });
        }
      }
    });
    obs.observe(root, { childList: true, subtree: true, attributes: false });
    const timer = setTimeout(() => this.stopWatch(id), durationMs);
    this._watches.set(id, { obs, timer, events });
    return { watchId: id, watching: selector };
  }

  stopWatch(watchId) {
    const w = this._watches.get(watchId);
    if (!w) return { ok: false };
    clearTimeout(w.timer);
    w.obs.disconnect();
    this._watches.delete(watchId);
    return { ok: true, count: w.events.length, events: w.events };
  }

  getAardvarkSelection() {
    const el = globalThis.aardvark?.selectedElem || null;
    return el ? this._describeNode(el) : null;
  }

  triggerTool({ tool }) {
    if (tool === 'pin' && typeof TargetTether !== 'undefined') {
      TargetTether.getInstance().startPinDrop();
      return { ok: true, tool: 'pin' };
    }
    if (tool === 'dictation' && typeof AardvarkInlineDictation !== 'undefined') {
      AardvarkInlineDictation.toggle();
      return { ok: true, tool: 'dictation' };
    }
    return { ok: false, error: `Tool unavailable: ${tool}` };
  }

  fillTextField({ selector = null, text = '', mode = 'replace' } = {}) {
    const el = selector
      ? document.querySelector(selector)
      : (TargetTether?.getInstance?.().targetEl || document.activeElement);
    if (!el) return { ok: false, error: 'No matching text field found' };
    if (typeof TargetTether !== 'undefined') {
      return TargetTether.writeToElement(el, text, { mode });
    }
    el.textContent = text;
    return { ok: true, method: 'basic' };
  }

  clickElement({ selector } = {}) {
    if (!selector) return { ok: false, error: 'Missing selector' };
    const el = document.querySelector(selector);
    if (!el) return { ok: false, error: `Not found: ${selector}` };
    if (typeof el.focus === 'function') el.focus();
    el.click();
    return { ok: true, clicked: this._cssPath(el) };
  }

  scroll({ selector = null, top = null, byY = null, block = 'center' } = {}) {
    if (selector && top === null && byY === null) {
      const el = document.querySelector(selector);
      if (!el) return { ok: false, error: `Not found: ${selector}` };
      el.scrollIntoView({ behavior: 'smooth', block });
      return { ok: true, scrolledIntoView: this._cssPath(el) };
    }
    const scroller = selector ? document.querySelector(selector) : null;
    if (scroller) {
      if (typeof byY === 'number') scroller.scrollTop += byY;
      else if (typeof top === 'number') scroller.scrollTop = top;
      return { ok: true, scrollTop: Math.round(scroller.scrollTop), scrollHeight: scroller.scrollHeight, clientHeight: scroller.clientHeight };
    }
    if (typeof byY === 'number') window.scrollBy({ top: byY, behavior: 'smooth' });
    else if (typeof top === 'number') window.scrollTo({ top, behavior: 'smooth' });
    return { ok: true, scrollY: Math.round(window.scrollY) };
  }

  highlight({ selector, color = '#00f2fe', label = '', ms = 2500, id = null } = {}) {
    if (!selector) return { ok: false, error: 'Missing selector' };
    const targets = [...document.querySelectorAll(selector)].slice(0, 20);
    const hid = id || ('hl_' + Date.now());
    this.unhighlight({ id: hid });
    const wrap = document.createElement('div');
    wrap.id = '__luno_ext_' + hid;
    wrap.setAttribute('data-style-exclude', 'true');
    wrap.style.cssText = 'position:fixed;inset:0;pointer-events:none;z-index:2147483646;';
    let count = 0;
    for (const el of targets) {
      const r = el.getBoundingClientRect();
      if (r.width <= 0 && r.height <= 0) continue;
      count++;
      const box = document.createElement('div');
      box.style.cssText = `position:fixed;left:${r.left}px;top:${r.top}px;width:${r.width}px;height:${r.height}px;border:2px solid ${color};background:${color}1a;border-radius:4px;box-sizing:border-box;`;
      if (label) {
        const tag = document.createElement('div');
        tag.textContent = label + (targets.length > 1 ? ` #${count}` : '');
        tag.style.cssText = `position:absolute;top:-18px;left:0;background:${color};color:#070a13;font-family:monospace;font-size:10px;font-weight:800;padding:1px 5px;border-radius:3px;white-space:nowrap;`;
        box.appendChild(tag);
      }
      wrap.appendChild(box);
    }
    document.body.appendChild(wrap);
    this._overlays.set(hid, wrap);
    if (ms > 0) {
      setTimeout(() => this.unhighlight({ id: hid }), ms);
    }
    return { ok: true, id: hid, highlighted: count };
  }

  unhighlight({ id = null } = {}) {
    if (id && this._overlays.has(id)) {
      this._overlays.get(id)?.remove();
      this._overlays.delete(id);
      return { removed: 1 };
    }
    const n = this._overlays.size;
    this._overlays.forEach(el => el?.remove());
    this._overlays.clear();
    return { removed: n };
  }

  scrapeStructure() {
    const editables = this.findEditables();
    const buttons = [...document.querySelectorAll('button, [role="button"]')]
      .filter(b => !this._isNoiseNode(b))
      .map(b => this._describeNode(b, { includeXpath: false, includeAttrs: true }))
      .filter(d => d && d.visible && (d.ariaLabel || d.textSample))
      .slice(0, 45);
    const landmarks = [...document.querySelectorAll('main, form, [role="dialog"], [role="main"], [role="complementary"], ms-autoscroll-container')]
      .filter(el => !this._isNoiseNode(el))
      .map(el => this._describeNode(el, { includeXpath: false, includeScroll: true }))
      .filter(d => d && d.visible)
      .slice(0, 20);
    return {
      scrapedAt: new Date().toISOString(),
      ...this.getPageSummary(),
      editables,
      buttons,
      landmarks
    };
  }

  extractTurns({
    maxTurns = 10,
    maxProseChars = 900,
    maxCodeBlocks = 6,
    maxCodeChars = 160,
    includeThought = false,
    onlyRole = null
  } = {}) {
    const turnEls = [...document.querySelectorAll('ms-chat-turn, [data-turn-role], article[data-testid*="conversation-turn"]')];
    const recent = turnEls.slice(-maxTurns).reverse();
    const out = [];

    for (let i = 0; i < recent.length; i++) {
      const el = recent[i];
      const isThoughtTurn = Boolean(el.querySelector('ms-thought-chunk, ms-agent-activity-steps') && !el.querySelector('ms-text-chunk p, ms-code-block'));
      if (!includeThought && isThoughtTurn) continue;

      let role = el.getAttribute('data-turn-role') ||
        el.querySelector('[data-turn-role]')?.getAttribute('data-turn-role') ||
        (el.classList.contains('user-turn') ? 'User' : (el.classList.contains('agent-turn') ? 'Model' : 'unknown'));
      if (onlyRole && role.toLowerCase() !== String(onlyRole).toLowerCase()) continue;

      // Dedupe code blocks: prefer ms-code-block, fall back to standalone <pre>
      const msCodeBlocks = [...el.querySelectorAll('ms-code-block')];
      const codeContainers = msCodeBlocks.length
        ? msCodeBlocks
        : [...el.querySelectorAll('pre')].filter(p => !p.closest('ms-code-block'));

      const codeBlocks = codeContainers.slice(0, maxCodeBlocks).map(c => {
        const hdr = c.querySelector('mat-expansion-panel-header');
        const body = c.querySelector('pre, code') || c;
        const txt = (body.textContent || '').trim();
        const expanded = hdr ? hdr.getAttribute('aria-expanded') !== 'false' : true;
        return {
          css: this._cssPath(c),
          expanded,
          chars: txt.length,
          hasLunoDataFile: /data-file\s*=\s*["']/.test(txt),
          preview: txt.slice(0, maxCodeChars)
        };
      });

      // Extract prose text excluding code blocks, action toolbars & thought traces
      const clone = el.cloneNode(true);
      clone.querySelectorAll('ms-code-block, pre, ms-thought-chunk, ms-agent-activity-steps, .turn-footer, button, mat-icon').forEach(n => n.remove());
      const proseRaw = (clone.textContent || '').replace(/\s+/g, ' ').trim();

      out.push({
        fromEndIndex: i,
        id: el.id || null,
        role,
        proseChars: proseRaw.length,
        prosePreview: proseRaw.slice(0, maxProseChars),
        proseTruncated: proseRaw.length > maxProseChars,
        codeBlockCount: codeContainers.length,
        codeBlocks
      });
    }

    return {
      totalTurnsInDom: turnEls.length,
      returned: out.length,
      turnsReversed: out
    };
  }

  async pipe({ steps = [], return: returnKeys = null } = {}) {
    const vars = {};
    let lastVal = null;
    for (let i = 0; i < steps.length; i++) {
      const s = steps[i];
      if (!s || !s.op || s.op === 'pipe') continue;
      const res = await this._handleRpc({ op: s.op, args: s.args || s });
      if (!res.ok) return { ok: false, failedStep: i, op: s.op, error: res.error, vars };
      lastVal = res.result;
      if (s.as) vars[s.as] = lastVal;
    }
    if (Array.isArray(returnKeys)) {
      const picked = {};
      for (const k of returnKeys) picked[k] = vars[k];
      return picked;
    }
    return Object.keys(vars).length ? vars : lastVal;
  }

  _showHud(msg) {
    if (!this._hudEl || !this._hudEl.isConnected) {
      this._hudEl = document.createElement('div');
      this._hudEl.setAttribute('data-style-exclude', 'true');
      this._hudEl.style.cssText = 'position:fixed;bottom:14px;right:14px;z-index:2147483640;padding:5px 11px;border-radius:999px;background:rgba(8,12,23,0.92);border:1px solid rgba(0,242,254,0.45);color:#00f2fe;font-family:ui-monospace,monospace;font-size:11px;pointer-events:none;opacity:0;transition:opacity 220ms ease;';
      document.body.appendChild(this._hudEl);
    }
    this._hudEl.textContent = msg;
    this._hudEl.style.opacity = '1';
    setTimeout(() => { if (this._hudEl) this._hudEl.style.opacity = '0'; }, 2400);
  }

  _toast(msg) {
    this._showHud(msg);
  }

  scanResponsesAndHtml({ maxTurns = 8, maxBlocks = 24 } = {}) {
    const extracted = this.extractTurns({ maxTurns, maxCodeBlocks: maxBlocks, maxProseChars: 500, maxCodeChars: 140 });
    const editables = this.findEditables();
    const runButtons = this.queryElements({
      selector: 'button, [role="button"]',
      limit: 60
    }).filter(d => d.visible && /\b(run|send|submit|post|reply|copy|edit)\b/i.test((d.ariaLabel || '') + ' ' + (d.textSample || ''))).slice(0, 25);

    return {
      host: location.hostname,
      url: location.href,
      title: document.title,
      editables,
      runButtons,
      turnSelectorUsed: 'ms-chat-turn',
      totalTurnsFound: extracted.totalTurnsInDom,
      recentTurnsReversed: extracted.turnsReversed
    };
  }
};

globalThis.SiteBridge = SiteBridge;
globalThis.QuoraBridge = SiteBridge;
if (typeof module !== 'undefined' && module.exports) module.exports = SiteBridge;

if (typeof window !== 'undefined' && !window.__lunoSiteBridgeAutoStarted) {
  window.__lunoSiteBridgeAutoStarted = true;
  try { SiteBridge.getInstance().start(); } catch (_) {}
}