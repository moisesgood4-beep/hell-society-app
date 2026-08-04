'use strict';

  /* =========================================================
     CÍRCULOS: facciones públicas. Cualquiera crea una, se une
     (una a la vez, es tu facción), y puede etiquetar sus
     publicaciones con un círculo.
  ========================================================= */
  var CIRCLES = [];
  var currentCircle = null;
  var myCircleIds = {}; // circle_id -> true, para los círculos a los que YA perteneces (multi-membresía)

  /* Categorías de círculo (mismo estilo que las etiquetas de comunidades),
     usadas para el buscador de la lista y para clasificar cada círculo al
     crearlo/editarlo. */
  var CIRCLE_CATEGORIES = [
    { id:'mascotas', label:'Mascotas',        icon:'🐾' },
    { id:'juegos',    label:'Videojuegos',     icon:'🎮' },
    { id:'charlas',   label:'Charlas',         icon:'💬' },
    { id:'arte',      label:'Arte y estética', icon:'🎨' },
    { id:'deportes',  label:'Deportes',        icon:'⚽' },
    { id:'anime',     label:'Anime y manga',   icon:'🌸' },
    { id:'estilo',    label:'Estilo de vida',  icon:'🌿' },
    { id:'hobbies',   label:'Hobbies',         icon:'🧩' }
  ];
  var CIRCLE_CATEGORY_MAP = CIRCLE_CATEGORIES.reduce(function(m,c){ m[c.id]=c; return m; }, {});
  function circleCategoryOptionsHtml(selected){
    return '<option value="">Sin categoría</option>' + CIRCLE_CATEGORIES.map(function(cat){
      return '<option value="'+cat.id+'"'+(selected===cat.id?' selected':'')+'>'+cat.icon+' '+escapeHtml(cat.label)+'</option>';
    }).join('');
  }
  if($('circleCreateCategory')) $('circleCreateCategory').innerHTML = circleCategoryOptionsHtml(null);
  var circleCategoryFilter = null; // null = todas
  var circleSortMode = 'popular';  // 'popular' | 'recomendado' | 'reciente'
  var circleSearchQuery = '';

  function loadCircles(){
    if(!currentUser) return Promise.resolve();
    return Promise.all([
      supabase.from('circles').select('*').order('created_at', {ascending:false}),
      supabase.from('circle_members').select('circle_id').eq('user_id', currentUser.id)
    ]).then(function(results){
      var cRes = results[0], mRes = results[1];
      CIRCLES = cRes.error ? [] : (cRes.data || []);
      myCircleIds = {};
      (mRes.data || []).forEach(function(r){ myCircleIds[r.circle_id] = true; });
      renderCircleCategoryGrid();
      renderCircleSortTabs();
      renderCircleGrid();
    });
  }

  function renderCircleCategoryGrid(){
    var wrap = $('circleCategoryGrid');
    if(!wrap) return;
    var allBtn = '<button type="button" class="circle-category-item'+(circleCategoryFilter===null?' active':'')+'" data-cat="">' +
      '<span class="circle-category-icon">✺</span><span class="circle-category-label">Todas</span></button>';
    wrap.innerHTML = allBtn + CIRCLE_CATEGORIES.map(function(cat){
      return '<button type="button" class="circle-category-item'+(circleCategoryFilter===cat.id?' active':'')+'" data-cat="'+cat.id+'">' +
        '<span class="circle-category-icon">'+cat.icon+'</span><span class="circle-category-label">'+escapeHtml(cat.label)+'</span></button>';
    }).join('');
    qsa('.circle-category-item', wrap).forEach(function(btn){
      btn.addEventListener('click', function(){
        circleCategoryFilter = btn.getAttribute('data-cat') || null;
        renderCircleCategoryGrid();
        renderCircleGrid();
      });
    });
  }

  var CIRCLE_SORT_TABS = [
    { id:'popular',     label:'Popular' },
    { id:'recomendado', label:'Recomendado' },
    { id:'reciente',    label:'Reciente' }
  ];
  function renderCircleSortTabs(){
    var wrap = $('circleSortTabs');
    if(!wrap) return;
    wrap.innerHTML = CIRCLE_SORT_TABS.map(function(t){
      return '<button type="button" class="tab'+(circleSortMode===t.id?' active':'')+'" data-sort="'+t.id+'">'+t.label+'</button>';
    }).join('');
    qsa('.tab', wrap).forEach(function(btn){
      btn.addEventListener('click', function(){
        circleSortMode = btn.getAttribute('data-sort');
        renderCircleSortTabs();
        renderCircleGrid();
      });
    });
  }

  $('circleSearchInput').addEventListener('input', function(){
    circleSearchQuery = this.value.trim().toLowerCase();
    renderCircleGrid();
  });

  function renderCircleGrid(){
    var grid = $('circleGrid');
    if(!grid) return;
    var list = CIRCLES.slice();
    if(circleCategoryFilter) list = list.filter(function(c){ return c.category === circleCategoryFilter; });
    if(circleSearchQuery) list = list.filter(function(c){ return (c.name||'').toLowerCase().indexOf(circleSearchQuery) !== -1; });
    if(circleSortMode === 'reciente'){
      list.sort(function(a,b){ return new Date(b.created_at) - new Date(a.created_at); });
    } else if(circleSortMode === 'recomendado'){
      // Prioriza círculos a los que todavía NO perteneces, para que la
      // pestaña sirva de verdad para descubrir cosas nuevas.
      list.sort(function(a,b){
        var aMine = myCircleIds[a.id] ? 1 : 0, bMine = myCircleIds[b.id] ? 1 : 0;
        if(aMine !== bMine) return aMine - bMine;
        return (b.member_count||0) - (a.member_count||0);
      });
    } else {
      list.sort(function(a,b){ return (b.member_count||0) - (a.member_count||0); });
    }
    $('circleEmptyState').hidden = list.length > 0;
    grid.innerHTML = list.map(function(c){
      var catInfo = CIRCLE_CATEGORY_MAP[c.category];
      var iconStyle = c.icon_url ? ' style="background-image:url(&quot;'+encodeURI(c.icon_url).replace(/"/g,'%22').replace(/'/g,'%27')+'&quot;)"' : '';
      var fallback = c.icon_url ? '' : (catInfo ? catInfo.icon : '🚩');
      var mine = !!myCircleIds[c.id];
      return '<div class="circle-row" data-slug="'+escapeHtml(c.slug)+'">' +
        '<div class="circle-row-thumb"'+iconStyle+'>'+fallback+'</div>' +
        '<div class="circle-row-main">' +
          '<div class="circle-row-top">' +
            '<div class="circle-row-name">'+escapeHtml(c.name)+(mine ? ' <span class="circle-row-mine">✓ tuyo</span>' : '')+'</div>' +
          '</div>' +
          '<div class="circle-row-sub">c/'+escapeHtml(c.slug)+(catInfo ? ' · '+catInfo.icon+' '+escapeHtml(catInfo.label) : '')+'</div>' +
          '<div class="circle-row-meta">' +
            '<span class="circle-row-members">👥 '+(c.member_count||0)+' miembros</span>' +
          '</div>' +
          (c.description ? '<div class="circle-row-desc">'+escapeHtml(c.description)+'</div>' : '') +
        '</div>' +
      '</div>';
    }).join('');
    qsa('.circle-row', grid).forEach(function(card){
      card.addEventListener('click', function(){ openCircle(card.getAttribute('data-slug')); });
    });
  }

  function showCirclesList(){
    minimizeActiveContexts();
    document.body.classList.remove('community-immersive');
    activatePanel('panel-circles');
    renderCircleGrid(); // pinta de una con lo que ya está en memoria, no espera al fetch
    loadCircles(); // refresca en segundo plano por si algo cambió
  }

  $('btnCirclesBack').addEventListener('click', function(){
    activatePanel('panel-list');
    renderThreadList();
  });

  $('circleCreateClose').addEventListener('click', function(){ $('circleCreateBackdrop').classList.remove('open'); $('circleCreateForm').reset(); });

  $('pollCreateClose').addEventListener('click', function(){ $('pollCreateBackdrop').classList.remove('open'); });
  $('pollCreateBackdrop').addEventListener('click', function(e){ if(e.target===this) $('pollCreateBackdrop').classList.remove('open'); });
  $('pollCreateForm').addEventListener('submit', function(e){
    e.preventDefault();
    if(!currentUser || !currentCommunity) return;
    var question = $('pollQuestion').value.trim();
    var options = qsa('.poll-option-input').map(function(i){ return i.value.trim(); }).filter(function(v){ return v; });
    if(!question || options.length < 2){ toast('Escribe la pregunta y al menos 2 opciones.'); return; }
    submitCommunityPoll(question, options);
  });
  $('circleCreateBackdrop').addEventListener('click', function(e){ if(e.target===this){ $('circleCreateBackdrop').classList.remove('open'); $('circleCreateForm').reset(); } });

  $('circleCreateForm').addEventListener('submit', function(e){
    e.preventDefault();
    if(!currentUser) return;
    var name = $('circleCreateName').value.trim();
    if(!name) return;
    var iconFile = $('circleCreateIcon').files[0];
    var bannerFile = $('circleCreateBanner').files[0];
    var info = $('circleCreateInfo').value.trim();
    var category = $('circleCreateCategory') ? ($('circleCreateCategory').value || null) : null;
    var btn = $('circleCreateForm').querySelector('button[type="submit"]');
    btn.disabled = true; btn.textContent = 'Creando...';
    var uploadIcon = iconFile ? uploadFiles([iconFile], 'circles/' + currentUser.id) : Promise.resolve([]);
    var uploadBanner = bannerFile ? uploadFiles([bannerFile], 'circles/' + currentUser.id) : Promise.resolve([]);
    Promise.all([uploadIcon, uploadBanner]).then(function(results){
      var iconUrl = results[0][0] ? results[0][0].url : null;
      var bannerUrl = results[1][0] ? results[1][0].url : null;
      var slug = slugify(name);
      return supabase.from('circles').insert({ slug: slug, name: name, icon_url: iconUrl, banner_url: bannerUrl, description: info || null, category: category, created_by: currentUser.id }).select().single().then(function(res){
        btn.disabled = false; btn.textContent = 'Crear círculo';
        if(res.error){ toast('No se pudo crear el círculo: ' + res.error.message); return; }
        // El creador del círculo entra automáticamente como miembro (si no,
        // aparece como "admin" pero con 0 miembros, que es confuso). Como
        // ahora cualquiera puede estar en varios círculos, esto es solo
        // una fila más en circle_members, no toca el perfil.
        return supabase.from('circle_members').insert({ circle_id: res.data.id, user_id: currentUser.id, role: 'admin' }).then(function(){
          myCircleIds[res.data.id] = true;
          $('circleCreateBackdrop').classList.remove('open'); $('circleCreateForm').reset();
          toast('Círculo "'+name+'" creado.');
          awardAchievement(currentUser.id, 'own_circle');
          openCircle(slug);
        });
      });
    }).catch(function(){
      btn.disabled = false; btn.textContent = 'Crear círculo';
      toast('No se pudo subir las imágenes.');
    });
  });

  var circleMembers = [];
  var circleActiveTab = 'posts';
  var CIRCLE_THEMES = [
    { id:'ember',  label:'Ámbar',   color:'#a855f7' },
    { id:'teal',   label:'Verdeazul', color:'#2dd4bf' },
    { id:'rose',   label:'Rosa',    color:'#fb7185' },
    { id:'sky',    label:'Cielo',   color:'#38bdf8' },
    { id:'gold',   label:'Dorado',  color:'#eab308' }
  ];
  function circleThemeColor(id){
    var t = CIRCLE_THEMES.filter(function(x){ return x.id === id; })[0];
    return t ? t.color : CIRCLE_THEMES[0].color;
  }

  function myCircleRole(){
    if(!currentUser || !currentCircle) return null;
    if(currentCircle.created_by === currentUser.id) return 'admin';
    if((currentCircle.co_admin_ids||[]).indexOf(currentUser.id) !== -1) return 'co_admin';
    var isMember = circleMembers.some(function(m){ return m.id === currentUser.id; });
    return isMember ? 'member' : null;
  }

  function openCircle(slug){
    supabase.from('circles').select('*').eq('slug', slug).single().then(function(res){
      if(res.error || !res.data){ toast('No se encontró ese círculo.'); return; }
      currentCircle = res.data;
      circleActiveTab = 'posts';
      supabase.from('circle_members').select('role, joined_at, profiles(id, username, avatar_url, name_color, role, verified)').eq('circle_id', currentCircle.id).order('joined_at', {ascending:true}).then(function(mRes){
        circleMembers = (mRes.data || []).filter(function(r){ return r.profiles; }).map(function(r){
          var p = r.profiles;
          return { id:p.id, username:p.username, avatar_url:p.avatar_url, name_color:p.name_color, role:p.role, verified:p.verified, circleRole:r.role, joined_at:r.joined_at };
        });
        renderCircleDetail();
        document.body.classList.add('community-immersive');
        activatePanel('panel-circle-detail');
        if(!state.suppressPush) history.pushState({ view:'circle', slug: slug }, '', '/circulos/' + encodeURIComponent(slug));
        state.suppressPush = false;
      });
    });
  }

  function closeCircle(){
    currentCircle = null;
    document.body.classList.remove('community-immersive');
    activatePanel('panel-circles');
    loadCircles();
  }

  function circleLanguageLabel(lang){
    var map = { es:'Español', en:'English', pt:'Português', fr:'Français' };
    return map[lang] || 'Español';
  }

  function renderCircleDetail(){
    var c = currentCircle;
    var members = circleMembers;
    var role = myCircleRole();
    var mine = !!role;
    var isStaff = role === 'admin' || role === 'co_admin';
    var notifyOn = currentUser && (currentUser.notifyCircleIds||[]).indexOf(c.id) !== -1;

    var bannerStyle = c.banner_url ? ' style="background-image:url(&quot;'+encodeURI(c.banner_url).replace(/"/g,'%22').replace(/'/g,'%27')+'&quot;)"' : '';
    var iconStyle = c.icon_url ? ' style="background-image:url(&quot;'+encodeURI(c.icon_url).replace(/"/g,'%22').replace(/'/g,'%27')+'&quot;)"' : '';
    var shellStyle = c.background_url ? ' style="background-image:linear-gradient(rgba(7,6,10,.78), rgba(7,6,10,.92)), url(&quot;'+encodeURI(c.background_url).replace(/"/g,'%22').replace(/'/g,'%27')+'&quot;)"' : '';

    var memberStackHtml = members.slice(0, 5).map(function(m){
      return avatarSpanHtml(m.username, m.avatar_url, 'circle-stack-avatar', m.id);
    }).join('');

    var actionsHtml =
      '<button class="icon-btn circle-bell-btn'+(notifyOn?' active':'')+'" id="btnCircleNotify" type="button" aria-label="Notificaciones">' +
        '<svg viewBox="0 0 24 24" fill="'+(notifyOn?'currentColor':'none')+'" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M18 8a6 6 0 0 0-12 0c0 7-3 9-3 9h18s-3-2-3-9"/><path d="M13.73 21a2 2 0 0 1-3.46 0"/></svg>' +
      '</button>';
    if(isStaff){
      actionsHtml += '<button class="icon-btn" id="btnCircleSettings" type="button" aria-label="Ajustes del círculo">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><circle cx="5" cy="12" r="1.6"/><circle cx="12" cy="12" r="1.6"/><circle cx="19" cy="12" r="1.6"/></svg>' +
      '</button>';
    }

    var customTabs = Array.isArray(c.custom_tabs) ? c.custom_tabs : [];
    var tabsHtml = '<button class="tab'+(circleActiveTab==='posts'?' active':'')+'" data-circletab="posts" type="button">Publicaciones</button>' +
      customTabs.map(function(t){
        return '<button class="tab'+(circleActiveTab===t.id?' active':'')+'" data-circletab="'+escapeHtml(t.id)+'" type="button" style="'+(circleActiveTab===t.id?'background:'+circleThemeColor(t.theme)+';color:#0a0713;':'')+'">'+escapeHtml(t.name)+'</button>';
      }).join('') +
      '<button class="tab'+(circleActiveTab==='comunidades'?' active':'')+'" data-circletab="comunidades" type="button">Comunidades</button>';

    var html =
      '<div class="community-shell circle-shell"'+shellStyle+'>' +
        '<div class="community-fixed-top circle-hero">' +
          '<div class="community-header circle-hero-header">' +
            '<div class="community-banner-strip circle-hero-banner"'+bannerStyle+'></div>' +
            '<button class="icon-btn circle-back-btn" id="btnCircleBack" type="button" aria-label="Volver">' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>' +
            '</button>' +
            '<div class="circle-hero-bar">' +
              '<div class="circle-hero-icon"'+iconStyle+'>'+(c.icon_url ? '' : '🚩')+'</div>' +
              '<div class="circle-hero-info">' +
                '<h3>'+escapeHtml(c.name)+'</h3>' +
                '<div class="circle-hero-sub">c/'+escapeHtml(c.slug)+' · '+circleLanguageLabel(c.language)+'</div>' +
              '</div>' +
              '<div class="circle-hero-members">' +
                '<div class="circle-stack">'+memberStackHtml+'</div>' +
                '<span>'+members.length+' miembros</span>' +
              '</div>' +
              '<div class="circle-hero-actions">'+actionsHtml+'</div>' +
            '</div>' +
          '</div>' +
          '<div class="circle-announcement-bar">'+(c.announcement ? escapeHtml(c.announcement) : '📣 Sin anuncios por ahora.')+'</div>' +
          '<div class="tabs circle-tabs" id="circleTabs">'+tabsHtml+'</div>' +
        '</div>' +
        '<div class="circle-body">' +
          '<aside class="circle-aside" id="circleAside"></aside>' +
          '<div class="circle-main" id="circleTabContent"></div>' +
        '</div>' +
        (mine ? '' :
          '<div class="community-join-bar"><span>Únete para hacer publicaciones y participar en este círculo.</span>' +
            '<button class="terminal-btn" id="btnCircleJoinBar" type="button">Unirme</button>' +
          '</div>') +
      '</div>';

    $('circleDetail').innerHTML = html;

    $('btnCircleBack').addEventListener('click', closeCircle);

    var notifyBtn = $('btnCircleNotify');
    if(notifyBtn) notifyBtn.addEventListener('click', toggleCircleNotify);

    var settingsBtn = $('btnCircleSettings');
    if(settingsBtn) settingsBtn.addEventListener('click', openCircleSettings);

    var joinBarBtn = $('btnCircleJoinBar');
    if(joinBarBtn) joinBarBtn.addEventListener('click', toggleCircleMembership);

    qsa('.circle-stack-avatar', $('circleDetail')).forEach(function(av){
      av.addEventListener('click', function(){ openProfile(av.getAttribute('data-uid')); });
    });

    qsa('.tab', $('circleTabs')).forEach(function(tabBtn){
      tabBtn.addEventListener('click', function(){
        circleActiveTab = tabBtn.getAttribute('data-circletab');
        renderCircleDetail();
      });
    });

    renderCircleAside();
    renderCircleTabContent();
  }

  function toggleCircleMembership(){
    if(!currentUser || !currentCircle) return;
    var c = currentCircle;
    var mine = circleMembers.some(function(m){ return m.id === currentUser.id; });
    var action = mine
      ? supabase.from('circle_members').delete().eq('circle_id', c.id).eq('user_id', currentUser.id)
      : supabase.from('circle_members').insert({ circle_id: c.id, user_id: currentUser.id, role: 'member' });
    action.then(function(res){
      if(res.error){ toast('No se pudo actualizar: ' + res.error.message); return; }
      if(mine){ delete myCircleIds[c.id]; } else { myCircleIds[c.id] = true; }
      toast(mine ? 'Saliste de "'+c.name+'".' : 'Ahora eres parte de "'+c.name+'".');
      openCircle(c.slug);
    });
  }

  function toggleCircleNotify(){
    if(!currentUser || !currentCircle) return;
    var ids = (currentUser.notifyCircleIds || []).slice();
    var idx = ids.indexOf(currentCircle.id);
    var turningOn = idx === -1;
    if(turningOn) ids.push(currentCircle.id); else ids.splice(idx, 1);
    supabase.from('profiles').update({ notify_circle_ids: ids }).eq('id', currentUser.id).then(function(res){
      if(res.error){ toast('No se pudo actualizar: ' + res.error.message); return; }
      currentUser.notifyCircleIds = ids;
      toast(turningOn ? 'Te avisaremos de la actividad de este círculo.' : 'Ya no te avisaremos de este círculo.');
      renderCircleDetail();
    });
  }

  function shareCircle(){
    var c = currentCircle;
    if(!c) return;
    var url = window.location.origin + '/circulos/' + encodeURIComponent(c.slug);
    if(navigator.share){
      navigator.share({ title: c.name, url: url }).catch(function(){});
    } else if(navigator.clipboard){
      navigator.clipboard.writeText(url).then(function(){ toast('Enlace copiado al portapapeles.'); });
    } else {
      toast(url);
    }
  }

  function renderCircleAside(){
    var wrap = $('circleAside');
    if(!wrap) return;
    var c = currentCircle;
    var role = myCircleRole();
    wrap.innerHTML =
      '<div class="circle-aside-card">' +
        '<h4>Sobre este círculo</h4>' +
        '<p class="circle-aside-desc">'+(c.description ? escapeHtml(c.description) : 'Este círculo todavía no tiene una descripción.')+'</p>' +
        '<div class="circle-aside-stat"><span>Miembros</span><b>'+circleMembers.length+'</b></div>' +
        '<div class="circle-aside-stat"><span>Creado</span><b>'+timeAgo(c.created_at)+'</b></div>' +
        '<div class="circle-aside-stat"><span>Idioma</span><b>'+circleLanguageLabel(c.language)+'</b></div>' +
        '<button class="link-btn" id="btnCircleShare" type="button">Compartir círculo</button>' +
        (role ? '<button class="link-btn danger" id="btnCircleLeave" type="button">Salir de esta facción</button>' : '') +
      '</div>';
    $('btnCircleShare').addEventListener('click', shareCircle);
    var leaveBtn = $('btnCircleLeave');
    if(leaveBtn) leaveBtn.addEventListener('click', function(){
      if(confirm('¿Salir de "'+c.name+'"?')) toggleCircleMembership();
    });
  }

  function renderCircleTabContent(){
    var wrap = $('circleTabContent');
    if(!wrap) return;
    var c = currentCircle;

    if(circleActiveTab === 'comunidades'){
      var affiliated = COMMUNITIES.filter(function(comm){ return comm.circle_id === c.id; });
      if(!affiliated.length){ wrap.innerHTML = '<p class="empty-state">Todavía ninguna comunidad está afiliada a este círculo.</p>'; return; }
      wrap.innerHTML = '<div class="community-grid" style="padding:1rem;">' + affiliated.map(function(comm){
        var bannerStyle = comm.banner_url ? ' style="background-image:url(&quot;'+encodeURI(comm.banner_url).replace(/"/g,'%22').replace(/'/g,'%27')+'&quot;)"' : '';
        var fallback = comm.banner_url ? '' : '<span class="community-card-fallback">'+escapeHtml((comm.name||'?').charAt(0).toUpperCase())+'</span>';
        return '<div class="community-card" data-slug="'+escapeHtml(comm.slug)+'"><div class="community-card-banner"'+bannerStyle+'>'+fallback+'</div><div class="community-card-body"><div class="community-card-name">'+escapeHtml(comm.name)+'</div></div></div>';
      }).join('') + '</div>';
      qsa('.community-card', wrap).forEach(function(card){
        card.addEventListener('click', function(){ closeCircle(); openCommunity(card.getAttribute('data-slug')); });
      });
      return;
    }

    var customTabs = Array.isArray(c.custom_tabs) ? c.custom_tabs : [];
    var customTab = customTabs.filter(function(t){ return t.id === circleActiveTab; })[0];
    if(customTab){
      if(customTab.url){
        wrap.innerHTML = '<iframe class="circle-custom-iframe" src="'+escapeHtml(customTab.url)+'" title="'+escapeHtml(customTab.name)+'"></iframe>';
      } else {
        wrap.innerHTML = '<div class="circle-custom-placeholder" style="border-color:'+circleThemeColor(customTab.theme)+'55;">' +
          '<div class="circle-custom-placeholder-dot" style="background:'+circleThemeColor(customTab.theme)+';"></div>' +
          '<p>Esta es la pestaña "'+escapeHtml(customTab.name)+'". Agrégale una URL en los ajustes del círculo para mostrar contenido aquí.</p>' +
        '</div>';
      }
      return;
    }

    // "posts": publicaciones etiquetadas con este círculo, más recientes primero.
    var posts = THREADS.filter(function(t){ return t.circleId === c.id; })
      .sort(function(a,b){ return new Date(b.time) - new Date(a.time); });

    var postsHtml = posts.length
      ? posts.map(function(t){
          return '<article class="thread-card" data-id="'+escapeHtml(t.id)+'">' +
            avatarSpanHtml(t.author, t.authorAvatar, null, t.authorId) +
            '<div class="thread-main">' +
              '<div class="thread-title">'+escapeHtml(t.title)+'</div>' +
              '<div class="thread-excerpt">'+escapeHtml(t.excerpt)+'</div>' +
              '<div class="thread-meta"><span><span class="user-link" data-uid="'+escapeHtml(t.authorId)+'">@'+escapeHtml(t.author)+'</span> · '+timeAgo(t.time)+'</span></div>' +
            '</div>' +
          '</article>';
        }).join('')
      : '<p class="empty-state">Todavía no hay publicaciones en este círculo.</p>';

    wrap.innerHTML = '<div class="thread-list" style="padding:1rem;">' + postsHtml + '</div>';

    qsa('.thread-card', wrap).forEach(function(card){
      card.addEventListener('click', function(){ closeCircle(); openThread(card.getAttribute('data-id')); });
    });
  }

  /* =========================================================
     AJUSTES DEL CÍRCULO (solo admin/co-admin): fondo de pantalla,
     banner/ícono, idioma, anuncio, co-admins, pestañas
     personalizadas (con tema y URL opcional) y zona peligrosa.
  ========================================================= */
  var pickedCircleIcon = null, pickedCircleBanner = null, pickedCircleBackground = null;

  function openCircleSettings(){
    var settTitleEl = $('communitySettingsTitle');
    if(settTitleEl) settTitleEl.textContent = 'Configurar círculo';
    var c = currentCircle;
    var isOwner = c.created_by === currentUser.id;
    pickedCircleIcon = pickedCircleBanner = pickedCircleBackground = null;

    var themeOptionsHtml = CIRCLE_THEMES.map(function(t){ return '<option value="'+t.id+'">'+t.label+'</option>'; }).join('');
    var customTabs = Array.isArray(c.custom_tabs) ? c.custom_tabs : [];
    var tabsListHtml = customTabs.length
      ? customTabs.map(function(t){
          return '<div class="circle-customtab-row" data-tabid="'+escapeHtml(t.id)+'">' +
            '<span class="circle-customtab-dot" style="background:'+circleThemeColor(t.theme)+';"></span>' +
            '<span class="circle-customtab-name">'+escapeHtml(t.name)+(t.url ? ' 🔗' : '')+'</span>' +
            '<button type="button" class="link-btn danger circle-customtab-del" data-tabid="'+escapeHtml(t.id)+'">Quitar</button>' +
          '</div>';
        }).join('')
      : '<p class="settings-hint">Todavía no agregas pestañas personalizadas.</p>';

    var html =
      '<div class="community-settings-section"><h4>Apariencia</h4>' +
        '<label class="field"><span>Nombre</span><input type="text" id="circleSettName" value="'+escapeHtml(c.name)+'" maxlength="60"></label>' +
        '<label class="field"><span>Descripción</span><textarea id="circleSettDesc" maxlength="300" rows="2">'+escapeHtml(c.description||'')+'</textarea></label>' +
        '<label class="field"><span>Anuncio (aparece debajo del encabezado)</span><input type="text" id="circleSettAnnouncement" maxlength="140" value="'+escapeHtml(c.announcement||'')+'"></label>' +
        '<label class="field"><span>Idioma</span><select id="circleSettLanguage">' +
          ['es','en','pt','fr'].map(function(l){ return '<option value="'+l+'"'+(c.language===l?' selected':'')+'>'+circleLanguageLabel(l)+'</option>'; }).join('') +
        '</select></label>' +
        '<label class="field"><span>Categoría</span><select id="circleSettCategory">'+circleCategoryOptionsHtml(c.category||null)+'</select></label>' +
        '<div class="image-setting-row"><span>Ícono del círculo</span>' +
          '<div class="image-setting-preview" id="circleSettIconPreview">'+(c.icon_url ? '<img src="'+escapeHtml(c.icon_url)+'" alt="">' : '<span class="image-setting-empty">Sin foto</span>')+'</div>' +
          '<input type="file" id="circleSettIconFile" accept="image/*" hidden>' +
          '<button class="link-btn" id="btnPickCircleIcon" type="button">Cambiar ícono</button>' +
        '</div>' +
        '<div class="image-setting-row"><span>Banner (arriba)</span>' +
          '<div class="image-setting-preview" id="circleSettBannerPreview">'+(c.banner_url ? '<img src="'+escapeHtml(c.banner_url)+'" alt="">' : '<span class="image-setting-empty">Sin foto</span>')+'</div>' +
          '<input type="file" id="circleSettBannerFile" accept="image/*" hidden>' +
          '<button class="link-btn" id="btnPickCircleBanner" type="button">Cambiar banner</button>' +
        '</div>' +
        '<div class="image-setting-row"><span>Fondo de pantalla (dentro del círculo)</span>' +
          '<div class="image-setting-preview" id="circleSettBackgroundPreview">'+(c.background_url ? '<img src="'+escapeHtml(c.background_url)+'" alt="">' : '<span class="image-setting-empty">Sin foto</span>')+'</div>' +
          '<input type="file" id="circleSettBackgroundFile" accept="image/*" hidden>' +
          '<button class="link-btn" id="btnPickCircleBackground" type="button">Cambiar fondo</button>' +
        '</div>' +
        '<button class="terminal-btn full-width" id="btnSaveCircleSettings" type="button">Guardar cambios</button>' +
      '</div>' +
      '<div class="community-settings-section"><h4>Notificaciones y compartir</h4>' +
        '<div class="toggle-row"><span>Avisarme de la actividad de este círculo</span><input type="checkbox" id="circleSettNotify" '+((currentUser.notifyCircleIds||[]).indexOf(c.id)!==-1?'checked':'')+'></div>' +
        '<button class="link-btn" id="btnCircleSettShare" type="button">Compartir círculo</button>' +
      '</div>' +
      '<div class="community-settings-section"><h4>Pestañas personalizadas</h4>' +
        '<p class="settings-hint">Agrega una pestaña con su propio tema y, si quieres, una página web (URL) que se muestre adentro.</p>' +
        '<div id="circleCustomTabsList">'+tabsListHtml+'</div>' +
        '<label class="field"><span>Nombre de la pestaña</span><input type="text" id="circleNewTabName" maxlength="24" placeholder="Ej. Galería"></label>' +
        '<label class="field"><span>Tema</span><select id="circleNewTabTheme">'+themeOptionsHtml+'</select></label>' +
        '<label class="field"><span>URL (opcional)</span><input type="url" id="circleNewTabUrl" placeholder="https://..."></label>' +
        '<button class="terminal-btn full-width" id="btnAddCircleTab" type="button">Agregar pestaña</button>' +
      '</div>';

    if(isOwner){
      html += '<div class="community-settings-section"><h4>Co-administradores</h4>' +
        '<p class="settings-hint">Elige quién más puede moderar y editar este círculo.</p>' +
        '<div id="circleSettCoAdminList"></div>' +
      '</div>';
      html += '<div class="community-settings-section"><h4>Zona peligrosa</h4>' +
        '<button class="link-btn danger" id="btnDeleteCircle" type="button">Eliminar círculo permanentemente</button>' +
      '</div>';
    }

    $('communitySettingsBody').innerHTML = html;
    $('btnSaveCircleSettings').addEventListener('click', saveCircleSettings);
    $('btnCircleSettShare').addEventListener('click', shareCircle);

    $('circleSettNotify').addEventListener('change', function(){ toggleCircleNotify(); });

    $('btnPickCircleIcon').addEventListener('click', function(){ $('circleSettIconFile').click(); });
    $('circleSettIconFile').addEventListener('change', function(){ handleCircleSettingsImageChange(this, 'icon', 'circleSettIconPreview'); });
    $('btnPickCircleBanner').addEventListener('click', function(){ $('circleSettBannerFile').click(); });
    $('circleSettBannerFile').addEventListener('change', function(){ handleCircleSettingsImageChange(this, 'banner', 'circleSettBannerPreview'); });
    $('btnPickCircleBackground').addEventListener('click', function(){ $('circleSettBackgroundFile').click(); });
    $('circleSettBackgroundFile').addEventListener('change', function(){ handleCircleSettingsImageChange(this, 'background', 'circleSettBackgroundPreview'); });

    $('btnAddCircleTab').addEventListener('click', addCircleCustomTab);
    qsa('.circle-customtab-del', $('communitySettingsBody')).forEach(function(btn){
      btn.addEventListener('click', function(){ removeCircleCustomTab(btn.getAttribute('data-tabid')); });
    });

    if(isOwner) renderCircleSettCoAdminList();
    var delBtn = $('btnDeleteCircle');
    if(delBtn) delBtn.addEventListener('click', function(){
      if(!confirm('¿Eliminar este círculo para siempre? Se les quitará la facción a todos sus miembros.')) return;
      supabase.from('circles').delete().eq('id', c.id).then(function(res){
        if(res.error){ toast('No se pudo eliminar: ' + res.error.message); return; }
        toast('Círculo eliminado.');
        $('communitySettingsBackdrop').classList.remove('open');
        closeCircle();
      });
    });

    $('communitySettingsBackdrop').classList.add('open');
  }

  function handleCircleSettingsImageChange(inputEl, kind, previewId){
    var file = inputEl.files && inputEl.files[0];
    inputEl.value = '';
    if(!file || !currentCircle) return;
    var previewEl = $(previewId);
    if(previewEl) previewEl.innerHTML = '<span class="image-setting-empty">Subiendo...</span>';
    uploadFiles([file], 'circles/' + currentCircle.id).then(function(results){
      var url = results[0] ? results[0].url : null;
      if(!url) throw new Error('no-url');
      var patch = {};
      patch[kind === 'icon' ? 'icon_url' : kind === 'banner' ? 'banner_url' : 'background_url'] = url;
      return supabase.from('circles').update(patch).eq('id', currentCircle.id);
    }).then(function(res){
      if(res && res.error){ toast('No se pudo guardar: ' + res.error.message); openCircleSettings(); return; }
      return supabase.from('circles').select('*').eq('id', currentCircle.id).single();
    }).then(function(res){
      if(res && res.data) currentCircle = res.data;
      toast('Imagen actualizada.');
      openCircleSettings();
      renderCircleDetail();
    }).catch(function(){
      toast('No se pudo subir la imagen.');
      openCircleSettings();
    });
  }

  function renderCircleSettCoAdminList(){
    var wrap = $('circleSettCoAdminList');
    if(!wrap) return;
    var c = currentCircle;
    var others = circleMembers.filter(function(m){ return m.id !== c.created_by; });
    if(!others.length){ wrap.innerHTML = '<p class="settings-hint">Todavía no hay más miembros en este círculo.</p>'; return; }
    wrap.innerHTML = others.map(function(m){
      var checked = (c.co_admin_ids||[]).indexOf(m.id) !== -1;
      return '<label class="toggle-row"><span>'+escapeHtml(m.username)+'</span><input type="checkbox" data-uid="'+escapeHtml(m.id)+'" class="circle-coadmin-toggle" '+(checked?'checked':'')+'></label>';
    }).join('');
    qsa('.circle-coadmin-toggle', wrap).forEach(function(cb){
      cb.addEventListener('change', function(){
        var uid = cb.getAttribute('data-uid');
        var ids = (c.co_admin_ids||[]).slice();
        var idx = ids.indexOf(uid);
        if(cb.checked && idx === -1) ids.push(uid);
        if(!cb.checked && idx !== -1) ids.splice(idx, 1);
        supabase.from('circles').update({ co_admin_ids: ids }).eq('id', c.id).then(function(res){
          if(res.error){ toast('No se pudo actualizar: ' + res.error.message); cb.checked = !cb.checked; return; }
          c.co_admin_ids = ids;
          toast(cb.checked ? 'Ahora es Co-Admin.' : 'Ya no es Co-Admin.');
        });
      });
    });
  }

  function saveCircleSettings(){
    var name = $('circleSettName').value.trim();
    if(name.length < 3){ toast('El nombre debe tener al menos 3 caracteres.'); return; }
    var payload = {
      name: name,
      description: $('circleSettDesc').value.trim() || null,
      announcement: $('circleSettAnnouncement').value.trim() || null,
      language: $('circleSettLanguage').value,
      category: $('circleSettCategory') ? ($('circleSettCategory').value || null) : null
    };
    supabase.from('circles').update(payload).eq('id', currentCircle.id).then(function(res){
      if(res.error){ toast('No se pudo guardar: ' + res.error.message); return; }
      toast('Círculo actualizado.');
      $('communitySettingsBackdrop').classList.remove('open');
      openCircle(currentCircle.slug);
    });
  }

  function addCircleCustomTab(){
    var name = $('circleNewTabName').value.trim();
    if(!name){ toast('Ponle un nombre a la pestaña.'); return; }
    var theme = $('circleNewTabTheme').value;
    var url = $('circleNewTabUrl').value.trim();
    if(url && !/^https?:\/\//i.test(url)){ toast('La URL debe empezar con http:// o https://'); return; }
    var tabs = Array.isArray(currentCircle.custom_tabs) ? currentCircle.custom_tabs.slice() : [];
    tabs.push({ id: 'tab_' + Date.now().toString(36), name: name, theme: theme, url: url || null });
    supabase.from('circles').update({ custom_tabs: tabs }).eq('id', currentCircle.id).then(function(res){
      if(res.error){ toast('No se pudo agregar: ' + res.error.message); return; }
      currentCircle.custom_tabs = tabs;
      toast('Pestaña agregada.');
      openCircleSettings();
    });
  }

  function removeCircleCustomTab(tabId){
    if(!confirm('¿Quitar esta pestaña?')) return;
    var tabs = (currentCircle.custom_tabs||[]).filter(function(t){ return t.id !== tabId; });
    supabase.from('circles').update({ custom_tabs: tabs }).eq('id', currentCircle.id).then(function(res){
      if(res.error){ toast('No se pudo quitar: ' + res.error.message); return; }
      currentCircle.custom_tabs = tabs;
      if(circleActiveTab === tabId) circleActiveTab = 'posts';
      toast('Pestaña eliminada.');
      openCircleSettings();
    });
  }

