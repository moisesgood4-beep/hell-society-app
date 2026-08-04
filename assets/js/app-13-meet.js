'use strict';

  /* =========================================================
     MEET: carrusel de usuarios + emparejamiento al azar, en
     voz o por escrito, de forma anónima (no se ven los nombres,
     no pueden escribirse en privado durante el match).
  ========================================================= */
  var meetProfilePool = [];
  var meetOrbitTimer = null;
  var meetOrbitBuilt = false;
  var meetChosenMode = null;
  var meetPollTimer = null;
  var currentMeetSession = null;
  var meetMessagesPollTimer = null;
  var MEET_MESSAGES = [];

  /* Tres anillos concéntricos alrededor del planeta (nunca "hacia" el
     planeta): cada uno gira a su propia velocidad y sentido, como anillos
     reales de un mismo cuerpo girando. */
  var MEET_ORBIT_RINGS = [
    { radius: 5.6, dur: 15, dir: 1 },
    { radius: 7.4, dur: 21, dir: -1 },
    { radius: 9.3, dur: 27, dir: 1 }
  ];
  var MEET_ORBIT_SLOTS = 6; // 2 usuarios por anillo, en lados opuestos

  function loadMeetOrbit(){
    if(!currentUser) return;
    refreshMeetPool().then(function(){
      buildMeetOrbit();
      if(meetOrbitTimer) clearInterval(meetOrbitTimer);
      // Este intervalo solo refresca la LISTA de perfiles disponibles.
      // Ya no toca el DOM ni reinicia ninguna animación (eso era lo que
      // antes hacía que la órbita se "trabara" cada 5s): cada avatar se
      // encarga de cambiar de usuario solo, en su propio instante
      // invisible (ver el listener de "animationiteration" más abajo).
      meetOrbitTimer = setInterval(refreshMeetPool, 20000);
    });
  }

  function refreshMeetPool(){
    if(!currentUser) return Promise.resolve();
    return supabase.from('profiles').select('id, username, avatar_url').neq('id', currentUser.id).limit(30).then(function(res){
      meetProfilePool = res.error ? [] : (res.data || []);
    });
  }

  function pickRandomMeetProfile(excludeId){
    if(!meetProfilePool.length) return null;
    var pool = excludeId ? meetProfilePool.filter(function(p){ return p.id !== excludeId; }) : meetProfilePool;
    if(!pool.length) pool = meetProfilePool;
    return pool[Math.floor(Math.random() * pool.length)];
  }

  // Cambia a quién muestra un avatar de la órbita. Se llama SOLO en el
  // instante en que ese avatar está invisible (ver "animationiteration"),
  // así el usuario se desvanece y el que aparece después ya es otro,
  // sin ningún salto ni reinicio visible.
  function swapMeetOrbitSlot(avatarEl){
    var currentUid = avatarEl.getAttribute('data-uid');
    var next = pickRandomMeetProfile(currentUid);
    avatarEl.style.backgroundImage = 'none';
    avatarEl.textContent = '';
    avatarEl.removeAttribute('data-frame-url');
    avatarEl.style.removeProperty('--avatar-frame-img');
    if(!next){ avatarEl.removeAttribute('data-uid'); return; }
    avatarEl.setAttribute('data-uid', next.id);
    if(next.avatar_url){
      avatarEl.style.backgroundImage = 'url("'+encodeURI(next.avatar_url).replace(/"/g,'%22').replace(/'/g,'%27')+'")';
    } else {
      avatarEl.textContent = (next.username||'?').charAt(0).toUpperCase();
    }
    // Mismo sistema global de marcos que el resto del sitio (feed, chats,
    // comunidades, etc.): al traer la clase "avatar" + data-uid, en cuanto
    // llegue el marco equipado de esa persona se le pinta encima sola.
    queueFrameLookup(next.id);
  }

  function buildMeetOrbit(){
    var orbit = $('meetOrbit');
    if(!orbit) return;
    if(meetOrbitBuilt){
      // La órbita ya existe y sigue girando: solo llena huecos si algún
      // avatar se había quedado sin nadie asignado (p. ej. primera carga
      // vacía porque el pool de perfiles todavía no llegaba).
      qsa('.meet-orbit-avatar', orbit).forEach(function(el){
        if(!el.getAttribute('data-uid')) swapMeetOrbitSlot(el);
      });
      return;
    }
    if(!meetProfilePool.length) return;
    var html = '';
    for(var i = 0; i < MEET_ORBIT_SLOTS; i++){
      var ring = MEET_ORBIT_RINGS[i % MEET_ORBIT_RINGS.length];
      var oppositeSide = Math.floor(i / MEET_ORBIT_RINGS.length) === 1;
      // Delay NEGATIVO: cada avatar arranca ya "en pleno vuelo" alrededor
      // del anillo (y ya visible) desde el primer fotograma, en vez de
      // nacer invisible y hacer esperar a que dé la vuelta completa. Así
      // el planeta ya se ve rodeado de gente girando desde que aparece.
      var delay = -(ring.dur * (oppositeSide ? 0.5 : 0)) - (i * 0.9);
      html += '<div class="meet-orbit-slot'+(ring.dir < 0 ? ' reverse' : '')+'" style="--radius:'+ring.radius+'rem;--dur:'+ring.dur+'s;--delay:'+delay.toFixed(2)+'s;">' +
        '<div class="avatar meet-orbit-avatar"></div>' +
      '</div>';
    }
    orbit.innerHTML = html;
    qsa('.meet-orbit-avatar', orbit).forEach(function(el){
      swapMeetOrbitSlot(el);
      el.addEventListener('click', function(){
        var uid = this.getAttribute('data-uid');
        if(uid) openProfile(uid);
      });
      el.addEventListener('animationiteration', function(e){
        if(e.animationName !== 'meetOrbitAvatarCycle') return;
        swapMeetOrbitSlot(e.target);
      });
    });
    meetOrbitBuilt = true;
  }

  if($('btnMeetCenter')) $('btnMeetCenter').addEventListener('click', function(){ $('meetChooseBackdrop').classList.add('open'); });
  $('meetChooseClose').addEventListener('click', function(){ $('meetChooseBackdrop').classList.remove('open'); });
  $('meetChooseBackdrop').addEventListener('click', function(e){ if(e.target===this) $('meetChooseBackdrop').classList.remove('open'); });
  $('btnMeetVoice').addEventListener('click', function(){ startMeetSearch('voice'); });
  $('btnMeetText').addEventListener('click', function(){ startMeetSearch('text'); });

  /* Accesos directos de inicio: pills "Meet Voz" / "Meet Texto" */
  if($('btnMeetVoicePill')) $('btnMeetVoicePill').addEventListener('click', function(){
    if(!currentUser) return;
    startMeetSearch('voice');
  });
  if($('btnMeetTextPill')) $('btnMeetTextPill').addEventListener('click', function(){
    if(!currentUser) return;
    startMeetSearch('text');
  });

  /* "Botella a la deriva": función en camino, se deja el gancho listo */
  if($('btnBottleAdrift')) $('btnBottleAdrift').addEventListener('click', function(){
    toast('🍾 Botella a la deriva llega muy pronto...');
  });

  function startMeetSearch(mode){
    if(!currentUser) return;
    meetChosenMode = mode;
    $('meetChooseBackdrop').classList.remove('open');
    document.body.classList.add('community-immersive');
    activatePanel('panel-meet-session');
    $('meetSessionDetail').innerHTML =
      '<div class="community-shell" style="align-items:center; justify-content:center; text-align:center; padding:2rem;">' +
        '<div><div class="voice-bar-empty" style="justify-content:center; font-size:1rem; margin-bottom:1rem;">Buscando a alguien más para Meet'+(mode==='voice'?' (voz)':' (escrito)')+'...</div>' +
        '<button class="terminal-btn" id="btnMeetCancel" type="button">Cancelar</button></div>' +
      '</div>';
    $('btnMeetCancel').addEventListener('click', cancelMeetSearch);
    pollMeetMatch();
    if(meetPollTimer) clearInterval(meetPollTimer);
    meetPollTimer = setInterval(pollMeetMatch, 2500);
  }

  function pollMeetMatch(){
    if(!meetChosenMode) return;
    supabase.rpc('try_match_meet', { p_mode: meetChosenMode }).then(function(res){
      if(res.error) return;
      if(res.data){
        if(meetPollTimer){ clearInterval(meetPollTimer); meetPollTimer = null; }
        openMeetSession(res.data, meetChosenMode);
      }
    });
  }

  function cancelMeetSearch(){
    if(meetPollTimer){ clearInterval(meetPollTimer); meetPollTimer = null; }
    if(currentUser) supabase.rpc('leave_meet_queue');
    meetChosenMode = null;
    document.body.classList.remove('community-immersive');
    activatePanel('panel-list');
  }

  function openMeetSession(sessionId, mode){
    currentMeetSession = { id: sessionId, mode: mode };
    var isVoice = mode === 'voice';
    $('meetSessionDetail').innerHTML =
      '<div class="community-shell">' +
        '<div class="community-fixed-top">' +
          '<div class="community-header-bar" style="padding:.9rem;">' +
            '<div class="community-header-name"><h3>Meet con un desconocido</h3><div class="community-header-sub">'+(isVoice?'Chat de voz anónimo':'Chat escrito anónimo')+'</div></div>' +
            '<button class="terminal-btn" id="btnMeetEnd" type="button" style="flex:none;">Terminar</button>' +
          '</div>' +
          (isVoice ? '<div class="community-voice-bar" id="meetVoiceBar" hidden></div>' : '') +
        '</div>' +
        (isVoice
          ? '<div class="community-chat" style="align-items:center;justify-content:center;"><p class="empty-state">Conectando el chat de voz...</p></div>'
          : '<div class="community-chat" id="meetChat"></div>' +
            '<form class="community-chat-input-row" id="meetChatForm">' +
              '<input type="text" id="meetChatInput" placeholder="Escribe algo... (anónimo)" autocomplete="off">' +
              '<button class="icon-btn" type="submit" aria-label="Enviar">' +
                '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><line x1="22" y1="2" x2="11" y2="13"/><polygon points="22 2 15 22 11 13 2 9 22 2"/></svg>' +
              '</button>' +
            '</form>'
        ) +
      '</div>';

    $('btnMeetEnd').addEventListener('click', endMeetSession);

    if(isVoice){
      ensureActivityVoiceConnected('meet', sessionId, function(){ return null; }).then(function(){
        activityVoiceActive = true;
        if(activityVoiceRoom && activityVoiceRoom.localParticipant){
          activityVoiceRoom.localParticipant.setMicrophoneEnabled(true).then(renderActivityVoiceBar);
        }
      });
    } else {
      loadMeetMessages();
      if(meetMessagesPollTimer) clearInterval(meetMessagesPollTimer);
      meetMessagesPollTimer = setInterval(loadMeetMessages, 3000);
      $('meetChatForm').addEventListener('submit', sendMeetMessage);
    }
  }

  function loadMeetMessages(){
    if(!currentMeetSession) return;
    supabase.from('meet_messages').select('*').eq('session_id', currentMeetSession.id).order('created_at', {ascending:true}).then(function(res){
      MEET_MESSAGES = res.error ? [] : (res.data || []);
      renderMeetMessages();
    });
  }

  function renderMeetMessages(){
    var chat = $('meetChat');
    if(!chat) return;
    if(!MEET_MESSAGES.length){ chat.innerHTML = '<p class="empty-state">Di hola 👋</p>'; return; }
    chat.innerHTML = MEET_MESSAGES.map(function(m){
      var mine = currentUser && m.sender_id === currentUser.id;
      return '<div class="chat-msg'+(mine?' mine':'')+'">' +
        avatarSpanHtml(mine ? 'Tú' : '?', null) +
        chatMsgBodyOpenTag(mine ? currentUser.id : m.sender_id) +
          '<div class="chat-msg-name">'+(mine ? 'Tú' : 'Desconocido')+'</div>' +
          '<div class="chat-msg-text">'+escapeHtml(m.body)+'</div>' +
        '</div>' +
      '</div>';
    }).join('');
    chat.scrollTop = chat.scrollHeight;
  }

  function sendMeetMessage(e){
    e.preventDefault();
    if(!currentUser || !currentMeetSession) return;
    var input = $('meetChatInput');
    var body = input.value.trim();
    if(!body) return;
    input.value = '';
    supabase.from('meet_messages').insert({ session_id: currentMeetSession.id, sender_id: currentUser.id, body: body }).then(function(res){
      if(res.error){ toast('No se pudo enviar: ' + res.error.message); return; }
      loadMeetMessages();
    });
  }

  function endMeetSession(){
    if(meetMessagesPollTimer){ clearInterval(meetMessagesPollTimer); meetMessagesPollTimer = null; }
    if(currentMeetSession){
      supabase.from('meet_sessions').update({ ended_at: new Date().toISOString() }).eq('id', currentMeetSession.id);
    }
    leaveActivityVoice();
    currentMeetSession = null;
    meetChosenMode = null;
    document.body.classList.remove('community-immersive');
    activatePanel('panel-list');
    toast('Terminaste el Meet.');
  }

  /* ---------- ajustes de comunidad (solo admin/co-admin) ---------- */
  function openCommunitySettings(){
    var settTitleEl = $('communitySettingsTitle');
    if(settTitleEl) settTitleEl.textContent = 'Configurar comunidad';
    var c = currentCommunity;
    var isAdmin = myCommunityRole() === 'admin' || (currentUser && currentUser.role === 'admin');
    var html =
      '<div class="community-settings-section"><h4>Apariencia y actividades</h4>' +
        '<label class="field"><span>Nombre</span><input type="text" id="settName" value="'+escapeHtml(c.name)+'" maxlength="60"></label>' +
        '<label class="field"><span>Descripción</span><textarea id="settDesc" maxlength="300" rows="2">'+escapeHtml(c.description||'')+'</textarea></label>' +
        '<label class="field"><span>Categoría</span><select id="settTag"></select></label>' +
        '<label class="field"><span>Círculo afiliado</span><select id="settCircle"></select></label>' +
        '<div class="image-setting-row">' +
          '<span>Foto de banner (se ve en la tarjeta antes de entrar)</span>' +
          '<div class="image-setting-preview" id="settBannerPreview">'+(c.banner_url ? '<img src="'+escapeHtml(c.banner_url)+'" alt="">' : '<span class="image-setting-empty">Sin foto</span>')+'</div>' +
          '<input type="file" id="settBannerFile" accept="image/*" hidden>' +
          '<button class="link-btn" id="btnPickSettBanner" type="button">Cambiar foto de banner</button>' +
        '</div>' +
        '<div class="image-setting-row">' +
          '<span>Foto de fondo (se ve dentro de la comunidad)</span>' +
          '<div class="image-setting-preview" id="settBackgroundPreview">'+(c.background_url ? '<img src="'+escapeHtml(c.background_url)+'" alt="">' : '<span class="image-setting-empty">Sin foto</span>')+'</div>' +
          '<input type="file" id="settBackgroundFile" accept="image/*" hidden>' +
          '<button class="link-btn" id="btnPickSettBackground" type="button">Cambiar foto de fondo</button>' +
        '</div>' +
        '<div class="toggle-row"><span>Actividades activadas</span><input type="checkbox" id="settActivities" '+(c.activities_enabled?'checked':'')+'></div>' +
        '<button class="terminal-btn full-width" id="btnSaveCommunitySettings" type="button">Guardar cambios</button>' +
      '</div>';
    if(isAdmin){
      html += '<div class="community-settings-section"><h4>Co-administradores</h4>' +
        '<p class="settings-hint">Elige hasta 20 personas que puedan moderar y editar esta comunidad.</p>' +
        '<div id="settCoAdminList"></div>' +
      '</div>';
      html += '<div class="community-settings-section"><h4>Zona peligrosa</h4>' +
        '<button class="link-btn danger" id="btnDeleteCommunity" type="button">Eliminar comunidad permanentemente</button>' +
      '</div>';
    }
    $('communitySettingsBody').innerHTML = html;
    var sel = $('settTag');
    sel.innerHTML = COMMUNITY_TAGS.filter(function(t){ return t.kind==='tag'; }).map(function(t){
      return '<option value="'+t.id+'"'+(t.id===c.tag?' selected':'')+'>'+escapeHtml(t.label)+'</option>';
    }).join('');
    var circleSel = $('settCircle');
    circleSel.innerHTML = '<option value="">Ninguno</option>';
    supabase.from('circles').select('id,name').order('name').then(function(res){
      (res.data||[]).forEach(function(circ){
        var opt = document.createElement('option');
        opt.value = circ.id; opt.textContent = circ.name;
        if(circ.id === c.circle_id) opt.selected = true;
        circleSel.appendChild(opt);
      });
    });
    $('btnSaveCommunitySettings').addEventListener('click', saveCommunitySettings);

    $('btnPickSettBanner').addEventListener('click', function(){ $('settBannerFile').click(); });
    $('settBannerFile').addEventListener('change', function(){ handleSettingsImageChange(this, 'banner', 'settBannerPreview'); });
    $('btnPickSettBackground').addEventListener('click', function(){ $('settBackgroundFile').click(); });
    $('settBackgroundFile').addEventListener('change', function(){ handleSettingsImageChange(this, 'background', 'settBackgroundPreview'); });

    if(isAdmin) renderSettCoAdminList();

    var delBtn = $('btnDeleteCommunity');
    if(delBtn) delBtn.addEventListener('click', function(){
      $('communitySettingsBackdrop').classList.remove('open');
      handleCommunityLeaveClick();
    });
    $('communitySettingsBackdrop').classList.add('open');
  }

  function handleSettingsImageChange(inputEl, kind, previewId){
    var file = inputEl.files && inputEl.files[0];
    inputEl.value = '';
    if(!file || !currentCommunity) return;
    var previewEl = $(previewId);
    if(previewEl) previewEl.innerHTML = '<span class="image-setting-empty">Subiendo...</span>';
    uploadCommunityImage(currentCommunity.id, file, kind).then(function(url){
      var patch = {};
      patch[kind === 'banner' ? 'banner_url' : 'background_url'] = url;
      return supabase.from('communities').update(patch).eq('id', currentCommunity.id);
    }).then(function(res){
      if(res && res.error){ toast('No se pudo guardar: ' + res.error.message); openCommunitySettings(); return; }
      toast(kind === 'banner' ? 'Banner actualizado.' : 'Fondo actualizado.');
      return supabase.from('communities').select('*').eq('id', currentCommunity.id).single();
    }).then(function(res){
      if(res && res.data) currentCommunity = res.data;
      openCommunitySettings();
      renderCommunityDetail();
      loadCommunities();
    }).catch(function(){
      toast('No se pudo subir la imagen.');
      openCommunitySettings();
    });
  }

  function renderSettCoAdminList(){
    var wrap = $('settCoAdminList');
    if(!wrap) return;
    var others = communityMembers.filter(function(m){ return m.role !== 'admin'; });
    if(!others.length){
      wrap.innerHTML = '<p class="settings-hint">Todavía no hay más miembros en esta comunidad.</p>';
      return;
    }
    wrap.innerHTML = others.map(function(m){
      var name = m.profiles ? m.profiles.username : 'usuario';
      var checked = m.role === 'co_admin';
      return '<label class="toggle-row"><span>'+escapeHtml(name)+'</span><input type="checkbox" data-member="'+m.id+'" class="coadmin-toggle" '+(checked?'checked':'')+'></label>';
    }).join('');
    qsa('.coadmin-toggle', wrap).forEach(function(cb){
      cb.addEventListener('change', function(){
        var memberId = cb.getAttribute('data-member');
        var makeCoAdmin = cb.checked;
        supabase.from('community_members').update({role: makeCoAdmin ? 'co_admin' : 'member'}).eq('id', memberId).then(function(res){
          if(res.error){ toast('No se pudo actualizar: ' + res.error.message); cb.checked = !makeCoAdmin; return; }
          toast(makeCoAdmin ? 'Ahora es Co-Admin.' : 'Ya no es Co-Admin.');
          loadCommunityMembers().then(function(){
            renderCommunityDetail();
          });
        });
      });
    });
  }

  function saveCommunitySettings(){
    var name = $('settName').value.trim();
    if(name.length < 3){ toast('El nombre debe tener al menos 3 caracteres.'); return; }
    var payload = {
      name: name,
      description: $('settDesc').value.trim() || null,
      tag: $('settTag').value,
      circle_id: $('settCircle').value || null,
      activities_enabled: $('settActivities').checked
    };
    supabase.from('communities').update(payload).eq('id', currentCommunity.id).then(function(res){
      if(res.error){ toast('No se pudo guardar: ' + res.error.message); return; }
      toast('Comunidad actualizada.');
      $('communitySettingsBackdrop').classList.remove('open');
      refreshCommunityView(false);
      loadCommunities();
    });
  }

  $('communitySettingsClose').addEventListener('click', function(){ $('communitySettingsBackdrop').classList.remove('open'); });
  $('communitySettingsBackdrop').addEventListener('click', function(e){ if(e.target===this) this.classList.remove('open'); });

  /* ---------- crear comunidad ---------- */
  var COMMUNITY_IMG_BUCKET = 'attachments';
  var MAX_COMMUNITY_IMG_SIZE = 10 * 1024 * 1024; // 10MB

  function uploadCommunityImage(communityId, file, kind){
    return new Promise(function(resolve, reject){
      if(!file){ resolve(null); return; }
      if(file.type.indexOf('image/') !== 0){ toast('Elige un archivo de imagen.'); reject(new Error('not-image')); return; }
      if(file.size > MAX_COMMUNITY_IMG_SIZE){ toast('La imagen supera 10MB.'); reject(new Error('too-big')); return; }
      var ext = (file.name.split('.').pop() || 'jpg').toLowerCase().replace(/[^a-z0-9]/g,'') || 'jpg';
      var path = 'communities/' + communityId + '/' + kind + '_' + Date.now() + '.' + ext;
      supabase.storage.from(COMMUNITY_IMG_BUCKET).upload(path, file, { upsert:true, contentType:file.type }).then(function(res){
        if(res.error){ reject(res.error); return; }
        var pub = supabase.storage.from(COMMUNITY_IMG_BUCKET).getPublicUrl(path);
        resolve(pub.data.publicUrl);
      }).catch(reject);
    });
  }

  function renderImagePickPreview(containerId, file){
    var el = $(containerId);
    if(!el) return;
    if(!file){ el.innerHTML = ''; return; }
    el.innerHTML = '<img src="'+URL.createObjectURL(file)+'" alt="">';
  }

  var pickedCommunityBanner = null;
  var pickedCommunityBackground = null;

  function openCreateCommunityModal(){
    $('communityTag').value = '';
    var picker = $('communityTagPicker');
    picker.innerHTML = COMMUNITY_TAGS.filter(function(t){ return t.kind==='tag'; }).map(function(t){
      return '<button type="button" class="community-tag-pill" data-tag="'+t.id+'">'+t.icon+' '+escapeHtml(t.label)+'</button>';
    }).join('');
    qsa('.community-tag-pill', picker).forEach(function(btn){
      btn.addEventListener('click', function(){
        qsa('.community-tag-pill', picker).forEach(function(b){ b.classList.remove('active'); });
        btn.classList.add('active');
        $('communityTag').value = btn.getAttribute('data-tag');
      });
    });
    pickedCommunityBanner = null;
    pickedCommunityBackground = null;
    $('communityBannerPreview').innerHTML = '';
    $('communityBackgroundPreview').innerHTML = '';
    var circleSel = $('communityCircle');
    circleSel.innerHTML = '<option value="">Ninguno</option>';
    supabase.from('circles').select('id,name').order('name').then(function(res){
      (res.data||[]).forEach(function(c){
        var opt = document.createElement('option');
        opt.value = c.id; opt.textContent = c.name;
        circleSel.appendChild(opt);
      });
    });
    $('createCommunityBackdrop').classList.add('open');
    $('communityName').focus();
  }
  $('createCommunityClose').addEventListener('click', function(){ $('createCommunityBackdrop').classList.remove('open'); $('createCommunityForm').reset(); });
  $('createCommunityBackdrop').addEventListener('click', function(e){ if(e.target===this){ this.classList.remove('open'); $('createCommunityForm').reset(); } });

  $('btnPickCommunityBanner').addEventListener('click', function(){ $('communityBannerFile').click(); });
  $('communityBannerFile').addEventListener('change', function(){
    pickedCommunityBanner = (this.files && this.files[0]) || null;
    renderImagePickPreview('communityBannerPreview', pickedCommunityBanner);
  });
  $('btnPickCommunityBackground').addEventListener('click', function(){ $('communityBackgroundFile').click(); });
  $('communityBackgroundFile').addEventListener('change', function(){
    pickedCommunityBackground = (this.files && this.files[0]) || null;
    renderImagePickPreview('communityBackgroundPreview', pickedCommunityBackground);
  });

  $('createCommunityForm').addEventListener('submit', function(e){
    e.preventDefault();
    if(!currentUser) return;
    var name = $('communityName').value.trim();
    var tag = $('communityTag').value;
    if(!tag){ toast('Elige a qué categoría pertenece tu comunidad.'); return; }
    var desc = $('communityDesc').value.trim();
    var btn = $('createCommunitySubmit');
    btn.disabled = true;
    var slug = slugify(name);
    supabase.from('communities').insert({
      name: name, slug: slug, tag: tag,
      description: desc || null,
      circle_id: $('communityCircle').value || null,
      creator_id: currentUser.id
    }).select().single().then(function(res){
      if(res.error){ toast('No se pudo crear la comunidad: ' + res.error.message); return null; }
      var community = res.data;
      // El creador debe quedar como admin REAL en community_members; si no,
      // myCommunityRole() no lo reconoce como miembro y la app le esconde
      // el chat, el botón de audio y el menú de Actividades.
      return supabase.from('community_members').insert({
        community_id: community.id, user_id: currentUser.id, role:'admin'
      }).then(function(memberRes){
        if(memberRes.error) toast('Comunidad creada, pero no se pudo asignarte como admin: ' + memberRes.error.message);
        return community;
      });
    }).then(function(community){
      if(!community) return null;
      return Promise.all([
        uploadCommunityImage(community.id, pickedCommunityBanner, 'banner').catch(function(){ return null; }),
        uploadCommunityImage(community.id, pickedCommunityBackground, 'background').catch(function(){ return null; })
      ]).then(function(urls){
        var patch = {};
        if(urls[0]) patch.banner_url = urls[0];
        if(urls[1]) patch.background_url = urls[1];
        if(!Object.keys(patch).length) return community;
        return supabase.from('communities').update(patch).eq('id', community.id).then(function(){ return community; });
      });
    }).then(function(community){
      btn.disabled = false;
      if(!community) return;
      $('createCommunityBackdrop').classList.remove('open');
      $('createCommunityForm').reset();
      pickedCommunityBanner = null; pickedCommunityBackground = null;
      $('communityBannerPreview').innerHTML = '';
      $('communityBackgroundPreview').innerHTML = '';
      toast('Comunidad creada. Ya eres el admin.');
      awardAchievement(currentUser.id, 'own_community');
      state.suppressPush = false;
      openCommunity(community.slug);
    }).catch(function(){
      btn.disabled = false;
      toast('Ocurrió un error al crear la comunidad.');
    });
  });

  $('loginForm').addEventListener('submit', function(e){
    e.preventDefault();
    var email = $('loginUser').value.trim();

    var pass = $('loginPass').value;
    var btn = $('loginSubmit');
    btn.disabled = true; btn.firstChild.textContent = 'Autenticando... ';
    suppressAuthListener = true;

    supabase.auth.signInWithPassword({ email: email, password: pass }).then(function(res){
      if(res.error){
        btn.disabled = false; btn.firstChild.textContent = 'Acceder ';
        suppressAuthListener = false;
        toast('No se pudo iniciar sesión: ' + res.error.message);
        return;
      }
      return fetchProfile(res.data.user.id).then(function(profile){
        btn.disabled = false; btn.firstChild.textContent = 'Acceder ';
        suppressAuthListener = false;
        if(!profile){ toast('No se pudo cargar tu perfil.'); return; }
        currentUser = profile;
        $('loginForm').reset();
        enterForum();
        recordLoginStreak(profile.id);
        toast('Bienvenido de vuelta, ' + profile.username + '.');
      });
    });
  });

