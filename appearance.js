'use strict';

window.installAppearance = function ({
    bridge,
    getPacks,
    getCurrentPack,
    openPack,
    showPage,
    refreshPacks,
    iconHTML
}) {
    const dictionary = {"Skins & Capes": "Skiny a pláště", "Customize your Minecraft character": "Přizpůsob si postavu v Minecraftu", "Auto rotate": "Automatické otáčení", "Skins": "Skiny", "Capes": "Pláště", "Apply": "Použít", "Current skin": "Aktuální skin", "Reset": "Obnovit", "Reset your Minecraft skin?": "Obnovit výchozí skin?", "Edit": "Upravit", "Delete": "Smazat", "Delete this saved skin?": "Smazat uložený skin?", "Skin name:": "Název skinu:", "Skin added": "Skin přidán", "Skin applied successfully": "Skin byl změněn", "Cape applied successfully": "Plášť byl změněn", "No cape": "Bez pláště", "Minecraft cape": "Plášť Minecraftu", "Loading...": "Načítání…", "Add skin": "Přidat skin", "Something went wrong": "Něco se nepovedlo", "3D viewer library not loaded": "Knihovna 3D náhledu se nenačetla", "Minecraft API error: 429": "Minecraft dočasně omezuje požadavky. Zkus to později.", "Not logged in": "Nejsi přihlášen", "Session expired. Please sign in again.": "Přihlášení vypršelo. Přihlas se znovu."};
    const tr = s => localStorage.getItem("launcher-language") === "cs" ? (dictionary[s] || s) : s;
    const $ = id => document.getElementById(id);

    const style = document.createElement('style');

    style.textContent = `
    #sidebar-packs {
      display: flex;
      flex-direction: column;
      align-items: center;
      gap: 9px;
      width: 100%;
      min-height: 0;
      overflow-y: auto;
      overflow-x: hidden;
      padding: 5px 0;
    }

    .sidebar-divider {
      width: 34px;
      height: 1px;
      flex-shrink: 0;
      background: var(--border);
      margin: 4px 0;
    }

    .sidebar-pack {
      position: relative;
      width: 46px;
      height: 46px;
      min-height: 46px;
      padding: 0;
      border: 2px solid transparent;
      border-radius: 13px;
      background: var(--raised);
      color: var(--accent);
      display: grid;
      place-items: center;
      overflow: hidden;
      transition:
        transform .2s,
        border-color .2s,
        border-radius .2s;
      animation: enter .25s;
    }

    .sidebar-pin {position:absolute;right:1px;top:1px;width:17px;height:17px;border-radius:5px;background:var(--surface);color:var(--accent);display:grid;place-items:center;pointer-events:none;}
    .sidebar-pin svg {width:13px;height:13px;}
    .sidebar-pack:hover {
      transform: scale(1.08);
      border-radius: 10px;
      border-color: var(--muted);
    }

    .sidebar-pack.selected {
      border-color: var(--accent);
    }

    .sidebar-pack img {
      width: 100%;
      height: 100%;
      object-fit: cover;
    }

    .appearance-layout {
      display: grid;
      grid-template-columns: minmax(250px, 1fr) 1.3fr;
      gap: 20px;
    }

    .skin-preview-panel {
      position: relative;
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 18px;
      min-height: 460px;
      overflow: hidden;
    }

    #skin-canvas {
      display: block;
      width: 100%;
      height: 410px;
      cursor: grab;
      touch-action: none;
    }

    #skin-canvas:active {
      cursor: grabbing;
    }

    .preview-controls {
      display: flex;
      justify-content: center;
      gap: 8px;
      padding: 12px;
    }

    .appearance-panel {
      min-width: 0;
    }

    .appearance-tabs {
      display: flex;
      gap: 8px;
      margin-bottom: 16px;
    }

    .appearance-grid {
      display: grid;
      grid-template-columns:
        repeat(auto-fill, minmax(125px, 1fr));
      gap: 12px;
    }

    .appearance-card {
      background: var(--surface);
      border: 1px solid var(--border);
      border-radius: 15px;
      padding: 12px;
      text-align: center;
      min-width: 0;
      transition: transform .2s, border-color .2s;
      animation: enter .25s;
    }

    .appearance-card:hover {
      border-color: var(--accent);
      transform: translateY(-3px);
    }

    .appearance-card.selected {
      border-color: var(--accent);
      background: var(--accent-soft);
    }

    .appearance-card img {
      width: 85px;
      height: 100px;
      object-fit: contain;
      image-rendering: pixelated;
    }

    .appearance-card-name {
      font-size: 13px;
      font-weight: 600;
      overflow-wrap: anywhere;
      margin: 10px 0;
    }

    .appearance-card-actions {
      display: flex;
      flex-wrap: wrap;
      justify-content: center;
      gap: 5px;
    }

    .appearance-card-actions button {
      font-size: 11px;
      padding: 6px 9px;
    }

    #appearance-message {
      margin: 14px 0;
      color: var(--muted);
      font-size: 13px;
    }

    .skin-import {
      border: 2px dashed var(--border);
      background: transparent;
      border-radius: 15px;
      color: var(--muted);
      min-height: 180px;
      display: grid;
      place-items: center;
      transition: .2s;
    }

    .skin-import:hover {
      border-color: var(--accent);
      color: var(--accent);
      background: var(--accent-soft);
    }

    .skin-import span {
      font-size: 34px;
    }

    @media (max-width: 800px) {
      .appearance-layout {
        grid-template-columns: 1fr;
      }
    }
  `;

    style.textContent += `
    .appearance-card {position:relative;overflow:hidden;padding:10px;min-height:180px;}
    .appearance-art {min-height:145px;display:flex;flex-direction:column;justify-content:center;cursor:pointer;transition:filter .22s,opacity .22s;}
    .appearance-art img {width:100%;height:130px;object-fit:contain;image-rendering:pixelated;}
    .appearance-overlay {position:absolute;inset:0;display:grid;place-items:center;opacity:0;pointer-events:none;transition:opacity .22s;background:rgba(0,0,0,.18);}
    .appearance-card.chosen .appearance-art {filter:blur(5px);opacity:.55;}
    .appearance-card.chosen .appearance-overlay {opacity:1;pointer-events:auto;z-index:5;}
    .appearance-card.chosen .appearance-overlay button {pointer-events:auto;position:relative;z-index:6;cursor:pointer;}
    .appearance-card.chosen .appearance-card-actions {visibility:hidden;}
    dialog::backdrop {background:rgba(0,0,0,.6);backdrop-filter:blur(5px);}
    .appearance-check {position:absolute;right:8px;top:8px;background:white;color:#222;border-radius:50%;width:23px;height:23px;display:grid;place-items:center;z-index:2;}
    `;
    document.head.appendChild(style);

    // ========================================
    // SIDEBAR
    // ========================================

    const sidebar = document.querySelector('aside');

    const divider = document.createElement('div');
    divider.className = 'sidebar-divider';

    const packList = document.createElement('div');
    packList.id = 'sidebar-packs';

    const skinButton = document.createElement('button');

    skinButton.id = 'nav-appearance';
    skinButton.className = 'nav';
    skinButton.title = tr("Skins & Capes");

    skinButton.innerHTML = `
    <svg viewBox="0 0 24 24">
      <path d="M16 3l5 3-3 5-2-1v11H8V10l-2 1-3-5 5-3"/>
      <path d="M8 3a4 4 0 0 0 8 0"/>
    </svg>
  `;

    const createButton = $('nav-create');
    const spacer = sidebar.querySelector('.spacer');

    sidebar.insertBefore(divider, createButton);
    sidebar.insertBefore(packList, createButton);

    const bottomDivider = document.createElement('div');
    bottomDivider.className = 'sidebar-divider';

    sidebar.insertBefore(bottomDivider, createButton);

    sidebar.insertBefore(skinButton, $('nav-settings'));

    function renderSidebar() {
        const packs = [...getPacks()].sort(
            (a, b) => Number(!!b.pinned) - Number(!!a.pinned) || (b.lastPlayed || 0) - (a.lastPlayed || 0)
        );

        const selected = getCurrentPack();

        packList.replaceChildren();

        for (const pack of packs) {
            const button = document.createElement('button');

            button.className = 'sidebar-pack';
            button.title = pack.name + ' · ' + pack.version;

            if (selected === pack.id && $('page-instance').classList.contains('show')) {
                button.classList.add('selected');
            }

            button.innerHTML = iconHTML(pack.icon);
            if (pack.pinned) {
                const marker = document.createElement('span');
                marker.className = 'sidebar-pin';
                marker.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M16 3l5 5-4 2-3 5-5-5 5-3 2-4zM9 15l-6 6"/></svg>';
                button.appendChild(marker);
            }

            button.onclick = async () => {
                await openPack(pack.id);
                renderSidebar();
            };

            packList.appendChild(button);
        }
    }

    // ========================================
    // APPEARANCE PAGE
    // ========================================

    const page = document.createElement('section');

    page.id = 'page-appearance';
    page.className = 'page';

    page.innerHTML = `
    <div class="heading">
      <div>
        <h2>${tr("Skins & Capes")}</h2>
        <p class="sub">
          ${tr("Customize your Minecraft character")}
        </p>
      </div>
    </div>

    <div class="appearance-layout">
      <div class="skin-preview-panel">
        <canvas id="skin-canvas"></canvas>

        <div class="preview-controls">
          <button class="small" id="skin-rotate">
            Auto rotate
          </button>


        </div>
      </div>

      <div class="appearance-panel">
        <div class="appearance-tabs">
          <button class="tab on" id="appearance-skins">
            Skins
          </button>

          <button class="tab" id="appearance-capes">
            Capes
          </button>
        </div>

        <div id="appearance-message"></div>
        <div class="appearance-grid"
             id="appearance-grid"></div>
      </div>
    </div>
  `;

    document.querySelector('main').appendChild(page);

    let viewer = null;
    let profile = null;
    let savedSkins = [];
    let activeSavedId = null;
    let captureQueue = Promise.resolve();
    let activeTab = 'skins';
    let selectedSkin = null;


    let rateNotice = false;
    function message(text, error = false) {
        const element = $('appearance-message');
        rateNotice = error && /\b429\b/.test(text);
        if (rateNotice) {
            retryAfter = Date.now() + 60000;
            updateCooldown();
            return;
        }
        element.textContent = tr(text);
        element.style.color = error ? 'var(--danger)' : 'var(--muted)';
    }

    function check(result) {
        if (!result?.ok) {
            throw new Error(
                result?.error || tr("Something went wrong")
            );
        }

        return result;
    }

    // ========================================
    // 3D VIEWER
    // ========================================

    function initViewer() {
        if (viewer) return;

        if (!window.skinview3d) {
            throw new Error(tr("3D viewer library not loaded"));
        }

        const canvas = $('skin-canvas');

        viewer = new window.skinview3d.SkinViewer({
            canvas,
            width: canvas.clientWidth || 320,
            height: 410
        });

        viewer.fov = 45;
        viewer.zoom = 0.85;
        viewer.autoRotate = false;
        viewer.autoRotateSpeed = 0.5;

        viewer.controls.enableRotate = true;
        viewer.controls.enableZoom = true;
        viewer.controls.enablePan = false;

        const resize = new ResizeObserver(() => {
            if (canvas.clientWidth > 0) {
                viewer.width = canvas.clientWidth;
            }
        });

        resize.observe(canvas);

        const player = viewer.playerObject;

        let start = performance.now();

        function animate(now) {
            requestAnimationFrame(animate);

            if (!page.classList.contains('show')) {
                return;
            }



            const time = (now - start) / 1000;

            const skin = player.skin;

            const breathing = Math.sin(time * 2) * 0.035;

            const cycle = time % 22;

            let inspect = 0;

            if (cycle > 14 && cycle < 19) {
                inspect = Math.sin(
                    ((cycle - 14) / 5) * Math.PI
                );
            }

            skin.head.rotation.y =
                Math.sin(time * 0.55) * 0.13
                - inspect * 0.3;

            skin.head.rotation.x =
                Math.sin(time * 0.8) * 0.035
                + inspect * 0.2;

            skin.rightArm.rotation.x =
                breathing - inspect * 1.15;

            skin.rightArm.rotation.z =
                0.045 + inspect * 0.2;

            skin.leftArm.rotation.x =
                -breathing;

            skin.leftArm.rotation.z =
                -0.045;

            skin.rightLeg.rotation.x =
                breathing * 0.2;

            skin.leftLeg.rotation.x =
                -breathing * 0.2;

            if (player.cape) {
                player.cape.rotation.x =
                    0.12 + Math.sin(time * 2) * 0.04;
            }
        }

        requestAnimationFrame(animate);
    }

    async function previewSkin(texture, model) {
        initViewer();

        if (!texture) return;

        await viewer.loadSkin(texture, {
            model: String(model).toLowerCase() === 'slim'
                ? 'slim'
                : 'default'
        });
    }

    async function previewCape(texture) {
        initViewer();

        if (!texture) { await viewer.loadCape(null); return; }
        await viewer.loadCape(texture);
    }

    async function previewProfile() {
        if (!profile) return;
        document.dispatchEvent(new CustomEvent("wax-skin-profile",{detail:profile}));

        const skin = profile.skins?.find(
            item => item.state === 'ACTIVE'
        );

        const cape = profile.capes?.find(
            item => item.state === 'ACTIVE'
        );

        if (skin?.url) {
            await previewSkin(skin.url, skin.variant);
        }

        await previewCape(cape?.url || null);
    }

    $('skin-rotate').onclick = () => {
        if (!viewer) return;

        viewer.autoRotate = !viewer.autoRotate;

        $('skin-rotate').classList.toggle(
            'primary',
            viewer.autoRotate
        );
    };

    // ========================================
    // CARDS
    // ========================================

    let selection = null;
    let applying = false;
    let retryAfter = 0;
    function updateCooldown() {
        const seconds = Math.max(0, Math.ceil((retryAfter-Date.now())/1000));
        if (rateNotice) {
            const element = $('appearance-message');
            element.style.color = 'var(--muted)';
            element.textContent = seconds ? `${tr('Minecraft is temporarily limiting requests. Try again in')} ${seconds} s.` : tr('You can try again now.');
            if (!seconds) rateNotice = false;
        }
        document.querySelectorAll('.appearance-overlay button').forEach(button => {
            button.textContent = seconds ? `${tr('Apply')} (${seconds}s)` : tr('Apply');
            button.disabled = seconds > 0 || applying;
        });
    }
    setInterval(updateCooldown, 1000);
    const thumbnailCache = new Map();
    function thumbnail(texture, model, cape) {
        const key = JSON.stringify([texture, model, cape]);
        if (thumbnailCache.has(key)) return thumbnailCache.get(key);
        const job = new Promise((resolve,reject) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                try {
                    const c = document.createElement('canvas'); c.width=64; c.height=96;
                    const ctx=c.getContext('2d'); ctx.imageSmoothingEnabled=false;
                    const scale=img.width/64;
                    const draw=(x,y,w,h,dx,dy,dw,dh)=>ctx.drawImage(img,x*scale,y*scale,w*scale,h*scale,dx,dy,dw,dh);
                    if(cape) { draw(1,1,10,16,7,8,50,80); }
                    else {
                        const slim=String(model).toLowerCase()==='slim', arm=slim?3:4, modern=img.height===img.width;
                        draw(8,8,8,8,20,0,24,24); draw(40,8,8,8,20,0,24,24);
                        draw(20,20,8,12,20,24,24,36);
                        draw(44,20,arm,12,20-arm*3,24,arm*3,36);
                        draw(modern?36:44,modern?52:20,arm,12,44,24,arm*3,36);
                        draw(4,20,4,12,20,60,12,36); draw(modern?20:4,modern?52:20,4,12,32,60,12,36);
                        if(modern){draw(20,36,8,12,20,24,24,36);draw(44,36,arm,12,20-arm*3,24,arm*3,36);draw(52,52,arm,12,44,24,arm*3,36);draw(4,36,4,12,20,60,12,36);draw(4,52,4,12,32,60,12,36);}
                    }
                    resolve(c.toDataURL());
                } catch(e){reject(e);}
            }; img.onerror=()=>reject(new Error('Thumbnail unavailable')); img.src=texture;
        });
        thumbnailCache.set(key,job); if(thumbnailCache.size>100) thumbnailCache.delete(thumbnailCache.keys().next().value);
        return job;
    }
    function createCard(name, texture, active, key, model, cape, preview, apply) {
        const card=document.createElement('div'); card.className='appearance-card';
        const body=document.createElement('div'); body.className='appearance-art';
        const image=document.createElement('img'); image.alt=name;
        if(texture) { thumbnail(texture,model,cape).then(src=>image.src=src).catch(()=>{image.alt='Preview unavailable';}); body.append(image); }
        else { const empty=document.createElement('div'); empty.textContent='—'; body.append(empty); }
        const title=document.createElement('div'); title.className='appearance-card-name'; title.textContent=name; body.append(title);
        const actions=document.createElement('div'); actions.className='appearance-card-actions';
        const overlay=document.createElement('div'); overlay.className='appearance-overlay';
        if(active){const mark=document.createElement('span');mark.className='appearance-check';mark.textContent='✓';card.append(mark);}
        card.append(body,overlay,actions);
        const selected=selection===key && (!active || key==='none'); card.classList.toggle('chosen',selected);
        body.tabIndex=0; body.setAttribute('role','button');
        const choose=async()=>{if(applying)return;selection=key;activeTab==='skins'?renderSkins():renderCapes();try{await preview();}catch(e){message(e.message,true);}};
        card.onclick=e=>{if(!e.target.closest('button') && !e.target.closest('.appearance-card-actions')) choose();}; body.onkeydown=e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();choose();}};
        if(apply&&(!active || key==='none')) action(overlay,tr("Apply"),async()=>{if(applying)return;if(Date.now()<retryAfter){updateCooldown();return;}applying=true;try{await apply();selection=null;activeTab==='skins'?renderSkins():renderCapes();}finally{applying=false;updateCooldown();}},true);
        return {card,actions};
    }

    function action(parent, title, callback, primary) {
        const button = document.createElement('button');

        button.className = primary
            ? 'small primary'
            : 'small';

        button.textContent = title;

        button.onclick = async () => {
            button.disabled = true;

            try {
                await callback();
            } catch (error) {
                message(error.message, true);
            } finally {
                button.disabled = false;
                updateCooldown();
            }
        };

        parent.appendChild(button);
        if(parent.classList.contains('appearance-overlay')) { button.addEventListener('click', e => e.stopPropagation()); if(Date.now()<retryAfter) { button.disabled=true; button.textContent=`${tr('Apply')} (${Math.ceil((retryAfter-Date.now())/1000)}s)`; } }
    }

    // ========================================
    // SKIN LIBRARY
    // ========================================

    Object.assign(dictionary, {"Save":"Uložit","Cancel":"Zrušit","Classic":"Klasické ruce","Slim":"Úzké ruce","Arm type":"Typ rukou","Cape hidden":"Plášť byl skryt"});
    Object.assign(dictionary, {
        'Minecraft is temporarily limiting requests. Try again in': 'Minecraft dočasně omezuje požadavky. Zkus to znovu za',
        'You can try again now.': 'Nyní to můžeš zkusit znovu.',
        'Delete skin?': 'Smazat skin?',
        'This removes the saved skin from your library, not from your Minecraft account.': 'Skin se odstraní z knihovny, nikoli z účtu Minecraft.',
        'Delete skin': 'Smazat skin'
    });
    function confirmSkinDelete(name) {
        return new Promise(resolve => {
            const dialog = document.createElement('dialog');
            dialog.style.cssText = 'background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:18px;padding:24px;width:380px;max-width:90vw;';
            const title = document.createElement('h2'); title.textContent = tr('Delete skin?');
            const label = document.createElement('p'); label.textContent = name; label.style.cssText = 'font-weight:600;margin:12px 0;overflow-wrap:anywhere';
            const description = document.createElement('p'); description.textContent = tr('This removes the saved skin from your library, not from your Minecraft account.'); description.style.cssText = 'color:var(--muted);line-height:1.5';
            const footer = document.createElement('div'); footer.style.cssText = 'display:flex;justify-content:flex-end;gap:8px;margin-top:24px';
            const cancel = document.createElement('button'); cancel.className = 'small'; cancel.textContent = tr('Cancel'); cancel.onclick = () => dialog.close();
            const remove = document.createElement('button'); remove.className = 'btn'; remove.style.cssText = 'background:#dc2626;color:white'; remove.textContent = tr('Delete skin'); remove.onclick = () => dialog.close('delete');
            footer.append(cancel,remove); dialog.append(title,label,description,footer);
            dialog.onclose = () => { const accepted = dialog.returnValue === 'delete'; dialog.remove(); resolve(accepted); };
            document.body.append(dialog); dialog.showModal(); cancel.focus();
        });
    }

    function skinDialog(name, variant, texture) {
        return new Promise(resolve => {
            const dialog = document.createElement('dialog');
            dialog.style.cssText = 'background:var(--surface);color:var(--text);border:1px solid var(--border);border-radius:18px;padding:24px;width:340px;max-width:90vw;';
            const form = document.createElement('form');
            form.style.cssText = 'display:grid;gap:14px';
            const title = document.createElement('h2'); title.textContent = tr('Skin name:');
            const img = document.createElement('img'); img.style.cssText='height:120px;object-fit:contain;image-rendering:pixelated';
            thumbnail(texture,variant,false).then(src=>img.src=src).catch(()=>{});
            const input = document.createElement('input'); input.value=name; input.required=true; input.maxLength=80;
            const label = document.createElement('label'); label.textContent=tr('Arm type');
            let armType = variant === 'slim' ? 'slim' : 'classic';
            const choices = document.createElement('div');
            choices.className = 'seg';
            choices.style.cssText = 'display:flex;gap:4px;padding:4px';
            const options = [];
            for (const [value,text] of [['classic','Classic'],['slim','Slim']]) {
                const button = document.createElement('button');
                button.type = 'button'; button.textContent = tr(text);
                button.style.flex = '1';
                options.push([value,button]); choices.append(button);
                button.onclick = () => {
                    armType = value; syncChoices();
                    thumbnail(texture,armType,false).then(src=>img.src=src).catch(()=>{});
                };
            }
            function syncChoices() {
                for (const [value,button] of options) {
                    button.classList.toggle('on',value===armType);
                    button.setAttribute('aria-pressed',String(value===armType));
                }
            }
            syncChoices();
            input.style.cssText='background:var(--raised);color:var(--text);border:1px solid var(--border);border-radius:8px;padding:10px;width:100%;min-width:0';
            const cancel=document.createElement('button');cancel.type='button';cancel.className='small';cancel.textContent=tr('Cancel');cancel.onclick=()=>dialog.close();
            const save=document.createElement('button');save.type='submit';save.className='btn';save.textContent=tr('Save');
            const footer=document.createElement('div');footer.style.cssText='display:flex;justify-content:flex-end;gap:8px;margin-top:8px';footer.append(cancel,save);
            let result=null;
            form.onsubmit=e=>{e.preventDefault();if(!input.value.trim())return;result={name:input.value.trim(),variant:armType};dialog.close();};
            dialog.onclose=()=>{dialog.remove();resolve(result);};
            form.append(title,img,input,label,choices,footer);dialog.append(form);document.body.append(dialog);dialog.showModal();
        });
    }

    async function importSkin() {
        const result = check(await bridge.skinPick());

        if (result.cancelled) return;

        const details = await skinDialog(result.name, 'classic', result.texture);
        if (!details) return;

        const added = check(
            await bridge.skinAdd({
                name: details.name || result.name,
                texture: result.texture,
                variant: details.variant
            })
        );

        selection = added.skin.id;

        await previewSkin(
            added.skin.texture,
            added.skin.variant
        );

        await loadSkins();

        message(tr("Skin added"));
    }

    async function loadSkins() {
        const result = check(await bridge.skinsList());

        savedSkins = result.skins || [];

        if (activeTab === 'skins') {
            renderSkins();
        }
    }

    function normalizedSkin(texture) {
        return new Promise((resolve, reject) => {
            const img = new Image();
            img.crossOrigin = 'anonymous';
            img.onload = () => {
                try {
                    const c = document.createElement('canvas');
                    c.width = img.naturalWidth; c.height = img.naturalHeight;
                    c.getContext('2d').drawImage(img, 0, 0);
                    resolve(c.toDataURL('image/png'));
                } catch (e) { reject(e); }
            };
            img.onerror = () => reject(new Error(tr('Something went wrong')));
            img.src = texture.replace(/^http:\/\/textures\.minecraft\.net\//, 'https://textures.minecraft.net/');
        });
    }
    function rememberActiveSkin(accountProfile) {
        if(accountProfile) document.dispatchEvent(new CustomEvent("wax-skin-profile",{detail:accountProfile}));
        const task = captureQueue.then(async () => {
            const active = accountProfile?.skins?.find(s => s.state === 'ACTIVE');
            if (!active?.url) { activeSavedId = null; return; }
            const texture = await normalizedSkin(active.url);
            const variant = String(active.variant).toLowerCase() === 'slim' ? 'slim' : 'classic';
            const result = check(await bridge.skinsList());
            savedSkins = result.skins || [];
            let match = null;
            for (const skin of savedSkins) {
                if (skin.variant !== variant) continue;
                try { if (await normalizedSkin(skin.texture) === texture) { match = skin; break; } } catch (_) {}
            }
            if (!match) {
                match = check(await bridge.skinAdd({name: accountProfile.name || 'Minecraft', texture, variant})).skin;
                savedSkins.push(match);
            }
            activeSavedId = match.id;
            if (activeTab === 'skins') renderSkins();
        });
        captureQueue = task.catch(() => {});
        return task;
    }
    document.addEventListener('launcher-account-ready', async () => {
        try {
            const result = check(await bridge.skinProfile());
            await rememberActiveSkin(result.profile);
        } catch (error) { console.warn('Skin backup:', error.message); }
    });

    function renderSkins() {
        const grid = $('appearance-grid');

        grid.replaceChildren();

        const add = document.createElement('button');

        add.className = 'skin-import';

        add.innerHTML = `
      <div>
        <span>+</span>
        <div>${tr("Add skin")}</div>
      </div>
    `;

        add.onclick = () => {
            importSkin().catch(error => {
                message(error.message, true);
            });
        };

        grid.appendChild(add);

        for(const skin of savedSkins){
            const {card,actions}=createCard(skin.name,skin.texture,skin.id===activeSavedId,skin.id,skin.variant,false,()=>previewSkin(skin.texture,skin.variant),async()=>{await rememberActiveSkin(profile);profile=check(await bridge.skinApply(skin.id)).profile;activeSavedId=skin.id;await previewProfile();message(tr("Skin applied successfully"));});
            action(actions,tr("Edit"),async()=>{const details=await skinDialog(skin.name,skin.variant,skin.texture);if(!details)return;check(await bridge.skinEdit(skin.id,details));await loadSkins();});
            action(actions,tr("Delete"),async()=>{if(!await confirmSkinDelete(skin.name))return;check(await bridge.skinRemove(skin.id));selection=null;await loadSkins();});grid.append(card);
        }
    }
    function renderCapes(){
        const grid=$('appearance-grid');grid.replaceChildren();
        const capes=profile?.capes||[];
        const none=createCard(tr("No cape"),null,!capes.some(c=>c.state==='ACTIVE'),'none',null,true,()=>previewCape(null),async()=>{if(!profile) throw new Error(tr('Not logged in')); profile=check(await bridge.capeHide()).profile;await previewCape(null);message(tr('Cape hidden'));});grid.append(none.card);
        for(const cape of capes){const {card}=createCard(cape.alias||tr("Minecraft cape"),cape.url,cape.state==='ACTIVE',cape.id,null,true,()=>previewCape(cape.url),async()=>{profile=check(await bridge.capeApply(cape.id)).profile;await previewProfile();message(tr("Cape applied successfully"));});grid.append(card);}
    }

    // ========================================
    // NAVIGATION
    // ========================================

    $('appearance-skins').onclick = () => {
        activeTab = 'skins';
        selection = null;
        $('appearance-skins').classList.add('on');
        $('appearance-capes').classList.remove('on');

        renderSkins();
    };

    $('appearance-capes').onclick = () => {
        activeTab = 'capes';
        selection = null;
        $('appearance-capes').classList.add('on');
        $('appearance-skins').classList.remove('on');

        renderCapes();
    };

    skinButton.onclick = async () => {
        showPage('appearance');

        $('nav-library').classList.remove('active');

        skinButton.classList.add('active');

        $('header-title').textContent = tr("Skins & Capes");

        message(tr("Loading..."));

        profile = null;

        try {
            initViewer();

            await loadSkins();

            const result = check(
                await bridge.skinProfile()
            );

            profile = result.profile;
            await rememberActiveSkin(profile);

            await previewProfile();

            if (activeTab === 'skins') {
                renderSkins();
            } else {
                renderCapes();
            }

            message('');
        } catch (error) {
            message(error.message, true);
        }
    };

    bridge.onPacksChanged(async () => {
        await refreshPacks();

        renderSidebar();
    });

    new MutationObserver(renderSidebar).observe($('page-instance'), {attributes:true,attributeFilter:['class']});
    document.addEventListener('launcher-language', () => {
      skinButton.title=tr('Skins & Capes');
      page.querySelector('h2').textContent=tr('Skins & Capes');
      page.querySelector('.sub').textContent=tr('Customize your Minecraft character');
      $('skin-rotate').textContent=tr('Auto rotate');
      $('appearance-skins').textContent=tr('Skins');
      $('appearance-capes').textContent=tr('Capes');
      if(activeTab==='skins') renderSkins(); else renderCapes();
    });
    renderSidebar();

    return {
        renderSidebar
    };
};