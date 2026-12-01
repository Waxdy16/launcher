const { ipcMain, dialog, nativeImage } = require('electron');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const API = 'https://api.minecraftservices.com';

module.exports = function registerSkins({
  userData,
  getAccount,
  getWindow
}) {
  const directory = path.join(userData, 'skins');
  const database = path.join(directory, 'skins.json');

  fs.mkdirSync(directory, { recursive: true });

  function readSkins() {
    try {
      return JSON.parse(fs.readFileSync(database, 'utf8'));
    } catch {
      return [];
    }
  }

  function saveSkins(skins) {
    fs.writeFileSync(
      database,
      JSON.stringify(skins, null, 2)
    );
  }

  function findSkin(id) {
    const skin = readSkins().find(s => s.id === id);

    if (!skin) {
      throw new Error('Skin not found');
    }

    return skin;
  }

  function skinPath(skin) {
    return path.join(directory, skin.id + '.png');
  }

  function imageData(file) {
    return 'data:image/png;base64,' +
      fs.readFileSync(file).toString('base64');
  }

  function publicSkin(skin) {
    return {
      ...skin,
      texture: imageData(skinPath(skin))
    };
  }

  function validateImage(buffer) {
    if (buffer.length > 1024 * 1024) {
      throw new Error('Skin file is too large');
    }

    const signature = Buffer.from([
      137, 80, 78, 71, 13, 10, 26, 10
    ]);

    if (!buffer.subarray(0, 8).equals(signature)) {
      throw new Error('Skin must be a PNG image');
    }

    const image = nativeImage.createFromBuffer(buffer);

    if (image.isEmpty()) {
      throw new Error('Invalid PNG image');
    }

    const { width, height } = image.getSize();

    if (width !== 64 || ![32, 64].includes(height)) {
      throw new Error(
        'Skin must be 64x64 or 64x32 pixels'
      );
    }
  }

  function decodeTexture(texture) {
    if (
      typeof texture !== 'string' ||
      !texture.startsWith('data:image/png;base64,') ||
      texture.length > 1500000
    ) {
      throw new Error('Invalid skin texture');
    }

    const buffer = Buffer.from(
      texture.split(',')[1],
      'base64'
    );

    validateImage(buffer);

    return buffer;
  }

  function variant(value) {
    return String(value).toLowerCase() === 'slim'
      ? 'slim'
      : 'classic';
  }

  function getToken() {
    const account = getAccount();

    if (!account?.mc) {
      throw new Error('Not logged in');
    }

    const authorization = account.mc.mclc();
    const token = authorization.access_token;

    if (!token) {
      throw new Error('Minecraft access token unavailable');
    }

    return token;
  }

  async function request(endpoint, options = {}) {
    const response = await fetch(API + endpoint, {
      ...options,
      headers: {
        ...options.headers,
        Authorization: 'Bearer ' + getToken()
      },
      signal: AbortSignal.timeout(20000)
    });

    const body = await response.text();

    if (!response.ok) {
      if (response.status === 401) {
        throw new Error(
          'Session expired. Please sign in again.'
        );
      }

      throw new Error(
        'Minecraft API error: ' + response.status
      );
    }

    if (!body) return null;

    try {
      return JSON.parse(body);
    } catch {
      return null;
    }
  }

  async function getProfile() {
  const profile = await request('/minecraft/profile');

  function fixTexture(item) {
    return {
      ...item,
      url: item.url?.replace(
        /^http:\/\/textures\.minecraft\.net\//,
        'https://textures.minecraft.net/'
      )
    };
  }

  return {
    id: profile.id,
    name: profile.name,
    skins: (profile.skins || []).map(fixTexture),
    capes: (profile.capes || []).map(fixTexture)
  };
}

  function handle(channel, callback) {
    ipcMain.handle(channel, async (event, ...args) => {
      try {
        const result = await callback(...args);

        return {
          ok: true,
          ...result
        };
      } catch (error) {
        return {
          ok: false,
          error: error.message || String(error)
        };
      }
    });
  }

  // ========================================
  // MINECRAFT PROFILE
  // ========================================

  handle('skins:profile', async () => {
    const profile = await getProfile();

    return {
      profile,
      skin: profile.skins.find(
        s => s.state === 'ACTIVE'
      ) || null,
      cape: profile.capes.find(
        c => c.state === 'ACTIVE'
      ) || null
    };
  });

  // ========================================
  // SAVED SKINS
  // ========================================

  handle('skins:list', async () => {
    const skins = readSkins()
      .filter(s => fs.existsSync(skinPath(s)))
      .map(publicSkin);

    return { skins };
  });

  // ========================================
  // SELECT PNG FILE
  // ========================================

  handle('skins:pick', async () => {
    const result = await dialog.showOpenDialog(
      getWindow(),
      {
        title: 'Select Minecraft skin',
        properties: ['openFile'],
        filters: [
          {
            name: 'Minecraft skin',
            extensions: ['png']
          }
        ]
      }
    );

    if (result.canceled || !result.filePaths.length) {
      return { cancelled: true };
    }

    const file = result.filePaths[0];
    const buffer = fs.readFileSync(file);

    validateImage(buffer);

    return {
      name: path.basename(file, '.png'),
      texture: 'data:image/png;base64,' +
        buffer.toString('base64')
    };
  });

  // ========================================
  // ADD SKIN
  // ========================================

  handle('skins:add', async data => {
    const buffer = decodeTexture(data.texture);

    const skin = {
      id: crypto.randomUUID(),
      name: String(data.name || 'New skin')
        .trim()
        .slice(0, 80),
      variant: variant(data.variant),
      createdAt: Date.now()
    };

    fs.writeFileSync(skinPath(skin), buffer);

    const skins = readSkins();

    skins.push(skin);
    saveSkins(skins);

    return {
      skin: publicSkin(skin)
    };
  });

  // ========================================
  // EDIT SKIN
  // ========================================

  handle('skins:edit', async (id, data) => {
    const skins = readSkins();
    const skin = skins.find(s => s.id === id);

    if (!skin) {
      throw new Error('Skin not found');
    }

    if (typeof data.name === 'string') {
      skin.name = data.name.trim().slice(0, 80)
        || skin.name;
    }

    if (data.variant) {
      skin.variant = variant(data.variant);
    }

    if (data.texture) {
      const buffer = decodeTexture(data.texture);

      fs.writeFileSync(skinPath(skin), buffer);
    }

    saveSkins(skins);

    return {
      skin: publicSkin(skin)
    };
  });

  // ========================================
  // REMOVE SAVED SKIN
  // ========================================

  handle('skins:remove', async id => {
    const skin = findSkin(id);

    saveSkins(
      readSkins().filter(s => s.id !== id)
    );

    if (fs.existsSync(skinPath(skin))) {
      fs.unlinkSync(skinPath(skin));
    }

    return {};
  });

  // ========================================
  // APPLY SKIN TO MINECRAFT ACCOUNT
  // ========================================

  handle('skins:apply', async id => {
    const skin = findSkin(id);
    const buffer = fs.readFileSync(skinPath(skin));

    validateImage(buffer);

    const form = new FormData();

    form.append('variant', skin.variant);

    form.append(
      'file',
      new Blob([buffer], { type: 'image/png' }),
      'skin.png'
    );

    await request('/minecraft/profile/skins', {
      method: 'POST',
      body: form
    });

    return {
      profile: await getProfile()
    };
  });

  // ========================================
  // RESET SKIN
  // ========================================

  handle('skins:reset', async () => {
    await request(
      '/minecraft/profile/skins/active',
      {
        method: 'DELETE'
      }
    );

    return {
      profile: await getProfile()
    };
  });

  // ========================================
  // OWNED CAPES
  // ========================================

  handle('capes:list', async () => {
    const profile = await getProfile();

    return {
      capes: profile.capes
    };
  });

  // ========================================
  // APPLY CAPE
  // ========================================

  handle('capes:apply', async id => {
    const profile = await getProfile();

    const cape = profile.capes.find(
      c => c.id === id
    );

    if (!cape) {
      throw new Error('You do not own this cape');
    }

    await request(
      '/minecraft/profile/capes/active',
      {
        method: 'PUT',
        headers: {
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          capeId: cape.id
        })
      }
    );

    return {
      profile: await getProfile()
    };
  });

  // ========================================
  // HIDE CAPE
  // ========================================

  handle('capes:hide', async () => {
    await request(
      '/minecraft/profile/capes/active',
      {
        method: 'DELETE'
      }
    );

    return {
      profile: await getProfile()
    };
  });
};