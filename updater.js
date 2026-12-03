'use strict';
module.exports = function registerUpdater({ app, ipcMain, send, getWindow, busy, lock }) {
  let state = { phase: app.isPackaged && process.platform === 'win32' ? 'idle' : 'dev', version: '', percent: 0, releaseNotes: '' };
  let updater = null, operation = false;
  function update(phase, patch = {}) {
    state = { ...state, phase, ...patch };
    send('update:state', { ...state });
  }
  function result(ok, extra = {}) { return { ok, state: { ...state }, ...extra }; }
  function failure(error) { if (state.phase === 'installing') lock(false); update('error', { error: String(error?.message || error).slice(0, 500) }); }
  function allowed(event) { return event.sender === getWindow()?.webContents; }
  function handle(name, fn) { ipcMain.handle('update:' + name, (event) => allowed(event) ? fn() : { ok: false }); }
  // GitHub may return Markdown, HTML, or an array of versioned notes.
  // Transfer bounded text only; the renderer never inserts remote HTML.
  function notes(value) {
    const plain = input => String(typeof input === 'string' ? input : '').slice(0, 40000)
      .replace(/<(?:script|style)\b[^>]*>[\s\S]*?<\/(?:script|style)\s*>/gi, '')
      .replace(/<li\b[^>]*>/gi, '• ')
      .replace(/<br\s*\/?\s*>|<\/(?:p|div|h[1-6]|li|ul|ol|pre|blockquote)\s*>/gi, '\n')
      .replace(/<[^>]*>/g, '')
      .replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g, (m, k) => ({amp:'&',lt:'<',gt:'>',quot:'"',apos:"'",nbsp:' ','#39':"'"})[k])
      .replace(/\r\n?/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
    const text = Array.isArray(value) ? value.slice(0, 20).map(item => [String(item?.version || '').slice(0,80), plain(item?.note)].filter(Boolean).join('\n')).join('\n\n') : plain(value);
    return text.slice(0, 16000);
  }
  if (state.phase !== 'dev') {
    try {
      updater = require('electron-updater').autoUpdater;
      updater.autoDownload = false;
      updater.autoInstallOnAppQuit = false;
      updater.allowPrerelease = false;
      updater.allowDowngrade = false;
      updater.disableWebInstaller = true;
      updater.on('checking-for-update', () => update('checking', { error: '', percent: 0 }));
      updater.on('update-available', info => update('available', { version: String(info.version), releaseNotes: notes(info.releaseNotes), error: '' }));
      updater.on('update-not-available', () => update('current', { version: '', releaseNotes: '', error: '' }));
      updater.on('download-progress', info => update('downloading', { percent: Math.min(100, Math.max(0, Number(info.percent) || 0)) }));
      updater.on('update-downloaded', info => update('ready', { version: String(info.version), releaseNotes: notes(info.releaseNotes) || state.releaseNotes, percent: 100 }));
      updater.on('error', failure);
    } catch (error) { failure(error); }
  }
  async function check() {
    if (!updater || operation || ['ready','installing'].includes(state.phase)) return result(false);
    operation = true;
    update('checking', { error: '' });
    try { await updater.checkForUpdates(); return result(state.phase !== 'error'); }
    catch (error) { failure(error); return result(false); }
    finally { operation = false; }
  }
  handle('status', () => ({ ...state }));
  handle('check', check);
  handle('download', async () => {
    if (!updater || operation || state.phase !== 'available') return result(false);
    operation = true;
    update('downloading', { percent: 0, error: '' });
    try { await updater.downloadUpdate(); return result(state.phase === 'ready'); }
    catch (error) { failure(error); return result(false); }
    finally { operation = false; }
  });
  handle('install', () => {
    if (!updater || operation || state.phase !== 'ready') return result(false);
    if (busy()) return result(false, { busy: true });
    lock(true);
    update('installing');
    setTimeout(() => {
      try { updater.quitAndInstall(false, true); }
      catch (error) { lock(false); failure(error); }
    }, 250);
    return result(true);
  });
  if (updater) setTimeout(check, 5000).unref();
};