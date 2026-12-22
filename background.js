let ytService = null;
try {
  importScripts('services/YouTubeService.js');
  ytService = new YouTubeService();
  ytService.init();
} catch (e) {
  console.error('[LunoExtension] YouTubeService bootstrap failed:', e);
}

const DICTATION_STACK = [
  { global: 'DictationLattice', file: 'vendor/dictation/DictationLattice.js' },
  { global: 'DictationPolicy', file: 'vendor/dictation/DictationPolicy.js' },
  { global: 'DictationVoiceEditor', file: 'vendor/dictation/DictationVoiceEditor.js' },
  { global: 'DictationEngineAdapter', file: 'vendor/dictation/DictationEngineAdapter.js' },
  { global: 'LatticeOverlaySvg', file: 'vendor/dictation/LatticeOverlaySvg.js' },
  { global: 'LatticeSurface', file: 'vendor/dictation/LatticeSurface.js' },
  { global: 'DictationTimelineDrawer', file: 'vendor/dictation/DictationTimelineDrawer.js' },
  { global: 'SiteAdapters', file: 'features/SiteAdapters.js' },
  { global: 'TargetTether', file: 'features/TargetTether.js' },
  { global: 'AardvarkInlineDictation', file: 'features/AardvarkInlineDictation.js' }
];

const LOOPER_STACK = [
  { global: 'DomBasics', file: 'vendor/lib/DomBasics.js' },
  { global: 'VideoSegment', file: 'vendor/looper/VideoSegment.js' },
  { global: 'SegmentManager', file: 'vendor/looper/SegmentManager.js' },
  { global: 'LoopScriptEngine', file: 'vendor/looper/LoopScriptEngine.js' },
  { global: 'VideoController', file: 'vendor/looper/VideoController.js' },
  { global: 'TimelineUI', file: 'vendor/looper/TimelineUI.js' },
  { global: 'LooperKeystrokeHandler', file: 'vendor/looper/LooperKeystrokeHandler.js' },
  { global: 'VideoLooper', file: 'vendor/looper/VideoLooper.js' }
];

const AARDVARK_STACK = [
  { global: 'applyCss', file: 'features/aardvark/applyCss.js' },
  { global: 'makeElement', file: 'features/aardvark/makeElement.js' },
  { global: 'DialogBox', file: 'features/aardvark/DialogBox.js' },
  { global: 'KeystrokeHandler', file: 'features/aardvark/KeystrokeHandler.js' },
  { global: 'AardvarkOverlay', file: 'features/aardvark/AardvarkOverlay.js' },
  { global: 'AardvarkActions', file: 'features/aardvark/AardvarkActions.js' },
  { global: 'AardvarkStyleEditor', file: 'features/aardvark/AardvarkStyleEditor.js' },
  { global: 'AardvarkRadialMenu', file: 'features/aardvark/AardvarkRadialMenu.js' },
  { global: 'Aardvark', file: 'features/aardvark/Aardvark.js' }
];

const SITE_BRIDGE_VERSION = '2.2.0';

function setupContextMenus() {
  if (!chrome.contextMenus) return;
  try {
    chrome.contextMenus.removeAll(() => {
      if (chrome.runtime.lastError) {}
      chrome.contextMenus.create({
        id: 'luno-aardvark-toggle',
        title: '🔍 Aardvark DOM Inspector (Ctrl+Shift+A)',
        contexts: ['page', 'selection', 'link', 'image', 'editable']
      }, () => { if (chrome.runtime.lastError) {} });
      chrome.contextMenus.create({
        id: 'luno-dictate-field',
        title: '🎙️ Lattice Dictate in this field',
        contexts: ['editable']
      }, () => { if (chrome.runtime.lastError) {} });
      chrome.contextMenus.create({
        id: 'luno-pin-target',
        title: '🎯 Drop Dictation Target Pin',
        contexts: ['page', 'editable']
      }, () => { if (chrome.runtime.lastError) {} });
      chrome.contextMenus.create({
        id: 'luno-video-looper',
        title: '🔁 Video Looper (Timeline & Loops)',
        contexts: ['page', 'video']
      }, () => { if (chrome.runtime.lastError) {} });
    });
  } catch (_) {}
}

chrome.runtime.onInstalled?.addListener(() => setupContextMenus());
chrome.runtime.onStartup?.addListener(() => setupContextMenus());

chrome.contextMenus?.onClicked?.addListener(async (info, tab) => {
  if (!tab?.id) return;
  if (info.menuItemId === 'luno-aardvark-toggle') {
    await injectAardvark(tab.id, 'toggle');
  } else if (info.menuItemId === 'luno-dictate-field') {
    await injectDictation(tab.id, 'toggle');
  } else if (info.menuItemId === 'luno-pin-target') {
    await injectDictation(tab.id, 'pin');
  } else if (info.menuItemId === 'luno-video-looper') {
    await injectLooper(tab.id);
  }
});

async function injectAardvark(tabId, mode = 'toggle', coords = null) {
  if (!tabId) return { ok: false, error: 'No active tab' };

  const [loadedCheck] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => [
      typeof applyCss !== 'undefined',
      typeof makeElement !== 'undefined',
      typeof DialogBox !== 'undefined',
      typeof KeystrokeHandler !== 'undefined',
      typeof AardvarkOverlay !== 'undefined',
      typeof AardvarkActions !== 'undefined',
      typeof AardvarkStyleEditor !== 'undefined',
      typeof AardvarkRadialMenu !== 'undefined',
      typeof Aardvark !== 'undefined'
    ]
  });
  const loaded = Array.isArray(loadedCheck?.result) ? loadedCheck.result : [];
  const missingFiles = AARDVARK_STACK.filter((_, i) => !loaded[i]).map(item => item.file);
  if (missingFiles.length > 0) {
    await chrome.scripting.executeScript({ target: { tabId }, files: missingFiles });
  }

  const [runRes] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (m, explicitCoords) => {
      try {
        if (typeof Aardvark === 'undefined') {
          return { ok: false, error: 'Aardvark not defined after injection' };
        }
        const now = Date.now();
        if (m === 'toggle' && now - (window.__aardvarkLastToggleAt || 0) < 350) {
          return { ok: true, active: Boolean(window.__aardvarkInstance?.isActive), debounced: true };
        }
        window.__aardvarkLastToggleAt = now;

        let inst = window.__aardvarkInstance || null;
        let isNew = false;
        if (!inst) {
          inst = new Aardvark();
          window.__aardvarkInstance = inst;
          window.aardvark = inst;
          isNew = true;
        }

        const wasActive = Boolean(inst.isActive);
        if (m === 'activate') {
          if (isNew) {
            inst.init();
            if (typeof KeystrokeHandler !== 'undefined' && typeof KeystrokeHandler.activate === 'function') {
              KeystrokeHandler.activate();
            }
          } else if (!wasActive) {
            inst.wakeUp();
          }
        } else if (m === 'quit') {
          if (wasActive) inst.quit();
        } else {
          if (isNew) {
            inst.init();
            if (typeof KeystrokeHandler !== 'undefined' && typeof KeystrokeHandler.activate === 'function') {
              KeystrokeHandler.activate();
            }
          } else {
            inst.toggle();
          }
        }

        const pt = (explicitCoords && Number.isFinite(explicitCoords.x) && Number.isFinite(explicitCoords.y))
          ? explicitCoords
          : (window.__aardvarkLastPointer || inst._lastMousePos || null);

        let highlightedTag = null;
        if (inst.isActive && pt && typeof inst.highlightAtPoint === 'function') {
          const hitEl = inst.highlightAtPoint(pt.x, pt.y);
          highlightedTag = hitEl ? hitEl.tagName : null;
        }

        return {
          ok: true,
          active: Boolean(inst.isActive),
          isNew,
          highlightedTag,
          hasCoords: Boolean(pt)
        };
      } catch (err) {
        return { ok: false, error: err?.message || String(err), stack: String(err?.stack || '').slice(0, 400) };
      }
    },
    args: [mode, coords]
  });

  const detail = runRes?.result || { ok: false, error: 'Empty aardvark executeScript result' };
  return { ...detail, missingFilesCount: missingFiles.length };
}

async function injectLooper(tabId) {
  if (!tabId) return { ok: false, error: 'No active tab' };
  const [loadedCheck] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (names) => names.map(n => typeof globalThis[n] !== 'undefined'),
    args: [LOOPER_STACK.map(item => item.global)]
  });
  const loaded = Array.isArray(loadedCheck?.result) ? loadedCheck.result : [];
  const missingFiles = LOOPER_STACK.filter((_, i) => !loaded[i]).map(item => item.file);
  if (missingFiles.length > 0) {
    await chrome.scripting.executeScript({ target: { tabId }, files: missingFiles });
  }
  const [runRes] = await chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      try {
        if (typeof DomBasics !== 'undefined' && typeof DomBasics.run === 'function') {
          DomBasics.run();
        }
        if (window.videoLooperInstance) {
          window.videoLooperInstance.destroy();
          window.videoLooperInstance = null;
          return { ok: true, active: false };
        }
        if (typeof VideoLooper === 'undefined') {
          return { ok: false, error: 'VideoLooper not defined after injection' };
        }
        window.videoLooperInstance = new VideoLooper({ mergeOverlapping: true });
        window.videoLooperInstance.init();
        return {
          ok: true,
          active: true,
          hasVideo: Boolean(window.videoLooperInstance.video?.currentVideo)
        };
      } catch (err) {
        return { ok: false, error: err?.message || String(err) };
      }
    }
  });
  return runRes?.result || { ok: false, error: 'Empty looper executeScript result' };
}

async function injectDictation(tabId, mode = 'toggle') {
  if (!tabId) return { ok: false, error: 'No active tab' };
  const [loadedCheck] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (names) => names.map(n => typeof globalThis[n] !== 'undefined'),
    args: [DICTATION_STACK.map(item => item.global)]
  });
  const loaded = Array.isArray(loadedCheck?.result) ? loadedCheck.result : [];
  const missingFiles = DICTATION_STACK.filter((_, i) => !loaded[i]).map(item => item.file);
  if (missingFiles.length > 0) {
    await chrome.scripting.executeScript({ target: { tabId }, files: missingFiles });
  }
  const [runRes] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (m) => {
      try {
        if (m === 'pin' && typeof TargetTether !== 'undefined') {
          TargetTether.getInstance().startPinDrop((el) => {
            if (typeof AardvarkInlineDictation !== 'undefined') AardvarkInlineDictation.toggle({ targetEl: el });
          });
          return { ok: true, mode: 'pin' };
        }
        if (typeof AardvarkInlineDictation === 'undefined') {
          return { ok: false, error: 'AardvarkInlineDictation not defined after injection' };
        }
        const inst = AardvarkInlineDictation.toggle();
        return {
          ok: true,
          opened: Boolean(inst),
          hasTarget: Boolean(inst?.targetEl),
          siteAdapter: inst?.siteAdapter?.id || null,
          hasHost: Boolean(document.querySelector('.aardvark-inline-dictation-host')),
          hasPicker: Boolean(document.querySelector('.aardvark-field-picker-bar'))
        };
      } catch (err) {
        return { ok: false, error: err?.message || String(err), stack: String(err?.stack || '').slice(0, 400) };
      }
    },
    args: [mode]
  });
  const detail = runRes?.result || { ok: false, error: 'Empty executeScript result' };
  return { ...detail, missingFilesCount: missingFiles.length };
}

async function replaceAmoReviewsInTab(tabId, data) {
  if (!tabId) return { ok: false, error: 'No target tab' };
  const [runRes] = await chrome.scripting.executeScript({
    target: { tabId },
    func: (DATA) => {
      try {
        const listEl =
          document.querySelector('div.AddonReviewList-reviews > section.Card.CardList > div.Card-contents > ul') ||
          document.querySelector('.AddonReviewList-reviews ul') ||
          [...document.querySelectorAll('ul')].find((u) => u.querySelector('.AddonReviewCard, .UserReview'));

        if (!listEl) {
          return { ok: false, error: 'Could not find AMO review list <ul>' };
        }

        // Preserve originals once so user can restore page 456 anytime
        if (!window.__lunoAmoOrigItems) {
          window.__lunoAmoOrigItems = [...listEl.children].map((el) => el.cloneNode(true));
          window.__lunoAmoTemplateLi = window.__lunoAmoOrigItems[0] ? window.__lunoAmoOrigItems[0].cloneNode(true) : null;
          window.__lunoAmoOrigPaginate = [...document.querySelectorAll('.Paginate, .AddonReviewList-paginate, [class*="Paginate"]')].map((el) => ({
            el,
            display: el.style.display
          }));

          // Harvest one real filled star & one real empty star from the live page template
          const tplRating = window.__lunoAmoTemplateLi?.querySelector('.Rating');
          const tplStars = tplRating ? [...tplRating.querySelectorAll('.Rating-star, [class*="Rating-star"]')] : [];
          const filledSample = tplStars.find((s) => /selected/i.test(String(s.className || '')));
          const emptySample = tplStars.find((s) => !/selected/i.test(String(s.className || '')));
          window.__lunoAmoStarFilled = filledSample ? filledSample.cloneNode(true) : null;
          window.__lunoAmoStarEmpty = emptySample ? emptySample.cloneNode(true) : null;
        }

        const templateLi = window.__lunoAmoTemplateLi;
        if (!templateLi) return { ok: false, error: 'No native review card template available' };

        let styleEl = document.getElementById('luno-ehh-live-style');
        if (!styleEl) {
          styleEl = document.createElement('style');
          styleEl.id = 'luno-ehh-live-style';
          styleEl.textContent = [
            '.luno-ehh-bar { display:flex; flex-wrap:wrap; align-items:center; gap:6px; padding:8px 12px; margin:0 0 12px 0; background:#f9f9fb; border:1px solid #d7d7db; border-radius:6px; font-family:Inter,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; font-size:12px; color:#20123a; }',
            '.luno-ehh-bar strong { margin-right:2px; font-weight:600; color:#0c0c0d; }',
            '.luno-ehh-pill { background:#fff; border:1px solid #cfcfd8; border-radius:999px; padding:2px 9px; font-size:11.5px; color:#363959; cursor:pointer; }',
            '.luno-ehh-pill:hover { border-color:#0060df; color:#0060df; }',
            '.luno-ehh-pill.active { background:#0060df; border-color:#0060df; color:#fff; font-weight:600; }',
            '.luno-ehh-meta { font-size:11.5px; color:#5b5b66; margin-left:2px; }',
            '.luno-ehh-spacer { margin-left:auto; display:inline-flex; gap:10px; align-items:center; }',
            '.luno-ehh-linkbtn { background:none; border:none; padding:2px 4px; font-size:11.5px; color:#5b5b66; cursor:pointer; text-decoration:underline; }',
            '.luno-ehh-linkbtn:hover { color:#0060df; }',
            '.luno-ehh-li { position:relative; }',
            '.luno-ehh-li.is-pinned { box-shadow: inset 3px 0 0 #0060df; background: rgba(0,96,223,0.028); }',
            '.luno-ehh-push-top { position:absolute; top:6px; right:6px; z-index:8; width:22px; height:22px; padding:0; border-radius:4px; border:1px solid transparent; background:transparent; color:#8c8c9a; font-size:13px; line-height:1; cursor:pointer; opacity:0.35; transition:opacity 120ms ease,color 120ms ease,background 120ms ease,border-color 120ms ease; display:inline-flex; align-items:center; justify-content:center; }',
            '.luno-ehh-li:hover .luno-ehh-push-top { opacity:0.85; }',
            '.luno-ehh-push-top:hover { opacity:1 !important; color:#0060df; background:rgba(0,96,223,0.09); border-color:rgba(0,96,223,0.3); }',
            '.luno-ehh-li.is-pinned .luno-ehh-push-top { color:#0060df; opacity:0.85; }',
            '.luno-ehh-mark { background:#fff2a8; color:#111; padding:0 2px; border-radius:2px; }',
            '.luno-ehh-badge { display:inline-block; margin-left:6px; padding:0 6px; border-radius:999px; font-size:10.5px; font-weight:600; background:#fff0c2; color:#7a4b00; border:1px solid #f0c05a; }'
          ].join('\n');
          document.head.appendChild(styleEl);
        }

        for (const p of window.__lunoAmoOrigPaginate) {
          p.el.style.display = 'none';
        }
        document.getElementById('luno-ehh-live-bar')?.remove();

        const HIGHLIGHT_RE = /(element\s*[- ]?\s*(?:hiding|hide|hider)(?:\s*helper)?|hiding\s*helper|hide\s*helper|elemhidehelper|elem\s*hide|\behh\b|\baardvark\b)/gi;
        const appendHighlighted = (parent, text) => {
          let last = 0;
          HIGHLIGHT_RE.lastIndex = 0;
          let m;
          while ((m = HIGHLIGHT_RE.exec(text)) !== null) {
            if (m.index > last) parent.append(document.createTextNode(text.slice(last, m.index)));
            const mk = document.createElement('mark');
            mk.className = 'luno-ehh-mark';
            mk.textContent = m[0];
            parent.append(mk);
            last = m.index + m[0].length;
          }
          if (last < text.length) parent.append(document.createTextNode(text.slice(last)));
        };

        let filterMode = 'primary';
        let pinnedIds = [];

        const bar = document.createElement('div');
        bar.id = 'luno-ehh-live-bar';
        bar.className = 'luno-ehh-bar';

        const labelEl = document.createElement('strong');
        labelEl.textContent = 'EHH / Aardvark:';
        bar.append(labelEl);

        const pillDefs = [
          ['primary', `Primary (${DATA.counts.primary})`],
          ['exact', `Exact Helper (${DATA.counts.exactHelper})`],
          ['aardvark', `Aardvark (${DATA.counts.mentionsAardvark})`],
          ['all', `All Incl. Related (${DATA.counts.allMatched})`]
        ];
        const pillBtns = new Map();
        for (const [k, text] of pillDefs) {
          const b = document.createElement('button');
          b.type = 'button';
          b.className = 'luno-ehh-pill' + (k === filterMode ? ' active' : '');
          b.textContent = text;
          b.onclick = () => {
            filterMode = k;
            pillBtns.forEach((el, key) => el.classList.toggle('active', key === k));
            render();
          };
          pillBtns.set(k, b);
          bar.append(b);
        }

        const metaSpan = document.createElement('span');
        metaSpan.className = 'luno-ehh-meta';

        const spacer = document.createElement('span');
        spacer.className = 'luno-ehh-spacer';

        const resetBtn = document.createElement('button');
        resetBtn.type = 'button';
        resetBtn.className = 'luno-ehh-linkbtn';
        resetBtn.textContent = 'Reset order';
        resetBtn.style.display = 'none';
        resetBtn.onclick = () => {
          pinnedIds = [];
          render();
        };

        const restoreBtn = document.createElement('button');
        restoreBtn.type = 'button';
        restoreBtn.className = 'luno-ehh-linkbtn';
        restoreBtn.textContent = 'Restore page 456';
        restoreBtn.onclick = () => {
          listEl.textContent = '';
          for (const orig of window.__lunoAmoOrigItems) {
            listEl.appendChild(orig.cloneNode(true));
          }
          for (const p of window.__lunoAmoOrigPaginate) {
            p.el.style.display = p.display || '';
          }
          bar.remove();
        };

        spacer.append(resetBtn, restoreBtn);
        bar.append(metaSpan, spacer);
        listEl.parentElement.insertBefore(bar, listEl);

        const getRows = () => {
          let rows = (DATA.matches || []).slice();
          if (filterMode === 'primary') rows = rows.filter((r) => r.tier === 'primary');
          else if (filterMode === 'exact') rows = rows.filter((r) => r.tags.includes('element-hiding-helper') || r.tags.includes('element-hide-helper'));
          else if (filterMode === 'aardvark') rows = rows.filter((r) => r.tags.includes('aardvark'));

          rows.sort((a, b) => String(b.created || '').localeCompare(String(a.created || '')));
          if (pinnedIds.length > 0) {
            const rank = new Map(pinnedIds.map((id, i) => [id, i]));
            const pinned = [];
            const rest = [];
            for (const r of rows) {
              if (rank.has(r.id)) pinned.push(r);
              else rest.push(r);
            }
            pinned.sort((a, b) => rank.get(a.id) - rank.get(b.id));
            rows = pinned.concat(rest);
          }
          return rows;
        };

        const render = (scrollUp = false) => {
          const rows = getRows();
          const pinnedSet = new Set(pinnedIds);
          metaSpan.textContent = `Showing ${rows.length} of ${DATA.nonEmptyScanned} written reviews`;
          resetBtn.style.display = pinnedIds.length > 0 ? 'inline-block' : 'none';

          listEl.textContent = '';
          for (const r of rows) {
            const li = templateLi.cloneNode(true);
            li.classList.add('luno-ehh-li');
            if (pinnedSet.has(r.id)) li.classList.add('is-pinned');
            li.dataset.lunoReviewId = String(r.id);

            // Remove old replies/controls from cloned template
            li.querySelectorAll('.UserReview-reply, .UserReview-controls, .ShowMoreCard-expand-link, .luno-ehh-push-top').forEach((n) => n.remove());

            // Update native Rating stars cleanly
            const ratingEl = li.querySelector('.Rating');
            if (ratingEl) {
              ratingEl.setAttribute('title', `Rated ${r.score} out of 5`);
              ratingEl.setAttribute('aria-label', `Rated ${r.score} out of 5`);
              const filledTpl = window.__lunoAmoStarFilled;
              const emptyTpl = window.__lunoAmoStarEmpty;
              const starGroup = ratingEl.querySelector('.Rating-star-group') || ratingEl;
              if (filledTpl && emptyTpl) {
                // Keep any visually-hidden screen-reader text if present, replace stars cleanly
                const hiddenLabel = ratingEl.querySelector('.visually-hidden');
                if (hiddenLabel) hiddenLabel.textContent = `Rated ${r.score} out of 5`;
                const existingStars = [...starGroup.querySelectorAll('.Rating-star, [class*="Rating-star"]')];
                if (existingStars.length >= 5) {
                  for (let i = 0; i < 5; i++) {
                    existingStars[i].replaceWith((i < r.score ? filledTpl : emptyTpl).cloneNode(true));
                  }
                }
              }
            }

            // Update native byline (exact capital 'L' in UserReview-byLine!)
            const bylineEl = li.querySelector('.UserReview-byLine');
            if (bylineEl) {
              const ratingKeep = bylineEl.querySelector('.Rating');
              bylineEl.textContent = '';
              if (ratingKeep) bylineEl.append(ratingKeep);

              const textWrap = document.createElement('span');
              textWrap.className = 'UserReview-byLine-text';
              textWrap.style.cssText = 'margin-left:6px;font-size:12px;color:#5b5b66;';
              const byTxt = document.createElement('span');
              byTxt.textContent = `by ${r.user}, `;
              const dateLink = document.createElement('a');
              dateLink.href = r.reviewUrl;
              dateLink.target = '_blank';
              dateLink.rel = 'noopener noreferrer';
              dateLink.textContent = String(r.created || '').slice(0, 10);
              const metaTail = document.createElement('span');
              metaTail.textContent = `${r.version ? ' · ABP v' + r.version : ''} · p.${r.amoPage25}`;
              textWrap.append(byTxt, dateLink, metaTail);
              if (r.tags.includes('aardvark')) {
                const badge = document.createElement('span');
                badge.className = 'luno-ehh-badge';
                badge.textContent = 'Aardvark';
                textWrap.append(badge);
              }
              bylineEl.append(textWrap);
            }

            // Update native body cleanly without truncation
            const bodyEl = li.querySelector('.ShowMoreCard-contents, .UserReview-body');
            if (bodyEl) {
              bodyEl.textContent = '';
              bodyEl.style.maxHeight = 'none';
              const txtWrap = document.createElement('div');
              txtWrap.style.whiteSpace = 'pre-wrap';
              appendHighlighted(txtWrap, r.body);
              bodyEl.append(txtWrap);
            }

            // Subtle ↑ push-to-top button tucked quietly into top-right of each comment card
            const pushBtn = document.createElement('button');
            pushBtn.type = 'button';
            pushBtn.className = 'luno-ehh-push-top';
            pushBtn.textContent = '↑';
            pushBtn.title = pinnedSet.has(r.id) ? 'Pinned at top' : 'Push this comment to the top';
            pushBtn.setAttribute('aria-label', 'Push this comment to the top');
            pushBtn.onclick = (ev) => {
              ev.preventDefault();
              ev.stopPropagation();
              pinnedIds = [r.id].concat(pinnedIds.filter((id) => id !== r.id));
              render(true);
            };
            li.append(pushBtn);

            listEl.append(li);
          }

          if (scrollUp) bar.scrollIntoView({ behavior: 'smooth', block: 'start' });
        };

        render(false);
        bar.scrollIntoView({ behavior: 'smooth', block: 'start' });

        return {
          ok: true,
          replacedCount: getRows().length,
          originalCount: window.__lunoAmoOrigItems.length,
          hasStarTemplates: Boolean(window.__lunoAmoStarFilled && window.__lunoAmoStarEmpty),
          url: location.href
        };
      } catch (err) {
        return { ok: false, error: err?.message || String(err), stack: String(err?.stack || '').slice(0, 400) };
      }
    },
    args: [data]
  });

  return runRes?.result || { ok: false, error: 'Empty replaceAmoReviews result' };
}

async function findLunoAppTabs(tabs, projectName = '') {
  const want = String(projectName || '').trim().toLowerCase();
  const candidates = [];

  for (const t of tabs) {
    if (!t.id || !t.url || !/^https?:\/\//.test(t.url)) continue;
    let u;
    try { u = new URL(t.url); } catch (_) { continue; }
    const segs = u.pathname.split('/').filter(Boolean);
    const firstSeg = (segs[0] || '').toLowerCase();
    const isLunoRoot = !firstSeg || firstSeg === 'luno' || firstSeg === 'index.html';

    if (want) {
      const pathMatch = firstSeg === want || u.pathname.toLowerCase().includes('/' + want + '/');
      const queryMatch = (u.searchParams.get('project') || '').toLowerCase() === want;
      if (pathMatch || queryMatch) candidates.push({ tab: t, urlScore: pathMatch ? 10 : 8 });
    } else if (!isLunoRoot && (u.hostname === 'localhost' || u.hostname === '127.0.0.1' || u.hostname.endsWith('.github.io'))) {
      candidates.push({ tab: t, urlScore: 5 });
    }
  }

  const probed = await Promise.all(candidates.map(async ({ tab, urlScore }) => {
    try {
      const [r] = await chrome.scripting.executeScript({
        target: { tabId: tab.id },
        world: 'MAIN',
        func: () => {
          if (globalThis.LunoAppBridge && typeof globalThis.LunoAppBridge.getInfo === 'function') {
            return { hasBridge: true, info: globalThis.LunoAppBridge.getInfo() };
          }
          if (globalThis.__LUNO_APP_META__ || globalThis.__LUNO_APP_INSTANCE__ || globalThis.LunoLoader) {
            return {
              hasBridge: false,
              info: {
                project: globalThis.__LUNO_APP_META__?.name || globalThis.LunoLoader?._activeMeta?.name || '',
                hasInstance: Boolean(globalThis.__LUNO_APP_INSTANCE__ || globalThis.LunoLoader?._activeInstance),
                url: location.href,
                title: document.title
              }
            };
          }
          return null;
        }
      });
      const probe = r?.result || null;
      const proj = (probe?.info?.project || '').toLowerCase();
      if (want && proj && proj !== want) return null;
      return {
        id: tab.id,
        title: tab.title || '',
        url: tab.url,
        active: Boolean(tab.active),
        hasBridge: Boolean(probe?.hasBridge),
        project: probe?.info?.project || projectName || '',
        info: probe?.info || null,
        score: urlScore + (probe?.hasBridge ? 100 : 0) + (probe?.info?.hasInstance ? 40 : 0) + (tab.active ? 15 : 0)
      };
    } catch (_) {
      return null;
    }
  }));

  return probed.filter(Boolean).sort((a, b) => b.score - a.score);
}

async function reloadTabAndWaitForApp(tabId, timeoutMs = 8000) {
  await chrome.tabs.reload(tabId);
  const start = Date.now();
  await new Promise((resolve) => {
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      chrome.tabs.onUpdated.removeListener(onUpd);
      clearTimeout(timer);
      resolve();
    };
    const onUpd = (id, info) => {
      if (id === tabId && info.status === 'complete') finish();
    };
    const timer = setTimeout(finish, Math.min(timeoutMs, 5000));
    chrome.tabs.onUpdated.addListener(onUpd);
  });

  while (Date.now() - start < timeoutMs) {
    try {
      const [chk] = await chrome.scripting.executeScript({
        target: { tabId },
        world: 'MAIN',
        func: () => Boolean(globalThis.LunoAppBridge || globalThis.__LUNO_APP_INSTANCE__)
      });
      if (chk?.result) return true;
    } catch (_) {}
    await new Promise(r => setTimeout(r, 180));
  }
  return false;
}

async function runInAppTab(tabs, req) {
  const args = req.args || {};
  const project = String(args.project || '').trim();
  let targetTab = null;

  if (req.tabId) {
    const found = tabs.find(t => t.id === req.tabId);
    if (found) targetTab = { id: found.id, url: found.url, title: found.title };
  }
  if (!targetTab) {
    const appTabs = await findLunoAppTabs(tabs, project);
    targetTab = appTabs[0] || null;
  }
  if (!targetTab) {
    return { ok: false, error: `No open Chrome tab found for app [${project || 'any'}]` };
  }

  if (args.reload) {
    await reloadTabAndWaitForApp(targetTab.id, 8000);
  }

  const payload = {
    code: String(args.code || ''),
    input: args.input,
    prev: args.prev,
    steps: args.steps || {},
    stepId: args.stepId || null,
    stepIndex: args.stepIndex !== undefined ? args.stepIndex : 0
  };

  const [execRes] = await chrome.scripting.executeScript({
    target: { tabId: targetTab.id },
    world: 'MAIN',
    func: async (p) => {
      if (globalThis.LunoAppBridge && typeof globalThis.LunoAppBridge.execLocal === 'function') {
        return await globalThis.LunoAppBridge.execLocal(p);
      }
      const t0 = Date.now();
      const logs = [];
      const app = globalThis.__LUNO_APP_INSTANCE__ || globalThis.LunoLoader?._activeInstance || null;
      const appEnv = {
        project: globalThis.__LUNO_APP_META__?.name || globalThis.LunoLoader?._activeMeta?.name || '',
        meta: globalThis.__LUNO_APP_META__ || globalThis.LunoLoader?._activeMeta || null,
        container: globalThis.LunoLoader?._activeContainer || document.getElementById('app-container') || document.body,
        app,
        instance: app,
        prev: p.prev !== undefined ? p.prev : p.input,
        input: p.input !== undefined ? p.input : p.prev,
        steps: p.steps || {},
        stepId: p.stepId || null,
        stepIndex: p.stepIndex || 0,
        log: (...a) => logs.push(a.map(x => typeof x === 'object' ? JSON.stringify(x) : String(x)).join(' '))
      };
      try {
        const AsyncFn = Object.getPrototypeOf(async function () {}).constructor;
        const fn = new AsyncFn('app', 'env', 'luno', p.code);
        const res = await fn(app, appEnv, appEnv);
        let safe = res;
        try { safe = res === undefined ? undefined : JSON.parse(JSON.stringify(res)); } catch (_) { safe = String(res); }
        return { ok: true, result: safe, logs, ms: Date.now() - t0, info: { project: appEnv.project, url: location.href, title: document.title } };
      } catch (err) {
        return { ok: false, error: err?.stack || err?.message || String(err), logs, ms: Date.now() - t0 };
      }
    },
    args: [payload]
  });

  const result = execRes?.result || { ok: false, error: 'Empty MAIN-world script result' };
  return {
    ok: true,
    result: { ...result, tabId: targetTab.id, url: targetTab.url }
  };
}

async function runTabBridgeRpc(req) {
  const tabs = await chrome.tabs.query({});
  if (req.op === 'listTabs') {
    return {
      ok: true,
      result: tabs
        .filter(t => t.url && /^https?:\/\//.test(t.url))
        .map(t => ({ id: t.id, title: t.title || '', url: t.url, active: Boolean(t.active) }))
    };
  }

  if (req.op === 'findAppTabs') {
    const found = await findLunoAppTabs(tabs, req.args?.project || '');
    return { ok: true, result: found };
  }

  if (req.op === 'execInApp') {
    return await runInAppTab(tabs, req);
  }

  let target = req.tabId ? tabs.find(t => t.id === req.tabId) : null;
  if (!target && req.urlMatch) {
    const q = String(req.urlMatch).toLowerCase();
    target = tabs.find(t => (t.url || '').toLowerCase().includes(q));
  }
  if (!target?.id) return { ok: false, error: `No open tab matched "${req.urlMatch || req.tabId}"` };

  if (req.op === 'replaceAmoReviews') {
    const res = await replaceAmoReviewsInTab(target.id, req.args?.data || null);
    return { ok: Boolean(res?.ok), error: res?.error || null, result: { ...res, tabId: target.id, title: target.title } };
  }

  if (req.op === 'launchAardvark') {
    const res = await injectAardvark(target.id, req.args?.mode || 'toggle', req.args?.coords || null);
    return { ok: Boolean(res?.ok), error: res?.error || null, result: { ...res, tabId: target.id, title: target.title } };
  }

  if (req.op === 'launchDictation') {
    const res = await injectDictation(target.id, req.args?.mode || 'toggle');
    return { ok: Boolean(res?.ok), error: res?.error || null, result: { ...res, launched: Boolean(res?.ok), tabId: target.id, title: target.title } };
  }

  if (req.op === 'launchLooper') {
    const res = await injectLooper(target.id);
    return { ok: Boolean(res?.ok), error: res?.error || null, result: { ...res, tabId: target.id, title: target.title } };
  }

  const [stateCheck] = await chrome.scripting.executeScript({
    target: { tabId: target.id },
    func: () => ({
      ver: (typeof SiteBridge !== 'undefined' && SiteBridge.VERSION) ? SiteBridge.VERSION : null,
      hasAdapters: typeof SiteAdapters !== 'undefined',
      hasTether: typeof TargetTether !== 'undefined'
    })
  });

  const info = stateCheck?.result || {};
  const filesToInject = [];
  if (!info.hasAdapters) filesToInject.push('features/SiteAdapters.js');
  if (!info.hasTether) filesToInject.push('features/TargetTether.js');
  if (info.ver !== SITE_BRIDGE_VERSION) filesToInject.push('features/SiteBridge.js');

  if (filesToInject.length > 0) {
    await chrome.scripting.executeScript({
      target: { tabId: target.id },
      files: filesToInject
    });
  }

  const [execRes] = await chrome.scripting.executeScript({
    target: { tabId: target.id },
    func: async (op, args) => {
      if (typeof SiteBridge === 'undefined') return { ok: false, error: 'SiteBridge unavailable' };
      const inst = SiteBridge.getInstance();
      return await inst._handleRpc({ op, args: args || {} });
    },
    args: [req.op, req.args || {}]
  });
  return execRes?.result || { ok: false, error: 'Empty tab RPC result' };
}

chrome.commands?.onCommand?.addListener(async (command) => {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  if (command === 'toggle-dictation') {
    await injectDictation(tab.id, 'toggle');
  } else if (command === 'toggle-aardvark') {
    await injectAardvark(tab.id, 'toggle');
  }
});

chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
  if (!req || !req.action) return;
  const resolveTabId = async () => {
    if (sender?.tab?.id) return sender.tab.id;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab?.id || null;
  };

  if (req.action === 'toggleAardvarkHere') {
    resolveTabId()
      .then(id => injectAardvark(id, req.mode || 'toggle', req.coords || null))
      .then(res => sendResponse(res))
      .catch(err => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (req.action === 'injectDictationHere' || req.action === 'startTargetPin') {
    resolveTabId()
      .then(id => injectDictation(id, req.action === 'startTargetPin' ? 'pin' : 'toggle'))
      .then(res => sendResponse(res))
      .catch(err => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (req.action === 'injectLooperHere') {
    resolveTabId()
      .then(id => injectLooper(id))
      .then(res => sendResponse(res))
      .catch(err => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (req.action === 'openAardvarkPlaylist') {
    if (!ytService) return sendResponse({ ok: false, error: 'YouTubeService unavailable' });
    ytService.ensurePlayerTab()
      .then(tabId => sendResponse({ ok: Boolean(tabId), tabId }))
      .catch(err => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (req.action === 'scrapeActiveSite') {
    resolveTabId().then(async (tabId) => {
      if (!tabId) return sendResponse({ ok: false, error: 'No active tab' });
      const [r] = await chrome.scripting.executeScript({
        target: { tabId },
        func: () => (typeof SiteBridge !== 'undefined' ? SiteBridge.scrapeAndCopyStructure() : null)
      });
      sendResponse({ ok: true, data: r?.result || null });
    }).catch(err => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (req.action === 'LUNO_TAB_RPC') {
    runTabBridgeRpc(req)
      .then(res => sendResponse(res))
      .catch(err => sendResponse({ ok: false, error: err?.message || String(err) }));
    return true;
  }

  if (req.action === 'YOLO_RPC_REQ_RELAY' && req.targetTabId) {
    chrome.tabs.sendMessage(req.targetTabId, req.payload, (resp) => {
      sendResponse(resp || { ok: false, error: chrome.runtime.lastError?.message || 'No response' });
    });
    return true;
  }
});