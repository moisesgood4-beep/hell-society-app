'use strict';

  /* =========================================================
     AUTH: LOGIN
  ========================================================= */
  // Trae el perfil público (tabla profiles) del usuario autenticado.
  // Reintenta una vez por si el trigger que crea el perfil aún no ha
  // terminado de insertarlo en el instante justo tras el signUp.
  // Si tras varios reintentos el perfil sigue sin existir (por ejemplo,
  // por alguna falla puntual del trigger en el registro vía OAuth), lo
  // creamos nosotros mismos desde el cliente, usando lo que Google/GitHub
  // hayan mandado en el metadata del usuario. Solo puede crear SU PROPIO
  // perfil (política RLS profiles_insert_own / profile_private_insert_own).
  function selfHealProfile(userId){
    return supabase.auth.getUser().then(function(res){
      var u = res.data && res.data.user;
      if(!u || u.id !== userId) return null;
      var meta = u.user_metadata || {};
      var base = meta.username || meta.user_name || meta.preferred_username ||
        meta.full_name || meta.name || (u.email ? u.email.split('@')[0] : null) ||
        ('usuario_' + userId.slice(0,8));
      var username = String(base).toLowerCase().replace(/[^a-z0-9_]/g,'').slice(0,24) || ('usuario_' + userId.slice(0,8));
      return supabase.from('profiles').insert({ id: userId, username: username, avatar_url: meta.avatar_url || meta.picture || null })
        .then(function(insRes){
          if(insRes.error){
            // probablemente el username ya existe; reintenta con sufijo único
            username = username + '_' + userId.slice(0,4);
            return supabase.from('profiles').insert({ id: userId, username: username, avatar_url: meta.avatar_url || meta.picture || null });
          }
          return insRes;
        })
        .then(function(insRes2){
          // Si el SEGUNDO intento también falló (RLS, columna requerida
          // que falta, etc.), no tiene caso seguir a profile_private:
          // fallaría igual por la llave foránea a profiles.id, y antes
          // ese error se perdía junto con el real. Lo dejamos visible.
          if(insRes2 && insRes2.error) throw insRes2.error;
          return fetchIpAndLocation().then(function(net){
            return supabase.from('profile_private').insert({ id: userId, ip: net.ip, device: detectDevice(), location: net.location }).then(function(privRes){
              // profile_private es solo IP/dispositivo/ubicación: si esto
              // falla, el perfil público YA existe y la persona puede
              // entrar igual, así que esto NO debe tumbar todo el login.
              if(privRes && privRes.error) console.error('[selfHealProfile] profiles OK pero profile_private falló:', privRes.error);
            });
          });
        })
        .catch(function(err){
          // Antes esto se tragaba el error entero y fetchProfile()
          // simplemente devolvía null sin ninguna pista de por qué. Con
          // Google/OAuth el motivo casi siempre es que el trigger
          // on_auth_user_created espera un "username" que Google nunca
          // manda, o una política RLS bloqueando el insert manual de
          // acá. Dejarlo en consola es lo mínimo para poder diagnosticarlo.
          console.error('[selfHealProfile] no se pudo autocrear el perfil:', err);
          throw err;
        });
    });
  }

  function fetchProfile(userId, attempt){
    return supabase.from('profiles').select('*, profile_private(ip, device, location)').eq('id', userId).single().then(function(res){
      if(res.error || !res.data){
        if((attempt||0) < 3){
          return new Promise(function(resolve){ setTimeout(resolve, 400); })
            .then(function(){ return fetchProfile(userId, (attempt||0)+1); });
        }
        if((attempt||0) === 3){
          // último recurso: intenta auto-crear el perfil y reintenta UNA sola vez más
          return selfHealProfile(userId).catch(function(err){
            // No relanzamos: igual queremos hacer el último fetchProfile
            // por si el insert de "profiles" sí alcanzó a pasar (solo
            // falló profile_private, que no es bloqueante). Guardamos el
            // motivo para que quien llamó a fetchProfile pueda avisarle
            // a la persona qué pasó en vez de quedarse callado.
            fetchProfile.lastSelfHealError = err;
            return null;
          }).then(function(){ return fetchProfile(userId, 99); });
        }
        return null; // ya se intentó todo, nos rendimos sin loops infinitos
      }
      var priv = res.data.profile_private || {};
      return {
        id: res.data.id,
        username: res.data.username,
        avatarUrl: res.data.avatar_url,
        bannerUrl: res.data.banner_url,
        zcardAvatarUrl: res.data.zcard_avatar_url,
        bio: res.data.bio,
        profileLocation: res.data.location_public,
        chatBackgroundUrl: res.data.chat_background_url,
        circleId: res.data.circle_id,
        notifyCircleIds: res.data.notify_circle_ids || [],
        handleSet: res.data.handle_set === true,
        ip: priv.ip,
        device: priv.device,
        location: priv.location,
        joinedAt: res.data.joined_at,
        threadsCount: res.data.threads_count,
        repliesCount: res.data.replies_count,
        followersCount: res.data.followers_count,
        followingCount: res.data.following_count,
        role: res.data.role || 'user',
        verified: res.data.verified === true,
        banned: res.data.banned === true,
        nameColor: res.data.name_color || null,
        name: res.data.name || null,
        // El "admin principal" es el único que puede ascender a otras
        // cuentas a admin desde el panel — un admin normal no puede
        // crear más admins, solo verificar cuentas y moderar.
        isOwner: res.data.is_owner === true
      };
    });
  }

  // Antes de dejar entrar al foro, nos aseguramos de que la cuenta ya
  // tenga su @ (arroba) confirmado. A las cuentas existentes que aún no
  // lo tengan (handle_set = false / columna todavía no migrada) se les
  // pide en cuanto inician sesión; a las cuentas nuevas ya se les pidió
  // durante el registro, así que no vuelven a verlo.
  function enterForum(){
    if(currentUser && currentUser.banned === true){
      showView('banned');
      return;
    }
    if(currentUser && currentUser.handleSet !== true){
      showHandleGate();
      return;
    }
    enterForumInner();
  }

  var btnBannedLogoutEl = $('btnBannedLogout');
  if(btnBannedLogoutEl) btnBannedLogoutEl.addEventListener('click', function(){
    supabase.auth.signOut().then(function(){
      currentUser = null;
      showView('landing');
    });
  });

  function showHandleGate(){
    if($('handleGateBackdrop')) return; // ya está abierta
    var modal = document.createElement('div');
    modal.className = 'modal-backdrop handle-gate-backdrop open';
    modal.id = 'handleGateBackdrop';
    modal.innerHTML =
      '<div class="modal handle-gate-modal">' +
        '<div class="modal-head"><h3>Elige tu @</h3></div>' +
        '<p class="privacy-note">Es el identificador único de tu cuenta: define la URL de tu perfil y aparece debajo de tu nombre en todo el sitio. De 3 a 16 caracteres: letras, números y guion bajo. No se puede repetir con otra cuenta.</p>' +
        '<label class="field">' +
          '<span>@</span>' +
          '<input type="text" id="handleGateInput" maxlength="16" placeholder="tu_arroba" autocomplete="off">' +
        '</label>' +
        '<p class="field-error" id="handleGateError" hidden>Usa de 3 a 16 caracteres: letras, números y guion bajo.</p>' +
        '<button class="terminal-btn full-width" id="handleGateSubmit" type="button">Continuar</button>' +
      '</div>';
    document.body.appendChild(modal);

    var input = $('handleGateInput');
    input.value = (currentUser && currentUser.username) || '';
    input.focus();
    var errEl = $('handleGateError');
    var btn = $('handleGateSubmit');

    function submit(){
      var val = input.value.trim();
      if(!isValidHandle(val)){
        errEl.textContent = 'Usa de 3 a 16 caracteres: letras, números y guion bajo.';
        errEl.hidden = false;
        return;
      }
      errEl.hidden = true;
      btn.disabled = true; btn.textContent = 'Revisando @...';
      isHandleAvailable(val, currentUser.id).then(function(available){
        if(!available){
          btn.disabled = false; btn.textContent = 'Continuar';
          errEl.textContent = 'Ese @ ya existe. Usa otro.';
          errEl.hidden = false;
          return;
        }
        btn.textContent = 'Guardando...';
        return saveHandle(val);
      }).catch(function(){
        btn.disabled = false; btn.textContent = 'Continuar';
        errEl.textContent = 'No se pudo comprobar el @. Intenta de nuevo.';
        errEl.hidden = false;
      });
    }

    function saveHandle(val){
      supabase.from('profiles').update({ username: val, handle_set: true }).eq('id', currentUser.id).then(function(res){
        if(res.error){
          // La columna handle_set puede no existir aún si no se aplicó la
          // migración: reintentamos guardando solo el @ para no bloquear
          // al usuario, y lo damos por confirmado de todos modos en esta sesión.
          return supabase.from('profiles').update({ username: val }).eq('id', currentUser.id).then(function(res2){
            return res2;
          });
        }
        return res;
      }).then(function(finalRes){
        btn.disabled = false; btn.textContent = 'Continuar';
        if(finalRes && finalRes.error){
          errEl.textContent = /duplicate|unique/i.test(finalRes.error.message||'') ? 'Ese @ ya está en uso, elige otro.' : 'No se pudo guardar. Intenta de nuevo.';
          errEl.hidden = false;
          return;
        }
        currentUser.username = val;
        currentUser.handleSet = true;
        modal.remove();
        startOnboarding(enterForumInner);
      });
    }
    btn.addEventListener('click', submit);
    input.addEventListener('keydown', function(e){ if(e.key === 'Enter') submit(); });
  }

  function enterForumInner(){
    setAvatarEl($('topAvatar'), currentUser.username, currentUser.avatarUrl);
    $('topAvatar').setAttribute('data-uid', currentUser.id);
    queueFrameLookup(currentUser.id);
    $('topUsername').textContent = currentUser.username;
    state.category='all'; state.query=''; state.sort='recent';
    $('searchInput').value = '';
    qsa('.tab', $('tabs')).forEach(function(t){ t.classList.toggle('active', t.getAttribute('data-sort')==='recent'); });
    Promise.all([loadCategories(), loadThreads(), loadCommunities(), loadCircles(), loadConversations()]).then(function(){
      renderSidebar();
      renderThreadList();
      renderTopCommunitiesStrip();
      loadMeetOrbit();
      activatePanel('panel-list');
      showView('app');
      resolvePendingRoute();
    });
    loadNotifications();
    if(notifPollTimer) clearInterval(notifPollTimer);
    notifPollTimer = setInterval(loadNotifications, 45000);
    startGiftPolling();
    if(typeof startCommunityActivityBadgePolling === 'function') startCommunityActivityBadgePolling();
  }

