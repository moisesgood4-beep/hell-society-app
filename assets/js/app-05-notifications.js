'use strict';

  /* =========================================================
     NOTIFICACIONES: respuestas a tus hilos, reacciones y nuevos
     seguidores. Se generan server-side (triggers en Supabase); aquí
     solo las leemos, las mostramos en su propio apartado (ya no en
     un dropdown chiquito) y las marcamos como leídas.

     El apartado tiene 4 pestañas:
       - General: todo junto, más reciente primero.
       - Reacciones: likes/reacciones a tus publicaciones o mensajes.
       - Comentarios: respuestas/comentarios en tus publicaciones.
       - Seguidores: gente nueva que te empezó a seguir.

     Si el backend todavía no genera notificaciones de tipo "like" o
     "reaction", la pestaña Reacciones simplemente se ve vacía hasta
     que se agregue ese trigger — el filtro ya está listo para
     cuando exista.
  ========================================================= */
  var NOTIFICATIONS = [];
  var notifActiveTab = 'general';
  var notifPollTimer = null;

  var NOTIF_TABS = [
    { id:'general',     label:'General' },
    { id:'reacciones',  label:'Reacciones' },
    { id:'comentarios', label:'Comentarios' },
    { id:'seguidores',  label:'Seguidores' }
  ];
  var NOTIF_TYPE_GROUPS = {
    reacciones:  ['like', 'reaction', 'thread_like', 'post_like', 'message_like'],
    comentarios: ['reply', 'comment'],
    seguidores:  ['follow']
  };
  function notifMatchesTab(n, tabId){
    if(tabId === 'general') return true;
    var types = NOTIF_TYPE_GROUPS[tabId] || [];
    return types.indexOf(n.type) !== -1;
  }

  function loadNotifications(){
    if(!currentUser) return Promise.resolve();
    return supabase
      .from('notifications')
      .select('id, type, read, created_at, thread_id, actor:profiles!notifications_actor_id_fkey(id, username, avatar_url, name_color, role, verified), threads(title, slug)')
      .eq('recipient_id', currentUser.id)
      .order('created_at', {ascending:false})
      .limit(60)
      .then(function(res){
        if(res.error) return;
        NOTIFICATIONS = res.data || [];
        renderNotifBadge();
        renderNotifTabs();
        renderNotifPanel();
      });
  }

  function renderNotifBadge(){
    var unread = NOTIFICATIONS.filter(function(n){ return !n.read; }).length;
    $('notifBadge').hidden = unread === 0;
  }

  function renderNotifTabs(){
    var wrap = $('notifTabs');
    if(!wrap) return;
    wrap.innerHTML = NOTIF_TABS.map(function(t){
      var count = NOTIFICATIONS.filter(function(n){ return !n.read && notifMatchesTab(n, t.id); }).length;
      return '<button type="button" class="tab'+(notifActiveTab===t.id?' active':'')+'" data-notiftab="'+t.id+'">'+t.label+(count?' <span class="notif-tab-count">'+count+'</span>':'')+'</button>';
    }).join('');
    qsa('.tab', wrap).forEach(function(btn){
      btn.addEventListener('click', function(){
        notifActiveTab = btn.getAttribute('data-notiftab');
        renderNotifTabs();
        renderNotifPanel();
      });
    });
  }

  function notifText(n){
    var actorName = n.actor ? escapeHtml(n.actor.username) : 'alguien';
    var actorBadge = n.actor ? roleBadgeHtml(n.actor.role, n.actor.verified) : '';
    var threadTitle = escapeHtml(n.threads ? n.threads.title : 'una publicación');
    if(n.type === 'follow'){
      return '<b>@'+actorName+'</b>'+actorBadge+' empezó a seguirte';
    }
    if(NOTIF_TYPE_GROUPS.reacciones.indexOf(n.type) !== -1){
      return '<b>@'+actorName+'</b>'+actorBadge+' reaccionó a <b>"'+threadTitle+'"</b>';
    }
    return '<b>@'+actorName+'</b>'+actorBadge+' comentó tu publicación <b>"'+threadTitle+'"</b>';
  }

  function renderNotifPanel(){
    var list = $('notifList');
    if(!list) return;
    var filtered = NOTIFICATIONS.filter(function(n){ return notifMatchesTab(n, notifActiveTab); });
    if(!filtered.length){
      list.innerHTML = '';
      $('notifEmpty').hidden = false;
      return;
    }
    $('notifEmpty').hidden = true;
    list.innerHTML = filtered.map(function(n){
      var idx = NOTIFICATIONS.indexOf(n);
      return '<div class="notif-item'+(n.read ? '' : ' unread')+'" data-idx="'+idx+'">' +
          avatarSpanHtml(n.actor ? n.actor.username : '?', n.actor ? n.actor.avatar_url : null, null, n.actor ? n.actor.id : null) +
          '<div class="notif-item-body">' +
            '<div class="notif-item-text">'+notifText(n)+'</div>' +
            '<div class="notif-item-time">'+timeAgo(n.created_at)+'</div>' +
          '</div>' +
        '</div>';
    }).join('');
    qsa('.notif-item', list).forEach(function(el){
      el.addEventListener('click', function(){
        var n = NOTIFICATIONS[parseInt(el.getAttribute('data-idx'), 10)];
        openNotifItem(n);
      });
    });
  }

  function openNotifItem(n){
    if(!n) return;
    if(!n.read){
      n.read = true;
      renderNotifBadge();
      renderNotifTabs();
      supabase.from('notifications').update({read:true}).eq('id', n.id).then(function(){});
    }
    if(n.type === 'follow' && n.actor){
      openProfile(n.actor.id);
    } else if(n.threads && n.threads.slug){
      resolveThreadBySlug(n.threads.slug);
    } else if(n.thread_id){
      openThread(n.thread_id);
    }
  }

  // El wiring real de btnStore (abrir la tienda) vive en app-19-shop.js.

  // La campana ya NO abre un dropdown chiquito: te lleva a su propio
  // apartado completo, con las 4 pestañas de arriba.
  function openNotificationsPanel(){
    minimizeActiveContexts();
    activatePanel('panel-notifications');
    loadNotifications();
    if(!state.suppressPush){ history.pushState({view:'notifications'}, '', '/notificaciones'); }
    state.suppressPush = false;
  }
  $('btnNotif').addEventListener('click', function(e){
    e.stopPropagation();
    openNotificationsPanel();
  });

  $('btnNotifBack').addEventListener('click', function(){
    activatePanel('panel-list');
    history.pushState({view:'list'}, '', '/');
  });

  $('btnMarkAllRead').addEventListener('click', function(){
    if(!currentUser) return;
    var unread = NOTIFICATIONS.filter(function(n){ return !n.read; });
    if(!unread.length) return;
    NOTIFICATIONS.forEach(function(n){ n.read = true; });
    renderNotifBadge();
    renderNotifTabs();
    renderNotifPanel();
    supabase.from('notifications').update({read:true}).eq('recipient_id', currentUser.id).eq('read', false).then(function(){});
  });

