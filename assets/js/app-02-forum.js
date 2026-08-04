'use strict';

  /* ---------- CATEGORIES / THREADS (cargados desde Supabase) ---------- */
  var CATEGORIES = [];
  var THREADS = [];

  function hoursAgo(h){ return new Date(Date.now() - h*3600*1000).toISOString(); } // aún usado por el compose local

  // Convierte una fila de "threads" (+ profiles.username) al formato que ya
  // usa el resto de la UI ({category, author, time, posts, ...})
  function mapThreadRow(row){
    return {
      id: row.id,
      slug: row.slug,
      category: row.category_id,
      pinned: row.pinned,
      title: row.title,
      author: 'usuario', // se completa con el username real en loadThreadAuthors()
      authorId: row.author_id,
      authorAvatar: null, // se completa con el avatar real en loadThreadAuthors()
      time: row.created_at,
      replies: row.replies,
      views: row.views,
      tags: row.tags || [],
      excerpt: row.excerpt,
      coverImage: row.cover_image_url || null,
      coverImages: row.cover_images || [],
      circleId: row.circle_id || null,
      circleName: row.circles ? row.circles.name : null,
      postType: row.post_type === 'info' ? 'info' : 'normal',
      posts: null // se cargan bajo demanda al abrir el hilo (ver openThread)
    };
  }

  function loadCategories(){
    return supabase.from('categories').select('*').then(function(res){
      if(res.error){ toast('No se pudieron cargar las categorías.'); return; }
      CATEGORIES = res.data;
    });
  }

  var THREAD_LIKES = {}; // { threadId: { count, likedByMe } }

  // NOTA: igual que con los círculos (ver loadThreadCircleNames), NO le
  // pedimos a Supabase que una threads con profiles en la misma consulta
  // (select('*, profiles(...)')). Ese "embed" depende de que la relación
  // (foreign key) esté perfecta en la base de datos; si no lo está,
  // Supabase rechaza la consulta COMPLETA y ningún hilo carga, aunque sí
  // existan hilos. Por eso separamos: 1) traemos los hilos solos, 2)
  // traemos los perfiles de los autores aparte y los cruzamos a mano.
  function loadThreads(){
    return supabase
      .from('threads')
      .select('*')
      .order('pinned', {ascending:false})
      .order('created_at', {ascending:false})
      .then(function(res){
        if(res.error){ toast('No se pudieron cargar las publicaciones.'); return; }
        THREADS = res.data.map(mapThreadRow);
        return Promise.all([loadThreadAuthors(), loadThreadCircleNames(), loadThreadLikes()]);
      });
  }

  function loadThreadAuthors(){
    var authorIds = THREADS.map(function(t){ return t.authorId; }).filter(function(id){ return id; });
    authorIds = authorIds.filter(function(id, i){ return authorIds.indexOf(id) === i; });
    if(!authorIds.length) return Promise.resolve();
    return supabase.from('profiles').select('id, username, avatar_url, name_color, role, verified').in('id', authorIds).then(function(res){
      if(res.error) return; // si falla, los hilos igual se muestran (con autor "usuario" por defecto)
      var profileMap = {};
      (res.data || []).forEach(function(p){ profileMap[p.id] = p; });
      THREADS.forEach(function(t){
        var p = profileMap[t.authorId];
        if(p){ t.author = p.username; t.authorAvatar = p.avatar_url; t.authorNameColor = p.name_color; t.authorRole = p.role; t.authorVerified = p.verified; }
      });
    });
  }

  // Trae los nombres de los círculos por separado, en vez de pedirle a
  // Supabase que los una automáticamente (select('*, circles(name)')).
  // Ese "embed" depende de que la relación (llave foránea) esté bien
  // configurada en la base de datos; si no lo está, Supabase rechaza la
  // consulta COMPLETA y ningún hilo carga. Haciéndolo aparte, un problema
  // con los círculos nunca vuelve a tumbar el feed entero.
  function loadThreadCircleNames(){
    var circleIds = THREADS.map(function(t){ return t.circleId; }).filter(function(id){ return id; });
    circleIds = circleIds.filter(function(id, i){ return circleIds.indexOf(id) === i; });
    if(!circleIds.length) return Promise.resolve();
    return supabase.from('circles').select('id, name').in('id', circleIds).then(function(res){
      if(res.error) return; // si la tabla/columna todavía no existe, seguimos sin la banderita, sin romper nada
      var nameMap = {};
      (res.data || []).forEach(function(c){ nameMap[c.id] = c.name; });
      THREADS.forEach(function(t){ if(t.circleId && nameMap[t.circleId]) t.circleName = nameMap[t.circleId]; });
    });
  }

  function loadThreadLikes(){
    var ids = THREADS.map(function(t){ return t.id; });
    if(!ids.length) return Promise.resolve();
    return supabase.from('thread_likes').select('thread_id, user_id').in('thread_id', ids).then(function(res){
      THREAD_LIKES = {};
      ids.forEach(function(id){ THREAD_LIKES[id] = { count:0, likedByMe:false }; });
      (res.data || []).forEach(function(row){
        THREAD_LIKES[row.thread_id].count++;
        if(currentUser && row.user_id === currentUser.id) THREAD_LIKES[row.thread_id].likedByMe = true;
      });
    });
  }

  function toggleThreadLike(threadId){
    if(!currentUser){ toast('Inicia sesión para reaccionar.'); return; }
    var state = THREAD_LIKES[threadId] || { count:0, likedByMe:false };
    var wasLiked = state.likedByMe;
    // optimista: refleja el cambio ya mismo, y lo revierte si falla
    state.likedByMe = !wasLiked;
    state.count += wasLiked ? -1 : 1;
    THREAD_LIKES[threadId] = state;
    renderThreadList();
    var query = wasLiked
      ? supabase.from('thread_likes').delete().eq('thread_id', threadId).eq('user_id', currentUser.id)
      : supabase.from('thread_likes').insert({ thread_id: threadId, user_id: currentUser.id });
    query.then(function(res){
      if(res.error){
        state.likedByMe = wasLiked;
        state.count += wasLiked ? 1 : -1;
        renderThreadList();
      } else if(!wasLiked){
        awardAchievement(currentUser.id, 'first_like');
      }
    });
  }

  function loadThreadPosts(threadId){
    return supabase
      .from('posts')
      .select('*')
      .eq('thread_id', threadId)
      .order('created_at', {ascending:true})
      .then(function(res){
        if(res.error){ toast('No se pudieron cargar las respuestas.'); return []; }
        var posts = res.data.map(function(p){
          return { id: p.id, author: 'usuario', authorId: p.author_id, authorAvatar: null, authorNameColor: null, authorRole: null, authorVerified: null, time: p.created_at, body: p.body };
        });
        var authorIds = posts.map(function(p){ return p.authorId; }).filter(function(id){ return id; });
        authorIds = authorIds.filter(function(id, i){ return authorIds.indexOf(id) === i; });
        if(!authorIds.length) return posts;
        return supabase.from('profiles').select('id, username, avatar_url, name_color, role, verified').in('id', authorIds).then(function(pRes){
          if(pRes.error) return posts; // sin nombres reales, pero las respuestas igual se muestran
          var map = {};
          (pRes.data || []).forEach(function(p){ map[p.id] = p; });
          posts.forEach(function(p){
            var prof = map[p.authorId];
            if(prof){ p.author = prof.username; p.authorAvatar = prof.avatar_url; p.authorNameColor = prof.name_color; p.authorRole = prof.role; p.authorVerified = prof.verified; }
          });
          return posts;
        });
      });
  }

  var state = { category:'all', sort:'recent', query:'', suppressPush:false };

  // ---------- enrutado con URLs bonitas ----------
  function parseRoute(pathname){
    var m;
    if((m = pathname.match(/^\/temas\/([^\/]+)\/?$/))) return { type:'thread', slug: decodeURIComponent(m[1]) };
    if((m = pathname.match(/^\/perfiles\/([^\/]+)\/?$/))) return { type:'profile', username: decodeURIComponent(m[1]) };
    if((m = pathname.match(/^\/archivos\/([^\/]+)\/?$/))) return { type:'file', slug: decodeURIComponent(m[1]) };
    if((m = pathname.match(/^\/comunidades\/([^\/]+)\/?$/))) return { type:'community', slug: decodeURIComponent(m[1]) };
    if(pathname.match(/^\/comunidades\/?$/)) return { type:'communities' };
    if((m = pathname.match(/^\/grupos\/([^\/]+)\/?$/))) return { type:'group', slug: decodeURIComponent(m[1]) };
    if((m = pathname.match(/^\/mensajes\/([^\/]+)\/?$/))) return { type:'conversation', id: decodeURIComponent(m[1]) };
    if((m = pathname.match(/^\/circulos\/([^\/]+)\/?$/))) return { type:'circle', slug: decodeURIComponent(m[1]) };
    if(pathname.match(/^\/notificaciones\/?$/)) return { type:'notifications' };
    if(pathname.match(/^\/monedero\/?$/)) return { type:'wallet' };
    if(pathname.match(/^\/tienda\/?$/)) return { type:'store' };
    return null;
  }
  var pendingRoute = parseRoute(location.pathname);

  function resolveThreadBySlug(slug){
    var existing = THREADS.filter(function(x){ return x.slug === slug; })[0];
    if(existing){ openThread(existing.id); return; }
    supabase.from('threads').select('*').eq('slug', slug).single().then(function(res){
      if(res.error || !res.data){ toast('Esa publicación ya no existe.'); return; }
      var t = mapThreadRow(res.data);
      THREADS.push(t);
      openThread(t.id);
      loadThreadAuthors();
    });
  }

  function resolveProfileByUsername(username){
    supabase.from('profiles').select('id').eq('username', username).single().then(function(res){
      if(res.error || !res.data){ toast('Ese perfil no existe.'); return; }
      openProfile(res.data.id);
    });
  }

  function resolvePendingRoute(){
    if(!pendingRoute) return;
    var r = pendingRoute; pendingRoute = null;
    state.suppressPush = true; // ya estamos en esa URL, no la volvamos a empujar
    if(r.type === 'thread') resolveThreadBySlug(r.slug);
    else if(r.type === 'profile') resolveProfileByUsername(r.username);
    else if(r.type === 'file') openFileView(r.slug);
    else if(r.type === 'community') openCommunity(r.slug);
    else if(r.type === 'communities') showCommunitiesList();
    else if(r.type === 'group') openGroup(r.slug);
    else if(r.type === 'circle') openCircle(r.slug);
    else if(r.type === 'conversation') resolveConversationById(r.id);
    else if(r.type === 'notifications'){ if(typeof openNotificationsPanel === 'function') openNotificationsPanel(); }
    else if(r.type === 'wallet'){ if(typeof openWalletPanel === 'function') openWalletPanel(); }
    else if(r.type === 'store'){ if(typeof openStore === 'function') openStore(); }
    else state.suppressPush = false; // ruta no reconocida: no dejar el flag pegado
  }

  // Se llama SIEMPRE que el usuario se va de una comunidad/grupo/DM
  // por CUALQUIER camino (no solo con el botón atrás del navegador):
  // minimiza la actividad activa (voz, roleplay, cine) a la burbuja
  // flotante en vez de colgarla. Antes esto solo pasaba en el
  // popstate, así que tocar un botón de la barra inferior sí colgaba
  // la llamada de un jalón — ya no.
  function minimizeActiveContexts(){
    if(typeof currentCommunity !== 'undefined' && currentCommunity){
      var communitySlugToReopen = currentCommunity.slug;
      if(typeof minimizeVoiceChat === 'function'){
        minimizeVoiceChat(function(){ openCommunity(communitySlugToReopen); });
      } else if(typeof leaveVoiceChat === 'function'){
        leaveVoiceChat();
      }
      document.body.classList.remove('community-immersive');
      currentCommunity = null;
    }
    if(typeof currentGroup !== 'undefined' && currentGroup){
      var groupSlugToReopen = currentGroup.slug;
      if(typeof minimizeActivityVoice === 'function'){
        minimizeActivityVoice(function(){ openGroup(groupSlugToReopen); });
      }
      document.body.classList.remove('community-immersive');
      currentGroup = null;
    }
    if(typeof currentConversation !== 'undefined' && currentConversation){
      var conv = currentConversation;
      if(typeof minimizeActivityVoice === 'function'){
        minimizeActivityVoice(function(){ openConversation(conv.id, conv.otherId, conv.otherUsername, conv.otherAvatar, conv.otherNameColor, conv.otherRole, conv.otherVerified); });
      }
      document.body.classList.remove('community-immersive');
      currentConversation = null;
    }
    if(typeof currentCircle !== 'undefined' && currentCircle){
      document.body.classList.remove('community-immersive');
      currentCircle = null;
    }
  }

  window.addEventListener('popstate', function(){
    var r = parseRoute(location.pathname);
    $('profileBackdrop').classList.remove('open');
    $('fileBackdrop').classList.remove('open');
    var fallbackPanel = null;
    if(currentCommunity && (!r || r.type !== 'community')){
      var communitySlugToReopen = currentCommunity.slug;
      if(typeof minimizeVoiceChat === 'function'){
        minimizeVoiceChat(function(){ openCommunity(communitySlugToReopen); });
      } else {
        leaveVoiceChat();
      }
      document.body.classList.remove('community-immersive');
      currentCommunity = null;
      fallbackPanel = 'panel-communities';
    }
    if(typeof currentGroup !== 'undefined' && currentGroup && (!r || r.type !== 'group')){
      var groupSlugToReopen = currentGroup.slug;
      if(typeof minimizeActivityVoice === 'function'){
        minimizeActivityVoice(function(){ openGroup(groupSlugToReopen); });
      }
      document.body.classList.remove('community-immersive');
      currentGroup = null;
      fallbackPanel = 'panel-messages';
    }
    if(typeof currentConversation !== 'undefined' && currentConversation && (!r || r.type !== 'conversation')){
      var conv = currentConversation;
      if(typeof minimizeActivityVoice === 'function'){
        minimizeActivityVoice(function(){ openConversation(conv.id, conv.otherId, conv.otherUsername, conv.otherAvatar, conv.otherNameColor, conv.otherRole, conv.otherVerified); });
      }
      document.body.classList.remove('community-immersive');
      currentConversation = null;
      fallbackPanel = 'panel-messages';
    }
    if(typeof currentCircle !== 'undefined' && currentCircle && (!r || r.type !== 'circle')){
      document.body.classList.remove('community-immersive');
      currentCircle = null;
      fallbackPanel = 'panel-circles';
    }
    if(!r){
      activatePanel(fallbackPanel || 'panel-list');
      return;
    }
    state.suppressPush = true;
    if(r.type === 'thread') resolveThreadBySlug(r.slug);
    else if(r.type === 'profile') resolveProfileByUsername(r.username);
    else if(r.type === 'file') openFileView(r.slug);
    else if(r.type === 'community') openCommunity(r.slug);
    else if(r.type === 'communities') showCommunitiesList();
    else if(r.type === 'group' && typeof openGroup === 'function') openGroup(r.slug);
    else if(r.type === 'circle' && typeof openCircle === 'function') openCircle(r.slug);
    else if(r.type === 'notifications' && typeof openNotificationsPanel === 'function') openNotificationsPanel();
    else if(r.type === 'wallet' && typeof openWalletPanel === 'function') openWalletPanel();
    else if(r.type === 'store' && typeof openStore === 'function') openStore();
    // 'conversation' no se reabre solo con el id porque necesita los datos
    // del otro usuario; si vuelven hacia adelante a un DM, se quedan en la
    // lista de mensajes en vez de forzar una apertura a medias.
  });


  /* ---------- render sidebar ---------- */
  function renderSidebar(){
    var list = $('categoryList');
    var allBtn = '<button class="cat-item' + (state.category==='all'?' active':'') + '" data-cat="all" type="button">' +
      '<span class="cat-dot" style="background:#efe9e1">•</span><span>Todo</span>' +
      '<span class="cat-count">' + THREADS.length + '</span></button>';
    var items = CATEGORIES.map(function(c){
      var count = THREADS.filter(function(t){return t.category===c.id;}).length;
      var cColor = /^#[0-9a-fA-F]{3,8}$/.test(c.color) ? c.color : '#8f8579';
      return '<button class="cat-item' + (state.category===c.id?' active':'') + '" data-cat="'+escapeHtml(c.id)+'" type="button">' +
        '<span class="cat-dot" style="background:'+cColor+'">'+escapeHtml(c.name.charAt(0))+'</span><span>'+escapeHtml(c.name)+'</span>' +
        '<span class="cat-count">'+count+'</span></button>';
    }).join('');
    list.innerHTML = allBtn + items;

    $('sidebarStats').innerHTML =
      '<div><strong>4.213</strong> usuarios activos</div>' +
      '<div><strong>' + THREADS.length + '</strong> publicaciones activas</div>' +
      '<div><strong>12</strong> en sala de guerra ahora</div>';

    qsa('.cat-item', list).forEach(function(btn){
      btn.addEventListener('click', function(){
        state.category = btn.getAttribute('data-cat');
        closeDrawer();
        renderSidebar();
        renderThreadList();
      });
    });

    var sel = $('composeCategory');
    sel.innerHTML = CATEGORIES.map(function(c){ return '<option value="'+escapeHtml(c.id)+'">'+escapeHtml(c.name)+'</option>'; }).join('');
  }

  /* ---------- render thread list ---------- */
  var ICON_MSG = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M21 11.5a8.4 8.4 0 0 1-8.4 8.4H6l-3 3 .7-4A8.4 8.4 0 1 1 21 11.5z"/></svg>';
  var ICON_EYE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M1.5 12S5 5 12 5s10.5 7 10.5 7-3.5 7-10.5 7S1.5 12 1.5 12z"/><circle cx="12" cy="12" r="3"/></svg>';

  function getFiltered(){
    var list = THREADS.filter(function(t){
      var inCat = state.category==='all' || t.category===state.category;
      var q = state.query.trim().toLowerCase();
      var inQuery = !q || t.title.toLowerCase().indexOf(q)>-1 || t.excerpt.toLowerCase().indexOf(q)>-1;
      return inCat && inQuery;
    });
    if(state.sort==='popular') list = list.slice().sort(function(a,b){ return b.replies - a.replies; });
    else if(state.sort==='unanswered') list = list.filter(function(t){ return t.replies < 15; }).sort(function(a,b){ return a.replies - b.replies; });
    else list = list.slice().sort(function(a,b){ return new Date(b.time) - new Date(a.time); });
    // pinned always float to top on default/recent view
    if(state.sort==='recent'){
      list = list.filter(function(t){return t.pinned;}).concat(list.filter(function(t){return !t.pinned;}));
    }
    return list;
  }

  function categoryOf(id){ return CATEGORIES.filter(function(c){return c.id===id;})[0]; }

  function renderThreadList(){
    var listEl = $('threadList');
    var items = getFiltered();
    $('listTitle').textContent = state.category==='all' ? 'Actividad reciente' : categoryOf(state.category).name;
    $('emptyState').hidden = items.length>0;
    listEl.innerHTML = items.map(function(t){
      var cat = categoryOf(t.category);
      var catColor = /^#[0-9a-fA-F]{3,8}$/.test(cat.color) ? cat.color : '#8f8579';
      var images = (t.coverImages && t.coverImages.length) ? t.coverImages : (t.coverImage ? [t.coverImage] : []);
      var likeState = THREAD_LIKES[t.id] || { count:0, likedByMe:false };
      var isInfo = t.postType === 'info';

      var imagesHtml = isInfo
        ? (images[0] ? '<img class="post-card-info-banner" src="'+escapeHtml(images[0])+'" alt="" loading="lazy">' : '')
        : (images.length
            ? '<div class="post-image-row imgcount-'+Math.min(images.length,3)+'">' +
                images.slice(0,3).map(function(url){ return '<div class="post-image-cell"><img src="'+url+'" alt="" loading="lazy"></div>'; }).join('') +
              '</div>'
            : '');

      return '<article class="post-card'+(isInfo?' post-card-info':'')+'" data-id="'+escapeHtml(t.id)+'">' +
        '<div class="post-card-head">' +
          avatarSpanHtml(t.author, t.authorAvatar, null, t.authorId) +
          '<div class="post-card-headtext">' +
            '<span class="user-link post-card-name" data-uid="'+escapeHtml(t.authorId)+'"'+(t.authorNameColor?' style="color:'+escapeHtml(t.authorNameColor)+'"':'')+'>'+escapeHtml(t.author)+roleBadgeHtml(t.authorRole, t.authorVerified)+'</span>' +
            '<div class="post-card-headmeta">' +
              (t.pinned ? '<span class="tag pinned">Fijado</span>' : '') +
              (isInfo ? '<span class="tag info-tag">Informativa</span>' : '<span class="tag" style="border-color:'+catColor+';color:'+catColor+'">'+escapeHtml(cat.name)+'</span>') +
              '<span>· '+timeAgo(t.time)+'</span>' +
            '</div>' +
          '</div>' +
          (typeof kebabMenuHtml === 'function' ? kebabMenuHtml('post', t.id) : '') +
        '</div>' +
        (isInfo ? imagesHtml : '') +
        '<div class="post-card-body">' +
          '<div class="post-card-title">'+escapeHtml(t.title)+'</div>' +
          '<div class="post-card-text">'+escapeHtml(t.excerpt)+'</div>' +
        '</div>' +
        (isInfo ? '' : imagesHtml) +
        (t.circleName ? '<div class="thread-circle-flag">🚩 '+escapeHtml(t.circleName)+'</div>' : '') +
        '<div class="post-card-actions">' +
          '<button class="post-action-btn like-btn'+(likeState.likedByMe ? ' active' : '')+'" data-action="like" data-id="'+escapeHtml(t.id)+'" type="button">'+(likeState.likedByMe ? '❤️' : '🤍')+' <span>'+likeState.count+'</span></button>' +
          '<button class="post-action-btn" data-action="comment" type="button">'+ICON_MSG+' <span>'+Number(t.replies||0)+'</span></button>' +
          '<span class="post-action-btn static">'+ICON_EYE+' <span>'+Number(t.views||0)+'</span></span>' +
        '</div>' +
      '</article>';
    }).join('');

    qsa('.post-card', listEl).forEach(function(card){
      card.addEventListener('click', function(){ openThread(card.getAttribute('data-id')); });
    });
    qsa('.user-link', listEl).forEach(function(el){
      el.addEventListener('click', function(e){ e.stopPropagation(); openProfile(el.getAttribute('data-uid')); });
    });
    qsa('.like-btn', listEl).forEach(function(btn){
      btn.addEventListener('click', function(e){ e.stopPropagation(); toggleThreadLike(btn.getAttribute('data-id')); });
    });
  }

  /* ---------- cuerpo de publicaciones informativas (comunicados) ----------
     Soporta un formato mínimo, sin librerías: líneas que empiezan con
     "## " se vuelven subtítulos, líneas que empiezan con "- " se agrupan
     en listas, y todo lo demás se agrupa en párrafos separados por
     líneas en blanco. Todo el texto pasa por escapeHtml antes, así que
     no hay riesgo de inyectar HTML. */
  function renderInfoBody(text){
    var lines = String(text||'').replace(/\r\n/g,'\n').split('\n');
    var html = ''; var para = []; var list = [];
    function flushPara(){ if(para.length){ html += '<p>'+para.join('<br>')+'</p>'; para = []; } }
    function flushList(){ if(list.length){ html += '<ul>'+list.map(function(li){ return '<li>'+li+'</li>'; }).join('')+'</ul>'; list = []; } }
    lines.forEach(function(raw){
      var line = raw.trim();
      if(!line){ flushPara(); flushList(); return; }
      if(/^#{1,3}\s+/.test(line)){
        flushPara(); flushList();
        html += '<h3>'+escapeHtml(line.replace(/^#{1,3}\s+/,''))+'</h3>';
      } else if(/^[-•]\s+/.test(line)){
        flushPara();
        list.push(escapeHtml(line.replace(/^[-•]\s+/,'')));
      } else {
        flushList();
        para.push(escapeHtml(line));
      }
    });
    flushPara(); flushList();
    return html;
  }

  /* ---------- thread detail ---------- */
  function openThread(id){
    var t = THREADS.filter(function(x){return x.id===id;})[0];
    if(!t) return;

    var loadPosts = t.posts ? Promise.resolve(t.posts) : loadThreadPosts(id).then(function(posts){ t.posts = posts; return posts; });

    loadPosts.then(function(posts){
      var cat = categoryOf(t.category);
      var catColor = /^#[0-9a-fA-F]{3,8}$/.test(cat.color) ? cat.color : '#8f8579';
      var isThreadOwner = !!(currentUser && currentUser.id === t.authorId);
      var isInfo = t.postType === 'info';
      var firstPost = posts[0];

      var headHtml;
      if(isInfo){
        var parsedFirst = firstPost ? parseAttachments(firstPost.body) : { text:'', attachments:[] };
        var bannerUrl = t.coverImage || (t.coverImages && t.coverImages[0]) || (parsedFirst.attachments[0] && parsedFirst.attachments[0].url) || null;
        var extraAttachments = parsedFirst.attachments.filter(function(a){ return a.url !== bannerUrl; });
        headHtml = '<div class="thread-detail-head info-post-head">' +
            (bannerUrl ? '<img class="info-post-banner" src="'+escapeHtml(bannerUrl)+'" alt="">' : '') +
            '<span class="tag info-tag">Informativa</span>' +
            '<h1 id="threadTitleText">'+escapeHtml(t.title)+'</h1>' +
            '<div class="post-head">' +
              avatarSpanHtml(t.author, t.authorAvatar, null, t.authorId) +
              '<div><div class="post-author user-link" data-uid="'+escapeHtml(t.authorId)+'"'+(t.authorNameColor?' style="color:'+escapeHtml(t.authorNameColor)+'"':'')+'>@'+escapeHtml(t.author)+roleBadgeHtml(t.authorRole, t.authorVerified)+'</div><div class="post-time">'+timeAgo(t.time)+'</div></div>' +
            '</div>' +
            '<div class="info-post-body">'+renderInfoBody(parsedFirst.text)+'</div>' +
            renderAttachments(extraAttachments) +
            (isThreadOwner ? '<div class="post-owner-actions"><button type="button" class="link-btn" id="btnEditThread">Editar publicación</button><button type="button" class="link-btn danger" id="btnDeleteThread">Eliminar publicación</button></div>' : '') +
          '</div>';
      } else {
        headHtml = '<div class="thread-detail-head">' +
            '<span class="tag" style="border-color:'+catColor+';color:'+catColor+'">'+escapeHtml(cat.name)+'</span>' +
            '<h1 id="threadTitleText">'+escapeHtml(t.title)+'</h1>' +
            (isThreadOwner ? '<div class="post-owner-actions"><button type="button" class="link-btn" id="btnEditThread">Editar publicación</button><button type="button" class="link-btn danger" id="btnDeleteThread">Eliminar publicación</button></div>' : '') +
          '</div>';
      }

      // en publicaciones informativas el post 0 (el comunicado en sí) ya
      // se pintó arriba en headHtml, así que la lista de abajo son SOLO
      // los comentarios de la gente — pero es literalmente el mismo
      // markup .post-card que usan las publicaciones normales.
      var commentPosts = isInfo ? posts.slice(1) : posts;

      var html = headHtml +
        commentPosts.map(function(p, idx){
          var parsed = parseAttachments(p.body);
          var isPostOwner = !!(currentUser && currentUser.id === p.authorId);
          var showPostActions = isPostOwner && (isInfo || idx > 0); // en normales, el post 0 es el cuerpo del hilo; se edita/borra desde "Editar/Eliminar publicación"
          return '<div class="post-card" data-post-id="'+escapeHtml(p.id||'')+'">' +
            '<div class="post-head">' +
              avatarSpanHtml(p.author, p.authorAvatar, null, p.authorId) +
              '<div><div class="post-author user-link" data-uid="'+escapeHtml(p.authorId)+'"'+(p.authorNameColor?' style="color:'+escapeHtml(p.authorNameColor)+'"':'')+'>@'+escapeHtml(p.author)+roleBadgeHtml(p.authorRole, p.authorVerified)+'</div><div class="post-time">'+timeAgo(p.time)+'</div></div>' +
              (showPostActions ? '<div class="post-owner-actions"><button type="button" class="link-btn btn-edit-post" data-post-id="'+escapeHtml(p.id||'')+'">Editar</button><button type="button" class="link-btn danger btn-delete-post" data-post-id="'+escapeHtml(p.id||'')+'">Eliminar</button></div>' : '') +
              (typeof kebabMenuHtml === 'function' ? kebabMenuHtml('post', p.id||t.id) : '') +
            '</div>' +
            '<div class="post-body" data-post-id="'+escapeHtml(p.id||'')+'">'+escapeHtml(parsed.text).replace(/\n/g,'<br>')+'</div>' +
            renderAttachments(parsed.attachments) +
          '</div>';
        }).join('') +
        '<div class="replies-divider">Comentarios (' + commentPosts.length + ')</div>' +
        '<div class="reply-box">' +
          '<label class="field"><span>Tu comentario</span><textarea id="replyInput" rows="3" placeholder="Escribe algo útil para la comunidad..."></textarea></label>' +
          '<div class="attach-picker" id="replyAttachZone">' +
            '<input type="file" class="attach-input" id="replyAttachInput" accept="image/*,video/*" multiple hidden>' +
            '<button type="button" class="attach-trigger">' + ICON_CLIP_SM + ' Adjuntar archivos</button>' +
            '<span class="attach-hint">Máx 5 archivos · 50&nbsp;MB c/u</span>' +
            '<div class="attach-chips" id="replyAttachChips"></div>' +
          '</div>' +
          '<button class="terminal-btn" id="btnPostReply" type="button">Publicar comentario</button>' +
        '</div>';
      $('threadDetail').innerHTML = html;
      qsa('.user-link', $('threadDetail')).forEach(function(el){
        el.addEventListener('click', function(){ openProfile(el.getAttribute('data-uid')); });
      });
      qsa('[data-file-slug]', $('threadDetail')).forEach(function(el){
        el.addEventListener('click', function(e){
          e.preventDefault();
          var slug = el.getAttribute('data-file-slug');
          if(slug) openFileView(slug);
        });
      });

      if(isThreadOwner){
        $('btnEditThread').addEventListener('click', function(){ editThread(t, posts[0]); });
        $('btnDeleteThread').addEventListener('click', function(){ deleteThread(t); });
      }
      qsa('.btn-edit-post', $('threadDetail')).forEach(function(btn){
        btn.addEventListener('click', function(){
          var pid = btn.getAttribute('data-post-id');
          var post = posts.filter(function(p){ return p.id === pid; })[0];
          if(post) editPost(t, post);
        });
      });
      qsa('.btn-delete-post', $('threadDetail')).forEach(function(btn){
        btn.addEventListener('click', function(){
          var pid = btn.getAttribute('data-post-id');
          var post = posts.filter(function(p){ return p.id === pid; })[0];
          if(post) deletePost(t, post);
        });
      });

      var replyAttach = initAttachPicker($('replyAttachZone'));

      $('btnPostReply').addEventListener('click', function(){
        if(!currentUser){ toast('Inicia sesión para comentar.'); return; }
        var ta = $('replyInput');
        var val = ta.value.trim();
        var files = replyAttach.getFiles();
        if(!val && !files.length) return;

        var btn = $('btnPostReply');
        btn.disabled = true; btn.textContent = files.length ? 'Subiendo adjuntos...' : 'Publicando...';

        var uploadPromise = files.length ? uploadFiles(files, 'posts/' + currentUser.id) : Promise.resolve([]);

        uploadPromise.then(function(attachments){
          var fullBody = val + encodeAttachments(attachments);
          return supabase.from('posts').insert({ thread_id: id, author_id: currentUser.id, body: fullBody }).select().single().then(function(res){
            if(res.error){ toast('No se pudo publicar el comentario.'); btn.disabled = false; btn.textContent = 'Publicar comentario'; return; }
            var postId = res.data ? res.data.id : null;
            var indexPromise = (postId && attachments.length)
              ? supabase.from('attachments').insert(attachments.map(function(a){
                  return { thread_id: id, post_id: postId, uploader_id: currentUser.id, name: a.name, slug: a.slug, url: a.url, type: a.type, size: a.size };
                }))
              : Promise.resolve();
            return indexPromise.then(function(){
              t.replies++;
              t.posts = null; // fuerza recarga desde Supabase
              openThread(id);
              toast('Comentario publicado.');
              awardAchievement(currentUser.id, 'first_comment');
            });
          });
        }).catch(function(){
          toast('No se pudieron subir los adjuntos. Revisa que el bucket "attachments" exista.');
          btn.disabled = false; btn.textContent = 'Publicar comentario';
        });
      });
    });

    activatePanel('panel-thread');
    if(t.slug && !state.suppressPush) history.pushState({view:'thread', id:t.id}, '', '/temas/' + encodeURIComponent(t.slug));
    state.suppressPush = false;
    window.scrollTo(0,0);
  }

  // ---------- editar / borrar publicación propia ----------
  function editThread(t, firstPost){
    var parsed = parseAttachments(firstPost ? firstPost.body : '');
    var head = $('threadTitleText').closest('.thread-detail-head');
    head.innerHTML =
      '<div class="edit-box">' +
        '<label class="field"><span>Título</span><input type="text" id="editThreadTitle" value="'+escapeHtml(t.title)+'"></label>' +
        '<label class="field"><span>Contenido</span><textarea id="editThreadBody" rows="5">'+escapeHtml(parsed.text)+'</textarea></label>' +
        '<div class="edit-box-actions">' +
          '<button type="button" class="terminal-btn" id="btnSaveThreadEdit">Guardar</button>' +
          '<button type="button" class="link-btn" id="btnCancelThreadEdit">Cancelar</button>' +
        '</div>' +
      '</div>';
    $('btnCancelThreadEdit').addEventListener('click', function(){ openThread(t.id); });
    $('btnSaveThreadEdit').addEventListener('click', function(){
      var newTitle = $('editThreadTitle').value.trim();
      var newBody = $('editThreadBody').value.trim();
      if(!newTitle || !newBody) return;
      var fullBody = newBody + encodeAttachments(parsed.attachments);
      var btn = $('btnSaveThreadEdit'); btn.disabled = true; btn.textContent = 'Guardando...';
      supabase.from('threads').update({ title: newTitle, excerpt: newBody.slice(0,140) }).eq('id', t.id).then(function(res){
        if(res.error){ toast('No se pudo guardar la publicación.'); btn.disabled = false; btn.textContent = 'Guardar'; return; }
        if(firstPost){
          return supabase.from('posts').update({ body: fullBody }).eq('id', firstPost.id).then(function(res2){
            if(res2.error){ toast('No se pudo guardar el contenido.'); btn.disabled = false; btn.textContent = 'Guardar'; return; }
            t.title = newTitle; t.excerpt = newBody.slice(0,140);
            firstPost.body = fullBody;
            toast('Publicación actualizada.');
            openThread(t.id);
          });
        }
        t.title = newTitle; t.excerpt = newBody.slice(0,140);
        toast('Publicación actualizada.');
        openThread(t.id);
      });
    });
  }

  function deleteThread(t){
    if(!confirm('¿Eliminar esta publicación por completo? Esta acción no se puede deshacer.')) return;
    supabase.from('threads').delete().eq('id', t.id).then(function(res){
      if(res.error){ toast('No se pudo eliminar la publicación.'); return; }
      THREADS = THREADS.filter(function(x){ return x.id !== t.id; });
      if(currentUser) currentUser.threadsCount = Math.max((currentUser.threadsCount||1) - 1, 0);
      toast('Publicación eliminada.');
      activatePanel('panel-list');
      history.pushState({view:'list'}, '', '/');
      renderSidebar();
      renderThreadList();
    });
  }

  // ---------- editar / borrar comentario propio ----------
  function editPost(t, post){
    var parsed = parseAttachments(post.body);
    var cardBody = document.querySelector('.post-body[data-post-id="'+CSS.escape(post.id)+'"]');
    if(!cardBody) return;
    cardBody.outerHTML =
      '<div class="edit-box" data-post-id="'+escapeHtml(post.id)+'">' +
        '<textarea id="editPostBody">'+escapeHtml(parsed.text)+'</textarea>' +
        '<div class="edit-box-actions">' +
          '<button type="button" class="terminal-btn" id="btnSavePostEdit">Guardar</button>' +
          '<button type="button" class="link-btn" id="btnCancelPostEdit">Cancelar</button>' +
        '</div>' +
      '</div>';
    $('btnCancelPostEdit').addEventListener('click', function(){ openThread(t.id); });
    $('btnSavePostEdit').addEventListener('click', function(){
      var newText = $('editPostBody').value.trim();
      if(!newText) return;
      var fullBody = newText + encodeAttachments(parsed.attachments);
      var btn = $('btnSavePostEdit'); btn.disabled = true; btn.textContent = 'Guardando...';
      supabase.from('posts').update({ body: fullBody }).eq('id', post.id).then(function(res){
        if(res.error){ toast('No se pudo guardar el comentario.'); btn.disabled = false; btn.textContent = 'Guardar'; return; }
        post.body = fullBody;
        toast('Comentario actualizado.');
        openThread(t.id);
      });
    });
  }

  function deletePost(t, post){
    if(!confirm('¿Eliminar este comentario?')) return;
    supabase.from('posts').delete().eq('id', post.id).then(function(res){
      if(res.error){ toast('No se pudo eliminar el comentario.'); return; }
      if(t.posts) t.posts = t.posts.filter(function(p){ return p.id !== post.id; });
      t.replies = Math.max((t.replies||1) - 1, 0);
      if(currentUser) currentUser.repliesCount = Math.max((currentUser.repliesCount||1) - 1, 0);
      toast('Comentario eliminado.');
      openThread(t.id);
    });
  }

  $('btnBackToList').addEventListener('click', function(){
    activatePanel('panel-list');
    history.pushState({view:'list'}, '', '/');
    renderThreadList();
  });

  $('btnMessagesBack').addEventListener('click', function(){
    activatePanel('panel-list');
    history.pushState({view:'list'}, '', '/');
    renderThreadList();
  });

  /* ---------- fondo personalizado de los chats (privados y grupos) ---------- */
  function applyChatBackground(el){
    if(!el) return;
    if(currentUser && currentUser.chatBackgroundUrl){
      el.style.backgroundImage = 'linear-gradient(rgba(7,6,10,.82), rgba(7,6,10,.88)), url("'+currentUser.chatBackgroundUrl+'")';
      el.style.backgroundSize = 'cover';
      el.style.backgroundPosition = 'center';
    } else {
      el.style.backgroundImage = '';
    }
  }

  $('btnMessagesSettings').addEventListener('click', function(){ $('chatBgBackdrop').classList.add('open'); });
  $('chatBgClose').addEventListener('click', function(){ $('chatBgBackdrop').classList.remove('open'); });
  $('chatBgBackdrop').addEventListener('click', function(e){ if(e.target===this) $('chatBgBackdrop').classList.remove('open'); });

  $('btnChatBgSave').addEventListener('click', function(){
    if(!currentUser) return;
    var file = $('chatBgInput').files[0];
    if(!file){ toast('Elige una imagen primero.'); return; }
    var btn = $('btnChatBgSave');
    btn.disabled = true; btn.textContent = 'Guardando...';
    uploadFiles([file], 'chat-backgrounds/' + currentUser.id).then(function(results){
      var url = results[0] ? results[0].url : null;
      btn.disabled = false; btn.textContent = 'Guardar';
      if(!url){ toast('No se pudo subir la imagen.'); return; }
      return supabase.from('profiles').update({ chat_background_url: url }).eq('id', currentUser.id).then(function(res){
        if(res.error){ toast('No se pudo guardar: ' + res.error.message); return; }
        currentUser.chatBackgroundUrl = url;
        applyChatBackground($('conversationMessages'));
        applyChatBackground($('groupChat'));
        toast('Fondo actualizado.');
        $('chatBgBackdrop').classList.remove('open');
      });
    });
  });

  $('btnChatBgRemove').addEventListener('click', function(){
    if(!currentUser) return;
    supabase.from('profiles').update({ chat_background_url: null }).eq('id', currentUser.id).then(function(res){
      if(res.error){ toast('No se pudo quitar: ' + res.error.message); return; }
      currentUser.chatBackgroundUrl = null;
      applyChatBackground($('conversationMessages'));
      applyChatBackground($('groupChat'));
      toast('Fondo quitado.');
      $('chatBgBackdrop').classList.remove('open');
    });
  });

  /* ---------- tabs ---------- */
  qsa('.tab', $('tabs')).forEach(function(tab){
    tab.addEventListener('click', function(){
      qsa('.tab', $('tabs')).forEach(function(x){x.classList.remove('active');});
      tab.classList.add('active');
      state.sort = tab.getAttribute('data-sort');
      renderThreadList();
    });
  });

  /* ---------- search ---------- */
  $('searchInput').addEventListener('input', function(){
    state.query = this.value;
    renderThreadList();
  });

  /* ---------- búsqueda global (panel "Buscar"): usuarios, publicaciones,
     círculos, comunidades, marcos y burbujas, todo en un solo panel.
     Antes la barra de búsqueda solo filtraba el feed del foro, y en
     celular ni siquiera aparecía. ---------- */
  var globalSearchDebounce = null;
  function openGlobalSearchPanel(){
    minimizeActiveContexts();
    document.body.classList.remove('community-immersive');
    activatePanel('panel-search');
    $('globalSearchInput').value = '';
    $('globalSearchResults').innerHTML = '';
    $('globalSearchEmptyState').hidden = true;
    $('globalSearchHint').hidden = false;
    setTimeout(function(){ $('globalSearchInput').focus(); }, 50);
  }
  $('btnGlobalSearch').addEventListener('click', openGlobalSearchPanel);
  $('btnSearchBack').addEventListener('click', function(){ activatePanel('panel-list'); });
  $('globalSearchInput').addEventListener('input', function(){
    var q = this.value.trim();
    clearTimeout(globalSearchDebounce);
    if(!q){
      $('globalSearchResults').innerHTML = '';
      $('globalSearchEmptyState').hidden = true;
      $('globalSearchHint').hidden = false;
      return;
    }
    $('globalSearchHint').hidden = true;
    globalSearchDebounce = setTimeout(function(){ runGlobalSearch(q); }, 300);
  });

  function searchResultRowHtml(name, thumbUrl, sub){
    return '<article class="dm-card">' +
      avatarSpanHtml(name, thumbUrl) +
      '<div class="dm-card-main"><div class="dm-card-top"><span class="dm-card-name">'+escapeHtml(name)+'</span></div>' +
      (sub ? '<div class="dm-card-preview">'+escapeHtml(sub)+'</div>' : '') +
      '</div></article>';
  }

  function runGlobalSearch(q){
    var like = '%'+q.replace(/[%_]/g,'')+'%';
    Promise.all([
      supabase.from('profiles').select('id, username, name, avatar_url').ilike('username', like).limit(8),
      supabase.from('profiles').select('id, username, name, avatar_url').ilike('name', like).limit(8),
      supabase.from('threads').select('id, title, slug').ilike('title', like).limit(8),
      supabase.from('circles').select('id, slug, name, icon_url').ilike('name', like).limit(8),
      supabase.from('communities').select('id, slug, name, thumbnail_url, banner_url').ilike('name', like).limit(8),
      supabase.from('frames').select('id, name, thumbnail_url').eq('status','published').ilike('name', like).limit(8),
      supabase.from('chat_bubbles').select('id, name, thumbnail_url').eq('status','published').ilike('name', like).limit(8)
    ]).then(function(results){
      var usersById = {};
      [results[0], results[1]].forEach(function(r){
        (r.error ? [] : (r.data||[])).forEach(function(u){ usersById[u.id] = u; });
      });
      var users = Object.keys(usersById).map(function(k){ return usersById[k]; });
      var threads = results[2].error ? [] : (results[2].data||[]);
      var circles = results[3].error ? [] : (results[3].data||[]);
      var communities = results[4].error ? [] : (results[4].data||[]);
      var frames = results[5].error ? [] : (results[5].data||[]);
      var bubbles = results[6].error ? [] : (results[6].data||[]);

      var total = users.length + threads.length + circles.length + communities.length + frames.length + bubbles.length;
      var out = $('globalSearchResults');
      $('globalSearchEmptyState').hidden = total > 0;
      if(!total){ out.innerHTML = ''; return; }

      var html = '';
      function group(title, itemsHtml){
        if(!itemsHtml) return;
        html += '<div class="search-result-group"><h4>'+escapeHtml(title)+'</h4><div class="thread-list">'+itemsHtml+'</div></div>';
      }
      group('Usuarios', users.map(function(u){
        return '<div class="search-result-click" data-kind="user" data-id="'+escapeHtml(u.id)+'">'+searchResultRowHtml(u.name || u.username, u.avatar_url, '@'+u.username)+'</div>';
      }).join(''));
      group('Publicaciones', threads.map(function(t){
        return '<div class="search-result-click" data-kind="thread" data-id="'+escapeHtml(t.id)+'">'+searchResultRowHtml(t.title, null, null)+'</div>';
      }).join(''));
      group('Círculos', circles.map(function(c){
        return '<div class="search-result-click" data-kind="circle" data-slug="'+escapeHtml(c.slug)+'">'+searchResultRowHtml(c.name, c.icon_url, null)+'</div>';
      }).join(''));
      group('Comunidades', communities.map(function(c){
        return '<div class="search-result-click" data-kind="community" data-slug="'+escapeHtml(c.slug)+'">'+searchResultRowHtml(c.name, c.thumbnail_url || c.banner_url, null)+'</div>';
      }).join(''));
      group('Marcos', frames.map(function(f){
        return '<div class="search-result-click" data-kind="frame" data-id="'+escapeHtml(f.id)+'">'+searchResultRowHtml(f.name, f.thumbnail_url, null)+'</div>';
      }).join(''));
      group('Burbujas', bubbles.map(function(b){
        return '<div class="search-result-click" data-kind="bubble" data-id="'+escapeHtml(b.id)+'">'+searchResultRowHtml(b.name, b.thumbnail_url, null)+'</div>';
      }).join(''));
      out.innerHTML = html;

      qsa('.search-result-click', out).forEach(function(row){
        row.addEventListener('click', function(){
          var kind = row.getAttribute('data-kind');
          if(kind === 'user') openProfile(row.getAttribute('data-id'));
          else if(kind === 'thread') openThread(row.getAttribute('data-id'));
          else if(kind === 'circle') openCircle(row.getAttribute('data-slug'));
          else if(kind === 'community') openCommunity(row.getAttribute('data-slug'));
          else if(kind === 'frame') openStoreFrameById(row.getAttribute('data-id'));
          else if(kind === 'bubble') openStoreBubbleById(row.getAttribute('data-id'));
        });
      });
    });
  }

  /* ---------- drawer (mobile sidebar) ---------- */
  function openDrawer(){ $('sidebar').classList.add('open'); $('sidebarBackdrop').classList.add('open'); }
  function closeDrawer(){ $('sidebar').classList.remove('open'); $('sidebarBackdrop').classList.remove('open'); }
  $('btnDrawer').addEventListener('click', openDrawer);
  $('sidebarBackdrop').addEventListener('click', closeDrawer);

  /* ---------- bottom nav (ahora es LA navegación principal, en cualquier tamaño de pantalla) ---------- */
  function goHome(){
    minimizeActiveContexts();
    document.body.classList.remove('community-immersive');
    if(communityCinemaPollTimer){ clearInterval(communityCinemaPollTimer); communityCinemaPollTimer = null; }
    if(meetOrbitTimer){ clearInterval(meetOrbitTimer); meetOrbitTimer = null; }
    activatePanel('panel-list');
    state.category='all'; state.query=''; $('searchInput').value='';
    renderSidebar(); renderThreadList();
    loadMeetOrbit();
  }

  qsa('.bottom-nav button').forEach(function(btn){
    btn.addEventListener('click', function(){
      var action = btn.getAttribute('data-action');
      qsa('.bottom-nav button').forEach(function(b){b.classList.remove('bn-active');});
      if(action==='home'){
        btn.classList.add('bn-active');
        goHome();
      } else if(action==='categories'){
        btn.classList.add('bn-active');
        showCirclesList();
      } else if(action==='new'){
        $('createChooseBackdrop').classList.add('open');
      } else if(action==='messages'){
        btn.classList.add('bn-active');
        showMessagesList();
      } else if(action==='store'){
        btn.classList.add('bn-active');
        openStore();
      }
    });
  });
  
  /* ---------- elegir qué crear (publicación / comunidad / círculo) ---------- */
  $('createChooseBackdrop').addEventListener('click', function(e){ if(e.target===this) $('createChooseBackdrop').classList.remove('open'); });
  $('createChooseClose').addEventListener('click', function(){ $('createChooseBackdrop').classList.remove('open'); });
  $('btnChoosePost').addEventListener('click', function(){ $('createChooseBackdrop').classList.remove('open'); openCompose(); });
  $('btnChooseCommunity').addEventListener('click', function(){
    $('createChooseBackdrop').classList.remove('open');
    if(!currentUser){ toast('Inicia sesión para crear una comunidad.'); return; }
    openCreateCommunityModal();
  });
  $('btnChooseCircle').addEventListener('click', function(){
    $('createChooseBackdrop').classList.remove('open');
    if(!currentUser){ toast('Inicia sesión para crear un círculo.'); return; }
    $('circleCreateBackdrop').classList.add('open');
  });

  /* ---------- compose modal ---------- */
  var composeAttach = initAttachPicker($('composeAttachZone'));
  var composeState = { type: 'normal' };

  function applyComposeType(type){
    composeState.type = type;
    qsa('.compose-type-tab', $('composeTypeTabs')).forEach(function(tab){
      tab.classList.toggle('active', tab.getAttribute('data-type') === type);
    });
    var isInfo = type === 'info';
    $('composeTypeHintNormal').hidden = isInfo;
    $('composeTypeHintInfo').hidden = !isInfo;
    $('composeModalTitle').textContent = isInfo ? 'Nueva publicación informativa' : 'Nueva publicación';
    $('composeTitleLabel').textContent = isInfo ? 'Título del comunicado' : 'Título';
    $('composeBodyLabel').textContent = isInfo ? 'Contenido (usa "## " para subtítulos y "- " para listas)' : 'Contenido';
    $('composeBody').placeholder = isInfo ? 'Escribe el comunicado completo aquí...' : 'Comparte tu write-up, pregunta o hallazgo...';
    $('composeAttachHint').textContent = isInfo ? 'La primera imagen será el banner de portada · máx 5 · 50MB c/u' : 'Capturas, PDFs, write-ups... máx 5 · 50MB c/u';
    $('composeSubmitBtn').textContent = 'Publicar';
  }

  qsa('.compose-type-tab', $('composeTypeTabs')).forEach(function(tab){
    tab.addEventListener('click', function(){ applyComposeType(tab.getAttribute('data-type')); });
  });

  function openCompose(type){
    $('composeBackdrop').classList.add('open');
    applyComposeType(type === 'info' ? 'info' : 'normal');
    $('composeTitle').focus();
    var sel = $('composeCircle');
    if(sel && sel.options.length <= 1){
      supabase.from('circles').select('id,name').order('name').then(function(res){
        if(res.error) return;
        (res.data||[]).forEach(function(c){
          var opt = document.createElement('option');
          opt.value = c.id; opt.textContent = c.name;
          sel.appendChild(opt);
        });
      });
    }
  }
  function closeCompose(){ $('composeBackdrop').classList.remove('open'); $('composeForm').reset(); composeAttach.reset(); applyComposeType('normal'); }
  $('btnNewThread').addEventListener('click', function(){ openCompose('normal'); });
  $('composeClose').addEventListener('click', closeCompose);
  $('composeBackdrop').addEventListener('click', function(e){ if(e.target===this) closeCompose(); });

  $('composeForm').addEventListener('submit', function(e){
    e.preventDefault();
    if(!currentUser){ toast('Inicia sesión para publicar.'); return; }
    var isInfo = composeState.type === 'info';
    var cat = $('composeCategory').value;
    var title = $('composeTitle').value.trim();
    var body = $('composeBody').value.trim();
    if(!title || !body) return;

    var files = composeAttach.getFiles();
    var hasImage = files.some(function(f){ return f.type && f.type.indexOf('image/') === 0; });
    if(isInfo && !hasImage){ toast('Las publicaciones informativas necesitan una imagen de portada. Adjunta una.'); return; }

    var btn = $('composeSubmitBtn');
    if(btn){ btn.disabled = true; btn.textContent = files.length ? 'Subiendo adjuntos...' : 'Publicando...'; }

    var uploadPromise = files.length ? uploadFiles(files, 'threads/' + currentUser.id) : Promise.resolve([]);

    uploadPromise.then(function(attachments){
      var fullBody = body + encodeAttachments(attachments);
      var slug = slugify(title);
      var images = attachments.filter(function(a){ return a.type && a.type.indexOf('image/') === 0; });
      var firstImage = images[0];
      return supabase.from('threads').insert({
        category_id: cat, author_id: currentUser.id, title: title, slug: slug,
        excerpt: body.slice(0,140), tags:['Nuevo'], pinned:false, views:1,
        cover_image_url: firstImage ? firstImage.url : null,
        cover_images: images.slice(0,3).map(function(a){ return a.url; }),
        circle_id: $('composeCircle').value || null,
        post_type: isInfo ? 'info' : 'normal'
      }).select().single().then(function(res){
        if(res.error){ toast('No se pudo publicar.'); if(btn){ btn.disabled = false; btn.textContent = 'Publicar'; } return; }
        var threadId = res.data.id;
        return supabase.from('posts').insert({ thread_id: threadId, author_id: currentUser.id, body: fullBody }).select().single().then(function(postRes){
          var postId = postRes.data ? postRes.data.id : null;
          var indexPromise = (postId && attachments.length)
            ? supabase.from('attachments').insert(attachments.map(function(a){
                return { thread_id: threadId, post_id: postId, uploader_id: currentUser.id, name: a.name, slug: a.slug, url: a.url, type: a.type, size: a.size };
              }))
            : Promise.resolve();
          return indexPromise.then(function(){
            currentUser.threadsCount = (currentUser.threadsCount||0) + 1;
            closeCompose();
            if(btn){ btn.disabled = false; btn.textContent = 'Publicar'; }
            return loadThreads().then(function(){
              renderSidebar();
              state.category='all';
              renderThreadList();
              openThread(threadId);
              toast('Publicación creada en ' + categoryOf(cat).name + '.');
            });
          });
        });
      });
    }).catch(function(){
      toast('No se pudieron subir los adjuntos. Revisa que el bucket "attachments" exista.');
      if(btn){ btn.disabled = false; btn.textContent = 'Publicar'; }
    });
  });

