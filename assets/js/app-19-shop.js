'use strict';

  /* =========================================================
     TIENDA: Marcos de Perfil y Burbujas de Chat.
     - Catálogo público (frames / chat_bubbles) con acuñamiento
       limitado (max_supply / minted_count).
     - Compra con Estrellas, Coin o gratis (purchase_item).
     - Detalle: fondo (imagen o video) + marco superpuesto +
       pedestal, encabezado con el creador, compartir, comprar/equipar.
     - Burbujas: detalle más simple + "Ver cómo se vería" con
       una mini conversación de mentira usando la burbuja real.
     - Creación (solo staff por ahora): formulario + acuñamiento
       inicial con las 3 tarifas ya definidas.
  ========================================================= */

  var STORE_TAB = 'frames'; // 'frames' | 'bubbles'
  var STORE_SORT = 'popular'; // 'popular' | 'reciente' | 'precio' | 'gratis'
  var STORE_ITEMS = [];
  var STORE_MY_FRAME_IDS = [];
  var STORE_MY_BUBBLE_IDS = [];

  var STORE_SORT_TABS = [
    { id:'popular',  label:'Populares' },
    { id:'reciente', label:'Recientes' },
    { id:'precio',   label:'Precio' },
    { id:'gratis',   label:'GRATIS' }
  ];
  function renderStoreSortTabs(){
    var wrap = $('storeSortTabs');
    if(!wrap) return;
    wrap.innerHTML = STORE_SORT_TABS.map(function(t){
      return '<button type="button" class="store-tag-pill'+(STORE_SORT===t.id?' active':'')+'" data-sort="'+t.id+'">'+t.label+'</button>';
    }).join('');
    qsa('.store-tag-pill', wrap).forEach(function(btn){
      btn.addEventListener('click', function(){
        STORE_SORT = btn.getAttribute('data-sort');
        renderStoreSortTabs();
        renderStoreGridFromCache();
      });
    });
  }

  function openStore(){
    activatePanel('panel-store');
    refreshWalletDisplay();
    $('storeAdminRow').hidden = !currentUser;
    renderStoreSortTabs();
    loadStoreOwnership().then(loadStoreGrid);
    if(!state.suppressPush){ history.pushState({view:'store'}, '', '/tienda'); }
    state.suppressPush = false;
  }
  if($('btnStore')) $('btnStore').addEventListener('click', openStore);
  $('btnStoreBack').addEventListener('click', function(){ activatePanel('panel-list'); history.pushState({view:'list'}, '', '/'); });

  $('storeTabFrames').addEventListener('click', function(){ setStoreTab('frames'); });
  $('storeTabBubbles').addEventListener('click', function(){ setStoreTab('bubbles'); });
  function setStoreTab(tab){
    STORE_TAB = tab;
    $('storeTabFrames').classList.toggle('active', tab==='frames');
    $('storeTabBubbles').classList.toggle('active', tab==='bubbles');
    loadStoreGrid();
  }

  function refreshWalletDisplay(){
    if(!currentUser) return;
    supabase.from('profiles').select('stars_balance, coin_balance').eq('id', currentUser.id).single().then(function(res){
      if(res.error || !res.data) return;
      currentUser.starsBalance = res.data.stars_balance;
      currentUser.coinBalance = res.data.coin_balance;
      $('storeWallet').innerHTML = coinIconHtml('stars')+' '+res.data.stars_balance+'   '+coinIconHtml('coin')+' '+res.data.coin_balance;
    });
  }

  function loadStoreOwnership(){
    if(!currentUser) return Promise.resolve();
    return Promise.all([
      supabase.from('user_frames').select('frame_id').eq('user_id', currentUser.id),
      supabase.from('user_chat_bubbles').select('bubble_id').eq('user_id', currentUser.id)
    ]).then(function(results){
      STORE_MY_FRAME_IDS = (results[0].data || []).map(function(r){ return r.frame_id; });
      STORE_MY_BUBBLE_IDS = (results[1].data || []).map(function(r){ return r.bubble_id; });
    });
  }

  function loadStoreGrid(){
    var grid = $('storeGrid');
    grid.innerHTML = '<p class="profile-empty-hint">Cargando...</p>';
    var table = STORE_TAB === 'frames' ? 'frames' : 'chat_bubbles';
    return supabase.from(table).select('*').eq('status','published').order('created_at', { ascending:false }).then(function(res){
      STORE_ITEMS = res.error ? [] : (res.data || []);
      renderStoreGridFromCache();
    });
  }

  function renderStoreGridFromCache(){
    var grid = $('storeGrid');
    var list = STORE_ITEMS.slice();
    if(STORE_SORT === 'gratis'){
      list = list.filter(function(i){ return i.is_free; });
    } else if(STORE_SORT === 'reciente'){
      list.sort(function(a,b){ return new Date(b.created_at) - new Date(a.created_at); });
    } else if(STORE_SORT === 'precio'){
      list.sort(function(a,b){
        var pa = a.is_free ? 0 : (a.price_stars || a.price_coin || 0);
        var pb = b.is_free ? 0 : (b.price_stars || b.price_coin || 0);
        return pa - pb;
      });
    } else {
      // Populares: por acuñados (minted_count), lo más pedido primero.
      list.sort(function(a,b){ return (b.minted_count||0) - (a.minted_count||0); });
    }
    $('storeEmpty').hidden = !!list.length;
    grid.innerHTML = list.map(storeCardHtml).join('');
    qsa('.store-card', grid).forEach(function(card){
      card.addEventListener('click', function(){ openStoreDetail(card.getAttribute('data-id')); });
    });
  }

  function storeCardHtml(item){
    var owned = STORE_TAB === 'frames' ? STORE_MY_FRAME_IDS.indexOf(item.id) > -1 : STORE_MY_BUBBLE_IDS.indexOf(item.id) > -1;
    var soldOut = item.minted_count >= item.max_supply;
    var priceHtml;
    if(item.is_free) priceHtml = '<span class="store-card-price store-card-free">GRATIS</span>';
    else {
      var bits = [];
      if(item.price_stars) bits.push(coinIconHtml('stars')+' '+item.price_stars);
      if(item.price_coin) bits.push(coinIconHtml('coin')+' '+item.price_coin);
      priceHtml = '<span class="store-card-price">'+(bits.join(' / ') || '—')+'</span>';
    }
    return '<div class="community-card store-card" data-id="'+escapeHtml(item.id)+'">' +
      '<div class="community-card-banner" style="background-image:url(&quot;'+escapeHtml(item.thumbnail_url||'')+'&quot;)">' +
        (owned ? '<span class="store-card-owned-tag">Tuyo</span>' : '') +
        (soldOut ? '<span class="store-card-soldout-tag">Agotado</span>' : '') +
      '</div>' +
      '<div class="community-card-name">'+escapeHtml(item.name)+'</div>' +
      '<div class="store-card-foot">'+priceHtml+'<span class="store-card-supply">'+item.minted_count+'/'+item.max_supply+'</span></div>' +
    '</div>';
  }

  // ---------------------------------------------------------
  // Detalle de un marco: fondo (imagen/video) + marco + pedestal,
  // encabezado del creador, compartir, comprar/equipar.
  // ---------------------------------------------------------
  function openStoreDetail(itemId){
    var item = STORE_ITEMS.filter(function(i){ return i.id === itemId; })[0];
    if(!item) return;
    activatePanel('panel-store-detail');
    if(STORE_TAB === 'frames') renderFrameDetail(item);
    else renderBubbleDetail(item);
  }

  // Abre la tienda directo en el detalle de UN marco puntual (se usa
  // desde el visor de foto de perfil: "Buscar marco"), sin depender de
  // que el grid de la tienda ya esté cargado o en la pestaña correcta.
  function openStoreFrameById(frameId){
    STORE_TAB = 'frames';
    $('storeTabFrames').classList.add('active');
    $('storeTabBubbles').classList.remove('active');
    activatePanel('panel-store');
    refreshWalletDisplay();
    $('storeAdminRow').hidden = !currentUser;
    loadStoreOwnership().then(function(){
      loadStoreGrid();
      return supabase.from('frames').select('*').eq('id', frameId).single();
    }).then(function(res){
      if(res.error || !res.data){ toast('No se encontró ese marco.'); loadStoreGrid(); return; }
      var item = res.data;
      STORE_ITEMS = [item];
      activatePanel('panel-store-detail');
      renderFrameDetail(item);
    });
  }

  // Igual que openStoreFrameById, pero para una burbuja puntual (usado
  // desde la búsqueda global).
  function openStoreBubbleById(bubbleId){
    STORE_TAB = 'bubbles';
    $('storeTabFrames').classList.remove('active');
    $('storeTabBubbles').classList.add('active');
    activatePanel('panel-store');
    refreshWalletDisplay();
    $('storeAdminRow').hidden = !currentUser;
    loadStoreOwnership().then(function(){
      loadStoreGrid();
      return supabase.from('chat_bubbles').select('*').eq('id', bubbleId).single();
    }).then(function(res){
      if(res.error || !res.data){ toast('No se encontró esa burbuja.'); loadStoreGrid(); return; }
      var item = res.data;
      STORE_ITEMS = [item];
      activatePanel('panel-store-detail');
      renderBubbleDetail(item);
    });
  }

  function renderFrameDetail(item){
    var owned = STORE_MY_FRAME_IDS.indexOf(item.id) > -1;
    var soldOut = item.minted_count >= item.max_supply;
    var bgHtml = item.background_type === 'video'
      ? '<video src="'+escapeHtml(item.background_url||'')+'" autoplay loop muted playsinline class="frame-detail-bg"></video>'
      : '<div class="frame-detail-bg" style="background-image:url(&quot;'+escapeHtml(item.background_url||'')+'&quot;)"></div>';

    $('storeDetail').innerHTML =
      '<div class="frame-detail-shell">' +
        '<button class="icon-btn" id="btnStoreDetailBack" type="button" aria-label="Volver">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>' +
        '</button>' +
        '<div class="frame-detail-creator" id="frameDetailCreator"><p class="profile-empty-hint">Cargando creador...</p></div>' +
        '<div class="frame-detail-stage">' +
          bgHtml +
          '<div class="frame-detail-pedestal" style="background-image:url(&quot;'+escapeHtml(item.pedestal_url||'')+'&quot;)"></div>' +
          '<div class="frame-detail-frame" style="background-image:url(&quot;'+escapeHtml(item.frame_png_url||'')+'&quot;)"></div>' +
        '</div>' +
        '<h3 class="frame-detail-name">'+escapeHtml(item.name)+'</h3>' +
        '<div class="frame-detail-foot">' +
          '<button class="terminal-btn' + (owned || soldOut || item.is_free ? '' : '') + '" id="btnStoreDetailAction" type="button">'+
            (owned ? 'Equipar' : (soldOut ? 'Agotado' : (item.is_free ? 'Obtener gratis' : 'Comprar'))) +
          '</button>' +
        '</div>' +
      '</div>';

    supabase.from('profiles').select('username, avatar_url').eq('id', item.creator_id).single().then(function(res){
      var p = res.data || { username:'usuario' };
      $('frameDetailCreator').innerHTML =
        avatarSpanHtml(p.username, p.avatar_url, 'avatar-md', item.creator_id) +
        '<div class="social-list-row-info"><div class="social-list-row-name">'+escapeHtml(p.username)+'</div></div>' +
        (typeof kebabMenuHtml === 'function' ? kebabMenuHtml('frame', item.id) : '');
    });

    $('btnStoreDetailBack').addEventListener('click', function(){ activatePanel('panel-store'); });
    wireStoreActionButton(item, 'frame', owned, soldOut);
  }

  function renderBubbleDetail(item){
    var owned = STORE_MY_BUBBLE_IDS.indexOf(item.id) > -1;
    var soldOut = item.minted_count >= item.max_supply;
    $('storeDetail').innerHTML =
      '<div class="frame-detail-shell">' +
        '<button class="icon-btn" id="btnStoreDetailBack" type="button" aria-label="Volver">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>' +
        '</button>' +
        '<div class="frame-detail-creator" id="frameDetailCreator"><p class="profile-empty-hint">Cargando creador...</p></div>' +
        '<div class="frame-detail-stage bubble-detail-stage">' +
          '<div class="chat-bubble-preview-msg" style="border-image-source:url(&quot;'+escapeHtml(item.bubble_png_url||'')+'&quot;)">Así se ve tu burbuja</div>' +
        '</div>' +
        '<h3 class="frame-detail-name">'+escapeHtml(item.name)+'</h3>' +
        '<div class="frame-detail-foot">' +
          '<button class="terminal-btn" id="btnStoreDetailAction" type="button">'+
            (owned ? 'Equipar' : (soldOut ? 'Agotado' : (item.is_free ? 'Obtener gratis' : 'Comprar'))) +
          '</button>' +
          '<button class="terminal-btn" id="btnBubblePreview" type="button">Ver cómo se vería</button>' +
        '</div>' +
      '</div>';

    supabase.from('profiles').select('username, avatar_url').eq('id', item.creator_id).single().then(function(res){
      var p = res.data || { username:'usuario' };
      $('frameDetailCreator').innerHTML =
        avatarSpanHtml(p.username, p.avatar_url, 'avatar-md', item.creator_id) +
        '<div class="social-list-row-info"><div class="social-list-row-name">'+escapeHtml(p.username)+'</div></div>' +
        (typeof kebabMenuHtml === 'function' ? kebabMenuHtml('bubble', item.id) : '');
    });

    $('btnStoreDetailBack').addEventListener('click', function(){ activatePanel('panel-store'); });
    wireStoreActionButton(item, 'bubble', owned, soldOut);
    $('btnBubblePreview').addEventListener('click', function(){ openBubblePreview(item); });
  }

  function wireStoreActionButton(item, type, owned, soldOut){
    var btn = $('btnStoreDetailAction');
    if(owned){
      btn.addEventListener('click', function(){ equipStoreItem(item, type); });
      return;
    }
    if(soldOut){ btn.disabled = true; return; }
    btn.addEventListener('click', function(){
      var currency = item.is_free ? null : (item.price_stars ? 'stars' : 'coin');
      supabase.rpc('purchase_item', { p_item_type: type, p_item_id: item.id, p_currency: currency }).then(function(res){
        if(res.error){ toast('No se pudo completar la compra (revisa tu saldo o si ya se agotó).'); return; }
        toast('¡Listo! Ya es tuyo.');
        loadStoreOwnership().then(function(){ openStoreDetail(item.id); refreshWalletDisplay(); });
      });
    });
  }

  function equipStoreItem(item, type){
    var table = type === 'frame' ? 'user_frames' : 'user_chat_bubbles';
    var col = type === 'frame' ? 'frame_id' : 'bubble_id';
    supabase.from(table).update({ equipped:false }).eq('user_id', currentUser.id).then(function(){
      supabase.from(table).update({ equipped:true }).eq('user_id', currentUser.id).eq(col, item.id).select().then(function(res){
        if(res.error || !res.data || !res.data.length){ toast('No se pudo equipar (revisa los permisos en la base).'); return; }
        toast('Equipado.');
        if(type === 'frame'){
          if(typeof loadProfileAvatarFrame === 'function') loadProfileAvatarFrame(currentUser.id);
          // Refresca la caché global YA (en vez de esperar a que alguien
          // vuelva a preguntar por este uid) para que el marco nuevo se
          // vea de inmediato en CUALQUIER avatar tuyo ya pintado en el
          // sitio: el de arriba, el del feed, chats abiertos, etc.
          var url = (item.frame_png_url || null);
          frameCache[currentUser.id] = url;
          applyFrameToDom(currentUser.id, url);
        } else {
          var burl = (item.bubble_png_url || null);
          bubbleCache[currentUser.id] = burl;
          applyBubbleToDom(currentUser.id, burl);
        }
      });
    });
  }

  function shareStoreItem(item, type){
    var url = location.origin + location.pathname + '#'+type+'='+item.id;
    if(navigator.share){ navigator.share({ title: item.name, url: url }).catch(function(){}); }
    else if(navigator.clipboard){ navigator.clipboard.writeText(url).then(function(){ toast('Enlace copiado.'); }); }
    else toast(url);
  }

  // Mini conversación falsa para probar cómo se ve la burbuja
  // estirándose según lo que escribas.
  function openBubblePreview(item){
    var demoTexts = ['Hola! 👋', 'Mira cómo se estira esta burbuja cuando escribo bastante texto, se ve bien padre la verdad'];
    var html = '<div class="bubble-preview-chat">' + demoTexts.map(function(t, i){
      return '<div class="bubble-preview-row'+(i%2?' me':'')+'"><span class="chat-bubble-preview-msg" style="border-image-source:url(&quot;'+escapeHtml(item.bubble_png_url||'')+'&quot;)">'+escapeHtml(t)+'</span></div>';
    }).join('') +
    '<div class="bubble-preview-row me"><textarea id="bubblePreviewInput" placeholder="Escribe algo para probar..." rows="1"></textarea></div>' +
    '<div class="bubble-preview-row me"><span class="chat-bubble-preview-msg" id="bubblePreviewLive" style="border-image-source:url(&quot;'+escapeHtml(item.bubble_png_url||'')+'&quot;)"></span></div>' +
    '</div>';
    $('storeDetail').insertAdjacentHTML('beforeend', '<div class="modal-backdrop open" id="bubblePreviewBackdrop"><div class="modal"><div class="modal-head"><h3>Vista previa</h3><button class="icon-btn" id="bubblePreviewClose" type="button">✕</button></div><div class="profile-body">'+html+'</div></div></div>');
    $('bubblePreviewClose').addEventListener('click', function(){ $('bubblePreviewBackdrop').remove(); });
    $('bubblePreviewInput').addEventListener('input', function(){
      $('bubblePreviewLive').textContent = this.value;
    });
  }

  // ---------------------------------------------------------
  // Crear nuevo marco/burbuja + acuñamiento inicial. Es un
  // asistente por pasos: cada paso pide UN archivo (se sube a
  // Storage al toque, nada de pegar URLs) y muestra cómo va
  // quedando el marco armado (fondo + pedestal + marco encima).
  // ---------------------------------------------------------
  $('btnStoreNewFrame').addEventListener('click', function(){ openStoreCreate('frame'); });
  $('btnStoreNewBubble').addEventListener('click', function(){ openStoreCreate('bubble'); });
  $('storeCreateClose').addEventListener('click', function(){ $('storeCreateBackdrop').classList.remove('open'); });
  $('storeCreateBackdrop').addEventListener('click', function(e){ if(e.target===this) this.classList.remove('open'); });

  var SC_STEPS_FRAME = ['name','background','frame','pedestal','price'];
  var SC_STEPS_BUBBLE = ['name','bubble','price'];
  var scDraft = null;
  var scStep = 0;

  function scSteps(){ return scDraft.type === 'frame' ? SC_STEPS_FRAME : SC_STEPS_BUBBLE; }

  function openStoreCreate(type){
    scDraft = {
      type: type, name:'', thumbnail_url:null,
      frame_png_url:null, background_url:null, background_type:'image', pedestal_url:null,
      bubble_png_url:null, is_free:false, price_stars:null, price_coin:null, max_supply:100
    };
    scStep = 0;
    $('storeCreateTitle').textContent = type === 'frame' ? 'Nuevo marco' : 'Nueva burbuja';
    renderScStep();
    $('storeCreateBackdrop').classList.add('open');
  }

  // Igual que openStoreCreate, pero arranca con los datos ya guardados
  // de un marco/burbuja que el creador ya publicó, para que los pueda
  // corregir o completar (nombre, imágenes, precio, existencias) sin
  // perder lo que ya tenía. finalizeScCreate() detecta el id y hace
  // update() en vez de insert().
  function openStoreEdit(type, item){
    scDraft = {
      id: item.id,
      minted_count: item.minted_count || 0,
      type: type, name: item.name || '', thumbnail_url: item.thumbnail_url || null,
      frame_png_url: item.frame_png_url || null, background_url: item.background_url || null,
      background_type: item.background_type || 'image', pedestal_url: item.pedestal_url || null,
      bubble_png_url: item.bubble_png_url || null, is_free: !!item.is_free,
      price_stars: item.price_stars || null, price_coin: item.price_coin || null,
      max_supply: item.max_supply || 100
    };
    scStep = 0;
    $('storeCreateTitle').textContent = type === 'frame' ? 'Editar marco' : 'Editar burbuja';
    renderScStep();
    $('storeCreateBackdrop').classList.add('open');
  }

  function scStagePreviewHtml(){
    if(scDraft.type === 'frame'){
      var bg = scDraft.background_url
        ? (scDraft.background_type === 'video'
            ? '<video src="'+escapeHtml(scDraft.background_url)+'" autoplay loop muted playsinline class="frame-detail-bg"></video>'
            : '<div class="frame-detail-bg" style="background-image:url(&quot;'+escapeHtml(scDraft.background_url)+'&quot;)"></div>')
        : '<div class="frame-detail-bg sc-empty-bg">Fondo</div>';
      return '<div class="frame-detail-stage sc-stage">' + bg +
        (scDraft.pedestal_url ? '<div class="frame-detail-pedestal" style="background-image:url(&quot;'+escapeHtml(scDraft.pedestal_url)+'&quot;)"></div>' : '') +
        (scDraft.frame_png_url ? '<div class="frame-detail-frame" style="background-image:url(&quot;'+escapeHtml(scDraft.frame_png_url)+'&quot;)"></div>' : '') +
      '</div>';
    }
    return '<div class="frame-detail-stage bubble-detail-stage sc-stage">' +
      '<span class="chat-bubble-preview-msg" style="border-image-source:url(&quot;'+escapeHtml(scDraft.bubble_png_url||'')+'&quot;)">'+escapeHtml(scDraft.name||'Así se ve tu burbuja')+'</span>' +
    '</div>';
  }

  function scRefreshStage(){
    var stage = $('storeCreateBody').querySelector('.sc-stage');
    if(stage) stage.outerHTML = scStagePreviewHtml();
  }

  function scUploadTo(field, file, prefix, cb){
    if(!file) return;
    var holder = document.getElementById('scUploadStatus');
    if(holder) holder.textContent = 'Subiendo...';
    uploadFiles([file], prefix).then(function(uploaded){
      scDraft[field] = uploaded[0].url;
      if(holder) holder.textContent = 'Listo ✓';
      scRefreshStage();
      if(cb) cb();
    }).catch(function(){
      if(holder) holder.textContent = 'No se pudo subir, intenta de nuevo.';
    });
  }

  function renderScStep(){
    var steps = scSteps();
    var key = steps[scStep];
    var body = $('storeCreateBody');
    var fieldHtml = '';

    if(key === 'name'){
      fieldHtml =
        '<label class="field"><span>Nombre</span><input type="text" id="scName" value="'+escapeHtml(scDraft.name||'')+'" placeholder="Nombre del '+(scDraft.type==='frame'?'marco':'burbuja')+'"></label>' +
        '<label class="field"><span>Miniatura para la tienda</span><input type="file" id="scThumbFile" accept="image/*"></label>' +
        (scDraft.thumbnail_url ? '<div class="sc-thumb-preview"><img src="'+escapeHtml(scDraft.thumbnail_url)+'" alt=""></div>' : '');
    } else if(key === 'background'){
      fieldHtml =
        '<label class="field"><span>Tipo de fondo</span><select id="scBgType"><option value="image"'+(scDraft.background_type==='image'?' selected':'')+'>Imagen</option><option value="video"'+(scDraft.background_type==='video'?' selected':'')+'>Video</option></select></label>' +
        '<label class="field"><span>Sube el fondo</span><input type="file" id="scBgFile" accept="image/*,video/*"></label>';
    } else if(key === 'frame'){
      fieldHtml = '<label class="field"><span>El marco solo, sin fondo (PNG transparente)</span><input type="file" id="scFrameFile" accept="image/png"></label>';
    } else if(key === 'pedestal'){
      fieldHtml = '<label class="field"><span>Pedestal / base debajo del marco (opcional)</span><input type="file" id="scPedestalFile" accept="image/*"></label>';
    } else if(key === 'bubble'){
      fieldHtml = '<label class="field"><span>Imagen de la burbuja</span><input type="file" id="scBubbleFile" accept="image/*"></label>';
    } else if(key === 'price'){
      fieldHtml =
        '<label class="field checkbox-field"><input type="checkbox" id="scIsFree" '+(scDraft.is_free?'checked':'')+'> <span>Es gratis</span></label>' +
        '<label class="field"><span>Precio en Estrellas (opcional)</span><input type="number" id="scPriceStars" min="0" value="'+(scDraft.price_stars||'')+'"></label>' +
        '<label class="field"><span>Precio en Coin (opcional)</span><input type="number" id="scPriceCoin" min="0" value="'+(scDraft.price_coin||'')+'"></label>' +
        '<label class="field"><span>Existencias (cuántos se pueden acuñar)</span><input type="number" id="scMaxSupply" min="1" value="'+(scDraft.max_supply||100)+'"></label>';
    }

    body.innerHTML =
      '<div class="sc-progress">Paso '+(scStep+1)+' de '+steps.length+'</div>' +
      scStagePreviewHtml() +
      '<p class="sc-upload-status" id="scUploadStatus"></p>' +
      fieldHtml +
      '<div class="sc-nav">' +
        (scStep>0 ? '<button type="button" class="terminal-btn" id="scPrevBtn">Atrás</button>' : '') +
        '<button type="button" class="terminal-btn" id="scNextBtn">'+(scStep===steps.length-1 ? (scDraft.id ? 'Guardar' : 'Crear') : 'Siguiente')+'</button>' +
      '</div>';

    if($('scPrevBtn')) $('scPrevBtn').addEventListener('click', function(){ scStep--; renderScStep(); });
    $('scNextBtn').addEventListener('click', function(){ handleScNext(key, steps); });

    if(key === 'name' && $('scThumbFile')) $('scThumbFile').addEventListener('change', function(){ scUploadTo('thumbnail_url', this.files[0], 'store-thumbs'); });
    if(key === 'background'){
      $('scBgType').addEventListener('change', function(){ scDraft.background_type = this.value; scRefreshStage(); });
      $('scBgFile').addEventListener('change', function(){ scUploadTo('background_url', this.files[0], 'store-frame-bg'); });
    }
    if(key === 'frame' && $('scFrameFile')) $('scFrameFile').addEventListener('change', function(){ scUploadTo('frame_png_url', this.files[0], 'store-frame-png'); });
    if(key === 'pedestal' && $('scPedestalFile')) $('scPedestalFile').addEventListener('change', function(){ scUploadTo('pedestal_url', this.files[0], 'store-pedestal'); });
    if(key === 'bubble' && $('scBubbleFile')) $('scBubbleFile').addEventListener('change', function(){ scUploadTo('bubble_png_url', this.files[0], 'store-bubble'); });
  }

  function handleScNext(key, steps){
    if(key === 'name'){
      var v = $('scName').value.trim();
      if(!v){ toast('Ponle un nombre.'); return; }
      scDraft.name = v;
    } else if(key === 'price'){
      scDraft.is_free = $('scIsFree').checked;
      scDraft.price_stars = parseInt($('scPriceStars').value,10) || null;
      scDraft.price_coin = parseInt($('scPriceCoin').value,10) || null;
      var supply = parseInt($('scMaxSupply').value,10);
      if(!supply || supply < 1){ toast('Ponle cuántas existencias va a tener (mínimo 1).'); return; }
      if(scDraft.id && supply < (scDraft.minted_count||0)){ toast('Ya se acuñaron '+scDraft.minted_count+'; no puedes bajar las existencias por debajo de eso.'); return; }
      scDraft.max_supply = supply;
    }
    if(scStep === steps.length - 1){ finalizeScCreate(); return; }
    scStep++;
    renderScStep();
  }

  function finalizeScCreate(){
    var payload = {
      name: scDraft.name,
      thumbnail_url: scDraft.thumbnail_url,
      is_free: scDraft.is_free,
      price_stars: scDraft.price_stars,
      price_coin: scDraft.price_coin,
      max_supply: scDraft.max_supply || 100
    };
    var table;
    if(scDraft.type === 'frame'){
      table = 'frames';
      payload.frame_png_url = scDraft.frame_png_url;
      payload.background_url = scDraft.background_url;
      payload.background_type = scDraft.background_type;
      payload.pedestal_url = scDraft.pedestal_url;
    } else {
      table = 'chat_bubbles';
      payload.bubble_png_url = scDraft.bubble_png_url;
    }
    if(scDraft.id){
      // Editar uno que ya existe: el creador solo puede tocar sus
      // propios ítems (frames_update / chat_bubbles_update en el SQL
      // exigen creator_id = auth.uid()), así que no hace falta volver
      // a mandar creator_id ni status.
      supabase.from(table).update(payload).eq('id', scDraft.id).select().single().then(function(res){
        if(res.error){ toast('No se pudo guardar: ' + res.error.message); return; }
        toast('Cambios guardados.');
        $('storeCreateBackdrop').classList.remove('open');
        loadMyStore();
        loadStoreGrid();
      });
      return;
    }
    payload.creator_id = currentUser.id;
    payload.status = 'published';
    supabase.from(table).insert(payload).select().single().then(function(res){
      if(res.error){ toast('No se pudo crear.'); return; }
      toast('Creado y publicado en la tienda con '+(payload.max_supply)+' existencias.');
      $('storeCreateBackdrop').classList.remove('open');
      loadStoreGrid();
    });
  }


  // =========================================================
  // MI MONEDERO: saldo de Estrellas/Coin, lo que has ganado
  // vendiendo tus marcos/burbujas, tus propios ítems, historial
  // de regalos y acceso a "Mi Tienda" (tu vitrina personalizable).
  // =========================================================
  function openWalletPanel(){
    activatePanel('panel-wallet');
    loadWalletScreen();
    if(!state.suppressPush){ history.pushState({view:'wallet'}, '', '/monedero'); }
    state.suppressPush = false;
  }
  $('storeWallet').addEventListener('click', openWalletPanel);
  $('btnWalletBack').addEventListener('click', function(){ openStore(); });

  function loadWalletScreen(){
    if(!currentUser) return;
    supabase.from('profiles').select('stars_balance, coin_balance, seller_stars_earned, seller_coin_earned').eq('id', currentUser.id).single().then(function(res){
      if(res.error || !res.data) return;
      $('walletStars').textContent = res.data.stars_balance;
      $('walletCoin').textContent = res.data.coin_balance;
      $('walletSellerStars').textContent = res.data.seller_stars_earned || 0;
      $('walletSellerCoin').textContent = res.data.seller_coin_earned || 0;
    });
    Promise.all([
      supabase.from('user_frames').select('frame_id, frames(name, thumbnail_url)').eq('user_id', currentUser.id),
      supabase.from('user_chat_bubbles').select('bubble_id, chat_bubbles(name, thumbnail_url)').eq('user_id', currentUser.id)
    ]).then(function(results){
      var frameRows = results[0].data || [];
      var bubbleRows = results[1].data || [];
      $('walletItemsCount').textContent = frameRows.length + bubbleRows.length;
      var thumbs = frameRows.map(function(r){ return r.frames && r.frames.thumbnail_url; })
        .concat(bubbleRows.map(function(r){ return r.chat_bubbles && r.chat_bubbles.thumbnail_url; }))
        .filter(Boolean);
      $('walletItemsStrip').innerHTML = thumbs.map(function(url){
        return '<span class="wallet-item-thumb" style="background-image:url(&quot;'+escapeHtml(url)+'&quot;)"></span>';
      }).join('') || '<p class="profile-empty-hint">Aún no tienes marcos ni burbujas.</p>';
    });
  }

  $('btnWalletRecharge').addEventListener('click', function(){
    toast('💳 Recargar Estrellas con dinero real llega en cuanto se conecte Stripe.');
  });

  $('btnWalletGiftHistory').addEventListener('click', function(){
    activatePanel('panel-store-detail');
    $('storeDetail').innerHTML =
      '<div class="frame-detail-shell">' +
        '<button class="icon-btn" id="btnGiftHistoryBack" type="button" aria-label="Volver">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>' +
        '</button>' +
        '<h3>Historial de Regalos</h3>' +
        '<div id="giftHistoryList"><p class="profile-empty-hint">Cargando...</p></div>' +
      '</div>';
    $('btnGiftHistoryBack').addEventListener('click', function(){ activatePanel('panel-wallet'); });
    supabase.from('gifts').select('*, sender:profiles!gifts_sender_id_fkey(username), recipient:profiles!gifts_recipient_id_fkey(username)')
      .or('sender_id.eq.'+currentUser.id+',recipient_id.eq.'+currentUser.id)
      .order('created_at', { ascending:false }).limit(50).then(function(res){
        var rows = res.error ? [] : (res.data || []);
        var list = $('giftHistoryList');
        if(!rows.length){ list.innerHTML = '<p class="profile-empty-hint">Todavía no hay regalos.</p>'; return; }
        list.innerHTML = '<div class="social-list">' + rows.map(function(g){
          var mine = g.sender_id === currentUser.id;
          var who = mine ? ('a @'+(g.recipient?g.recipient.username:'usuario')) : ('de @'+(g.sender?g.sender.username:'usuario'));
          var what = g.gift_type === 'stars' ? coinIconHtml('stars')+' '+g.amount : g.gift_type === 'coin' ? coinIconHtml('coin')+' '+g.amount : (g.gift_type === 'frame' ? 'un marco' : 'una burbuja');
          return '<div class="social-list-row"><div class="social-list-row-info"><div class="social-list-row-name">'+(mine?'Enviaste ':'Recibiste ')+what+' '+escapeHtml(who)+'</div></div></div>';
        }).join('') + '</div>';
      });
  });

  $('btnWalletGoodies').addEventListener('click', function(){
    activatePanel('panel-store-detail');
    $('storeDetail').innerHTML =
      '<div class="frame-detail-shell">' +
        '<button class="icon-btn" id="btnGoodiesBack" type="button" aria-label="Volver">' +
          '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>' +
        '</button>' +
        '<h3>Mis Marcos y Burbujas</h3>' +
        '<div class="community-grid" id="goodiesGrid"><p class="profile-empty-hint">Cargando...</p></div>' +
      '</div>';
    $('btnGoodiesBack').addEventListener('click', function(){ activatePanel('panel-wallet'); });
    Promise.all([
      supabase.from('user_frames').select('frame_id, equipped, frames(id, name, thumbnail_url)').eq('user_id', currentUser.id),
      supabase.from('user_chat_bubbles').select('bubble_id, equipped, chat_bubbles(id, name, thumbnail_url)').eq('user_id', currentUser.id)
    ]).then(function(results){
      var items = (results[0].data||[]).map(function(r){ return { id:r.frame_id, type:'frame', name:r.frames&&r.frames.name, thumb:r.frames&&r.frames.thumbnail_url, equipped:r.equipped }; })
        .concat((results[1].data||[]).map(function(r){ return { id:r.bubble_id, type:'bubble', name:r.chat_bubbles&&r.chat_bubbles.name, thumb:r.chat_bubbles&&r.chat_bubbles.thumbnail_url, equipped:r.equipped }; }));
      var grid = $('goodiesGrid');
      if(!items.length){ grid.innerHTML = '<p class="profile-empty-hint">Todavía no tienes nada. Ve a la tienda a conseguir tu primer marco o burbuja.</p>'; return; }
      grid.innerHTML = items.map(function(it){
        return '<div class="community-card store-card" data-id="'+escapeHtml(it.id)+'" data-type="'+it.type+'">' +
          '<div class="community-card-banner" style="background-image:url(&quot;'+escapeHtml(it.thumb||'')+'&quot;)">' +
            (it.equipped ? '<span class="store-card-owned-tag">Equipado</span>' : '') +
          '</div>' +
          '<div class="community-card-name">'+escapeHtml(it.name||'')+'</div>' +
        '</div>';
      }).join('');
      qsa('.store-card', grid).forEach(function(card){
        card.addEventListener('click', function(){
          var id = card.getAttribute('data-id');
          var type = card.getAttribute('data-type');
          if(type === 'frame') openStoreFrameById(id); else openStoreBubbleById(id);
        });
      });
    });
  });

  $('btnWalletSendGift').addEventListener('click', function(){
    openGiftSend('wallet', null, null, null);
  });

  // ---------------------------------------------------------
  // MI TIENDA: banner + fondo personalizables, y la lista de
  // lo que has publicado (que a la vez ya se ve en la tienda
  // general, porque es el mismo catálogo).
  // ---------------------------------------------------------
  $('btnWalletMyStore').addEventListener('click', function(){
    activatePanel('panel-my-store');
    loadMyStore();
  });
  $('btnMyStoreBack').addEventListener('click', function(){ activatePanel('panel-wallet'); });

  function loadMyStore(){
    supabase.from('profiles').select('store_banner_url, store_background_url').eq('id', currentUser.id).single().then(function(res){
      var p = res.data || {};
      $('myStoreBannerPreview').style.backgroundImage = p.store_banner_url ? 'url("'+p.store_banner_url+'")' : '';
      $('myStoreBgPreview').style.backgroundImage = p.store_background_url ? 'url("'+p.store_background_url+'")' : '';
    });
    Promise.all([
      supabase.from('frames').select('*').eq('creator_id', currentUser.id).order('created_at', { ascending:false }),
      supabase.from('chat_bubbles').select('*').eq('creator_id', currentUser.id).order('created_at', { ascending:false })
    ]).then(function(results){
      var items = (results[0].data||[]).concat(results[1].data||[]);
      $('myStoreEmpty').hidden = !!items.length;
      $('myStoreGrid').innerHTML = items.map(function(item){
        return '<div class="community-card store-card">' +
          '<div class="community-card-banner" style="background-image:url(&quot;'+escapeHtml(item.thumbnail_url||'')+'&quot;)"></div>' +
          '<div class="community-card-name">'+escapeHtml(item.name)+'</div>' +
          '<div class="store-card-foot"><span>'+item.minted_count+'/'+item.max_supply+' · '+(item.creator_stock||0)+' en tu monedero</span>' +
            '<button type="button" class="link-btn sc-edit-btn" data-id="'+escapeHtml(item.id)+'" data-type="'+(item.frame_png_url?'frame':'bubble')+'">Editar</button>' +
          '</div>' +
        '</div>';
      }).join('');
      qsa('.sc-edit-btn', $('myStoreGrid')).forEach(function(btn){
        btn.addEventListener('click', function(e){
          e.stopPropagation();
          var id = btn.getAttribute('data-id');
          var type = btn.getAttribute('data-type');
          var item = items.find(function(it){ return it.id === id; });
          if(item) openStoreEdit(type, item);
        });
      });
    });
  }

  $('btnPickMyStoreBanner').addEventListener('click', function(e){ e.stopPropagation(); $('myStoreBannerFile').click(); });
  $('myStoreBannerFile').addEventListener('change', function(){
    var file = this.files[0]; if(!file) return;
    uploadFiles([file], 'store-profile-banner').then(function(uploaded){
      supabase.from('profiles').update({ store_banner_url: uploaded[0].url }).eq('id', currentUser.id).then(function(){
        $('myStoreBannerPreview').style.backgroundImage = 'url("'+uploaded[0].url+'")';
        toast('Banner actualizado.');
      });
    });
  });
  $('btnPickMyStoreBg').addEventListener('click', function(e){ e.stopPropagation(); $('myStoreBgFile').click(); });
  $('myStoreBgFile').addEventListener('change', function(){
    var file = this.files[0]; if(!file) return;
    uploadFiles([file], 'store-profile-bg').then(function(uploaded){
      supabase.from('profiles').update({ store_background_url: uploaded[0].url }).eq('id', currentUser.id).then(function(){
        $('myStoreBgPreview').style.backgroundImage = 'url("'+uploaded[0].url+'")';
        toast('Fondo actualizado.');
      });
    });
  });
