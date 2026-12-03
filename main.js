const {
  app,
  BrowserWindow,
  Menu,
  ipcMain,
  shell,
  dialog,
  safeStorage
} = require('electron');

const path = require('path');
const fs = require('fs');
const os = require('os');
const crypto = require('crypto');
const { execFile } = require('child_process');
const { promisify } = require('util');
const { Auth } = require('msmc');
const { Client } = require('minecraft-launcher-core');

const exec = promisify(execFile);

const UA = 'honzi-launcher/1.0 (personal project)';
const API = 'https://api.modrinth.com/v2';
const MANIFEST =
  'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';

const LOADERS = [
  'vanilla',
  'fabric',
  'forge',
  'neoforge',
  'quilt'
];

const PAGE_SIZE = 20;

const TYPES = {
  mod: { dir: 'mods' },
  resourcepack: {
    dir: 'resourcepacks',
    loaders: ['minecraft']
  },
  shader: {
    dir: 'shaderpacks',
    loaders: ['iris', 'optifine', 'canvas', 'vanilla']
  }
};

// Keep the original application data directory when changing the display name.
const legacyData = path.join(app.getPath('appData'), 'launcher');
fs.mkdirSync(legacyData, { recursive: true });
app.setPath('userData', legacyData);
app.setPath('sessionData', legacyData);
if (process.platform === 'win32') app.setAppUserModelId('io.github.waxdy16.waxlauncher');
const userData = app.getPath('userData');
const gameRoot = path.join(userData, 'minecraft');
const dbPath = path.join(userData, 'instances.json');
const sessionFile = path.join(userData, 'session.json');
const accountFile = path.join(userData, 'accounts.enc');

const auth = new Auth('select_account');

let mainWindow = null;
let account = null;
let accounts = [];
let selected = null;
// One child process per instance; serialize preparation of shared libraries.
const games = new Map();
let preparingId = null;
function anyGames() { return games.size > 0 || preparingId !== null; }
function gameSnapshot() {
  return { preparingId, games: [...games.values()].map(g => ({id:g.id, state:g.state, percent:g.percent, type:g.type})) };
}
function publishGames(id, state) { send('game:state', { ...gameSnapshot(), id, state }); }
function gameProgress(id, data) {
  const g=games.get(id); if(!g || g.state !== 'downloading') return;
  g.percent = Math.max(0, Math.min(100, Number(data.percent)||0));
  g.type = String(data.type || '');
  send('game:progress', {id, percent:g.percent, type:g.type});
}
ipcMain.handle('game:status', () => gameSnapshot());
let deletingPack = false;
let contentBusy = 0;
let manifest = null;
let manifestTime = 0;

// ========================================
// HELPERS
// ========================================

function contentHandle(channel, handler) {
  ipcMain.handle(channel, async (...args) => {
    if (deletingPack) return {ok:false,error:'Modpack deletion in progress'};
    if (['content:install','content:update','content:toggle','content:remove'].includes(channel)) {
      const id = channel === 'content:install' ? args[2] : args[1];
      if (games.has(id)) return {ok:false,error:'instance-running'};
    }
    contentBusy++;
    try { return await handler(...args); } finally { contentBusy--; }
  });
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), {
    recursive: true
  });

  fs.writeFileSync(
    file,
    JSON.stringify(data, null, 2)
  );
}

function send(channel, data) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send(channel, data);
  }
}

function errorMessage(e) {
  return String(e?.message || e);
}

async function getJson(url) {
  const response = await fetch(url, {
    headers: {
      'User-Agent': UA
    }
  });

  if (!response.ok) {
    throw new Error('HTTP ' + response.status);
  }

  return response.json();
}

async function postJson(url, body) {
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'User-Agent': UA,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(body)
  });

  if (!response.ok) {
    throw new Error('HTTP ' + response.status);
  }

  return response.json();
}

async function downloadFile(url, destination, sha512) {
  const response = await fetch(url, {
    headers: {
      'User-Agent': UA
    }
  });

  if (!response.ok) {
    throw new Error('Download failed: ' + response.status);
  }

  const buffer = Buffer.from(
    await response.arrayBuffer()
  );

  if (sha512) {
    const hash = crypto
      .createHash('sha512')
      .update(buffer)
      .digest('hex');

    if (hash !== sha512) {
      throw new Error('File hash mismatch');
    }
  }

  fs.mkdirSync(path.dirname(destination), {
    recursive: true
  });

  fs.writeFileSync(destination, buffer);
}

// ========================================
// MINECRAFT VERSIONS
// ========================================

async function versions() {
  if (
    !manifest ||
    Date.now() - manifestTime > 300000
  ) {
    manifest = await getJson(MANIFEST);
    manifestTime = Date.now();
  }

  return manifest.versions.filter(version => {
    return (
      version.type === 'release' &&
      new Date(version.releaseTime) >=
        new Date('2014-09-02')
    );
  });
}

ipcMain.handle('packs:versions', async () => {
  const list = await versions();
  return list.map(version => version.id);
});

// ========================================
// MODPACKS / INSTANCES
// ========================================

let packs = readJson(dbPath, []);

if (!Array.isArray(packs)) {
  packs = [];
}

function persist() {
  writeJson(dbPath, packs);
}

function pack(id) {
  return packs.find(item => item.id === id);
}

function instanceDir(id) {
  return path.join(gameRoot, 'instances', id);
}

function mcVersion(id) {
  return pack(id).version;
}

function dirFor(id, type) {
  return path.join(
    instanceDir(id),
    TYPES[type].dir
  );
}

function valid(id, type) {
  return (
    !!pack(id) &&
    Object.hasOwn(TYPES, type) &&
    (
      type !== 'mod' ||
      pack(id).loader !== 'vanilla'
    )
  );
}

function modLoaders(id, type) {
  if (type === 'mod') {
    return [pack(id).loader];
  }

  return TYPES[type].loaders;
}

function validIcon(icon) {
  if (
    typeof icon === 'string' &&
    icon.length < 2800000 &&
    /^data:image\/(png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/.test(icon)
  ) {
    return icon;
  }

  return null;
}

ipcMain.handle('packs:list', () => {
  return packs
    .map(item => ({
      ...item,
      lastPlayed: item.lastPlayed || 0
    }))
    .sort((a, b) => {
      return Number(!!b.pinned) - Number(!!a.pinned) || b.lastPlayed - a.lastPlayed;
    });
});

ipcMain.handle('packs:pin', (event, id) => {
  const item = pack(id); if (!item) throw new Error('Unknown modpack');
  item.pinned = !item.pinned; persist(); send('packs:changed', {id}); return {ok:true};
});
ipcMain.handle('packs:duplicate', async (event, id, worlds, name) => {
  const item = pack(id);
  if (!item || anyGames() || deletingPack || contentBusy) return {ok:false,error:'Close Minecraft and wait for downloads.'};
  const copy = {...item, id:crypto.randomUUID(), name:String(name || item.name + ' (copy)').trim().slice(0,80), seconds:0,lastPlayed:0,pinned:false};
  const src = instanceDir(id), dest = instanceDir(copy.id);
  deletingPack = true;
  try {
    await fs.promises.mkdir(dest,{recursive:true});
    const allowed = ['mods','resourcepacks','shaderpacks','config','defaultconfigs','options.txt','launcher-settings.json'];
    if (worlds === true) allowed.push('saves');
    for (const entry of allowed) {
      const from = path.join(src,entry);
      if (fs.existsSync(from)) await fs.promises.cp(from,path.join(dest,entry),{recursive:true,filter:async f => !(await fs.promises.lstat(f)).isSymbolicLink()});
    }
    packs.push(copy); try {persist();} catch(e) {packs.pop();throw e;}
    send('packs:changed',{id:copy.id}); return {ok:true,pack:copy};
  } catch(e) {await fs.promises.rm(dest,{recursive:true,force:true}).catch(()=>{});return {ok:false,error:errorMessage(e)};}
  finally {deletingPack=false;}
});
ipcMain.handle('game:stop', (event,id) => {
  const g = games.get(id);
  if (!g || g.state !== 'running' || !g.process || typeof g.process.kill !== 'function') return {ok:false,error:'Game process is not ready'};
  g.stopRequested = true;
  g.state = 'stopping';
  publishGames(id, 'stopping');
  try { if (!g.process.kill()) throw new Error('Unable to stop Minecraft'); return {ok:true}; }
  catch(e) { if (games.get(id) === g) {g.stopRequested=false; g.state='running'; publishGames(id,'running');} return {ok:false,error:errorMessage(e)}; }
});
// Only the approved respondent link may be opened from the renderer.
ipcMain.handle('community:open', async (event,key) => {
  if (key !== 'feedback') return {ok:false};
  await shell.openExternal('https://forms.gle/4R9V8pJQcWLi2FsV9');
  return {ok:true};
});
ipcMain.handle('packs:icon', async () => {
  const result = await dialog.showOpenDialog(
    mainWindow,
    {
      properties: ['openFile'],
      filters: [
        {
          name: 'Images',
          extensions: [
            'png',
            'jpg',
            'jpeg',
            'webp'
          ]
        }
      ]
    }
  );

  if (result.canceled) {
    return null;
  }

  const file = result.filePaths[0];

  if (fs.statSync(file).size > 2 * 1024 * 1024) {
    throw new Error('Image max 2 MB');
  }

  const extension = path
    .extname(file)
    .toLowerCase();

  const mime =
    extension === '.png'
      ? 'png'
      : extension === '.webp'
        ? 'webp'
        : 'jpeg';

  return (
    'data:image/' +
    mime +
    ';base64,' +
    fs.readFileSync(file).toString('base64')
  );
});

ipcMain.handle('packs:create', async (event, data) => {
  if (!data || !LOADERS.includes(data.loader)) {
    throw new Error('Invalid loader');
  }

  const availableVersions = await versions();

  if (
    !availableVersions.some(
      version => version.id === data.version
    )
  ) {
    throw new Error('Invalid Minecraft version');
  }

  if (data.loader === 'neoforge') neoForge.info(data.version);

  const name = String(data.name || '')
    .trim()
    .slice(0, 80);

  if (!name) {
    throw new Error('Missing modpack name');
  }

  const newPack = {
    id: crypto.randomUUID(),
    name,
    version: data.version,
    loader: data.loader,
    icon: validIcon(data.icon),
    seconds: 0
  };

  fs.mkdirSync(instanceDir(newPack.id), {
    recursive: true
  });

  packs.push(newPack);
  persist();

  return newPack;
});

ipcMain.handle('packs:edit', (event, id, data) => {
  const current = pack(id);

  if (!current) {
    throw new Error('Unknown modpack');
  }

  if (!data) {
    throw new Error('Missing modpack data');
  }

  current.name =
    String(data.name || '').trim().slice(0, 80) ||
    current.name;

  if (Object.hasOwn(data, 'icon')) {
    current.icon = validIcon(data.icon);
  }

  persist();

  return current;
});

ipcMain.handle('packs:delete', async (event, id) => {
  const current = pack(id);
  if (!current || !/^(?:[a-f0-9-]{36}|1\.21\.11)$/i.test(id)) return {ok:false,error:'Unknown modpack'};
  if (anyGames() || deletingPack || contentBusy) return {ok:false,error:'Wait for Minecraft and downloads to finish.'};
  deletingPack = true;
  try {
    const directory = instanceDir(id);
    if (fs.existsSync(directory)) await shell.trashItem(directory);
    packs = packs.filter(item => item.id !== id);
    persist();
    send('packs:changed', packs);
    return {ok:true};
  } catch(e) { return {ok:false,error:errorMessage(e)}; }
  finally { deletingPack = false; }
});

// ========================================
// MICROSOFT ACCOUNTS
// ========================================

function loadAccounts() {
  try {
    const encrypted = fs.readFileSync(accountFile);

    const data = JSON.parse(
      safeStorage.decryptString(encrypted)
    );

    accounts = Array.isArray(data.accounts)
      ? data.accounts
      : [];

    selected = data.selected || null;
  } catch {
    accounts = [];
    selected = null;
  }
}

function storeAccounts() {
  if (!safeStorage.isEncryptionAvailable()) {
    return;
  }

  const encrypted = safeStorage.encryptString(
    JSON.stringify({
      accounts,
      selected
    })
  );

  fs.mkdirSync(userData, {
    recursive: true
  });

  fs.writeFileSync(accountFile, encrypted);
}

function accountResult() {
  return {
    ok: true,

    profile: account
      ? {
          name: account.mc.profile.name,
          id: account.mc.profile.id
        }
      : null,

    accounts: accounts.map(({ id, name }) => ({
      id,
      name
    }))
  };
}

async function finish(xbox) {
  const mc = await xbox.getMinecraft();

  account = {
    xbox,
    mc
  };

  selected = mc.profile.id;

  accounts = accounts.filter(
    item => item.id !== selected
  );

  accounts.push({
    id: selected,
    name: mc.profile.name,
    refresh: xbox.save()
  });

  storeAccounts();

  return accountResult();
}

async function authAction(callback) {
  try {
    return await callback();
  } catch (e) {
    const message = errorMessage(e);

    return {
      ok: false,
      cancelled: message.includes('closed'),
      error: message
    };
  }
}

ipcMain.handle('auth:login', () => {
  return authAction(async () => {
    const xbox = await auth.launch('electron');
    return finish(xbox);
  });
});

ipcMain.handle('auth:restore', () => {
  return authAction(async () => {
    loadAccounts();

    const saved = accounts.find(
      item => item.id === selected
    );

    if (saved) {
      const xbox = await auth.refresh(saved.refresh);
      return finish(xbox);
    }

    // Migration from the original launcher
    const old = readJson(sessionFile, null);

    if (old?.refresh) {
      const xbox = await auth.refresh(old.refresh);
      const result = await finish(xbox);

      if (
        safeStorage.isEncryptionAvailable() &&
        fs.existsSync(accountFile)
      ) {
        fs.unlinkSync(sessionFile);
      }

      return result;
    }

    return accountResult();
  });
});

ipcMain.handle('auth:switch', (event, id) => {
  return authAction(async () => {
    const saved = accounts.find(
      item => item.id === id
    );

    if (!saved) {
      throw new Error('Unknown account');
    }

    const xbox = await auth.refresh(saved.refresh);

    return finish(xbox);
  });
});

ipcMain.handle('auth:logout', () => {
  accounts = accounts.filter(
    item => item.id !== selected
  );

  account = null;
  selected = null;

  storeAccounts();

  return accountResult();
});

// ========================================
// INSTANCE SETTINGS
// ========================================

const defaults = {
  ram: 4,
  fps: null,
  javaPath: null
};

function settingsPath(id) {
  return path.join(
    instanceDir(id),
    'launcher-settings.json'
  );
}

function readSettings(id) {
  return {
    ...defaults,
    ...readJson(settingsPath(id), {})
  };
}

function applyFps(id, fps) {
  if (fps == null) {
    return;
  }

  const file = path.join(
    instanceDir(id),
    'options.txt'
  );

  let lines = [];

  try {
    lines = fs
      .readFileSync(file, 'utf8')
      .split(/\r?\n/);
  } catch {}

  let found = false;

  lines = lines.map(line => {
    if (line.startsWith('maxFps:')) {
      found = true;
      return 'maxFps:' + fps;
    }

    return line;
  });

  if (!found) {
    lines.unshift('maxFps:' + fps);
  }

  fs.mkdirSync(instanceDir(id), {
    recursive: true
  });

  fs.writeFileSync(file, lines.join('\n'));
}

ipcMain.handle('settings:get', async (event, id) => {
  if (!pack(id)) {
    return null;
  }

  return {
    settings: readSettings(id),
    totalGb: Math.floor(
      os.totalmem() / 1073741824
    ),
    dir: instanceDir(id)
  };
});

ipcMain.handle('settings:set', async (event, id, data) => {
  if (!pack(id) || !data) {
    return { ok: false };
  }

  const totalGb = Math.floor(
    os.totalmem() / 1073741824
  );

  const maxRam = Math.max(
    1,
    Math.min(64, totalGb - 2)
  );

  const ram = Math.max(
    1,
    Math.min(
      maxRam,
      parseInt(data.ram, 10) || 4
    )
  );

  let fps = parseInt(data.fps, 10);

  fps = Number.isFinite(fps)
    ? Math.max(10, Math.min(260, fps))
    : null;

  try {
    writeJson(settingsPath(id), {
      ...readSettings(id),
      ram,
      fps
    });

    return { ok: true };
  } catch (e) {
    return {
      ok: false,
      error: errorMessage(e)
    };
  }
});

ipcMain.handle('folder:open', async (event, id) => {
  if (!pack(id)) {
    return { ok: false };
  }

  fs.mkdirSync(instanceDir(id), {
    recursive: true
  });

  const error = await shell.openPath(
    instanceDir(id)
  );

  return {
    ok: !error,
    error
  };
});

// ========================================
// JAVA
// ========================================

async function requiredJava(mc) {
  const available = await versions();

  const entry = available.find(
    version => version.id === mc
  );

  if (!entry) {
    throw new Error('Unknown Minecraft version');
  }

  const metadata = await getJson(entry.url);

  return metadata.javaVersion?.majorVersion || 8;
}

async function javaMajor(executable) {
  try {
    const result = await exec(
      executable,
      ['-version'],
      {
        timeout: 10000,
        windowsHide: true
      }
    );

    const output =
      result.stdout + '\n' + result.stderr;

    const match = output.match(
      /version\s+"(?:1\.)?(\d+)/
    );

    return match ? Number(match[1]) : null;
  } catch {
    return null;
  }
}

// Shared, checksum-verified Windows Java runtime.
async function installJava(major, id) {
  if (process.platform !== 'win32' || !['x64', 'arm64'].includes(process.arch)) {
    throw new Error('Automatic Java installation is unavailable on this platform');
  }
  const arch = process.arch === 'arm64' ? 'aarch64' : 'x64';
  const root = path.join(userData, 'java', String(major));
  const target = path.join(root, 'bin', 'java.exe');
  if (await javaMajor(target) === major) return target;
  const url = `https://api.adoptium.net/v3/assets/latest/${major}/hotspot?architecture=${arch}&image_type=jre&os=windows&vendor=eclipse`;
  gameProgress(id, {percent: 0, type: `Java ${major}`});
  const assets = await getJson(url);
  const pkg = assets[0]?.binary?.package;
  if (!pkg || !/^[a-f0-9]{64}$/i.test(pkg.checksum || '') || !pkg.link?.startsWith('https://github.com/adoptium/')) {
    throw new Error('No verified Java runtime found');
  }
  fs.mkdirSync(path.dirname(root), {recursive: true});
  const temp = fs.mkdtempSync(path.join(path.dirname(root), 'download-'));
  try {
    const archive = path.join(temp, 'java.zip');
    const extracted = path.join(temp, 'extracted');
    const response = await fetch(pkg.link, {signal: AbortSignal.timeout(600000)});
    if (!response.ok || !response.body) throw new Error('Java download failed');
    const hash = crypto.createHash('sha256');
    const file = await fs.promises.open(archive, 'wx');
    let received = 0;
    try {
      for await (const chunk of response.body) {
        hash.update(chunk);
        await file.writeFile(chunk);
        received += chunk.length;
        if (pkg.size) gameProgress(id, {percent: Math.min(95, Math.floor(received / pkg.size * 95)), type: `Java ${major}`});
      }
    } finally { await file.close(); }
    if (hash.digest('hex') !== pkg.checksum.toLowerCase()) throw new Error('Java checksum mismatch');
    const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    await exec(ps, ['-NoProfile', '-NonInteractive', '-Command', 'Expand-Archive -LiteralPath $env:LAUNCHER_JAVA_ZIP -DestinationPath $env:LAUNCHER_JAVA_DEST -ErrorAction Stop'], {windowsHide: true, timeout: 180000, env: {...process.env, LAUNCHER_JAVA_ZIP: archive, LAUNCHER_JAVA_DEST: extracted}});
    const dirs = fs.readdirSync(extracted, {withFileTypes: true}).filter(d => d.isDirectory());
    const source = dirs.map(d => path.join(extracted, d.name)).find(d => fs.existsSync(path.join(d, 'bin', 'java.exe')));
    if (!source || await javaMajor(path.join(source, 'bin', 'java.exe')) !== major) throw new Error('Invalid Java runtime');
    if (fs.existsSync(root)) fs.renameSync(root, root + '-old-' + crypto.randomUUID());
    fs.renameSync(source, root);
    gameProgress(id, {percent: 100, type: `Java ${major}`});
    return target;
  } finally { fs.rmSync(temp, {recursive: true, force: true}); }
}

async function resolveJava(id, mc) {
  const major = await requiredJava(mc);
  const settings = readSettings(id);

  const executable =
    process.platform === 'win32'
      ? 'java.exe'
      : 'java';

  const candidates = [
    settings.javaPath,

    process.env.JAVA_HOME
      ? path.join(
          process.env.JAVA_HOME,
          'bin',
          executable
        )
      : null,

    path.join(userData, 'java', String(major), 'bin', executable),
    executable
  ].filter(Boolean);

  for (const candidate of candidates) {
    if (await javaMajor(candidate) === major) {
      return candidate;
    }
  }

  try {
    return await installJava(major, id);
  } catch (error) {
    console.error('Automatic Java installation failed:', error);
  }

  const result = await dialog.showOpenDialog(
    mainWindow,
    {
      title: 'Select Java ' + major,
      properties: ['openFile'],

      filters:
        process.platform === 'win32'
          ? [
              {
                name: 'Java executable',
                extensions: ['exe']
              }
            ]
          : [
              {
                name: 'All files',
                extensions: ['*']
              }
            ]
    }
  );

  if (result.canceled) {
    throw new Error(
      'Java ' + major + ' is required'
    );
  }

  const selectedJava = result.filePaths[0];

  if (await javaMajor(selectedJava) !== major) {
    throw new Error(
      'Incorrect Java version. Required: Java ' +
        major
    );
  }

  writeJson(settingsPath(id), {
    ...settings,
    javaPath: selectedJava
  });

  return selectedJava;
}

// ========================================
// FABRIC
// ========================================

function findCachedFabric(mc) {
  try {
    const directory = path.join(
      gameRoot,
      'versions'
    );

    return (
      fs
        .readdirSync(directory)
        .filter(name => {
          return (
            name.startsWith('fabric-loader-') &&
            name.endsWith('-' + mc)
          );
        })
        .pop() || null
    );
  } catch {
    return null;
  }
}

async function prepareFabric(mc, pinned) {
  try {
    const base =
      'https://meta.fabricmc.net/v2/versions/loader/' +
      encodeURIComponent(mc);

    const available = await getJson(base);

    const entry =
      pinned ? available.find(item => item.loader?.version === pinned) : (available.find(item => item.loader?.stable) || available[0]);

    if (!entry) {
      throw new Error(
        'Fabric is unavailable for ' + mc
      );
    }

    const profile = await getJson(
      base +
        '/' +
        entry.loader.version +
        '/profile/json'
    );

    const directory = path.join(
      gameRoot,
      'versions',
      profile.id
    );

    writeJson(
      path.join(directory, profile.id + '.json'),
      profile
    );

    return profile.id;
  } catch (e) {
    if (pinned) throw e;
    const cached = findCachedFabric(mc);

    if (cached) {
      return cached;
    }

    throw e;
  }
}

// ========================================
// QUILT
// ========================================

async function prepareQuilt(mc, pinned) {
  const base =
    'https://meta.quiltmc.org/v3/versions/loader/' +
    encodeURIComponent(mc);

  const available = await getJson(base);

  if (!available.length) {
    throw new Error(
      'Quilt is unavailable for ' + mc
    );
  }

  const entry =
    pinned ? available.find(item => item.loader?.version === pinned) : (available.find(item => item.loader?.stable) || available[0]);
  if (!entry) throw Error("Required Quilt loader version unavailable");

  const profile = await getJson(
    base +
      '/' +
      entry.loader.version +
      '/profile/json'
  );

  const directory = path.join(
    gameRoot,
    'versions',
    profile.id
  );

  writeJson(
    path.join(directory, profile.id + '.json'),
    profile
  );

  return profile.id;
}

// ========================================
// FORGE
// ========================================

async function prepareForge(mc, pinned) {
  const promotions = await getJson(
    'https://files.minecraftforge.net/' +
    'net/minecraftforge/forge/promotions_slim.json'
  );

  const version =
    pinned || promotions.promos[mc + '-recommended'] ||
    promotions.promos[mc + '-latest'];

  if (!version) {
    throw new Error(
      'Forge is unavailable for ' + mc
    );
  }

  const coordinate = mc + '-' + version;

  const filename =
    'forge-' + coordinate + '-installer.jar';

  const destination = path.join(
    gameRoot,
    'installers',
    filename
  );

  if (!fs.existsSync(destination)) {
    await downloadFile(
      'https://maven.minecraftforge.net/' +
        'net/minecraftforge/forge/' +
        coordinate +
        '/' +
        filename,

      destination
    );
  }

  return destination;
}

// ========================================
// NEOFORGE
// ========================================

const neoForge = require('./neoforge.js');

// ========================================
// LAUNCH MINECRAFT
// ========================================

ipcMain.handle('game:play', async (event, id) => {
  if (!account) return {ok:false,error:'not-logged-in'};
  const current = pack(id);
  if (!current) return {ok:false,error:'unknown-modpack'};
  if (games.has(id)) return {ok:false,error:'already-running'};
  if (preparingId !== null || deletingPack || contentBusy) return {ok:false,error:'launch-busy'};
  const launchAccount = account;
  const g = { id, state:'downloading', percent:0, type:'', process:null, stopRequested:false };
  games.set(id,g);
  preparingId = id;
  publishGames(id,'downloading');
  let startedAt = null, playtimeTimer = null, finished = false;
  function savePlaytime() {
    if (startedAt === null) return;
    const elapsed = Math.floor((Date.now() - startedAt)/1000);
    if (elapsed <= 0) return;
    current.seconds = (Number(current.seconds)||0) + elapsed;
    startedAt += elapsed*1000;
    try { persist(); send('packs:changed',{id,seconds:current.seconds}); }
    catch (e) { console.error('Playtime save failed:',errorMessage(e)); }
  }
  function startPlaytime() {
    if (finished || startedAt !== null) return;
    startedAt = Date.now();
    current.lastPlayed = startedAt;
    try { persist(); send('packs:changed',{id,lastPlayed:startedAt}); }
    catch(e) { console.error('Playtime save failed:',errorMessage(e)); }
    g.state = 'running';
    publishGames(id,'running');
    playtimeTimer = setInterval(savePlaytime,10000);
  }
  function finishPlaytime(code, forcedFailure=false) {
    if (finished) return;
    finished = true;
    clearInterval(playtimeTimer);
    savePlaytime();
    if (games.get(id) === g) games.delete(id);
    publishGames(id, !forcedFailure && (code === 0 || g.stopRequested) ? 'closed' : 'crashed');
  }
  try {
    const mc = current.version, loader = current.loader;
    let custom = null, forge = null;
    if (loader === 'fabric') custom = await prepareFabric(mc,current.loaderVersion);
    if (loader === 'quilt') custom = await prepareQuilt(mc,current.loaderVersion);
    if (loader === 'forge') forge = await prepareForge(mc,current.loaderVersion);
    const javaPath = await resolveJava(id,mc);
    fs.mkdirSync(instanceDir(id),{recursive:true});
    if (loader !== 'vanilla') fs.mkdirSync(dirFor(id,'mod'),{recursive:true});
    const settings = readSettings(id);
    const waxArgs = [];
    if (loader === 'fabric' && mc === '1.21.11' && readJson(waxCoreSettingsFile,{}).enabled !== false) {
      try {
        const jars = await waxCoreJars(id, custom);
        waxArgs.push('-Dfabric.addMods='+jars.join(path.delimiter), '-Dwaxlauncher.nametag=true');
        console.log('[WaxCore] Enabled for '+id);
      } catch (e) {
        console.warn('[WaxCore] Launching without nametag:',errorMessage(e));
        send('waxcore:warning',{id,error:errorMessage(e)});
      }
    }
    applyFps(id,settings.fps);
    const launcher = new Client();
    const natives = path.join(gameRoot,'natives','instances',id);
    fs.mkdirSync(natives,{recursive:true});
    launcher.on('progress',p=>{if(p?.total)gameProgress(id,{percent:Math.round(p.task/p.total*100),type:p.type});});
    launcher.on('data',data=>console.log('[Minecraft '+id+']',String(data)));
    launcher.on('close',code=>finishPlaytime(code));
    const proc = loader === 'neoforge' ? await neoForge.launch({
      root:gameRoot, gameDir:instanceDir(id), mc, pinned:current.loaderVersion,
      java:javaPath, vanilla:await getJson((await versions()).find(v=>v.id===mc).url),
      authorization:launchAccount.mc.mclc(), ram:settings.ram,
      progress:(percent,type)=>gameProgress(id,{percent,type}),
      onData:data=>launcher.emit('data',data), onClose:code=>launcher.emit('close',code),
      onVersion:version=>{current.loaderVersion=version;persist();}
    }) : await launcher.launch({
      authorization:launchAccount.mc.mclc(), root:gameRoot,
      version:{number:mc,type:'release',...(custom?{custom}:{})}, javaPath,
      ...(forge?{forge}:{}), memory:{max:settings.ram+'G',min:Math.min(2,settings.ram)+'G'},
      ...(waxArgs.length?{customArgs:waxArgs}:{}),
      overrides:{gameDirectory:instanceDir(id),cwd:instanceDir(id),natives}
    });
    if (!proc) throw new Error('launch-failed');
    if (!finished) {
      g.process = proc;
      if (typeof proc.once === 'function') {
        proc.once('close',code=>finishPlaytime(code));
        proc.once('error',e=>{send('game:error',{id,error:errorMessage(e)}); if (!proc.pid) finishPlaytime(null,true);});
      }
      if (proc.exitCode != null || proc.signalCode != null) finishPlaytime(proc.exitCode);
      else startPlaytime();
    }
    return {ok:true};
  } catch(e) {
    finishPlaytime(null,true);
    const message = errorMessage(e);
    send('game:error',{id,error:message});
    return {ok:false,error:message};
  } finally {
    if (preparingId === id) preparingId = null;
    publishGames(id,'snapshot');
  }
});

// ========================================
// CONTENT HELPERS
// ========================================

const hashCache = new Map();

function hashFile(file) {
  const stats = fs.statSync(file);

  const key =
    file +
    '|' +
    stats.size +
    '|' +
    stats.mtimeMs;

  if (hashCache.has(key)) {
    return hashCache.get(key);
  }

  const hash = crypto
    .createHash('sha512')
    .update(fs.readFileSync(file))
    .digest('hex');

  hashCache.set(key, hash);

  return hash;
}

function readEntries(id, type) {
  const directory = dirFor(id, type);

  let names = [];

  try {
    names = fs.readdirSync(directory);
  } catch {
    return [];
  }

  const entries = [];

  for (const name of names) {
    const enabled = !name.endsWith('.disabled');

    const base = enabled
      ? name
      : name.slice(0, -9);

    if (!/\.(jar|zip)$/i.test(base)) {
      continue;
    }

    const fullPath = path.join(directory, name);

    try {
      if (!fs.statSync(fullPath).isFile()) {
        continue;
      }

      entries.push({
        file: name,
        enabled,
        base,
        hash: hashFile(fullPath)
      });
    } catch {}
  }

  return entries.sort((a, b) =>
    a.base.localeCompare(b.base)
  );
}

function isNewer(latest, current) {
  return (
    latest.id !== current.id &&
    new Date(latest.date_published) >
      new Date(current.date_published)
  );
}

function pickFile(version) {
  const file =
    version.files.find(item => item.primary) ||
    version.files[0];

  if (!file) {
    throw new Error('No downloadable file');
  }

  const url = new URL(file.url);

  if (
    url.protocol !== 'https:' ||
    url.hostname !== 'cdn.modrinth.com'
  ) {
    throw new Error('Unexpected download host');
  }

  return file;
}

// ========================================
// INSTALLED CONTENT
// ========================================

contentHandle('content:list', async (event, id, type) => {
  if (!valid(id, type)) {
    return {
      ok: false,
      items: []
    };
  }

  try {
    const entries = readEntries(id, type);

    if (!entries.length) {
      return {
        ok: true,
        items: []
      };
    }

    const hashes = entries.map(
      entry => entry.hash
    );

    let byHash = {};
    let latest = {};
    let projects = {};

    try {
      byHash = await postJson(
        API + '/version_files',
        {
          hashes,
          algorithm: 'sha512'
        }
      );

      const ids = [
        ...new Set(
          Object.values(byHash).map(
            version => version.project_id
          )
        )
      ];

      if (ids.length) {
        const list = await getJson(
          API +
            '/projects?ids=' +
            encodeURIComponent(
              JSON.stringify(ids)
            )
        );

        for (const project of list) {
          projects[project.id] = project;
        }
      }
    } catch {}

    try {
      latest = await postJson(
        API + '/version_files/update',
        {
          hashes,
          algorithm: 'sha512',
          loaders: modLoaders(id, type),
          game_versions: [mcVersion(id)]
        }
      );
    } catch {}

    const items = entries.map(entry => {
      const version = byHash[entry.hash];

      const project =
        version && projects[version.project_id];

      const update = latest[entry.hash];

      return {
        file: entry.file,
        enabled: entry.enabled,

        name: project
          ? project.title
          : entry.base.replace(/\.(jar|zip)$/i, ''),

        icon: project?.icon_url || null,

        projectId: version?.project_id || null,

        versionNumber:
          version?.version_number || null,

        update: !!(
          version &&
          update &&
          isNewer(update, version)
        )
      };
    });

    return {
      ok: true,
      items
    };
  } catch (e) {
    return {
      ok: false,
      items: [],
      error: errorMessage(e)
    };
  }
});

// ========================================
// MODRINTH SEARCH
// ========================================

contentHandle(
  'content:search',
  async (event, query, id, type, optimization, page) => {
    if (!valid(id, type)) {
      return {
        ok: false,
        error: 'bad-request'
      };
    }

    try {
      const facets = [
        ['project_type:' + type],
        ['versions:' + mcVersion(id)]
      ];

      if (type === 'mod') {
        facets.push([
          'categories:' + pack(id).loader
        ]);
      }

      if (type === 'mod' && optimization) {
        facets.push([
          'categories:optimization'
        ]);
      }

      const q = String(query || '').slice(0, 100);

      const p = Math.max(
        1,
        Math.min(
          2000,
          parseInt(page, 10) || 1
        )
      );

      const url =
        API +
        '/search?limit=' +
        PAGE_SIZE +
        '&offset=' +
        (p - 1) * PAGE_SIZE +
        '&index=' +
        (q ? 'relevance' : 'downloads') +
        '&query=' +
        encodeURIComponent(q) +
        '&facets=' +
        encodeURIComponent(
          JSON.stringify(facets)
        );

      const data = await getJson(url);

      return {
        ok: true,
        total: data.total_hits,
        pageSize: PAGE_SIZE,

        hits: data.hits.map(hit => ({
          id: hit.project_id,
          title: hit.title,
          description: hit.description,
          icon: hit.icon_url,
          downloads: hit.downloads,
          author: hit.author
        }))
      };
    } catch (e) {
      return {
        ok: false,
        error: errorMessage(e)
      };
    }
  }
);

// ========================================
// INSTALL CONTENT
// ========================================

async function mapInstalled(id, type) {
  const map = new Map();

  const entries = readEntries(id, type);

  if (!entries.length) {
    return map;
  }

  try {
    const byHash = await postJson(
      API + '/version_files',
      {
        hashes: entries.map(
          entry => entry.hash
        ),
        algorithm: 'sha512'
      }
    );

    for (const entry of entries) {
      const version = byHash[entry.hash];

      if (!version) {
        continue;
      }

      if (!map.has(version.project_id)) {
        map.set(version.project_id, []);
      }

      map
        .get(version.project_id)
        .push(entry.file);
    }
  } catch {}

  return map;
}

async function installProject(
  projectId,
  id,
  type,
  done,
  depth,
  existing
) {
  if (done.has(projectId) || depth > 10) {
    return [];
  }

  done.add(projectId);

  let url =
    API +
    '/project/' +
    encodeURIComponent(projectId) +
    '/version?game_versions=' +
    encodeURIComponent(
      JSON.stringify([mcVersion(id)])
    );

  if (type === 'mod') {
    url +=
      '&loaders=' +
      encodeURIComponent(
        JSON.stringify(modLoaders(id, type))
      );
  }

  const available = await getJson(url);

  if (!available.length) {
    throw new Error(
      'No compatible version for ' +
        mcVersion(id)
    );
  }

  const version = available[0];
  const file = pickFile(version);
  const name = path.basename(file.filename);
  const directory = dirFor(id, type);

  await downloadFile(
    file.url,
    path.join(directory, name),
    file.hashes?.sha512
  );

  for (const old of existing.get(projectId) || []) {
    if (old !== name) {
      try {
        fs.unlinkSync(
          path.join(directory, path.basename(old))
        );
      } catch {}
    }
  }

  existing.set(projectId, [name]);

  const installed = [name];

  if (type === 'mod') {
    for (const dependency of version.dependencies || []) {
      if (
        dependency.dependency_type === 'required' &&
        dependency.project_id &&
        !existing.has(dependency.project_id)
      ) {
        installed.push(
          ...await installProject(
            dependency.project_id,
            id,
            type,
            done,
            depth + 1,
            existing
          )
        );
      }
    }
  }

  return installed;
}

contentHandle(
  'content:install',
  async (event, projectId, id, type) => {
    if (!valid(id, type)) {
      return {
        ok: false,
        error: 'bad-request'
      };
    }

    try {
      const existing = await mapInstalled(id, type);

      const files = await installProject(
        String(projectId),
        id,
        type,
        new Set(),
        0,
        existing
      );

      return {
        ok: true,
        files
      };
    } catch (e) {
      return {
        ok: false,
        error: errorMessage(e)
      };
    }
  }
);

// ========================================
// UPDATE CONTENT
// ========================================

contentHandle(
  'content:update',
  async (event, id, type) => {
    if (!valid(id, type)) {
      return {
        ok: false,
        updated: 0
      };
    }

    try {
      const entries = readEntries(id, type);

      if (!entries.length) {
        return {
          ok: true,
          updated: 0
        };
      }

      const hashes = entries.map(
        entry => entry.hash
      );

      const byHash = await postJson(
        API + '/version_files',
        {
          hashes,
          algorithm: 'sha512'
        }
      );

      const latest = await postJson(
        API + '/version_files/update',
        {
          hashes,
          algorithm: 'sha512',
          loaders: modLoaders(id, type),
          game_versions: [mcVersion(id)]
        }
      );

      const directory = dirFor(id, type);

      let updated = 0;
      let failed = 0;

      for (const entry of entries) {
        const current = byHash[entry.hash];
        const newer = latest[entry.hash];

        if (
          !current ||
          !newer ||
          !isNewer(newer, current)
        ) {
          continue;
        }

        try {
          const file = pickFile(newer);

          const name =
            path.basename(file.filename) +
            (entry.enabled ? '' : '.disabled');

          await downloadFile(
            file.url,
            path.join(directory, name),
            file.hashes?.sha512
          );

          if (name !== entry.file) {
            fs.unlinkSync(
              path.join(directory, entry.file)
            );
          }

          updated++;
        } catch {
          failed++;
        }
      }

      return {
        ok: true,
        updated,
        failed
      };
    } catch (e) {
      return {
        ok: false,
        updated: 0,
        error: errorMessage(e)
      };
    }
  }
);

// ========================================
// ENABLE / DISABLE CONTENT
// ========================================

contentHandle(
  'content:toggle',
  async (event, id, type, file) => {
    if (!valid(id, type)) {
      return { ok: false };
    }

    try {
      const directory = dirFor(id, type);
      const name = path.basename(String(file));

      if (!/\.(jar|zip)(\.disabled)?$/i.test(name)) {
        throw new Error('Invalid file');
      }

      const next = name.endsWith('.disabled')
        ? name.slice(0, -9)
        : name + '.disabled';

      fs.renameSync(
        path.join(directory, name),
        path.join(directory, next)
      );

      return {
        ok: true,
        file: next
      };
    } catch (e) {
      return {
        ok: false,
        error: errorMessage(e)
      };
    }
  }
);

// ========================================
// REMOVE CONTENT
// ========================================

contentHandle(
  'content:remove',
  async (event, id, type, file) => {
    if (!valid(id, type)) {
      return { ok: false };
    }

    try {
      const name = path.basename(String(file));

      if (!/\.(jar|zip)(\.disabled)?$/i.test(name)) {
        throw new Error('Invalid file');
      }

      fs.unlinkSync(
        path.join(dirFor(id, type), name)
      );

      return { ok: true };
    } catch (e) {
      return {
        ok: false,
        error: errorMessage(e)
      };
    }
  }
);

// ========================================
// MODRINTH MODPACKS / MRPACK
// ========================================
const mrpack = require('./mrpack.js');
function packProgress(stage,done=0,total=0,file='') { send('modpacks:progress',{stage,done,total,file}); }
function idParam(id){if(typeof id!=='string'||!/^[a-zA-Z0-9_-]{1,80}$/.test(id))throw Error('Invalid Modrinth ID');return encodeURIComponent(id);}
async function packApi(endpoint){const r=await fetch(API+endpoint,{headers:{'User-Agent':UA},signal:AbortSignal.timeout(30000)});if(!r.ok)throw Error('Modrinth HTTP '+r.status);return r.json();}
function mrHandler(channel,fn,exclusive=false){ipcMain.handle(channel,async(event,...args)=>{if(exclusive&&(anyGames()||deletingPack||contentBusy))return {ok:false,error:'Close Minecraft and wait for downloads.'};if(exclusive)deletingPack=true;try{return {ok:true,...await fn(...args)};}catch(e){return {ok:false,error:errorMessage(e)};}finally{if(exclusive)deletingPack=false;}});}
mrHandler('modpacks:search',async(query,offset,sort,loader,mc)=>{const facets=[['project_type:modpack']];if(['fabric','forge','quilt','neoforge'].includes(loader))facets.push(['categories:'+loader]);if(typeof mc==='string'&&/^[\w.\-+]{1,40}$/.test(mc))facets.push(['versions:'+mc]);const p=new URLSearchParams({query:String(query||'').slice(0,200),facets:JSON.stringify(facets),limit:'20',offset:String(Math.max(0,Math.min(10000,Number(offset)||0))),index:['relevance','downloads','updated','newest','follows'].includes(sort)?sort:'relevance'});const r=await packApi('/search?'+p);return {hits:r.hits,total:r.total_hits};});
mrHandler('modpacks:versions',async(id)=>{const project=await packApi('/project/'+idParam(id));if(project.project_type!=='modpack')throw Error('Not a modpack');const list=await packApi('/project/'+idParam(id)+'/version');return {versions:list.filter(v=>v.files?.some(f=>/\.mrpack$/i.test(f.filename))).map(v=>({id:v.id,name:v.name,number:v.version_number,loaders:v.loaders,gameVersions:v.game_versions,type:v.version_type}))};});
async function importMrpack(buffer,source=null,icon=null){const id=crypto.randomUUID(),dest=instanceDir(id);let added=false;try{const meta=mrpack.parseManifest(mrpack.readZip(buffer));if(meta.loader==='neoforge')await neoForge.getLoaderVersion(meta.version,meta.loaderVersion);const available=await versions();if(!available.some(v=>v.id===meta.version))throw Error('Unsupported Minecraft release: '+meta.version);await fs.promises.mkdir(dest,{recursive:true});packProgress('installing');const data=await mrpack.unpack(buffer,dest,UA,(done,total,file)=>packProgress('installing',done,total,file));const item={id,name:String(data.manifest.name).trim().slice(0,80)||'Imported modpack',version:data.version,loader:data.loader,loaderVersion:data.loaderVersion,icon:validIcon(icon),seconds:0,lastPlayed:0,pinned:false,modrinth:source,mrpackVersion:String(data.manifest.versionId||'1.0.0').slice(0,80),mrpackFiles:data.refs};packs.push(item);added=true;persist();send('packs:changed',{id});return {pack:item};}catch(e){if(added)packs=packs.filter(p=>p.id!==id);await fs.promises.rm(dest,{recursive:true,force:true}).catch(()=>{});throw e;}}
mrHandler('modpacks:install',async(projectId,versionId)=>{packProgress('downloading');const project=await packApi('/project/'+idParam(projectId));const v=await packApi('/version/'+idParam(versionId));if(project.project_type!=='modpack'||v.project_id!==project.id)throw Error('Invalid modpack version');const f=v.files.find(f=>f.primary&&/\.mrpack$/i.test(f.filename))||v.files.find(f=>/\.mrpack$/i.test(f.filename));if(!f||!Number.isSafeInteger(f.size)||f.size<1||f.size>mrpack.MAX||!f.hashes?.sha512)throw Error('Invalid modpack download');const buffer=await mrpack.fetchFile(f.url,f.size,UA);if(buffer.length!==f.size||mrpack.digest(buffer,'sha512')!==f.hashes.sha512.toLowerCase())throw Error('Modpack hash mismatch');let icon=null;if(project.icon_url){try{const u=new URL(project.icon_url),ext=path.extname(u.pathname).toLowerCase(),mime={'.png':'png','.jpg':'jpeg','.jpeg':'jpeg','.webp':'webp'}[ext];if(mime){const b=await mrpack.fetchFile(u,2*1024*1024,UA);icon='data:image/'+mime+';base64,'+b.toString('base64');}}catch{}}return importMrpack(buffer,{projectId:project.id,versionId:v.id},icon);},true);
mrHandler('modpacks:import',async()=>{const r=await dialog.showOpenDialog(mainWindow,{properties:['openFile'],filters:[{name:'Modrinth modpack',extensions:['mrpack']}]});if(r.canceled||!r.filePaths.length)return {cancelled:true};const f=r.filePaths[0];const fd=fs.openSync(f,'r');try{const stat=fs.fstatSync(fd);if(!stat.isFile())throw Error('Invalid modpack file');if(stat.size>mrpack.ARCHIVE_MAX)throw Error('Modpack archive too large (max 2 GiB)');return await importMrpack({fd,length:stat.size});}finally{fs.closeSync(fd);}},true);
async function loaderForExport(item){if(item.loader==='vanilla')return null;if(item.loader==='neoforge')return neoForge.getLoaderVersion(item.version,item.loaderVersion);if(item.loaderVersion)return item.loaderVersion;const mc=encodeURIComponent(item.version);if(item.loader==='fabric'||item.loader==='quilt'){const base=item.loader==='fabric'?'https://meta.fabricmc.net/v2/versions/loader/':'https://meta.quiltmc.org/v3/versions/loader/';const a=await getJson(base+mc);const v=a.find(x=>x.loader?.stable)||a[0];if(v?.loader?.version)return v.loader.version;}if(item.loader==='forge'){const p=await getJson('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json');const v=p.promos[item.version+'-recommended']||p.promos[item.version+'-latest'];if(v)return v;}throw Error('Unknown loader version');}
mrHandler('modpacks:export',async(id,includeConfig)=>{const item=pack(id);if(!item)throw Error('Unknown modpack');const r=await dialog.showSaveDialog(mainWindow,{defaultPath:item.name.replace(/[<>:"/\\|?*\x00-\x1f]/g,'_')+'.mrpack',filters:[{name:'Modrinth modpack',extensions:['mrpack']}]});if(r.canceled||!r.filePath)return {cancelled:true};packProgress('exporting');const root=instanceDir(id),local=[],omitted=[];let total=0;async function walk(rel){const p=path.join(root,rel);let stat;try{stat=await fs.promises.lstat(p);}catch(e){if(e.code==='ENOENT')return;throw e;}if(stat.isSymbolicLink())return;if(stat.isDirectory()){for(const n of await fs.promises.readdir(p))await walk(rel+'/'+n);return;}if(!stat.isFile()||rel.endsWith('.disabled'))return;mrpack.gamePath(rel);if(stat.size>mrpack.SINGLE||(total+=stat.size)>mrpack.MAX)throw Error('Export too large');local.push({rel,data:await fs.promises.readFile(p)});}
 for(const folder of ['mods','resourcepacks','shaderpacks',...(includeConfig?['config','defaultconfigs','kubejs','scripts']:[])])await walk(folder);
 const content=local.filter(x=>/^(mods|resourcepacks|shaderpacks)\//.test(x.rel)&&/\.(jar|zip)$/i.test(x.rel));for(const x of content){x.sha512=mrpack.digest(x.data,'sha512');x.sha1=mrpack.digest(x.data,'sha1');}
 const found={};for(let i=0;i<content.length;i+=100){try{const hashes=content.slice(i,i+100).map(x=>x.sha512);Object.assign(found,await postJson(API+'/version_files',{hashes,algorithm:'sha512'}));}catch(e){throw Error('Could not look up Modrinth files: '+errorMessage(e));}}
 const files=[],overrides=[];for(const x of local){if(x.sha512){const f=found[x.sha512]?.files?.find(f=>f.hashes?.sha512===x.sha512);const old=(item.mrpackFiles||[]).find(f=>f.hashes?.sha512===x.sha512&&f.hashes?.sha1===x.sha1);let urls=f?[f.url]:old?.downloads;urls=(urls||[]).filter(u=>{try{mrpack.allowedURL(u);return true;}catch{return false;}});if(urls.length){files.push({path:x.rel,hashes:{sha1:x.sha1,sha512:x.sha512},downloads:urls,fileSize:x.data.length,env:{client:'required',server:'optional'}});continue;}omitted.push(x.rel);continue;}if(x.rel.startsWith('mods/')){omitted.push(x.rel);continue;}overrides.push(['overrides/'+x.rel,x.data]);}
 const dependencies={minecraft:item.version};const lv=await loaderForExport(item);if(lv)dependencies[mrpack.depKeys[item.loader]]=lv;const manifest={formatVersion:1,game:'minecraft',versionId:item.mrpackVersion||'1.0.0',name:item.name,files,dependencies};const buffer=mrpack.writeZip([['modrinth.index.json',Buffer.from(JSON.stringify(manifest,null,2))],...overrides]);const target=r.filePath.toLowerCase().endsWith('.mrpack')?r.filePath:r.filePath+'.mrpack';await fs.promises.writeFile(target,buffer);return {file:target,omitted,files:files.length};},true);

// ========================================
// MIGRATE ORIGINAL INSTANCE
// ========================================

function migrateOriginalInstance() {
  const oldId = '1.21.11';

  if (
    fs.existsSync(instanceDir(oldId)) &&
    !pack(oldId)
  ) {
    packs.push({
      id: oldId,
      name: 'Minecraft 1.21.11',
      version: '1.21.11',
      loader: 'fabric',
      seconds: 0,
      icon: null
    });

    persist();
  }
}

// ========================================
// ELECTRON WINDOW
// ========================================

function createWindow() {
  Menu.setApplicationMenu(null);

  mainWindow = new BrowserWindow({
    width: 1100,
    height: 700,

    minWidth: 900,
    minHeight: 600,

    title: 'WaxLauncher',
    icon: path.join(__dirname, 'assets', 'icon.ico'),
    backgroundColor: '#16181c',

    show: false,

    webPreferences: {
      preload: path.join(
        __dirname,
        'preload.js'
      ),

      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  });

  mainWindow.webContents.setWindowOpenHandler(
    () => ({ action: 'deny' })
  );

  mainWindow.webContents.on(
    'will-navigate',
    event => {
      event.preventDefault();
    }
  );

  mainWindow.loadFile(path.join(__dirname, 'index.html'));

  mainWindow.once('ready-to-show', () => {
    mainWindow.show();
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}


// WaxCore is a managed extra mod; never write into a player's mods directory.
function waxCoreJarPath(){return path.join(app.isPackaged?process.resourcesPath:__dirname,'assets','waxcore','waxcore-fabric-1.21.11-1.0.0.jar');}
function fabricModId(file){
 let fd;try{fd=fs.openSync(file,'r');const size=fs.fstatSync(fd).size;
 const get=mrpack.readZip({fd,length:size}).get('fabric.mod.json');if(!get)return null;
 return JSON.parse(get().toString('utf8')).id;
 }catch{return null;}finally{if(fd!==undefined)fs.closeSync(fd);}
}
async function waxCoreJars(id, custom){
 const jar=waxCoreJarPath();if(!fs.existsSync(jar))throw Error('WaxCore JAR missing');
 const match=/^fabric-loader-(\d+)\.(\d+)\.(\d+)-1\.21\.11$/.exec(custom||'');
 if(!match||Number(match[1])*1000000+Number(match[2])*1000+Number(match[3])<18004)throw Error('WaxCore requires Fabric Loader 0.18.4 or newer');
 const directory=dirFor(id,'mod');
 const active=fs.readdirSync(directory,{withFileTypes:true}).filter(e=>e.isFile()&&/\.jar$/i.test(e.name));
 const ids=new Set(active.map(e=>fabricModId(path.join(directory,e.name))));
 if(ids.has('waxcore'))throw Error('Remove the manually installed WaxCore JAR to use the built-in version');
 if(ids.has('fabric-api')||ids.has('fabric-resource-loader-v1'))return [jar];
 const cache=path.join(userData,'waxcore','fabric-api-0.141.1+1.21.11.jar');
 const hashPath=cache+'.sha512';
 if(fs.existsSync(cache)&&fs.existsSync(hashPath)){
   const hash=fs.readFileSync(hashPath,'utf8').trim();
   if(/^[a-f0-9]{128}$/.test(hash)&&hashFile(cache)===hash&&fabricModId(cache)==='fabric-api')return [jar,cache];
 }
 gameProgress(id,{percent:0,type:'WaxCore / Fabric API'});
 const res=await fetch(API+'/version/DdVHbeR1',{headers:{'User-Agent':UA},signal:AbortSignal.timeout(20000)});
 if(!res.ok)throw Error('Fabric API metadata HTTP '+res.status);
 const v=await res.json();
 if(v.project_id!=='P7dR8mSH'||v.version_number!=='0.141.1+1.21.11'||!v.game_versions?.includes('1.21.11')||!v.loaders?.includes('fabric'))throw Error('Unexpected Fabric API version');
 const f=pickFile(v);if(!/^[a-f0-9]{128}$/i.test(f.hashes?.sha512||'')||!Number.isSafeInteger(f.size)||f.size<=0||f.size>32*1024*1024)throw Error('Invalid Fabric API metadata');
 const b=await mrpack.fetchFile(f.url,f.size,UA);
 if(b.length!==f.size||mrpack.digest(b,'sha512')!==f.hashes.sha512.toLowerCase())throw Error('Fabric API hash mismatch');
 fs.mkdirSync(path.dirname(cache),{recursive:true});fs.writeFileSync(cache+'.tmp',b);fs.renameSync(cache+'.tmp',cache);fs.writeFileSync(hashPath,f.hashes.sha512.toLowerCase());
 if(fabricModId(cache)!=='fabric-api')throw Error('Invalid Fabric API JAR');
 return [jar,cache];
}

// WaxCore preferences and public release history.
const waxCoreSettingsFile=path.join(userData,'waxcore-settings.json');
let releaseCache=null, releaseCacheTime=0, releaseRequest=null;
function waxSender(event){return event.sender===mainWindow?.webContents;}
ipcMain.handle('waxcore:get',event=>waxSender(event)?{ok:true,enabled:readJson(waxCoreSettingsFile,{}).enabled!==false,available:fs.existsSync(waxCoreJarPath())}:{ok:false});
ipcMain.handle('waxcore:set',(event,enabled)=>{if(!waxSender(event)||typeof enabled!=='boolean')return {ok:false};try{writeJson(waxCoreSettingsFile,{enabled});return {ok:true,enabled,available:fs.existsSync(waxCoreJarPath())};}catch(e){return {ok:false,error:errorMessage(e)};}});
ipcMain.handle('news:list',async(event,force)=>{
 if(!waxSender(event))return {ok:false};
 if(releaseCache&&Date.now()-releaseCacheTime<(force?30000:300000))return {ok:true,releases:releaseCache};
 if(!releaseRequest)releaseRequest=(async()=>{try{
 const res=await fetch('https://api.github.com/repos/Waxdy16/launcher-releases/releases?per_page=20',{headers:{'User-Agent':UA,'Accept':'application/vnd.github+json'},signal:AbortSignal.timeout(12000)});
 if(!res.ok)throw Error('GitHub HTTP '+res.status);const data=await res.json();if(!Array.isArray(data))throw Error('Invalid release response');
 releaseCache=data.filter(x=>!x.draft&&!x.prerelease&&/^v?\d+\.\d+\.\d+$/.test(x.tag_name)).map(x=>({version:x.tag_name.replace(/^v/,''),title:String(x.name||x.tag_name).slice(0,180),body:String(x.body||'').slice(0,16000)})).sort((a,b)=>{const x=a.version.split('.').map(Number),y=b.version.split('.').map(Number);return y[0]-x[0]||y[1]-x[1]||y[2]-x[2];});releaseCacheTime=Date.now();return {ok:true,releases:releaseCache};
 }catch(e){console.warn('News:',errorMessage(e));return {ok:false,error:errorMessage(e)};}finally{releaseRequest=null;}})();
 return releaseRequest;
});

app.whenReady().then(() => {
  migrateOriginalInstance();

  require('./skins.js')({
    userData,
    getAccount: () => account,
    getWindow: () => mainWindow
  });

  createWindow();
  require('./updater.js')({ app, ipcMain, send, getWindow: () => mainWindow, busy: () => anyGames() || deletingPack || contentBusy > 0, lock: value => { deletingPack = value; } });

  app.on('activate', () => {
    if (!BrowserWindow.getAllWindows().length) {
      createWindow();
    }
  });
});