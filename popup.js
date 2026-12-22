document.addEventListener('DOMContentLoaded', () => {
  const st = document.getElementById('status');
  const devChk = document.getElementById('chk-dev-mode');
  const videoBadgeChk = document.getElementById('chk-video-badge');
  const tapSel = document.getElementById('sel-aardvark-tap');

  if (chrome.storage?.local) {
    chrome.storage.local.get(['bmo_dev_mode', 'luno_video_badge', 'aardvark_tap_trigger'], (res) => {
      if (devChk) devChk.checked = Boolean(res?.bmo_dev_mode);
      if (videoBadgeChk) videoBadgeChk.checked = res?.luno_video_badge !== false;
      if (tapSel) tapSel.value = typeof res?.aardvark_tap_trigger === 'string' ? res.aardvark_tap_trigger : 'triple-shift';
    });
    if (devChk) {
      devChk.addEventListener('change', () => {
        chrome.storage.local.set({ bmo_dev_mode: devChk.checked }, () => {
          st.textContent = devChk.checked ? '✓ Playlist -> Localhost :8080' : '✓ Playlist -> GitHub Pages';
        });
      });
    }
    if (videoBadgeChk) {
      videoBadgeChk.addEventListener('change', () => {
        chrome.storage.local.set({ luno_video_badge: videoBadgeChk.checked }, () => {
          st.textContent = videoBadgeChk.checked ? '✓ Auto 🔁 pill ON' : '✓ Auto 🔁 pill hidden';
        });
      });
    }
    if (tapSel) {
      tapSel.addEventListener('change', () => {
        const val = tapSel.value;
        chrome.storage.local.set({ aardvark_tap_trigger: val }, () => {
          const names = { 'triple-shift': 'Triple-tap Shift', 'double-alt': 'Double-tap Alt/Opt', off: 'Off' };
          st.textContent = `✓ Aardvark tap: ${names[val] || val}`;
        });
      });
    }
  }

  const run = (action, okMsg, closeAfter = true) => {
    st.textContent = 'Working…';
    chrome.runtime.sendMessage({ action }, (res) => {
      if (chrome.runtime.lastError) {
        st.textContent = '❌ ' + chrome.runtime.lastError.message;
        return;
      }
      if (res?.ok) {
        st.textContent = okMsg(res);
        if (closeAfter) setTimeout(() => window.close(), 220);
      } else {
        st.textContent = '❌ ' + (res?.error || 'Failed');
      }
    });
  };

  document.getElementById('btn-aardvark').onclick = () => run('toggleAardvarkHere', (r) => r.active ? '🔍 Aardvark Active' : '🔍 Aardvark Closed');
  document.getElementById('btn-dictate').onclick = () => run('injectDictationHere', () => '✓ Dictation active');
  document.getElementById('btn-pin').onclick = () => run('startTargetPin', () => '🎯 Click any field on page');
  document.getElementById('btn-looper').onclick = () => run('injectLooperHere', (r) => r.active ? '🔁 Video Looper ON' : '🔁 Video Looper closed');
  document.getElementById('btn-playlist').onclick = () => run('openAardvarkPlaylist', () => '🎵 Opening Aardvark Playlist');
  document.getElementById('btn-scrape').onclick = () => run('scrapeActiveSite', (r) => {
    const n = r.data?.editables?.length ?? 0;
    return `✓ Copied blueprint (${n} fields)`;
  }, false);
});