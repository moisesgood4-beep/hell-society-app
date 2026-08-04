'use strict';


  /* =========================================================
     SUPABASE — el navegador YA NO habla directo con Supabase.
     window.supabase lo provee assets/js/api-client.js: una
     implementación compatible (mismo .from()/.rpc()/.auth/.storage)
     que reenvía todo a /api/... en nuestro propio backend. Ni la
     URL de Supabase ni ninguna clave viajan al cliente.
  ========================================================= */
  var supabase = window.supabase;

  /* =========================================================
     OAuth: errores que Google/Supabase mandan de vuelta en la
     URL (proveedor no habilitado en el proyecto, redirect URI
     no autorizada en Google Cloud Console, la persona cancela
     el consentimiento, etc.).
     Cuando esto pasa, Supabase NUNCA dispara un evento de auth
     ni un error de JS -- signInWithOAuth() ya terminó su trabajo
     hace rato (el error llega en el segundo viaje, el del
     regreso). En vez de eso agrega "?error=..." (o "#error=...")
     a la URL. Antes nada en el código leía esos parámetros: la
     persona solo veía la pantalla de login otra vez, como si el
     clic en "Google" no hubiera hecho nada -- fallo 100% en
     silencio, sin toast y sin nada en consola. Esto lo hace
     visible y limpia la URL para que un refresh no repita el
     mismo error.
  ========================================================= */
  (function reportOAuthRedirectError(){
    var qs = new URLSearchParams(window.location.search);
    var hs = new URLSearchParams(window.location.hash.replace(/^#/, ''));
    var err = qs.get('error') || hs.get('error');
    if(!err) return;
    var desc = qs.get('error_description') || hs.get('error_description') || err;
    try { desc = decodeURIComponent(desc.replace(/\+/g, ' ')); } catch(e){}
    console.error('[OAuth redirect] el proveedor devolvió un error al volver:', err, desc);
    history.replaceState(null, '', window.location.pathname);
    setTimeout(function(){ toast('No se pudo iniciar sesión con Google/GitHub: ' + desc); }, 0);
  })();

  var currentUser = null; // { id, username, email, ip, device, location, joinedAt, threadsCount, repliesCount }
  var suppressAuthListener = false; // evita que onAuthStateChange dispare doble al hacer login/registro manual

  // Si una petición a Supabase falla (red, CORS, bloqueador de anuncios, RLS)
  // y ese error no se captura en algún .catch, esto lo deja visible en la
  // consola en vez de fallar en silencio (p. ej. al tocar la ZCard).
  window.addEventListener('unhandledrejection', function(e){
    console.error('[unhandledrejection]', e.reason);
  });

  /* ---------- alto real de la pantalla (--vh) ----------
     100vh en móvil se recalcula cada vez que aparece/desaparece
     el teclado o la barra de direcciones, y eso es justo lo que
     causa que el fondo "suba y baje" y que las pantallas con
     inputs (login, DMs, comentarios) se vean distorsionadas.
     Usamos visualViewport (si existe) para fijar un --vh estable
     que representa el alto REALMENTE visible, y lo actualizamos
     solo cuando corresponde (no en cada micro-cambio). */
  (function setupRealViewportHeight(){
    var root = document.documentElement;
    function apply(){
      var h = (window.visualViewport && window.visualViewport.height) || window.innerHeight;
      root.style.setProperty('--vh', (h * 0.01) + 'px');
      root.style.setProperty('--app-height', h + 'px');
    }
    apply();
    if(window.visualViewport){
      window.visualViewport.addEventListener('resize', apply);
      window.visualViewport.addEventListener('scroll', apply);
    } else {
      window.addEventListener('resize', apply);
    }
    window.addEventListener('orientationchange', function(){ setTimeout(apply, 120); });
  })();

  /* ---------- helpers ---------- */
  function $(id){ return document.getElementById(id); }
  function qs(sel, ctx){ return (ctx||document).querySelector(sel); }
  function qsa(sel, ctx){ return Array.prototype.slice.call((ctx||document).querySelectorAll(sel)); }

  /* ---------- logo del planeta de inicio: se reimagina cada semana ----------
     Agrega más imágenes a este arreglo (assets/planet-logo-web.png,
     planet-logo-w2.png, ...) y rotarán automáticamente según el número de
     semana del año, sin marca de agua, sin tocar el HTML. */
  var WEEKLY_PLANET_LOGOS = [
    'assets/planet-logo-web.png'
  ];
  function isoWeekNumber(d){
    var date = new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()));
    date.setUTCDate(date.getUTCDate() + 4 - (date.getUTCDay() || 7));
    var yearStart = new Date(Date.UTC(date.getUTCFullYear(), 0, 1));
    return Math.ceil((((date - yearStart) / 86400000) + 1) / 7);
  }
  function applyWeeklyPlanetLogo(){
    var img = $('planetLogoImg');
    if(!img || !WEEKLY_PLANET_LOGOS.length) return;
    var week = isoWeekNumber(new Date());
    img.src = WEEKLY_PLANET_LOGOS[week % WEEKLY_PLANET_LOGOS.length];
  }
  applyWeeklyPlanetLogo();

  /* ---------- campo de estrellas flotantes detrás del inicio ---------- */
  (function initHomeStarField(){
    var field = $('homeStarField');
    if(!field) return;
    var STAR_COUNT = 46;
    var html = '';
    for(var i = 0; i < STAR_COUNT; i++){
      var top = (Math.random() * 100).toFixed(2);
      var left = (Math.random() * 100).toFixed(2);
      var size = (Math.random() * 2 + 1).toFixed(2);
      var dur = (Math.random() * 4 + 3).toFixed(2);
      var delay = (Math.random() * 5).toFixed(2);
      var drift = (Math.random() * 30 - 15).toFixed(1);
      html += '<span class="home-star" style="top:'+top+'%; left:'+left+'%; width:'+size+'px; height:'+size+'px; --dur:'+dur+'s; --delay:'+delay+'s; --drift:'+drift+'px;"></span>';
    }
    field.innerHTML = html;
  })();

  function timeAgo(iso){
    var diff = (Date.now() - new Date(iso).getTime()) / 1000;
    if(diff < 60) return 'hace instantes';
    if(diff < 3600) return 'hace ' + Math.floor(diff/60) + ' min';
    if(diff < 86400) return 'hace ' + Math.floor(diff/3600) + ' h';
    return 'hace ' + Math.floor(diff/86400) + ' d';
  }

  function initials(name){
    return (name||'?').trim().slice(0,2).toUpperCase();
  }

  // El @ (arroba) es el identificador único de cada cuenta: define la
  // URL de su perfil (/perfiles/:arroba) y se muestra debajo del nombre
  // en el perfil y en la ZCard. Solo una cuenta puede tener un @ dado.
  var HANDLE_MIN_LEN = 3;
  var HANDLE_MAX_LEN = 16;
  var HANDLE_PATTERN = /^[a-zA-Z0-9_]{3,16}$/;
  function isValidHandle(v){
    return typeof v === 'string' && HANDLE_PATTERN.test(v);
  }

  // Revisa en la base de datos si un @ ya está en uso ANTES de guardarlo,
  // para nunca dejar que dos cuentas terminen con el mismo @ (eso era lo
  // que causaba que, al elegir un @ ya tomado, la cuenta terminara
  // mezclada/confundida con la cuenta dueña original de ese @).
  // excludeUserId: al cambiar tu PROPIO @, no cuentes tu propia fila como "ocupado".
  function isHandleAvailable(val, excludeUserId){
    return supabase.from('profiles').select('id').ilike('username', val).limit(5).then(function(res){
      if(res.error) throw res.error;
      var rows = res.data || [];
      if(excludeUserId) rows = rows.filter(function(r){ return r.id !== excludeUserId; });
      return rows.length === 0;
    });
  }

  var AVATAR_COLORS = ['#7e22ce','#5b21b6','#9333ea','#4c1d95','#6d28d9'];
  function avatarColor(name){
    var h = 0;
    for(var i=0;i<(name||'').length;i++){ h = (h*31 + name.charCodeAt(i)) % 997; }
    return AVATAR_COLORS[h % AVATAR_COLORS.length];
  }

  // Convierte un color hex (#rgb o #rrggbb) a rgba(...) con la
  // transparencia que le pidas. Sirve para volver "glass" cualquier
  // color elegido por el usuario (pestañitas, etiquetas, etc.) sin
  // perder el tono que escogió.
  function hexToRgba(hex, alpha){
    hex = (hex || '').replace('#', '');
    if(hex.length === 3) hex = hex.split('').map(function(c){ return c + c; }).join('');
    if(!/^[0-9a-fA-F]{6}$/.test(hex)) hex = 'a855f7';
    var r = parseInt(hex.substr(0,2), 16);
    var g = parseInt(hex.substr(2,2), 16);
    var b = parseInt(hex.substr(4,2), 16);
    return 'rgba(' + r + ',' + g + ',' + b + ',' + (alpha == null ? 1 : alpha) + ')';
  }

  // Aplica una foto de perfil (si existe) o vuelve a las iniciales de color.
  function setAvatarEl(el, name, avatarUrl){
    if(!el) return;
    if(avatarUrl){
      el.style.backgroundImage = 'url(\'' + avatarUrl + '\')';
      el.style.backgroundSize = 'cover';
      el.style.backgroundPosition = 'center';
      el.style.backgroundColor = 'transparent';
      el.textContent = '';
    } else {
      el.style.backgroundImage = 'none';
      el.style.backgroundColor = avatarColor(name);
      el.textContent = initials(name);
    }
  }

  // Igual que setAvatarEl pero para generar el <span> como string en templates.
  /* =========================================================
     MARCOS GLOBALES. Antes el marco equipado (frame_png_url) solo se
     pintaba a mano en la vista de perfil. Como avatarSpanHtml() es la
     ÚNICA función que arma el HTML de un avatar en todo el sitio (feed,
     comentarios, chats, comunidades, chat de voz, etc.), agregamos la
     caché de marcos justo aquí: así con un solo cambio se ve el marco
     equipado de CADA persona en CUALQUIER lugar donde salga su foto,
     sin tener que tocar cada pantalla una por una.
     Funciona así: avatarSpanHtml ya deja marcado cada avatar con
     data-uid. La primera vez que se ve el uid de alguien, se encola su
     búsqueda (por lotes, un solo query cada 120ms sin importar cuántos
     avatares distintos aparecieron en ese render). Cuando llega la
     respuesta, se le pone la variable --avatar-frame-img a TODOS los
     elementos con ese data-uid que ya estén en el DOM (la regla CSS
     .avatar[data-frame-url]::after hace el resto). Si el usuario no
     tiene marco equipado, se guarda null en la caché para no volver a
     preguntar. */
  var frameCache = {};        // uid -> url del PNG del marco | null (sin marco)
  var framePendingUids = {};  // uids todavía no pedidos en este lote
  var frameBatchTimer = null;

  /* ---------------------------------------------------------
     FOTO AUTOCURATIVA. Antes avatarSpanHtml() SOLO pintaba la foto
     que le llegaba en el parámetro avatarUrl en el momento del
     render. Si ese valor todavía no estaba listo (por ejemplo,
     currentUser.avatarUrl no había terminado de cargar cuando se
     abrió un chat, o venía en un formato raro) el avatar se quedaba
     pegado con el círculo de color + iniciales PARA SIEMPRE, aunque
     la foto sí existiera en la base — eso es lo que se veía como
     "fondo azul" en vez de la foto en los chats. Ahora, igual que
     con los marcos, cada vez que aparece el uid de alguien se
     encola también una consulta de su avatar_url real; cuando
     llega la respuesta se corrige el fondo de TODOS los .avatar con
     ese data-uid que ya estén en el DOM, sin importar qué se haya
     pintado al toque. */
  var photoCache = {};        // uid -> avatar_url real (de profiles) | null

  function queueFrameLookup(uid){
    if(!uid) return;
    // Si ya sabíamos el marco/foto de este uid (por haberse pintado antes
    // en otra parte del sitio), aplícalo YA al elemento que acaba de
    // llamar esta función, en vez de asumir que ya está aplicado. Esto es
    // lo que hacía falta para que el marco apareciera en la ZCard, en el
    // avatar de ajustes, en "Meet" y en cualquier otro avatar que se
    // pinta a mano después del primer render (avatarSpanHtml sí lo hace
    // solo, pero estos otros lugares solo ponen data-uid y llaman aquí).
    if(frameCache.hasOwnProperty(uid)) applyFrameToDom(uid, frameCache[uid]);
    if(photoCache.hasOwnProperty(uid)) applyPhotoToDom(uid, photoCache[uid]);
    if((frameCache.hasOwnProperty(uid) && photoCache.hasOwnProperty(uid)) || framePendingUids[uid]) return;
    framePendingUids[uid] = true;
    if(frameBatchTimer) clearTimeout(frameBatchTimer);
    frameBatchTimer = setTimeout(flushFrameLookups, 120);
  }

  function flushFrameLookups(){
    frameBatchTimer = null;
    var uids = Object.keys(framePendingUids);
    framePendingUids = {};
    if(!uids.length || typeof supabase === 'undefined') return;
    Promise.all([
      supabase.from('user_frames').select('user_id, frames(frame_png_url)').eq('equipped', true).in('user_id', uids),
      supabase.from('profiles').select('id, avatar_url').in('id', uids)
    ]).then(function(results){
      var frameRes = results[0], photoRes = results[1];
      var foundFrames = {};
      (frameRes.data || []).forEach(function(row){
        foundFrames[row.user_id] = (row.frames && row.frames.frame_png_url) ? row.frames.frame_png_url : null;
      });
      var foundPhotos = {};
      (photoRes.data || []).forEach(function(row){
        foundPhotos[row.id] = row.avatar_url || null;
      });
      uids.forEach(function(uid){
        frameCache[uid] = foundFrames.hasOwnProperty(uid) ? foundFrames[uid] : null;
        photoCache[uid] = foundPhotos.hasOwnProperty(uid) ? foundPhotos[uid] : null;
        applyFrameToDom(uid, frameCache[uid]);
        applyPhotoToDom(uid, photoCache[uid]);
      });
    }).catch(function(){
      uids.forEach(function(uid){ frameCache[uid] = null; photoCache[uid] = null; });
    });
  }

  function frameUrlAttrString(url){
    return ' data-frame-url="1" style="--avatar-frame-img:url(&quot;'+encodeURI(url).replace(/"/g,'%22').replace(/'/g,'%27')+'&quot;)"';
  }

  function applyFrameToDom(uid, frameUrl){
    var sel = '.avatar[data-uid="'+(window.CSS && CSS.escape ? CSS.escape(uid) : uid)+'"]';
    qsa(sel, document).forEach(function(el){
      if(frameUrl){
        el.setAttribute('data-frame-url', '1');
        el.style.setProperty('--avatar-frame-img', 'url("'+encodeURI(frameUrl).replace(/"/g,'%22').replace(/'/g,'%27')+'")');
      } else {
        el.removeAttribute('data-frame-url');
        el.style.removeProperty('--avatar-frame-img');
      }
    });
  }

  // Antes exigíamos que avatarUrl empezara EXACTO con "https://" para
  // pintar la foto; cualquier otra forma válida (protocolo relativo
  // "//...", "http://", con querystring firmado, etc.) se rechazaba y
  // se quedaba en iniciales para siempre. Esto es lo que causaba fotos
  // "fantasma" en algunos chats: la foto sí existía en la base, pero
  // no pasaba el regex.
  function looksLikeImageUrl(u){
    return !!u && /^(https?:)?\/\//i.test(u);
  }

  // Corrige el fondo de un avatar ya pintado en el DOM si la foto real
  // (recién llegada de profiles) no coincide con lo que se ve. No toca
  // nada si ya estaba bien, para no parpadear de más.
  function applyPhotoToDom(uid, avatarUrl){
    if(!looksLikeImageUrl(avatarUrl)) return; // sin foto real: dejamos las iniciales
    var sel = '.avatar[data-uid="'+(window.CSS && CSS.escape ? CSS.escape(uid) : uid)+'"]';
    var safeUrl = 'url("'+encodeURI(avatarUrl).replace(/"/g,'%22').replace(/'/g,'%27')+'")';
    qsa(sel, document).forEach(function(el){
      // Cuando el avatar se pintó primero con iniciales (sin foto lista
      // todavía), el color de fondo de esas iniciales quedaba puesto
      // como "background" en línea. Si luego corregíamos SOLO
      // backgroundImage/Size/Position (sin tocar backgroundColor), ese
      // color viejo se seguía viendo detrás de cualquier parte
      // transparente de la foto/marco real — eso era el "fondo azul/
      // morado" raro encima de la foto en los chats. Por eso acá
      // siempre se limpia backgroundColor también, no solo la imagen.
      if(el.style.backgroundImage === safeUrl && el.style.backgroundColor === 'transparent') return;
      el.style.backgroundImage = safeUrl;
      el.style.backgroundSize = 'cover';
      el.style.backgroundPosition = 'center';
      el.style.backgroundColor = 'transparent';
      el.textContent = '';
    });
  }

  function avatarSpanHtml(name, avatarUrl, extraClass, uid){
    var cls = 'avatar' + (extraClass ? ' ' + extraClass : '') + (uid ? ' avatar-link' : '');
    var uidAttr = uid ? ' data-uid="'+escapeHtml(uid)+'"' : '';
    var frameAttr = '';
    if(uid){
      if(frameCache.hasOwnProperty(uid)){
        if(frameCache[uid]) frameAttr = frameUrlAttrString(frameCache[uid]);
      }
      // Siempre se encola (incluso si ya llegó el marco): así se pide/
      // corrige también la foto real por si el avatarUrl recibido acá
      // no era válido todavía.
      queueFrameLookup(uid);
      if(!looksLikeImageUrl(avatarUrl) && photoCache.hasOwnProperty(uid) && photoCache[uid]){
        avatarUrl = photoCache[uid];
      }
    }
    if(looksLikeImageUrl(avatarUrl)){
      return '<span class="'+cls+'"'+uidAttr+frameAttr+' style="background-image:url(&quot;'+encodeURI(avatarUrl).replace(/"/g,'%22').replace(/'/g,'%27')+'&quot;);background-size:cover;background-position:center;"></span>';
    }
    return '<span class="'+cls+'"'+uidAttr+frameAttr+' style="background:'+avatarColor(name)+'">'+escapeHtml(initials(name))+'</span>';
  }

  /* ---------------------------------------------------------
     BURBUJAS DE CHAT GLOBALES. Mismo patrón que los marcos: la
     burbuja equipada (chat_bubbles.bubble_png_url vía
     user_chat_bubbles.equipped) se pedía y guardaba en la tienda,
     pero nunca se aplicaba a los mensajes reales — por eso al
     equipar una burbuja no pasaba nada al escribir. chatMsgBodyOpenTag()
     es la función que arman los mensajes de DM y de comunidades para
     el contenedor del mensaje (chat-msg-body); igual que con
     avatarSpanHtml, deja el data-uid puesto y la CSS var
     --chat-bubble-img se aplica sola cuando llega la respuesta
     (.chat-msg-body[data-bubble-url] en el CSS hace el resto). */
  var bubbleCache = {};        // uid -> url del PNG de la burbuja | null
  var bubblePendingUids = {};
  var bubbleBatchTimer = null;

  function queueBubbleLookup(uid){
    if(!uid) return;
    if(bubbleCache.hasOwnProperty(uid)){ applyBubbleToDom(uid, bubbleCache[uid]); return; }
    if(bubblePendingUids[uid]) return;
    bubblePendingUids[uid] = true;
    if(bubbleBatchTimer) clearTimeout(bubbleBatchTimer);
    bubbleBatchTimer = setTimeout(flushBubbleLookups, 120);
  }

  function flushBubbleLookups(){
    bubbleBatchTimer = null;
    var uids = Object.keys(bubblePendingUids);
    bubblePendingUids = {};
    if(!uids.length || typeof supabase === 'undefined') return;
    supabase.from('user_chat_bubbles').select('user_id, chat_bubbles(bubble_png_url)').eq('equipped', true).in('user_id', uids)
      .then(function(res){
        var found = {};
        (res.data || []).forEach(function(row){
          found[row.user_id] = (row.chat_bubbles && row.chat_bubbles.bubble_png_url) ? row.chat_bubbles.bubble_png_url : null;
        });
        uids.forEach(function(uid){
          bubbleCache[uid] = found.hasOwnProperty(uid) ? found[uid] : null;
          applyBubbleToDom(uid, bubbleCache[uid]);
        });
      }).catch(function(){
        uids.forEach(function(uid){ bubbleCache[uid] = null; });
      });
  }

  function bubbleUrlAttrString(url){
    return ' data-bubble-url="1" style="--chat-bubble-img:url(&quot;'+encodeURI(url).replace(/"/g,'%22').replace(/'/g,'%27')+'&quot;)"';
  }

  function applyBubbleToDom(uid, bubbleUrl){
    var sel = '.chat-msg-body[data-uid="'+(window.CSS && CSS.escape ? CSS.escape(uid) : uid)+'"]';
    qsa(sel, document).forEach(function(el){
      if(bubbleUrl){
        el.setAttribute('data-bubble-url', '1');
        el.style.setProperty('--chat-bubble-img', 'url("'+encodeURI(bubbleUrl).replace(/"/g,'%22').replace(/'/g,'%27')+'")');
      } else {
        el.removeAttribute('data-bubble-url');
        el.style.removeProperty('--chat-bubble-img');
      }
    });
  }

  // Arma el <div class="chat-msg-body"> de un mensaje (DM o comunidad)
  // con el data-uid + la burbuja equipada de quien lo envió, si tiene.
  // ÚSALA en vez de escribir '<div class="chat-msg-body">' a mano para
  // que la burbuja del remitente salga sola en cualquier chat.
  function chatMsgBodyOpenTag(uid){
    var uidAttr = uid ? ' data-uid="'+escapeHtml(uid)+'"' : '';
    var bubbleAttr = '';
    if(uid){
      if(bubbleCache.hasOwnProperty(uid)){
        if(bubbleCache[uid]) bubbleAttr = bubbleUrlAttrString(bubbleCache[uid]);
      } else {
        queueBubbleLookup(uid);
      }
    }
    return '<div class="chat-msg-body"'+uidAttr+bubbleAttr+'>';
  }

  // Insignia de cuenta verificada/admin para poner junto al nombre de
  // usuario. Reutilizable en perfil, Z-Card y cualquier otro lugar que
  // muestre un nombre de usuario.
  // `role` (permiso de admin) y `verified` (insignia de verificado) son
  // independientes entre sí: una cuenta admin puede o no estar
  // verificada, y una cuenta verificada puede o no ser admin. Por eso
  // cada uno se dibuja por su lado y pueden aparecer los dos a la vez.
  function roleBadgeHtml(role, verified){
    var html = '';
    if(role === 'admin') html += '<span class="role-badge role-badge-admin" title="Cuenta admin">⚙</span>';
    if(verified) html += '<img class="role-badge role-badge-verified" src="assets/badge-verified.png" alt="Verificado" title="Cuenta verificada">';
    return html;
  }

  // Ícono de moneda (Estrellas / Coin) usando el arte real en vez de
  // emoji. Reutilizable en cualquier lugar que muestre saldo, precios
  // o regalos de moneda: tienda, monedero, regalos, admin, etc.
  function coinIconHtml(type){
    return type === 'coin'
      ? '<img class="coin-icon" src="assets/currency/coin-coin.png" alt="Coin">'
      : '<img class="coin-icon" src="assets/currency/coin-estrellas.png" alt="Estrellas">';
  }

  function toast(msg){
    var el = document.createElement('div');
    el.className = 'toast';
    el.textContent = msg;
    $('toastContainer').appendChild(el);
    setTimeout(function(){
      el.style.transition = 'opacity .3s ease';
      el.style.opacity = '0';
      setTimeout(function(){ el.remove(); }, 300);
    }, 3200);
  }

  // Registra el inicio de sesión de hoy (una sola vez por día, sin
  // importar cuántas veces se recargue la página) y avanza la racha.
  // La cuenta real vive en la base (record_login_streak(), ver
  // SQL/2026-07-31-achievements.sql) para que no se pueda falsear
  // desde el cliente ni se rompa por relojes distintos.
  function recordLoginStreak(uid){
    if(!uid) return Promise.resolve();
    return supabase.rpc('record_login_streak').then(function(res){
      if(!res.error && typeof res.data === 'number' && res.data >= 7) awardAchievement(uid, 'streak_7');
    }).catch(function(){});
  }

  // ---------- logros ----------
  // Desbloquea un logro por su "code" (ver seed en sql/achievements.sql) para
  // el usuario dado, sin duplicarlo si ya lo tiene. Se puede llamar cada vez
  // que ocurre la acción relevante (seguir a alguien, comentar, dar like...):
  // esta función se encarga de comprobar primero si ya existe.
  function awardAchievement(uid, code){
    if(!uid || !code) return Promise.resolve();
    return supabase.from('achievements').select('id,name,icon').eq('code', code).maybeSingle().then(function(res){
      if(res.error || !res.data) return;
      var achId = res.data.id;
      return supabase.from('user_achievements').select('id').eq('user_id', uid).eq('achievement_id', achId).then(function(existing){
        if(!existing.error && existing.data && existing.data.length > 0) return; // ya lo tiene
        return supabase.from('user_achievements').insert({ user_id: uid, achievement_id: achId, earned_at: new Date().toISOString() }).then(function(insRes){
          if(!insRes.error && currentUser && uid === currentUser.id){
            toast('🏆 Logro desbloqueado: ' + res.data.icon + ' ' + res.data.name);
          }
        });
      });
    }).catch(function(){});
  }

  // Marca handle_set = true justo después del registro, sin importar si
  // el proyecto exige confirmar el correo (en ese caso todavía no hay
  // sesión). Reintenta porque el trigger que crea la fila en "profiles"
  // puede tardar un instante en insertarla la primera vez. Sin esto, a
  // las cuentas nuevas se les volvía a pedir el @ en su primer login,
  // como si fueran cuentas viejas anteriores a esta función.
  function markHandleSet(userId, name, attempt){
    var patch = { handle_set: true };
    if(name) patch.name = name;
    return supabase.from('profiles').update(patch).eq('id', userId).select('id').then(function(res){
      var updated = !res.error && res.data && res.data.length > 0;
      if(updated) awardAchievement(userId, 'welcome');
      if(!updated && (attempt||0) < 5){
        return new Promise(function(resolve){ setTimeout(resolve, 500); })
          .then(function(){ return markHandleSet(userId, name, (attempt||0)+1); });
      }
    }).catch(function(){});
  }

  /* =========================================================
     ADJUNTOS — subida a Supabase Storage (bucket "attachments").
     No añadimos columnas nuevas a threads/posts: la metadata de
     cada archivo (url, nombre, tipo, tamaño) se guarda como un
     bloque JSON oculto al final del "body", delimitado por
     <!--ATTACH:...-->, y se separa del texto visible al renderizar.
  ========================================================= */
  var ATTACH_BUCKET = 'attachments';
  var MAX_ATTACH_FILES = 5;
  var MAX_ATTACH_SIZE = 50 * 1024 * 1024; // 50MB

  function escapeHtml(s){
    return String(s==null ? '' : s).replace(/[&<>"']/g, function(c){
      return {'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c];
    });
  }

  // Devuelve el HTML del ícono de un logro: si tiene icon_url (medalla
  // diseñada) muestra la imagen; si no, cae al emoji de "icon" como
  // antes, para no romper logros viejos que no tengan imagen todavía.
  function achievementIconHtml(a, extraClass){
    if(!a) return '';
    var cls = 'achv-icon-img' + (extraClass ? ' ' + extraClass : '');
    if(a.icon_url) return '<img class="'+cls+'" src="'+escapeHtml(a.icon_url)+'" alt="'+escapeHtml(a.name||'')+'">';
    return escapeHtml(a.icon || '');
  }

  // Genera un slug URL-safe a partir de un texto (título de hilo, nombre
  // de archivo, etc). Se le añade siempre un sufijo aleatorio corto para
  // evitar choques entre dos títulos/archivos iguales.
  function slugify(text){
    var base = String(text || '')

      .toLowerCase()
      .normalize('NFD').replace(/[\u0300-\u036f]/g, '') // quita acentos
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/(^-+|-+$)/g, '')
      .slice(0, 60);
    var suffix = Math.random().toString(36).slice(2, 8);
    return (base || 'item') + '-' + suffix;
  }

  function formatSize(bytes){
    if(bytes==null) return '';
    if(bytes < 1024) return bytes + ' B';
    if(bytes < 1024*1024) return (bytes/1024).toFixed(1) + ' KB';
    return (bytes/1024/1024).toFixed(1) + ' MB';
  }

  function encodeAttachments(list){
    return (list && list.length) ? '\n<!--ATTACH:' + JSON.stringify(list) + '-->' : '';
  }

  function parseAttachments(body){
    var text = body || '';
    var attachments = [];
    var m = text.match(/<!--ATTACH:([\s\S]*?)-->/);
    if(m){
      try{ attachments = JSON.parse(m[1]) || []; }catch(e){ attachments = []; }
      text = text.slice(0, m.index) + text.slice(m.index + m[0].length);
    }
    return { text: text.replace(/\s+$/,''), attachments: attachments };
  }

  var ICON_CLIP_SM = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M21.44 11.05 12.25 20.24a5.5 5.5 0 0 1-7.78-7.78l8.9-8.9a3.5 3.5 0 1 1 4.95 4.95l-8.9 8.9a1.5 1.5 0 0 1-2.12-2.12l7.78-7.78"/></svg>';
  var ICON_IMG_SM = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="M21 15l-5-5L5 21"/></svg>';
  var ICON_FILE_SM = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/></svg>';

  function renderAttachments(list){
    if(!list || !list.length) return '';
    return '<div class="attach-gallery">' + list.map(function(a){
      if(a.type && a.type.indexOf('image/') === 0){
        return '<a class="attach-image" href="/archivos/'+encodeURIComponent(a.slug||'')+'" data-file-slug="'+escapeHtml(a.slug||'')+'"><img src="'+a.url+'" alt="'+escapeHtml(a.name)+'" loading="lazy"></a>';
      }
      return '<a class="attach-file" href="/archivos/'+encodeURIComponent(a.slug||'')+'" data-file-slug="'+escapeHtml(a.slug||'')+'">' + ICON_FILE_SM +
        '<span class="attach-chip-name">'+escapeHtml(a.name)+'</span>' +
        '<span class="attach-file-size">'+formatSize(a.size)+'</span></a>';
    }).join('') + '</div>';
  }

  // Sube archivos a Storage bajo prefix/timestamp_indice_nombre y
  // devuelve [{url,name,type,size}]. Requiere un bucket público
  // llamado "attachments" con políticas RLS que permitan insert
  // a usuarios autenticados (ver notas de configuración del foro).
  function uploadFiles(files, prefix){
    var arr = Array.prototype.slice.call(files);
    return arr.reduce(function(promise, file){
      return promise.then(function(acc){
        var safeName = file.name.replace(/[^a-zA-Z0-9._-]/g, '_');
        var path = prefix + '/' + Date.now() + '_' + Math.random().toString(36).slice(2,7) + '_' + safeName;
        return supabase.storage.from(ATTACH_BUCKET).upload(path, file, {
          upsert: false,
          contentType: file.type || 'application/octet-stream'
        }).then(function(res){
          if(res.error) throw res.error;
          var pub = supabase.storage.from(ATTACH_BUCKET).getPublicUrl(path);
          acc.push({ url: pub.data.publicUrl, name: file.name, type: file.type, size: file.size, slug: slugify(file.name.replace(/\.[^.]+$/,'')) });
          return acc;
        });
      });
    }, Promise.resolve([]));
  }

  // Widget reutilizable de selección de archivos (compose y respuestas).
  // container debe incluir: input.attach-input, button.attach-trigger,
  // div.attach-chips. Soporta click-to-browse y drag & drop.
  function initAttachPicker(container){
    var input = container.querySelector('.attach-input');
    var btn = container.querySelector('.attach-trigger');
    var chips = container.querySelector('.attach-chips');
    var files = [];

    function render(){
      chips.innerHTML = files.map(function(f, i){
        var icon = (f.type && f.type.indexOf('image/')===0) ? ICON_IMG_SM : ICON_FILE_SM;
        return '<span class="attach-chip">' + icon +
          '<span class="attach-chip-name">'+escapeHtml(f.name)+'</span>' +
          '<span class="attach-chip-size">'+formatSize(f.size)+'</span>' +
          '<button type="button" class="attach-chip-remove" data-i="'+i+'" aria-label="Quitar">&times;</button></span>';
      }).join('');
      qsa('.attach-chip-remove', chips).forEach(function(b){
        b.addEventListener('click', function(){ files.splice(+b.getAttribute('data-i'), 1); render(); });
      });
    }

    function addFiles(list){
      Array.prototype.slice.call(list).forEach(function(f){
        if(files.length >= MAX_ATTACH_FILES){ toast('Máximo ' + MAX_ATTACH_FILES + ' archivos por publicación.'); return; }
        if(!f.type || (f.type.indexOf('image/') !== 0 && f.type.indexOf('video/') !== 0)){ toast('"' + f.name + '" no es una foto, video o GIF. Solo se aceptan esos formatos.'); return; }
        if(f.size > MAX_ATTACH_SIZE){ toast('"' + f.name + '" supera 50MB y no se adjuntó.'); return; }
        files.push(f);
      });
      render();
    }

    btn.addEventListener('click', function(){ input.click(); });
    input.addEventListener('change', function(){ addFiles(input.files); input.value = ''; });
    container.addEventListener('dragover', function(e){ e.preventDefault(); container.classList.add('drag'); });
    container.addEventListener('dragleave', function(){ container.classList.remove('drag'); });
    container.addEventListener('drop', function(e){
      e.preventDefault(); container.classList.remove('drag');
      if(e.dataTransfer && e.dataTransfer.files) addFiles(e.dataTransfer.files);
    });

    return {
      getFiles: function(){ return files; },
      reset: function(){ files = []; render(); }
    };
  }

  /* =========================================================
     PANELES INTERNOS DE LA APP (Inicio, Chats, Comunidades,
     Círculos, etc.). Antes cada pantalla apagaba "a mano" solo
     los paneles con los que ella misma sabía que podía chocar,
     así que si venías de un panel que esa pantalla no conocía
     (ej. entrar a Círculos y luego tocar "Chats"), ese panel
     viejo se quedaba con la clase "active" puesta y los dos
     quedaban visibles pisados uno encima/debajo del otro. Con
     activatePanel() como único punto de entrada, SIEMPRE se
     apagan TODOS los paneles y se prende solo el que toca, sin
     importar de dónde se venga.
  ========================================================= */
  var ALL_PANELS = [
    'panel-list','panel-thread','panel-communities','panel-community-detail',
    'panel-messages','panel-conversation','panel-group-detail',
    'panel-circles','panel-circle-detail','panel-meet-session',
    'panel-store','panel-store-detail','panel-wallet','panel-my-store','panel-search',
    'panel-notifications'
  ];
  function activatePanel(activeId){
    ALL_PANELS.forEach(function(id){
      var el = $(id);
      if(el) el.classList.toggle('active', id === activeId);
    });
  }

  /* ---------- view router ---------- */
  var VIEWS = ['landing','login','register','onboarding','app','banned'];
  function showView(name){
    VIEWS.forEach(function(v){
      var el = $('view-'+v);
      if(el) el.classList.toggle('active', v===name);
    });
    VIEWS.forEach(function(v){
      document.body.classList.remove('state-'+v);
      document.documentElement.classList.remove('state-'+v);
    });
    document.body.classList.add('state-'+name);
    document.documentElement.classList.add('state-'+name);
    window.scrollTo(0,0);

    // Login y registro tienen su propia ruta dentro del mismo dominio
    // (/login, /registro), en vez de vivir indistinguibles bajo "/" junto
    // con el resto del sitio. Si se viene de esas rutas hacia la landing
    // o hacia adentro de la app (login exitoso), la URL vuelve a la raíz.
    if(name === 'login'){
      if(location.pathname !== '/login') history.pushState({view:'login'}, '', '/login');
    } else if(name === 'register'){
      if(location.pathname !== '/registro') history.pushState({view:'register'}, '', '/registro');
    } else if(location.pathname === '/login' || location.pathname === '/registro'){
      history.pushState({view: name === 'app' ? 'list' : 'landing'}, '', '/');
    }
  }

  /* =========================================================
     DEVICE / NETWORK METADATA COLLECTION (for registration)
     - IP + approximate location: public IP geolocation API,
       called directly from the visitor's browser.
     - Device: parsed from the browser's own User-Agent string
       (browsers don't expose an exact hardware model to JS —
       this is the closest approximation available client-side).
  ========================================================= */
  function detectDevice(){
    var ua = navigator.userAgent || '';
    var os = 'Sistema desconocido';
    if(/Windows/i.test(ua)) os = 'Windows';
    else if(/Mac OS X/i.test(ua)) os = 'macOS';
    else if(/Android/i.test(ua)) os = 'Android';
    else if(/iPhone|iPad|iPod/i.test(ua)) os = 'iOS';
    else if(/Linux/i.test(ua)) os = 'Linux';

    var browser = 'Navegador desconocido';
    if(/Edg\//i.test(ua)) browser = 'Edge';
    else if(/Chrome\//i.test(ua) && !/OPR\//i.test(ua)) browser = 'Chrome';
    else if(/Firefox\//i.test(ua)) browser = 'Firefox';
    else if(/Safari\//i.test(ua) && !/Chrome/i.test(ua)) browser = 'Safari';

    var type = /Mobi/i.test(ua) ? 'móvil' : 'escritorio';
    var screenRes = (window.screen && window.screen.width) ? (window.screen.width+'×'+window.screen.height) : 'n/d';

    return os + ' · ' + browser + ' (' + type + ') · ' + screenRes;
  }

  function fetchIpAndLocation(){
    return fetch('https://ipapi.co/json/', {cache:'no-store'})
      .then(function(r){ if(!r.ok) throw new Error('bad response'); return r.json(); })
      .then(function(data){
        return {
          ip: data.ip || 'No disponible',
          location: [data.city, data.region, data.country_name].filter(Boolean).join(', ') || 'No disponible'
        };
      })
      .catch(function(){
        // fallback: at least try to get the IP alone
        return fetch('https://api.ipify.org?format=json')
          .then(function(r){ return r.json(); })
          .then(function(d){ return { ip: d.ip || 'No disponible', location: 'No disponible' }; })
          .catch(function(){ return { ip: 'No disponible', location: 'No disponible' }; });
      });
  }

