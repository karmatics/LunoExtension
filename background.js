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

const SITE_BRIDGE_VERSION = '2.2.0';

function setupContextMenus() {
  if (!chrome.contextMenus) return;
  try {
    chrome.contextMenus.removeAll(() => {
      if (chrome.runtime.lastError) {}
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
  if (info.menuItemId === 'luno-dictate-field') {
    await injectDictation(tab.id, 'toggle');
  } else if (info.menuItemId === 'luno-pin-target') {
    await injectDictation(tab.id, 'pin');
  } else if (info.menuItemId === 'luno-video-looper') {
    await injectLooper(tab.id);
  }
});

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
  if (command !== 'toggle-dictation') return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (tab?.id) await injectDictation(tab.id, 'toggle');
});

chrome.runtime.onMessage.addListener((req, sender, sendResponse) => {
  if (!req || !req.action) return;
  const resolveTabId = async () => {
    if (sender?.tab?.id) return sender.tab.id;
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    return tab?.id || null;
  };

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