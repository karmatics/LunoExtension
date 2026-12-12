document.addEventListener('DOMContentLoaded', () => {
  const st = document.getElementById('status');
  const devChk = document.getElementById('chk-dev-mode');

  if (devChk && chrome.storage?.local) {
    chrome.storage.local.get(['bmo_dev_mode'], (res) => {
      devChk.checked = Boolean(res?.bmo_dev_mode);
    });
    devChk.addEventListener('change', () => {
      chrome.storage.local.set({ bmo_dev_mode: devChk.checked }, () => {
        st.textContent = devChk.checked ? '✓ Playlist -> Localhost :8080' : '✓ Playlist -> GitHub Pages';
      });
    });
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

  document.getElementById('btn-dictate').onclick = () => run('injectDictationHere', () => '✓ Dictation active');
  document.getElementById('btn-pin').onclick = () => run('startTargetPin', () => '🎯 Click any field on page');
  document.getElementById('btn-playlist').onclick = () => run('openAardvarkPlaylist', () => '🎵 Opening Aardvark Playlist');
  document.getElementById('btn-scrape').onclick = () => run('scrapeActiveSite', (r) => {
    const n = r.data?.editables?.length ?? 0;
    return `✓ Copied blueprint (${n} fields)`;
  }, false);
});