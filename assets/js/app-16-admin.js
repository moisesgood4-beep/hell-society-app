'use strict';

  /* =========================================================
     PANEL ADMIN — solo para cuentas con role = 'admin'.
     Sirve para banear cuentas y, con fines de moderación, ver
     (nunca editar) los círculos, chats y publicaciones de
     cualquier usuario. Nunca muestra correo ni contraseña.
  ========================================================= */

  function openAdminPanel(){
    if(!currentUser || currentUser.role !== 'admin') return;
    $('adminSearchInput').value = '';
    $('adminDetailView').hidden = true;
    $('adminSearchView').hidden = false;
    $('adminBackdrop').classList.add('open');
    loadAllAdminUsers();
  }
  var btnOpenAdminPanelEl = $('btnOpenAdminPanel');
  if(btnOpenAdminPanelEl) btnOpenAdminPanelEl.addEventListener('click', openAdminPanel);
  $('adminClose').addEventListener('click', function(){ $('adminBackdrop').classList.remove('open'); });
  $('adminBackdrop').addEventListener('click', function(e){ if(e.target===this) this.classList.remove('open'); });
  $('adminBackBtn').addEventListener('click', function(){
    $('adminDetailView').hidden = true;
    $('adminSearchView').hidden = false;
  });

  var adminGlobalGrantBtnEl = $('adminGlobalGrantBtn');
  if(adminGlobalGrantBtnEl) adminGlobalGrantBtnEl.addEventListener('click', function(){
    var stars = parseInt($('adminGlobalGrantStars').value, 10) || 0;
    var coin = parseInt($('adminGlobalGrantCoin').value, 10) || 0;
    if(stars <= 0 && coin <= 0){ toast('Pon un monto en Estrellas o Coin.'); return; }
    if(!confirm('¿Enviar '+(stars>0?stars+' Estrellas ':'')+(coin>0?coin+' Coin':'')+' a TODOS los usuarios? Esto no se puede deshacer.')) return;
    adminGlobalGrantBtnEl.disabled = true;
    supabase.rpc('admin_grant_currency_all', { p_stars: stars, p_coin: coin }).then(function(res){
      adminGlobalGrantBtnEl.disabled = false;
      if(res.error){ toast('No se pudo enviar: ' + res.error.message); return; }
      toast('Enviado a '+(res.data||0)+' cuentas.');
      $('adminGlobalGrantStars').value = '';
      $('adminGlobalGrantCoin').value = '';
    });
  });

  // Fila de usuario reutilizada tanto en "todos los usuarios" como en
  // la búsqueda: foto, nombre/insignias, y 3 botones de acción rápida
  // (verificar, banear, dar monedas) sin tener que entrar al detalle.
  // Tocar la fila (fuera de los botones) sigue abriendo el detalle
  // completo, que trae además círculo, chats y publicaciones.
  function adminUserRowHtml(u){
    return '<div class="social-list-row admin-result-row" data-uid="'+escapeHtml(u.id)+'">' +
        avatarSpanHtml(u.username, u.avatar_url, 'avatar-md', u.id) +
        '<div class="social-list-row-info">' +
          '<div class="social-list-row-name">'+escapeHtml(u.username)+roleBadgeHtml(u.role, u.verified)+
            (u.banned ? ' <span class="admin-banned-tag">Baneado</span>' : '') +
          '</div>' +
          '<div class="admin-row-actions">' +
            '<button type="button" class="terminal-btn small admin-row-act" data-act="verify">'+(u.verified ? 'Quitar verificado' : 'Verificar')+'</button>' +
            '<button type="button" class="terminal-btn small btn-danger admin-row-act" data-act="ban">'+(u.banned ? 'Quitar baneo' : 'Banear')+'</button>' +
            '<button type="button" class="terminal-btn small admin-row-act" data-act="coins">Dar monedas</button>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  // Aplica la acción rápida de una fila sin abrir el detalle. Vuelve a
  // pintar solo esa fila al terminar (en vez de recargar la lista
  // completa) para no perder el scroll ni la búsqueda escrita.
  function wireAdminRow(row, u, wrap){
    row.addEventListener('click', function(e){
      if(e.target.closest('.admin-row-act')) return;
      openAdminDetail(u.id);
    });
    var verifyBtn = row.querySelector('[data-act="verify"]');
    verifyBtn.addEventListener('click', function(e){
      e.stopPropagation();
      verifyBtn.disabled = true;
      supabase.from('profiles').update({ verified: !u.verified }).eq('id', u.id).then(function(res){
        verifyBtn.disabled = false;
        if(res.error){ toast('No se pudo actualizar (revisa que tu cuenta sea admin en la base de datos).'); return; }
        u.verified = !u.verified;
        toast(u.verified ? 'Cuenta verificada.' : 'Verificado retirado.');
        var fresh = adminUserRowFrom(u);
        row.outerHTML = fresh;
        wireAdminRow(wrap.querySelector('.admin-result-row[data-uid="'+CSSEscape(u.id)+'"]'), u, wrap);
      });
    });
    var banBtn = row.querySelector('[data-act="ban"]');
    banBtn.addEventListener('click', function(e){
      e.stopPropagation();
      var confirmMsg = u.banned ? '¿Quitar el baneo a @'+u.username+'?' : '¿Banear a @'+u.username+'? No podrá volver a iniciar sesión.';
      if(!confirm(confirmMsg)) return;
      banBtn.disabled = true;
      supabase.from('profiles').update({ banned: !u.banned }).eq('id', u.id).then(function(res){
        banBtn.disabled = false;
        if(res.error){ toast('No se pudo actualizar (revisa que tu cuenta sea admin en la base de datos).'); return; }
        u.banned = !u.banned;
        toast(u.banned ? 'Cuenta baneada.' : 'Baneo retirado.');
        var fresh = adminUserRowFrom(u);
        row.outerHTML = fresh;
        wireAdminRow(wrap.querySelector('.admin-result-row[data-uid="'+CSSEscape(u.id)+'"]'), u, wrap);
      });
    });
    var coinsBtn = row.querySelector('[data-act="coins"]');
    coinsBtn.addEventListener('click', function(e){
      e.stopPropagation();
      var stars = parseInt(prompt('¿Cuántas Estrellas darle a @'+u.username+'? (0 si no aplica)', '0') || '0', 10) || 0;
      var coin = parseInt(prompt('¿Cuántos Coin darle a @'+u.username+'? (0 si no aplica)', '0') || '0', 10) || 0;
      if(stars <= 0 && coin <= 0){ return; }
      coinsBtn.disabled = true;
      supabase.rpc('admin_grant_currency', { p_recipient: u.id, p_stars: stars, p_coin: coin }).then(function(res){
        coinsBtn.disabled = false;
        if(res.error){ toast('No se pudo enviar (revisa que tu cuenta sea admin en la base de datos).'); return; }
        toast('Enviado a @'+u.username+': '+(stars>0 ? stars+' Estrellas ' : '')+(coin>0 ? coin+' Coin' : ''));
      });
    });
  }
  function adminUserRowFrom(u){ return adminUserRowHtml(u); }
  function CSSEscape(s){ return (window.CSS && CSS.escape) ? CSS.escape(s) : s; }

  function renderAdminUserList(rows){
    var wrap = $('adminSearchResults');
    if(!rows.length){ wrap.innerHTML = '<p class="profile-empty-hint">No se encontraron cuentas.</p>'; return; }
    wrap.innerHTML = rows.map(adminUserRowHtml).join('');
    qsa('.admin-result-row', wrap).forEach(function(row){
      var uid = row.getAttribute('data-uid');
      var u = rows.filter(function(r){ return r.id === uid; })[0];
      if(u) wireAdminRow(row, u, wrap);
    });
  }

  // Lista completa de cuentas (más recientes primero) al abrir el
  // panel, en vez de exigir escribir un @ para ver a alguien. Con
  // muchos usuarios esto trae hasta 300; para buscar a alguien puntual
  // sigue estando el buscador de abajo.
  function loadAllAdminUsers(){
    var wrap = $('adminSearchResults');
    wrap.innerHTML = '<p class="profile-empty-hint">Cargando usuarios...</p>';
    supabase.from('profiles').select('id,username,avatar_url,role,verified,banned')
      .order('joined_at', { ascending:false }).limit(300).then(function(res){
        renderAdminUserList(res.error ? [] : (res.data || []));
      });
  }

  function adminSearch(){
    var q = $('adminSearchInput').value.trim();
    if(!q){ loadAllAdminUsers(); return; }
    var wrap = $('adminSearchResults');
    wrap.innerHTML = '<p class="profile-empty-hint">Buscando...</p>';
    supabase.from('profiles').select('id,username,avatar_url,role,verified,banned').ilike('username', '%'+q+'%').limit(50).then(function(res){
      renderAdminUserList(res.error ? [] : (res.data || []));
    });
  }
  $('adminSearchBtn').addEventListener('click', adminSearch);
  $('adminSearchInput').addEventListener('keydown', function(e){ if(e.key === 'Enter') adminSearch(); });
  // Filtra en vivo mientras se escribe (con una pequeña pausa para no
  // lanzar una consulta por cada letra), y si se borra todo vuelve a
  // mostrar la lista completa.
  var adminSearchDebounce = null;
  $('adminSearchInput').addEventListener('input', function(){
    if(adminSearchDebounce) clearTimeout(adminSearchDebounce);
    adminSearchDebounce = setTimeout(adminSearch, 300);
  });

  function openAdminDetail(uid){
    $('adminSearchView').hidden = true;
    $('adminDetailView').hidden = false;
    $('adminChatMessages').hidden = true;
    $('adminChatMessages').innerHTML = '';
    $('adminUserHead').innerHTML = '<p class="profile-empty-hint">Cargando...</p>';
    $('adminCircleInfo').innerHTML = '<p class="profile-empty-hint">Cargando...</p>';
    $('adminChatsList').innerHTML = '<p class="profile-empty-hint">Cargando...</p>';
    $('adminThreadsList').innerHTML = '<p class="profile-empty-hint">Cargando...</p>';

    supabase.from('profiles').select('id,username,avatar_url,role,verified,banned').eq('id', uid).single().then(function(res){
      if(res.error || !res.data){ $('adminUserHead').innerHTML = '<p class="profile-empty-hint">No se pudo cargar la cuenta.</p>'; return; }
      var u = res.data;
      $('adminUserHead').innerHTML =
        avatarSpanHtml(u.username, u.avatar_url, 'avatar-md', u.id) +
        '<div class="social-list-row-info"><div class="social-list-row-name">'+escapeHtml(u.username)+roleBadgeHtml(u.role, u.verified)+'</div></div>';

      var banBtn = $('adminBanBtn');
      var isBanned = u.banned === true;
      banBtn.textContent = isBanned ? 'Quitar baneo' : 'Banear';
      banBtn.onclick = function(){
        var confirmMsg = isBanned
          ? '¿Quitar el baneo a @'+u.username+'?'
          : '¿Banear a @'+u.username+'? No podrá volver a iniciar sesión.';
        if(!confirm(confirmMsg)) return;
        banBtn.disabled = true;
        supabase.from('profiles').update({ banned: !isBanned }).eq('id', uid).then(function(res2){
          banBtn.disabled = false;
          if(res2.error){ toast('No se pudo actualizar (revisa que tu cuenta sea admin en la base de datos).'); return; }
          toast(isBanned ? 'Baneo retirado.' : 'Cuenta baneada.');
          openAdminDetail(uid);
        });
      };

      // "Hacer admin": SOLO el admin principal (isOwner) lo ve. Un admin
      // normal puede banear y verificar, pero no puede crear más admins
      // — eso evita que un admin cualquiera se reparta el permiso más
      // alto entre sí mismos o a terceros sin que tú lo autorices.
      // Esto es independiente del verificado: hacer/quitar admin nunca
      // toca la columna `verified`, y verificar/desverificar nunca toca
      // el `role`.
      var ownerAdminBtn = $('adminOwnerAdminBtn');
      if(!currentUser.isOwner || u.id === currentUser.id){
        ownerAdminBtn.hidden = true;
      } else {
        var isAdminAlready = u.role === 'admin';
        ownerAdminBtn.hidden = false;
        ownerAdminBtn.textContent = isAdminAlready ? 'Quitar admin' : 'Hacer admin';
        ownerAdminBtn.onclick = function(){
          var confirmMsg = isAdminAlready
            ? '¿Quitarle el rol de admin a @'+u.username+'?'
            : '¿Hacer admin a @'+u.username+'? Podrá banear, verificar y moderar contenido de cualquier cuenta.';
          if(!confirm(confirmMsg)) return;
          var newRole = isAdminAlready ? 'user' : 'admin';
          ownerAdminBtn.disabled = true;
          supabase.from('profiles').update({ role: newRole }).eq('id', uid).then(function(res2){
            ownerAdminBtn.disabled = false;
            if(res2.error){ toast('No se pudo actualizar (revisa que tu cuenta tenga is_owner = true en la base de datos).'); return; }
            toast(isAdminAlready ? 'Ya no es admin.' : 'Ahora es admin.');
            openAdminDetail(uid);
          });
        };
      }

      // Insignia de "verificado": totalmente independiente de admin.
      // Cualquier cuenta —incluyendo cuentas admin— se puede marcar o
      // desmarcar como verificada desde aquí, sin que eso le dé ni le
      // quite el panel de admin a nadie.
      var verifyBtn = $('adminVerifyBtn');
      var isVerified = u.verified === true;
      verifyBtn.hidden = false;
      verifyBtn.textContent = isVerified ? 'Quitar verificado' : 'Verificar cuenta';
      verifyBtn.onclick = function(){
        verifyBtn.disabled = true;
        supabase.from('profiles').update({ verified: !isVerified }).eq('id', uid).then(function(res2){
          verifyBtn.disabled = false;
          if(res2.error){ toast('No se pudo actualizar (revisa que tu cuenta sea admin en la base de datos).'); return; }
          toast(isVerified ? 'Verificado retirado.' : 'Cuenta verificada.');
          openAdminDetail(uid);
        });
      };

      var grantBtn = $('adminGrantBtn');
      grantBtn.onclick = function(){
        var stars = parseInt($('adminGrantStars').value, 10) || 0;
        var coin = parseInt($('adminGrantCoin').value, 10) || 0;
        if(stars <= 0 && coin <= 0){ toast('Pon un monto en Estrellas o Coin.'); return; }
        grantBtn.disabled = true;
        supabase.rpc('admin_grant_currency', { p_recipient: uid, p_stars: stars, p_coin: coin }).then(function(res2){
          grantBtn.disabled = false;
          if(res2.error){ toast('No se pudo enviar (revisa que tu cuenta sea admin en la base de datos).'); return; }
          toast('Enviado a @'+u.username+': '+(stars>0 ? stars+' Estrellas ' : '')+(coin>0 ? coin+' Coin' : ''));
          $('adminGrantStars').value = '';
          $('adminGrantCoin').value = '';
        });
      };

      supabase.from('circle_members').select('circles(name,slug)').eq('user_id', uid).then(function(cRes){
        var rows = (cRes.error ? [] : (cRes.data || [])).filter(function(r){ return r.circles; });
        $('adminCircleInfo').innerHTML = rows.length
          ? rows.map(function(r){ return '<p>'+escapeHtml(r.circles.name)+' — @'+escapeHtml(r.circles.slug)+'</p>'; }).join('')
          : '<p class="profile-empty-hint">No pertenece a ningún círculo.</p>';
      });
    });

    // Chats: todas las conversaciones donde participa este usuario (solo lectura).
    supabase.from('dm_conversations').select('*').or('user_a.eq.'+uid+',user_b.eq.'+uid).then(function(res){
      var rows = res.error ? [] : (res.data || []);
      if(!rows.length){ $('adminChatsList').innerHTML = '<p class="profile-empty-hint">No tiene chats.</p>'; return; }
      var otherIds = rows.map(function(c){ return c.user_a === uid ? c.user_b : c.user_a; });
      supabase.from('profiles').select('id,username').in('id', otherIds).then(function(pRes){
        var names = {};
        (pRes.data || []).forEach(function(p){ names[p.id] = p.username; });
        $('adminChatsList').innerHTML = rows.map(function(c){
          var otherId = c.user_a === uid ? c.user_b : c.user_a;
          return '<div class="social-list-row admin-chat-row" data-conv-id="'+escapeHtml(c.id)+'">' +
            '<div class="social-list-row-info"><div class="social-list-row-name">Con @'+escapeHtml(names[otherId] || 'usuario')+'</div></div>' +
          '</div>';
        }).join('');
        qsa('.admin-chat-row', $('adminChatsList')).forEach(function(row){
          row.addEventListener('click', function(){ openAdminChat(row.getAttribute('data-conv-id')); });
        });
      });
    });

    // Publicaciones del usuario, con opción de eliminarlas (moderación de contenido).
    supabase.from('threads').select('id,title,slug,created_at').eq('author_id', uid).order('created_at', {ascending:false}).limit(30).then(function(res){
      var rows = res.error ? [] : (res.data || []);
      if(!rows.length){ $('adminThreadsList').innerHTML = '<p class="profile-empty-hint">No tiene publicaciones.</p>'; return; }
      $('adminThreadsList').innerHTML = rows.map(function(t){
        return '<div class="admin-thread-row" data-id="'+escapeHtml(t.id)+'">' +
          '<span class="admin-thread-title">'+escapeHtml(t.title)+'</span>' +
          '<button class="terminal-btn btn-danger admin-thread-del" type="button">Eliminar</button>' +
        '</div>';
      }).join('');
      qsa('.admin-thread-del', $('adminThreadsList')).forEach(function(btn, i){
        btn.addEventListener('click', function(){
          if(!confirm('¿Eliminar esta publicación? No se puede deshacer.')) return;
          supabase.from('threads').delete().eq('id', rows[i].id).then(function(res2){
            if(res2.error){ toast('No se pudo eliminar.'); return; }
            toast('Publicación eliminada.');
            openAdminDetail(uid);
          });
        });
      });
    });
  }

  function openAdminChat(convId){
    var wrap = $('adminChatMessages');
    wrap.hidden = false;
    wrap.innerHTML = '<p class="profile-empty-hint">Cargando...</p>';
    supabase.from('dm_messages').select('*').eq('conversation_id', convId).order('created_at').limit(200).then(function(res){
      var rows = res.error ? [] : (res.data || []);
      if(!rows.length){ wrap.innerHTML = '<p class="profile-empty-hint">Sin mensajes.</p>'; return; }
      wrap.innerHTML = rows.map(function(m){
        return '<div class="admin-chat-msg"><span class="admin-chat-msg-time">'+timeAgo(m.created_at)+'</span> '+escapeHtml(m.body || '')+'</div>';
      }).join('');
    });
  }
