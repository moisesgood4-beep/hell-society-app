'use strict';

  /* =========================================================
     COMUNIDADES: grupos creados por usuarios. Roles: admin
     (creador), co_admin (hasta 20, moderadores) y member.
     Los co-admins pueden editar apariencia/actividades pero no
     gestionar roles ni borrar la comunidad; eso es solo del admin.
  ========================================================= */
  var COMMUNITY_TAGS = [
    { id:'popular',    label:'Popular',          icon:'🔥', kind:'sort' },
    { id:'recientes',  label:'Recientes',        icon:'🆕', kind:'sort' },
    { id:'roleplay',   label:'Roleplay',         icon:'🎭', kind:'tag' },
    { id:'anime',      label:'Anime & Manga',    icon:'🌸', kind:'tag' },
    { id:'charla',     label:'Charla libre',     icon:'☕', kind:'tag' },
    { id:'arte',       label:'Arte y estética',  icon:'🎨', kind:'tag' },
    { id:'relaciones', label:'Relaciones',       icon:'❤️', kind:'tag' },
    { id:'canto',      label:'Canto',            icon:'🎤', kind:'tag' },
    { id:'escuela',    label:'Escuela',          icon:'🏫', kind:'tag' },
    { id:'hobbies',    label:'Hobbies',          icon:'🧩', kind:'tag' },
    { id:'lgbtq',      label:'LGBTQ+',           icon:'🏳️‍🌈', kind:'tag' },
    { id:'amigos',     label:'Hacer amigos',     icon:'🧑‍🤝‍🧑', kind:'tag' },
    { id:'general',    label:'General',          icon:'✺', kind:'tag' }
  ];
  var COMMUNITY_TAG_MAP = COMMUNITY_TAGS.reduce(function(m,t){ m[t.id]=t; return m; }, {});

  // Mini badge de actividad en las cards de comunidades: muestra un
  // icono chiquito cuando la comunidad tiene una actividad prendida
  // ahora mismo (voz, cine, roleplay...).
  var COMMUNITY_ACTIVITY_BADGES = {
    voice:    { icon:'assets/activity-voice.png',    label:'En vivo: chat de voz' },
    cinema:   { icon:'assets/activity-cinema.png',   label:'En vivo: Sala de Cine' },
    roleplay: { icon:'assets/activity-roleplay.png', label:'En vivo: Roleplay' }
  };

  function communityActivityBadgeHtml(c){
    var info = c.active_activity ? COMMUNITY_ACTIVITY_BADGES[c.active_activity] : null;
    if(!info) return '';
    return '<div class="community-activity-badge community-activity-badge--'+c.active_activity+'" title="'+escapeHtml(info.label)+'">' +
      '<img class="community-activity-badge-icon" src="'+info.icon+'" alt="">' +
      '<span class="community-activity-badge-pulse"></span>' +
    '</div>';
  }
  var communityFilter = 'popular';
  var COMMUNITIES = [];
  var currentCommunity = null;
  var communityMembers = [];
  var COMMUNITY_MESSAGES = [];
  var communityMessagesPollTimer = null;

  // "Cuy": botón de la comunidad que da un empujón a su popularidad.
  // Cada usuario tiene hasta 10 toques por comunidad, que se reinician
  // cada día (el conteo real y el límite diario los controla el
  // servidor vía la función tap_community_cuy). Los primeros 5 toques
  // no tienen espera; del 6 al 10 hay que esperar un poco entre cada uno.
  var CUY_DAILY_LIMIT = 10;
  var CUY_COOLDOWNS = [5, 4, 3, 2, 1]; // segundos de espera para los toques 6..10
  var communityCuyTapsToday = 0;
  var communityCuyCooldownTimer = null;

  function loadCommunities(){
    return supabase.from('communities').select('*').then(function(res){
      if(res.error){ toast('No se pudieron cargar las comunidades.'); return; }
      COMMUNITIES = res.data || [];
      renderCommunityTagPills();
      renderTopCommunitiesStrip();
      return loadCommunityPreviewMembers(COMMUNITIES.map(function(c){ return c.id; }));
    }).then(function(){
      renderCommunityGrid();
    });
  }

  /* ---------------------------------------------------------
     La insignia "🎬/🎙️/🎭 en vivo" de cada card se pinta a partir
     de COMMUNITIES, que solo se carga UNA vez al entrar al foro.
     Si alguien apagaba la actividad de una comunidad, esa card se
     quedaba mostrando la insignia como si siguiera activa hasta
     que la persona recargaba toda la app -- porque nada volvía a
     pedir active_activity mientras tanto. Este poll liviano (solo
     id + active_activity, no toda la fila) mantiene esas
     insignias al día sin tener que recargar todo lo demás.
  --------------------------------------------------------- */
  var communityActivityBadgePollTimer = null;
  function refreshCommunityActivityBadges(){
    if(!COMMUNITIES.length) return;
    var ids = COMMUNITIES.map(function(c){ return c.id; });
    supabase.from('communities').select('id, active_activity').in('id', ids).then(function(res){
      if(res.error || !res.data) return;
      var byId = {};
      res.data.forEach(function(row){ byId[row.id] = row.active_activity; });
      var changed = false;
      COMMUNITIES.forEach(function(c){
        if(byId.hasOwnProperty(c.id) && byId[c.id] !== c.active_activity){
          c.active_activity = byId[c.id];
          changed = true;
        }
      });
      if(changed){
        renderTopCommunitiesStrip();
        renderCommunityGrid();
      }
    });
  }
  function startCommunityActivityBadgePolling(){
    stopCommunityActivityBadgePolling();
    communityActivityBadgePollTimer = setInterval(refreshCommunityActivityBadges, 20000);
  }
  function stopCommunityActivityBadgePolling(){
    if(communityActivityBadgePollTimer){ clearInterval(communityActivityBadgePollTimer); communityActivityBadgePollTimer = null; }
  }

  // Trae, para cada comunidad, sus 2 miembros más recién unidos (para las
  // mini-fotos que se ven abajo a la izquierda de la card). Como pedimos
  // todo ordenado por fecha de ingreso descendente (más nuevo primero) y
  // vamos llenando cada comunidad hasta un máximo de 2, los dos primeros
  // que encontramos para cada community_id ya son los más nuevos de esa
  // comunidad, sin necesidad de una consulta por comunidad.
  var COMMUNITY_PREVIEW_MEMBERS = {};
  function loadCommunityPreviewMembers(ids){
    COMMUNITY_PREVIEW_MEMBERS = {};
    if(!ids || !ids.length) return Promise.resolve();
    return supabase.from('community_members')
      .select('community_id, user_id, joined_at, profiles(username, avatar_url)')
      .in('community_id', ids)
      .order('joined_at', { ascending:false })
      .then(function(res){
        if(res.error || !res.data) return;
        res.data.forEach(function(row){
          var list = COMMUNITY_PREVIEW_MEMBERS[row.community_id] || (COMMUNITY_PREVIEW_MEMBERS[row.community_id] = []);
          if(list.length < 2){
            list.push({
              uid: row.user_id,
              username: row.profiles ? row.profiles.username : 'usuario',
              avatar_url: row.profiles ? row.profiles.avatar_url : null
            });
          }
        });
      });
  }

  // Tarjeta arriba del feed con las comunidades más activas del momento
  // (estilo "Fiestas en vivo": pestañas de categoría + fila horizontal
  // de miniaturas). No hace ninguna consulta extra: reutiliza la misma
  // lista de comunidades que ya se carga una sola vez al entrar a la app.
  var LIVE_PARTIES_TAGS = [
    { id:'all',      label:'Todas' },
    { id:'roleplay', label:'Role play' },
    { id:'charla',   label:'Conversaciones' },
    { id:'anime',    label:'Anime y manga' },
    { id:'hobbies',  label:'Juegos' }
  ];
  var livePartiesFilter = 'all';

  function renderTopCommunitiesStrip(){
    var el = $('topCommunitiesStrip');
    if(!el) return;
    if(!COMMUNITIES.length){ el.hidden = true; el.innerHTML=''; return; }
    el.hidden = false;

    var pool = livePartiesFilter === 'all' ? COMMUNITIES.slice() : COMMUNITIES.filter(function(c){ return c.tag === livePartiesFilter; });
    var top = pool.sort(function(a,b){ return (b.cuy_count||0) - (a.cuy_count||0); }).slice(0, 4);

    var tagsHtml = LIVE_PARTIES_TAGS.map(function(t, i){
      var sep = i > 0 ? '<span class="live-parties-tag-sep">•</span>' : '';
      return sep + '<button type="button" class="live-parties-tag'+(livePartiesFilter===t.id?' active':'')+'" data-tag="'+t.id+'">'+escapeHtml(t.label)+'</button>';
    }).join('');

    var cardsHtml = top.length ? top.map(function(c){
      var bannerStyle = c.banner_url ? ' style="background-image:url(&quot;'+encodeURI(c.banner_url).replace(/"/g,'%22').replace(/'/g,'%27')+'&quot;)"' : '';
      var fallback = c.banner_url ? '' : '<span class="live-party-fallback">'+escapeHtml((c.name||'?').charAt(0).toUpperCase())+'</span>';
      return '<div class="live-party-card" data-slug="'+escapeHtml(c.slug)+'">' +
        '<div class="live-party-thumb"'+bannerStyle+'>'+fallback+communityActivityBadgeHtml(c)+'</div>' +
        '<div class="live-party-name">'+escapeHtml(c.name)+'</div>' +
      '</div>';
    }).join('') : '<div class="live-parties-empty">Todavía no hay comunidades en esta categoría.</div>';

    el.innerHTML =
      '<div class="live-parties-card">' +
        '<div class="live-parties-head" id="livePartiesOpenAll" role="button" tabindex="0"><span class="live-parties-icon">🎉</span><span class="live-parties-title">Fiestas en vivo</span><span class="live-parties-chevron">›</span></div>' +
        '<div class="live-parties-tags">'+tagsHtml+'</div>' +
        '<div class="live-parties-row">'+cardsHtml+'</div>' +
      '</div>';

    var openAllEl = $('livePartiesOpenAll');
    if(openAllEl){
      openAllEl.addEventListener('click', function(){ showCommunitiesList(); });
      openAllEl.addEventListener('keydown', function(e){ if(e.key==='Enter' || e.key===' '){ e.preventDefault(); showCommunitiesList(); } });
    }

    qsa('.live-parties-tag', el).forEach(function(btn){
      btn.addEventListener('click', function(){
        livePartiesFilter = btn.getAttribute('data-tag');
        renderTopCommunitiesStrip();
      });
    });
    qsa('.live-party-card', el).forEach(function(cardEl){
      cardEl.addEventListener('click', function(){ openCommunity(cardEl.getAttribute('data-slug')); });
    });
  }

  function renderCommunityTagPills(){
    var wrap = $('communityTagPills');
    wrap.innerHTML = COMMUNITY_TAGS.map(function(t){
      return '<button class="community-tag-pill'+(communityFilter===t.id?' active':'')+'" data-tag="'+t.id+'" type="button">'+t.icon+' '+escapeHtml(t.label)+'</button>';
    }).join('');
    qsa('.community-tag-pill', wrap).forEach(function(btn){
      btn.addEventListener('click', function(){
        communityFilter = btn.getAttribute('data-tag');
        renderCommunityTagPills();
        renderCommunityGrid();
      });
    });
  }

  function renderCommunityGrid(){
    var grid = $('communityGrid');
    var list = COMMUNITIES.slice();
    if(communityFilter === 'popular'){
      list.sort(function(a,b){ return (b.cuy_count||0) - (a.cuy_count||0); });
    } else if(communityFilter === 'recientes'){
      list.sort(function(a,b){ return new Date(b.created_at) - new Date(a.created_at); });
    } else {
      list = list.filter(function(c){ return c.tag === communityFilter; });
      list.sort(function(a,b){ return (b.cuy_count||0) - (a.cuy_count||0); });
    }
    $('communityEmpty').hidden = list.length > 0;
    grid.innerHTML = list.map(function(c){
      var tagInfo = COMMUNITY_TAG_MAP[c.tag];
      var tagLabel = tagInfo ? tagInfo.label : 'General';
      var bannerStyle = c.banner_url ? ' style="background-image:url(&quot;'+encodeURI(c.banner_url).replace(/"/g,'%22').replace(/'/g,'%27')+'&quot;)"' : '';
      var fallback = c.banner_url ? '' : '<span class="community-card-fallback">'+escapeHtml(c.name.charAt(0).toUpperCase())+'</span>';
      var previewMembers = COMMUNITY_PREVIEW_MEMBERS[c.id] || [];
      var avatarsHtml = previewMembers.map(function(m){
        return avatarSpanHtml(m.username, m.avatar_url, 'community-card-avatar', m.uid);
      }).join('');
      if((c.member_count || 0) > previewMembers.length){
        avatarsHtml += '<span class="community-card-avatar community-card-avatar-more">···</span>';
      }
      var avatarsBlock = avatarsHtml ? '<div class="community-card-avatars">'+avatarsHtml+'</div>' : '';
      return '<div class="community-card" data-slug="'+escapeHtml(c.slug)+'">' +
        '<div class="community-card-banner"'+bannerStyle+'>'+fallback+
          communityActivityBadgeHtml(c)+
          '<div class="community-card-tag">#'+escapeHtml(tagLabel)+'</div>'+
          avatarsBlock+
          '<div class="community-card-badge"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M21 11.5a8.4 8.4 0 0 1-8.4 8.4H6l-3 3 .7-4A8.4 8.4 0 1 1 21 11.5z"/></svg></div>'+
        '</div>'+
        '<div class="community-card-body">'+
          '<div class="community-card-name">'+escapeHtml(c.name)+'</div>'+
          '<div class="community-card-meta">'+
            '<div class="community-card-count">🔥 '+(c.cuy_count||0)+'</div>'+
          '</div>'+
        '</div>'+
      '</div>';
    }).join('');
    qsa('.community-card', grid).forEach(function(el){
      el.addEventListener('click', function(){ openCommunity(el.getAttribute('data-slug')); });
    });
  }

  function showCommunitiesList(){
    minimizeActiveContexts();
    activatePanel('panel-communities');
    loadCommunities();
    if(!state.suppressPush){ history.pushState({view:'communities'}, '', '/comunidades'); }
    state.suppressPush = false;
  }

  $('btnOpenCommunities').addEventListener('click', function(){ closeDrawer(); showCommunitiesList(); });
  $('btnOpenMessages').addEventListener('click', function(){ closeDrawer(); showMessagesList(); });
  if($('btnFeedParties')) $('btnFeedParties').addEventListener('click', function(){ showCommunitiesList(); });
  if($('btnFeedCircles')) $('btnFeedCircles').addEventListener('click', function(){ showCirclesList(); });
  $('btnCommunitiesBack').addEventListener('click', function(){
    activatePanel('panel-list');
    history.pushState({view:'list'}, '', '/');
  });

  function myCommunityRole(){
    if(!currentUser || !communityMembers.length) return null;
    var mine = communityMembers.filter(function(m){ return m.user_id === currentUser.id; })[0];
    return mine ? mine.role : null;
  }

  function communityMemberAvatarStackHtml(){
    return communityMembers.slice(0, 5).map(function(m){
      var name = m.profiles ? m.profiles.username : 'usuario';
      var avatarUrl = m.profiles ? m.profiles.avatar_url : null;
      return avatarSpanHtml(name, avatarUrl, null, m.user_id);
    }).join('');
  }

  function openCommunity(slug){
    return supabase.from('communities').select('*').eq('slug', slug).single().then(function(res){
      if(res.error || !res.data){ toast('Esa comunidad ya no existe.'); currentCommunity = null; return null; }
      currentCommunity = res.data;
      return loadCommunityMembers();
    }).then(function(){
      if(!currentCommunity) return;
      activatePanel('panel-community-detail');
      document.body.classList.add('community-immersive');
      renderCommunityDetail();
      loadCommunityMessages();
      ensureVoiceRoomConnected();
      if(communityMessagesPollTimer) clearInterval(communityMessagesPollTimer);
      communityMessagesPollTimer = setInterval(loadCommunityMessages, 8000);
      if(!state.suppressPush){ history.pushState({view:'community', slug:slug}, '', '/comunidades/'+encodeURIComponent(slug)); }
      state.suppressPush = false;
    });
  }

  function loadCommunityMembers(){
    return supabase.from('community_members').select('*, profiles(username, avatar_url, name_color, role, verified)').eq('community_id', currentCommunity.id).order('joined_at', {ascending:true}).then(function(res){
      communityMembers = res.error ? [] : (res.data || []);
    });
  }

  function refreshCommunityView(keepMembersOpen){
    return supabase.from('communities').select('*').eq('id', currentCommunity.id).single().then(function(res){
      if(res.data) currentCommunity = res.data;
      return loadCommunityMembers();
    }).then(function(){
      renderCommunityDetail();
      loadCommunityMessages();
      if(keepMembersOpen) openCommunityMembersView(true);
    });
  }

  function closeCommunityDetail(forceDisconnectVoice){
    if(communityMessagesPollTimer){ clearInterval(communityMessagesPollTimer); communityMessagesPollTimer = null; }
    if(communityCinemaPollTimer){ clearInterval(communityCinemaPollTimer); communityCinemaPollTimer = null; }
    if(ytPlayer && ytPlayer.destroy){ try{ ytPlayer.destroy(); }catch(_e){} ytPlayer = null; }
    if(typeof stopRoleplayPanel === 'function') stopRoleplayPanel();
    // Ya no colgamos la llamada solo por volver a la lista: se minimiza a
    // la burbuja flotante y sigue conectada hasta que la cierren con la X.
    // Si de verdad estás saliendo de la comunidad (o se eliminó), forceDisconnectVoice
    // viene en true y ahí sí cortamos del todo.
    var slugToReopen = currentCommunity ? currentCommunity.slug : null;
    if(forceDisconnectVoice){
      leaveVoiceChat();
    } else if(typeof minimizeVoiceChat === 'function'){
      minimizeVoiceChat(slugToReopen ? function(){ openCommunity(slugToReopen); } : null);
    } else {
      leaveVoiceChat();
    }
    document.body.classList.remove('community-immersive');
    currentCommunity = null;
    communityMembers = [];
    activatePanel('panel-communities');
    loadCommunities();
    history.pushState({view:'communities'}, '', '/comunidades');
  }

  function renderCommunityDetail(){
    var c = currentCommunity;
    var role = myCommunityRole();
    var isStaff = role === 'admin' || role === 'co_admin';
    var bannerStyle = c.banner_url ? ' style="background-image:url(&quot;'+encodeURI(c.banner_url).replace(/"/g,'%22').replace(/'/g,'%27')+'&quot;)"' : '';

    var actionsHtml = '';
    if(isStaff){
      actionsHtml += '<button class="icon-btn" id="btnCommunitySettings" type="button" aria-label="Configurar">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>' +
        '</button>';
    }
    if(role){
      actionsHtml += '<button class="icon-btn" id="btnCommunityInvite" type="button" aria-label="Invitar">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><line x1="19" y1="8" x2="19" y2="14"/><line x1="22" y1="11" x2="16" y2="11"/></svg>' +
        '</button>';
      actionsHtml += '<button class="icon-btn" id="btnCommunityLeave" type="button" aria-label="Salir">' +
        '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4"/><polyline points="16 17 21 12 16 7"/><line x1="21" y1="12" x2="9" y2="12"/></svg>' +
        '</button>';
    }

    var html =
      '<div class="community-shell">' +
        '<div class="community-fixed-top">' +
          '<div class="community-header'+(currentCommunity.active_activity ? ' community-header--activity' : '')+'">' +
            '<div class="community-banner-strip"'+bannerStyle+'></div>' +
            '<div class="community-header-bar">' +
              '<button class="icon-btn" id="btnCommunityDetailBack" type="button" aria-label="Volver">' +
                '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="19" y1="12" x2="5" y2="12"/><polyline points="12 19 5 12 12 5"/></svg>' +
              '</button>' +
              '<div class="community-header-avatar">'+escapeHtml(c.name.charAt(0).toUpperCase())+'</div>' +
              '<div class="community-header-name">' +
                '<h3>'+escapeHtml(c.name)+'</h3>' +
                '<div class="community-header-sub">'+c.member_count+' miembros'+(role ? ' · '+(role==='admin'?'Admin':role==='co_admin'?'Co-Admin':'Miembro') : '')+'</div>' +
              '</div>' +
              '<div class="community-header-actions">'+actionsHtml+'</div>' +
            '</div>' +
          '</div>' +
          '<div class="community-members-strip" id="communityMembersStrip"'+(currentCommunity.active_activity ? ' hidden' : '')+'>' +
            '<div class="community-avatar-stack">'+communityMemberAvatarStackHtml()+'</div>' +
            '<div class="community-members-count"><b>'+c.member_count+'</b> miembros · ver todos</div>' +
          '</div>' +
          (currentCommunity.active_activity === 'cinema' ?
            '<div class="cinema-player-wrap" id="cinemaPlayerWrap">' +
              '<div class="cinema-player-inner" id="communityCinemaPlayer"></div>' +
              '<div class="cinema-corner-controls">' +
                (currentCommunity.cinema_video_url ? '<button class="icon-btn" id="btnCommunityCinemaPlayPause" type="button" aria-label="Pausar/Reproducir">'+(currentCommunity.cinema_is_playing ? pauseSvg() : playSvg())+'</button>' : '') +
                (isStaff ? '<button class="icon-btn" id="btnCinemaOptionsToggle" type="button" aria-label="Opciones de video">'+cinemaGearSvg()+'</button>' : '') +
                '<button class="icon-btn" id="btnCinemaExpandToggle" type="button" aria-label="Agrandar/Achicar">'+stageExpandSvg()+'</button>' +
                (isStaff ? '<button class="icon-btn" id="btnCinemaClose" type="button" aria-label="Apagar Sala de Cine" title="Apagar Sala de Cine">'+closeXSvg()+'</button>' : '') +
              '</div>' +
              (isStaff ?
                '<div class="cinema-options-popup" id="cinemaOptionsPopup">' +
                  '<label>Video por URL</label>' +
                  '<form class="cinema-option-row" id="communityCinemaVideoForm">' +
                    '<input type="text" id="communityCinemaUrlInput" placeholder="Pega una URL de YouTube o de video...">' +
                    '<button class="icon-btn" type="submit" aria-label="Poner video">' +
                      '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 3 19 12 5 21 5 3"/></svg>' +
                    '</button>' +
                  '</form>' +
                  '<label>O sube un video</label>' +
                  '<button type="button" class="cinema-upload-btn" id="btnCinemaUploadVideo">'+cinemaUploadIconSvg()+' <span>Subir video</span></button>' +
                  '<input type="file" id="cinemaVideoFileInput" accept="video/*" hidden>' +
                '</div>'
              : '') +
            '</div>'
          : '') +
          (currentCommunity.active_activity === 'roleplay' ? '<div class="roleplay-wrap" id="communityRoleplayWrap"></div>' : '') +
          '<div class="community-voice-bar" id="communityVoiceBar" hidden></div>' +
        '</div>' +
        '<div class="community-chat" id="communityChat"></div>' +
        '<div class="community-members-list" id="communityMembersPanel" hidden></div>';

    if(role){
      html += '<div class="community-composer-wrap">' +
        '<button class="cuy-btn cuy-btn-floating" id="btnCommunityCuy" type="button" aria-label="Dar un cuy a esta comunidad">' +
          '<img src="assets/cuy-icon.png" alt="">' +
          '<span class="cuy-btn-badge" id="cuyBtnBadge" hidden></span>' +
        '</button>' +
        '<form class="community-chat-input-row" id="communityChatForm">' +
        '<div class="composer-top-row">' +
          '<input type="text" id="communityChatInput" maxlength="1000" placeholder="Escribe algo para la comunidad..." autocomplete="off">' +
          '<button class="icon-btn composer-send-btn" type="submit" aria-label="Enviar"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg></button>' +
        '</div>' +
        '<div class="composer-icons-row">' +
          '<button class="icon-btn compose-icon" id="btnCommunityAudio" type="button" aria-label="Audio">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><line x1="4" y1="10" x2="4" y2="14"/><line x1="8" y1="6" x2="8" y2="18"/><line x1="12" y1="3" x2="12" y2="21"/><line x1="16" y1="6" x2="16" y2="18"/><line x1="20" y1="10" x2="20" y2="14"/></svg>' +
          '</button>' +
          '<button class="icon-btn compose-icon" id="btnCommunityImage" type="button" aria-label="Imagen">' +
            '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><polyline points="21 15 16 10 5 21"/></svg>' +
          '</button>' +
          '<input type="file" id="communityImageInput" accept="image/*" hidden>' +
          '<div class="compose-icon-wrap">' +
            '<button class="icon-btn compose-icon" id="communityChatActionsBtn" type="button" aria-label="Emojis"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M8.5 14s1.2 2 3.5 2 3.5-2 3.5-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg></button>' +
            '<div class="chat-actions-popup" id="chatActionsPopup">' +
              '<div class="chat-actions-panel" id="chatEmojiPanel"></div>' +
            '</div>' +
          '</div>' +
          '<div class="compose-icon-wrap">' +
            '<button class="icon-btn compose-icon" id="btnCommunityActivities" type="button" aria-label="Actividades">' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2 4 20h16z"/><line x1="12" y1="9" x2="12" y2="14"/><line x1="9" y1="6" x2="6" y2="2"/><line x1="15" y1="6" x2="18" y2="2"/></svg>' +
            '</button>' +
            '<div class="chat-actions-popup" id="activitiesPopup">' +
              '<div class="chat-actions-panel">' +
                '<button class="chat-action-item" id="btnActivityPickVoice" type="button">🎙️ <span>Chat de voz</span></button>' +
                '<button class="chat-action-item" id="btnActivityPickCinema" type="button">🎬 <span>Sala de Cine</span></button>' +
                '<button class="chat-action-item" id="btnActivityPickRoleplay" type="button">🎭 <span>Roleplay</span></button>' +
              '</div>' +
            '</div>' +
          '</div>' +
          '<div class="compose-icon-wrap">' +
            '<button class="icon-btn compose-icon" id="btnCommunityMore" type="button" aria-label="Más">' +
              '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>' +
            '</button>' +
            '<div class="chat-actions-popup" id="morePopup">' +
              '<div class="chat-actions-panel">' +
                '<button class="chat-action-item" id="btnActivityPickPoll" type="button">📊 <span>Encuesta</span></button>' +
                giftMenuItemHtml() +
              '</div>' +
            '</div>' +
          '</div>' +
        '</div>' +
      '</form>' +
      '</div>';
    } else {
      html += '<div class="community-join-bar"><span>Únete para escribir y participar en esta comunidad.</span>' +
        '<button class="terminal-btn" id="btnCommunityJoin" type="button">Unirme</button></div>';
    }
    html += '</div>';

    $('communityDetail').innerHTML = html;
    var shellEl = document.querySelector('#communityDetail .community-shell');
    if(c.background_url && shellEl){
      shellEl.style.backgroundImage = 'linear-gradient(rgba(7,6,10,.78), rgba(7,6,10,.9)), url("'+encodeURI(c.background_url).replace(/"/g,'%22').replace(/'/g,'%27')+'")';
      shellEl.style.backgroundSize = 'cover';
      shellEl.style.backgroundPosition = 'center';
    } else if(shellEl){
      shellEl.style.backgroundImage = '';
    }

    $('btnCommunityDetailBack').addEventListener('click', function(){ closeCommunityDetail(); });
    var settingsBtn = $('btnCommunitySettings'); if(settingsBtn) settingsBtn.addEventListener('click', openCommunitySettings);
    var leaveBtn = $('btnCommunityLeave'); if(leaveBtn) leaveBtn.addEventListener('click', handleCommunityLeaveClick);
    var inviteBtn = $('btnCommunityInvite'); if(inviteBtn) inviteBtn.addEventListener('click', openCommunityInvitePicker);
    $('communityMembersStrip').addEventListener('click', function(){ openCommunityMembersView(); });
    var joinBtn = $('btnCommunityJoin'); if(joinBtn) joinBtn.addEventListener('click', joinCurrentCommunity);
    var chatForm = $('communityChatForm'); if(chatForm) chatForm.addEventListener('submit', sendCommunityMessage);
    var cuyBtn = $('btnCommunityCuy');
    if(cuyBtn){
      cuyBtn.addEventListener('click', tapCommunityCuy);
      loadCommunityCuyState();
    }
    if(role) renderChatActionsPopup();
    renderVoiceBar();

    if(c.active_activity === 'cinema'){
      mountCommunityCinemaPlayer();
      var cinemaForm = $('communityCinemaVideoForm');
      if(cinemaForm) cinemaForm.addEventListener('submit', function(e){
        e.preventDefault();
        var url = $('communityCinemaUrlInput').value.trim();
        if(url){ setCommunityCinemaVideo(url); var popup = $('cinemaOptionsPopup'); if(popup) popup.classList.remove('open'); }
      });
      var cinemaPlayPauseBtn = $('btnCommunityCinemaPlayPause');
      if(cinemaPlayPauseBtn) cinemaPlayPauseBtn.addEventListener('click', toggleCommunityCinemaPlayPause);
      var cinemaOptionsToggle = $('btnCinemaOptionsToggle');
      var cinemaOptionsPopupEl = $('cinemaOptionsPopup');
      if(cinemaOptionsToggle) cinemaOptionsToggle.addEventListener('click', function(e){
        e.stopPropagation();
        if(cinemaOptionsPopupEl) cinemaOptionsPopupEl.classList.toggle('open');
      });
      if(cinemaOptionsPopupEl) cinemaOptionsPopupEl.addEventListener('click', function(e){ e.stopPropagation(); });
      var cinemaExpandToggle = $('btnCinemaExpandToggle');
      if(cinemaExpandToggle) cinemaExpandToggle.addEventListener('click', function(){
        var wrap = $('cinemaPlayerWrap'); if(!wrap) return;
        var expanded = wrap.classList.toggle('cinema-expanded');
        cinemaExpandToggle.innerHTML = expanded ? stageCompressSvg() : stageExpandSvg();
      });
      var cinemaCloseBtn = $('btnCinemaClose');
      if(cinemaCloseBtn) cinemaCloseBtn.addEventListener('click', function(){ setCommunityActivity(null); });
      var cinemaUploadBtn = $('btnCinemaUploadVideo');
      var cinemaFileInput = $('cinemaVideoFileInput');
      if(cinemaUploadBtn && cinemaFileInput){
        cinemaUploadBtn.addEventListener('click', function(){ cinemaFileInput.click(); });
        cinemaFileInput.addEventListener('change', function(){
          var file = cinemaFileInput.files && cinemaFileInput.files[0];
          if(!file || !currentCommunity) return;
          cinemaUploadBtn.disabled = true;
          cinemaUploadBtn.innerHTML = cinemaUploadIconSvg() + ' <span>Subiendo...</span>';
          uploadFiles([file], 'cinema/' + currentCommunity.id).then(function(uploaded){
            cinemaFileInput.value = '';
            if(uploaded && uploaded[0]) setCommunityCinemaVideo(uploaded[0].url);
          }).catch(function(err){
            toast('No se pudo subir el video: ' + (err && err.message ? err.message : 'error desconocido'));
          }).finally(function(){
            cinemaUploadBtn.disabled = false;
            cinemaUploadBtn.innerHTML = cinemaUploadIconSvg() + ' <span>Subir video</span>';
          });
        });
      }
      if(communityCinemaPollTimer) clearInterval(communityCinemaPollTimer);
      communityCinemaPollTimer = setInterval(pollCommunityCinemaState, 4000);
    } else if(communityCinemaPollTimer){
      clearInterval(communityCinemaPollTimer);
      communityCinemaPollTimer = null;
    }

    if(c.active_activity === 'roleplay'){
      if(typeof initRoleplayPanel === 'function') initRoleplayPanel(c, role, 'community');
    } else if(typeof stopRoleplayPanel === 'function'){
      stopRoleplayPanel();
    }
  }

  function openCommunityMembersView(forceOpen){
    var chat = $('communityChat'), panel = $('communityMembersPanel');
    if(!chat || !panel) return;
    var opening = forceOpen === true ? true : panel.hidden;
    panel.hidden = !opening;
    chat.hidden = opening;
    if(opening) renderCommunityMembersPanel();
  }

  function renderCommunityMembersPanel(){
    var role = myCommunityRole();
    var isAdmin = role === 'admin';
    var isStaff = role === 'admin' || role === 'co_admin';
    var html = '<div class="community-member-row"><button class="link-btn" id="btnBackToChat" type="button">← Volver al chat</button></div>';
    html += communityMembers.map(function(m){
      var name = m.profiles ? m.profiles.username : 'usuario';
      var avatarUrl = m.profiles ? m.profiles.avatar_url : null;
      var nameColor = m.profiles ? m.profiles.name_color : null;
      var acctRole = m.profiles ? m.profiles.role : null;
      var acctVerified = m.profiles ? m.profiles.verified : null;
      var roleLabel = m.role === 'admin' ? 'Admin' : (m.role === 'co_admin' ? 'Co-Admin' : 'Miembro');
      var actions = '';
      if(isAdmin && m.role !== 'admin'){
        if(m.role === 'member') actions += '<button class="link-btn" data-action="promote" data-member="'+m.id+'" type="button">Hacer co-admin</button>';
        else if(m.role === 'co_admin') actions += '<button class="link-btn" data-action="demote" data-member="'+m.id+'" type="button">Quitar co-admin</button>';
      }
      if(isStaff && m.role === 'member' && currentUser && m.user_id !== currentUser.id){
        actions += '<button class="link-btn danger" data-action="kick" data-member="'+m.id+'" type="button">Expulsar</button>';
      }
      return '<div class="community-member-row">' +
        avatarSpanHtml(name, avatarUrl, null, m.user_id) +
        '<div class="community-member-name" data-uid="'+escapeHtml(m.user_id)+'"'+(nameColor?' style="color:'+escapeHtml(nameColor)+'"':'')+'>'+escapeHtml(name)+roleBadgeHtml(acctRole, acctVerified)+'</div>' +
        '<span class="role-tag '+m.role+'">'+roleLabel+'</span>' +
        '<div class="community-member-actions">'+actions+'</div>' +
      '</div>';
    }).join('');
    $('communityMembersPanel').innerHTML = html;
    $('btnBackToChat').addEventListener('click', function(){ openCommunityMembersView(false); $('communityMembersPanel').hidden = true; $('communityChat').hidden = false; });
    qsa('[data-action]', $('communityMembersPanel')).forEach(function(btn){
      btn.addEventListener('click', function(){
        var action = btn.getAttribute('data-action');
        var memberId = btn.getAttribute('data-member');
        if(action === 'promote') updateMemberRole(memberId, 'co_admin');
        else if(action === 'demote') updateMemberRole(memberId, 'member');
        else if(action === 'kick') kickMember(memberId);
      });
    });
  }

  function updateMemberRole(memberId, newRole){
    supabase.from('community_members').update({role:newRole}).eq('id', memberId).then(function(res){
      if(res.error){ toast('No se pudo cambiar el rol: ' + res.error.message); return; }
      toast(newRole === 'co_admin' ? 'Ahora es Co-Admin.' : 'Ya no es Co-Admin.');
      refreshCommunityView(true);
    });
  }

  function kickMember(memberId){
    if(!confirm('¿Expulsar a este miembro de la comunidad?')) return;
    supabase.from('community_members').delete().eq('id', memberId).then(function(res){
      if(res.error){ toast('No se pudo expulsar: ' + res.error.message); return; }
      toast('Miembro expulsado.');
      refreshCommunityView(true);
    });
  }

  function joinCurrentCommunity(){
    if(!currentUser || !currentCommunity) return;
    supabase.from('community_members').insert({ community_id: currentCommunity.id, user_id: currentUser.id, role:'member' }).then(function(res){
      if(res.error){ toast('No se pudo unir: ' + res.error.message); return; }
      toast('Te uniste a ' + currentCommunity.name + '.');
      refreshCommunityView(false);
    });
  }

  // Solo se puede invitar a gente que te sigue a ti (igual que dijiste:
  // "las invitaciones son personas que te siguen"), y que todavía no
  // esté en la comunidad.
  function openCommunityInvitePicker(){
    if(!currentCommunity || !currentUser) return;
    var body = $('communityInviteBody');
    body.innerHTML = '<p class="profile-empty-hint">Cargando tus seguidores...</p>';
    $('communityInviteBackdrop').classList.add('open');
    supabase.rpc('get_followers_list', { target_user_id: currentUser.id }).then(function(res){
        var rows = (res.error ? [] : (res.data || [])).map(function(r){
          return { id:r.user_id, username:r.username, avatar_url:r.avatar_url };
        });
        var memberIds = communityMembers.map(function(m){ return m.user_id; });
        rows = rows.filter(function(r){ return memberIds.indexOf(r.id) === -1; });
        if(!rows.length){
          body.innerHTML = '<p class="profile-empty-hint">No tienes seguidores para invitar (o ya están todos en la comunidad).</p>';
          return;
        }
        body.innerHTML = '<div class="thread-list">' + rows.map(function(p){
          return '<article class="dm-card" data-uid="'+escapeHtml(p.id)+'">' +
            avatarSpanHtml(p.username, p.avatar_url, null, p.id) +
            '<div class="dm-card-main"><div class="dm-card-top"><span class="dm-card-name">@'+escapeHtml(p.username)+'</span></div></div>' +
            '<button type="button" class="terminal-btn small" data-act="invite">Invitar</button>' +
          '</article>';
        }).join('') + '</div>';
        qsa('.dm-card', body).forEach(function(card){
          var uid = card.getAttribute('data-uid');
          var btn = card.querySelector('[data-act="invite"]');
          btn.addEventListener('click', function(){
            btn.disabled = true; btn.textContent = 'Invitando...';
            supabase.rpc('invite_to_community', { p_community_id: currentCommunity.id, p_invitee_id: uid }).then(function(res2){
              if(res2.error){ toast('No se pudo invitar: ' + res2.error.message); btn.disabled = false; btn.textContent = 'Invitar'; return; }
              btn.textContent = 'Invitado ✓';
            });
          });
        });
      });
  }
  $('btnCommunityInviteClose').addEventListener('click', function(){ $('communityInviteBackdrop').classList.remove('open'); });
  $('communityInviteBackdrop').addEventListener('click', function(e){ if(e.target===this) this.classList.remove('open'); });

  function handleCommunityLeaveClick(){
    var role = myCommunityRole();
    var isSiteAdmin = currentUser && currentUser.role === 'admin';
    if(!currentCommunity) return;
    if(role === 'admin' || isSiteAdmin){
      if(!confirm('Esto elimina la comunidad para siempre, junto con su chat y miembros. ¿Continuar?')) return;
      supabase.from('communities').delete().eq('id', currentCommunity.id).then(function(res){
        if(res.error){ toast('No se pudo eliminar: ' + res.error.message); return; }
        toast('Comunidad eliminada.');
        closeCommunityDetail(true);
      });
      return;
    }
    if(!confirm('¿Salir de esta comunidad?')) return;
    var mine = communityMembers.filter(function(m){ return currentUser && m.user_id === currentUser.id; })[0];
    if(!mine) return;
    supabase.from('community_members').delete().eq('id', mine.id).then(function(res){
      if(res.error){ toast('No se pudo salir: ' + res.error.message); return; }
      toast('Saliste de la comunidad.');
      closeCommunityDetail(true);
    });
  }

  function loadCommunityMessages(){
    if(!currentCommunity) return Promise.resolve();
    return supabase.from('community_messages').select('*, profiles(username, avatar_url, name_color, role, verified)').eq('community_id', currentCommunity.id).order('created_at', {ascending:true}).limit(150).then(function(res){
      COMMUNITY_MESSAGES = res.error ? [] : (res.data || []);
      renderCommunityChat();
    });
  }

  function renderCommunityChat(){
    var chat = $('communityChat');
    if(!chat) return;
    if(!COMMUNITY_MESSAGES.length){
      chat.innerHTML = '<p class="empty-state">Todavía no hay mensajes. ¡Sé el primero en escribir!</p>';
      return;
    }
    chat.innerHTML = COMMUNITY_MESSAGES.map(function(m){
      if(m.type === 'system') return '<div class="chat-system-msg">'+escapeHtml(m.body)+'</div>';
      var realName = m.profiles ? m.profiles.username : 'usuario';
      var isCharacter = !!m.roleplay_character_name;
      var name = isCharacter ? m.roleplay_character_name : realName;
      var avatarUrl = isCharacter ? m.roleplay_character_avatar : (m.profiles ? m.profiles.avatar_url : null);
      var nameColor = isCharacter ? null : (m.profiles ? m.profiles.name_color : null);
      var acctRole = m.profiles ? m.profiles.role : null;
      var acctVerified = m.profiles ? m.profiles.verified : null;
      var bodyHtml;
      if(m.type === 'image'){
        bodyHtml = '<div class="chat-msg-image"><img src="'+m.body+'" alt="" loading="lazy"></div>';
      } else if(m.type === 'audio'){
        bodyHtml = '<audio class="chat-msg-audio" src="'+m.body+'" controls></audio>';
      } else if(m.type === 'poll'){
        bodyHtml = renderPollHtml(m);
      } else if(m.type === 'gift'){
        bodyHtml = giftCardMessageHtml(m.body);
      } else {
        bodyHtml = '<div class="chat-msg-text">'+escapeHtml(m.body)+'</div>';
      }
      return '<div class="chat-msg">' +
        avatarSpanHtml(name, avatarUrl, null, m.sender_id) +
        '<div class="chat-msg-col">' +
          '<div class="chat-msg-name" data-uid="'+escapeHtml(m.sender_id||'')+'" title="'+escapeHtml(isCharacter ? '@'+realName : '')+'"'+(nameColor?' style="color:'+escapeHtml(nameColor)+'"':'')+'>'+escapeHtml(name)+(isCharacter ? '<span class="rp-char-badge">🎭 personaje</span>' : roleBadgeHtml(acctRole, acctVerified))+'</div>' +
          chatMsgBodyOpenTag(isCharacter ? null : m.sender_id) +
            bodyHtml +
          '</div>' +
          '<div class="chat-msg-time">'+timeAgo(m.created_at)+'</div>' +
        '</div>' +
        (typeof kebabMenuHtml === 'function' ? kebabMenuHtml('message', m.id) : '') +
      '</div>';
    }).join('');
    chat.scrollTop = chat.scrollHeight;

    qsa('.poll-option-btn', chat).forEach(function(btn){
      btn.addEventListener('click', function(){ voteCommunityPoll(btn.getAttribute('data-mid'), Number(btn.getAttribute('data-idx'))); });
    });
  }

  function renderPollHtml(m){
    var poll;
    try{ poll = JSON.parse(m.body); }catch(_e){ return '<div class="chat-msg-text">Encuesta</div>'; }
    var totalVotes = poll.options.reduce(function(sum,o){ return sum + (o.votes ? o.votes.length : 0); }, 0);
    var myVoteIdx = -1;
    if(currentUser){
      poll.options.forEach(function(o,i){ if(o.votes && o.votes.indexOf(currentUser.id) !== -1) myVoteIdx = i; });
    }
    return '<div class="poll-card">' +
      '<div class="poll-question">📊 '+escapeHtml(poll.question)+'</div>' +
      poll.options.map(function(o,i){
        var count = o.votes ? o.votes.length : 0;
        var pct = totalVotes ? Math.round((count/totalVotes)*100) : 0;
        return '<button class="poll-option-btn'+(myVoteIdx===i?' voted':'')+'" data-mid="'+escapeHtml(m.id)+'" data-idx="'+i+'" type="button">' +
          '<div class="poll-option-fill" style="width:'+pct+'%"></div>' +
          '<span class="poll-option-label">'+escapeHtml(o.text)+'</span>' +
          '<span class="poll-option-pct">'+pct+'% ('+count+')</span>' +
        '</button>';
      }).join('') +
      '<div class="poll-total">'+totalVotes+' voto'+(totalVotes===1?'':'s')+'</div>' +
    '</div>';
  }

  function voteCommunityPoll(messageId, optionIdx){
    if(!currentUser) return;
    supabase.from('community_messages').select('*').eq('id', messageId).single().then(function(res){
      if(res.error) return;
      var poll;
      try{ poll = JSON.parse(res.data.body); }catch(_e){ return; }
      poll.options.forEach(function(o){
        if(!o.votes) o.votes = [];
        var pos = o.votes.indexOf(currentUser.id);
        if(pos !== -1) o.votes.splice(pos, 1);
      });
      poll.options[optionIdx].votes.push(currentUser.id);
      supabase.from('community_messages').update({ body: JSON.stringify(poll) }).eq('id', messageId).then(function(){
        loadCommunityMessages();
      });
    });
  }

  function openCommunityPollModal(){
    if(!currentUser || !currentCommunity) return;
    $('pollCreateBackdrop').classList.add('open');
    $('pollCreateForm').reset();
  }

  function submitCommunityPoll(question, options){
    var poll = { question: question, options: options.map(function(t){ return { text:t, votes:[] }; }) };
    supabase.from('community_messages').insert({
      community_id: currentCommunity.id, sender_id: currentUser.id, body: JSON.stringify(poll), type:'poll'
    }).then(function(res){
      if(res.error){ toast('No se pudo crear la encuesta: ' + res.error.message); return; }
      $('pollCreateBackdrop').classList.remove('open');
      loadCommunityMessages();
    });
  }

  function sendCommunityImage(file){
    if(!currentUser || !currentCommunity) return;
    toast('Subiendo imagen...');
    uploadFiles([file], 'community-chat/' + currentCommunity.id).then(function(results){
      var url = results[0] ? results[0].url : null;
      if(!url){ toast('No se pudo subir la imagen.'); return; }
      supabase.from('community_messages').insert({ community_id: currentCommunity.id, sender_id: currentUser.id, body: url, type:'image' }).then(function(res){
        if(res.error){ toast('No se pudo enviar: ' + res.error.message); return; }
        loadCommunityMessages();
      });
    }).catch(function(err){
      toast('No se pudo subir la imagen: ' + (err && err.message ? err.message : 'error desconocido'));
    });
  }

  var communityAudioRecorder = null;
  var communityAudioChunks = [];

  // Elige el primer formato de audio que el navegador realmente sabe
  // grabar. Sin esto, Safari/iOS puede fallar o etiquetar mal el
  // archivo (webm no siempre existe fuera de Chrome/Firefox/Android).
  function pickSupportedAudioMime(){
    var candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/ogg;codecs=opus'];
    if(typeof MediaRecorder === 'undefined' || !MediaRecorder.isTypeSupported) return '';
    for(var i=0;i<candidates.length;i++){
      if(MediaRecorder.isTypeSupported(candidates[i])) return candidates[i];
    }
    return '';
  }

  function toggleCommunityAudioRecording(){
    if(communityAudioRecorder && communityAudioRecorder.state === 'recording'){
      communityAudioRecorder.stop();
      return;
    }
    if(!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia){
      toast('Tu navegador no soporta grabar audio.');
      return;
    }
    navigator.mediaDevices.getUserMedia({ audio:true }).then(function(stream){
      communityAudioChunks = [];
      var chosenMime = pickSupportedAudioMime();
      try{
        communityAudioRecorder = chosenMime ? new MediaRecorder(stream, { mimeType: chosenMime }) : new MediaRecorder(stream);
      }catch(_e){
        stream.getTracks().forEach(function(t){ t.stop(); });
        toast('Este navegador no puede grabar audio en un formato compatible.');
        return;
      }
      communityAudioRecorder.addEventListener('dataavailable', function(e){ if(e.data.size>0) communityAudioChunks.push(e.data); });
      communityAudioRecorder.addEventListener('stop', function(){
        stream.getTracks().forEach(function(t){ t.stop(); });
        var audioBtn = $('btnCommunityAudio');
        if(audioBtn) audioBtn.classList.remove('recording');
        var mimeType = communityAudioRecorder.mimeType || chosenMime || 'audio/webm';
        var blob = new Blob(communityAudioChunks, { type: mimeType });
        if(blob.size < 500){
          toast('La grabación fue muy corta y se descartó. Mantén el audio un poco más.');
          return;
        }
        var ext = mimeType.indexOf('mp4') !== -1 ? 'm4a' : mimeType.indexOf('ogg') !== -1 ? 'ogg' : 'webm';
        var file = new File([blob], 'audio-'+Date.now()+'.'+ext, { type: mimeType });
        toast('Enviando audio...');
        uploadFiles([file], 'community-chat/' + currentCommunity.id).then(function(results){
          var url = results[0] ? results[0].url : null;
          if(!url){ toast('No se pudo subir el audio.'); return; }
          supabase.from('community_messages').insert({ community_id: currentCommunity.id, sender_id: currentUser.id, body: url, type:'audio' }).then(function(res){
            if(res.error){ toast('No se pudo enviar: ' + res.error.message); return; }
            loadCommunityMessages();
          });
        }).catch(function(err){
          toast('No se pudo subir el audio: ' + (err && err.message ? err.message : 'error desconocido'));
        });
      });
      communityAudioRecorder.start();
      var audioBtn = $('btnCommunityAudio');
      if(audioBtn) audioBtn.classList.add('recording');
      toast('Grabando... toca de nuevo para enviar.');
    }).catch(function(){
      toast('No se pudo acceder al micrófono. Revisa los permisos.');
    });
  }

  function sendCommunityMessage(e){
    e.preventDefault();
    if(!currentUser || !currentCommunity) return;
    var input = $('communityChatInput');
    var body = input.value.trim();
    if(!body) return;
    input.disabled = true;
    var msgRow = { community_id: currentCommunity.id, sender_id: currentUser.id, body: body, type:'message' };
    var myChar = (currentCommunity.active_activity === 'roleplay' && typeof myActiveRoleplayCharacter === 'function') ? myActiveRoleplayCharacter() : null;
    if(myChar){
      msgRow.roleplay_character_id = myChar.id;
      msgRow.roleplay_character_name = myChar.name;
      msgRow.roleplay_character_avatar = myChar.avatar_url || null;
    }
    supabase.from('community_messages').insert(msgRow).then(function(res){
      input.disabled = false;
      if(res.error){ toast('No se pudo enviar: ' + res.error.message); return; }
      input.value = '';
      input.focus();
      loadCommunityMessages();
    });
  }

  /* =========================================================
     CUY: refuerzo de popularidad por comunidad.
  ========================================================= */

  // Consulta cuántos toques ya dio hoy el usuario actual en esta
  // comunidad, para pintar el estado inicial del botón al abrir el chat.
  function loadCommunityCuyState(){
    communityCuyTapsToday = 0;
    if(communityCuyCooldownTimer){ clearInterval(communityCuyCooldownTimer); communityCuyCooldownTimer = null; }
    if(!currentUser || !currentCommunity){ updateCuyBadge(); return; }
    var todayStr = new Date().toISOString().slice(0,10);
    supabase.from('community_cuy_taps').select('taps')
      .eq('community_id', currentCommunity.id)
      .eq('user_id', currentUser.id)
      .eq('tap_date', todayStr)
      .maybeSingle()
      .then(function(res){
        communityCuyTapsToday = (res.data && res.data.taps) || 0;
        updateCuyBadge();
      });
  }

  function updateCuyBadge(remainingSeconds){
    var badge = $('cuyBtnBadge');
    var btn = $('btnCommunityCuy');
    if(!badge || !btn) return;
    if(remainingSeconds){
      badge.hidden = false;
      badge.className = 'cuy-btn-badge cooldown';
      badge.textContent = remainingSeconds + 's';
      btn.disabled = true;
    } else if(communityCuyTapsToday >= CUY_DAILY_LIMIT){
      badge.hidden = false;
      badge.className = 'cuy-btn-badge cooldown';
      badge.textContent = '✓';
      btn.disabled = true;
    } else {
      btn.disabled = false;
      var left = CUY_DAILY_LIMIT - communityCuyTapsToday;
      if(left <= CUY_DAILY_LIMIT - 5){
        // ya entró en la zona lenta (toques 6..10): mostramos cuántos le quedan
        badge.hidden = false;
        badge.className = 'cuy-btn-badge';
        badge.textContent = left;
      } else {
        badge.hidden = true;
      }
    }
  }

  function tapCommunityCuy(){
    if(!currentUser){ toast('Inicia sesión para dar un cuy.'); return; }
    if(!currentCommunity) return;
    if(communityCuyTapsToday >= CUY_DAILY_LIMIT){
      toast('Ya diste tus 10 cuys de hoy en esta comunidad. Vuelve mañana 🌙');
      return;
    }
    var btn = $('btnCommunityCuy');
    spawnCuyParticles(btn);
    if(btn){ btn.classList.remove('cuy-pulse'); void btn.offsetWidth; btn.classList.add('cuy-pulse'); }

    var tapIndexBeforeThis = communityCuyTapsToday; // 0-based: cuántos llevaba antes de este toque
    communityCuyTapsToday += 1;

    supabase.rpc('tap_community_cuy', { p_community_id: currentCommunity.id }).then(function(res){
      if(res.error){
        communityCuyTapsToday -= 1;
        toast('No se pudo dar el cuy: ' + res.error.message);
        updateCuyBadge();
        return;
      }
      var row = Array.isArray(res.data) ? res.data[0] : res.data;
      if(row){
        communityCuyTapsToday = row.out_taps;
        if(typeof row.out_cuy_count === 'number' || typeof row.out_cuy_count === 'string'){
          currentCommunity.cuy_count = Number(row.out_cuy_count);
        }
      }
      // toques 1-5: sin espera. toques 6-10: cooldown que baja de 5s a 1s.
      if(tapIndexBeforeThis >= 5 && tapIndexBeforeThis < CUY_DAILY_LIMIT){
        startCuyCooldown(CUY_COOLDOWNS[tapIndexBeforeThis - 5] || 1);
      } else {
        updateCuyBadge();
      }
    });
  }

  function startCuyCooldown(seconds){
    var remaining = seconds;
    updateCuyBadge(remaining);
    if(communityCuyCooldownTimer) clearInterval(communityCuyCooldownTimer);
    communityCuyCooldownTimer = setInterval(function(){
      remaining -= 1;
      if(remaining <= 0){
        clearInterval(communityCuyCooldownTimer);
        communityCuyCooldownTimer = null;
        updateCuyBadge();
        return;
      }
      updateCuyBadge(remaining);
    }, 1000);
  }

  // Ráfaga de plumas/destellos que sale del botón del cuy al tocarlo.
  function spawnCuyParticles(btn){
    if(!btn) return;
    var rect = btn.getBoundingClientRect();
    var originX = rect.left + rect.width/2;
    var originY = rect.top + rect.height/2;
    var glyphs = ['🪶','✨','💜','🖤'];
    var count = 8;
    for(var i=0;i<count;i++){
      var span = document.createElement('span');
      span.className = 'cuy-particle';
      span.textContent = glyphs[Math.floor(Math.random()*glyphs.length)];
      var angle = (Math.PI * 2) * (i/count) + (Math.random()*0.6 - 0.3);
      var distance = 46 + Math.random()*46;
      var tx = Math.cos(angle) * distance;
      var ty = Math.sin(angle) * distance - 18; // sesgo hacia arriba
      span.style.setProperty('--cuy-tx', tx.toFixed(0)+'px');
      span.style.setProperty('--cuy-ty', ty.toFixed(0)+'px');
      span.style.setProperty('--cuy-rot', (Math.random()*140-70).toFixed(0)+'deg');
      span.style.left = originX + 'px';
      span.style.top = originY + 'px';
      document.body.appendChild(span);
      (function(el){ setTimeout(function(){ if(el.parentNode) el.parentNode.removeChild(el); }, 1000); })(span);
    }
  }

