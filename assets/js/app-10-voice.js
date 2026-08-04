'use strict';

  /* =========================================================
     CHAT DE VOZ (LiveKit): audio real en vivo. Todos los que
     entran a la comunidad se conectan automáticamente en modo
     "solo escuchar" (sin publicar su micrófono), así pueden oír
     si hay alguien hablando desde el momento en que entran. El
     botón "Subir" activa su propio micrófono para hablar; "Bajar"
     lo desactiva sin desconectarlos de escuchar. La lista de
     quién está en el chat de voz se lee directo del estado de la
     sala de LiveKit (no de una tabla propia), así que nunca queda
     un "fantasma" cuando alguien se desconecta de golpe.
  ========================================================= */
  var LIVEKIT_WS_URL = 'wss://hell-uvpt1098.livekit.cloud';
  var voiceRoom = null;
  // A qué comunidad pertenece la conexión de voiceRoom ahora mismo. Sirve
  // para detectar si quedó una conexión viva de OTRA comunidad (por ej.
  // navegando con atrás/adelante del navegador entre dos comunidades) y
  // así nunca dejar audio ni gente de una comunidad "colada" en otra.
  var voiceRoomCommunityId = null;
  var voiceMuted = false;
  var voiceSpeakingIdentities = {};
  var voiceStageExpanded = false;
  // El chat de voz solo lo puede "encender" un admin/co-admin. Mientras
  // nadie de staff lo haya encendido, los miembros normales pueden seguir
  // conectados en modo escucha, pero no pueden subir su propio micrófono.
  var voiceChatActive = false;
  var voiceChatStartedBy = null;
  // Cuando alguien se desconecta o sale de la pestaña, le damos 5s de
  // gracia por si vuelve; si no vuelve, se le baja y se le saca del
  // chat de voz automáticamente.
  var voiceGraceTimer = null;

  function micOnSvg(){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/></svg>'; }
  function micOffSvg(){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="2" y1="2" x2="22" y2="22"/><path d="M9 9v3a3 3 0 0 0 4.83 2.37"/><path d="M15 9.34V4a3 3 0 0 0-5.94-.6"/><path d="M19 10v2a7 7 0 0 1-9.9 6.4"/><line x1="12" y1="19" x2="12" y2="23"/></svg>'; }
  function voiceIconSvg(){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M12 1a3 3 0 0 0-3 3v8a3 3 0 0 0 6 0V4a3 3 0 0 0-3-3z"/><path d="M19 10v2a7 7 0 0 1-14 0v-2"/><line x1="12" y1="19" x2="12" y2="23"/></svg>'; }
  function upArrowSvg(){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="19" x2="12" y2="5"/><polyline points="5 12 12 5 19 12"/></svg>'; }
  function downArrowSvg(){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><line x1="12" y1="5" x2="12" y2="19"/><polyline points="19 12 12 19 5 12"/></svg>'; }
  function chevronRightSvg(){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><polyline points="9 6 15 12 9 18"/></svg>'; }
  function hexagonSvg(){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 2 20.66 7v10L12 22 3.34 17V7z"/></svg>'; }
  function closeXSvg(){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="18" y1="6" x2="6" y2="18"/><line x1="6" y1="6" x2="18" y2="18"/></svg>'; }
  function stageListSvg(){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="4" width="18" height="16" rx="2"/><line x1="7" y1="9" x2="17" y2="9"/><line x1="7" y1="14" x2="13" y2="14"/></svg>'; }
  function stageMinusSvg(){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="5" y1="12" x2="19" y2="12"/></svg>'; }
  function stageExpandSvg(){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" y1="3" x2="14" y2="10"/><line x1="3" y1="21" x2="10" y2="14"/></svg>'; }
  function stageCompressSvg(){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polyline points="4 14 10 14 10 20"/><polyline points="20 10 14 10 14 4"/><line x1="14" y1="10" x2="21" y2="3"/><line x1="3" y1="21" x2="10" y2="14"/></svg>'; }
  function cinemaGearSvg(){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>'; }
  function cinemaUploadIconSvg(){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="17 8 12 3 7 8"/><line x1="12" y1="3" x2="12" y2="15"/></svg>'; }
  function hangupPhoneSvg(){ return '<svg viewBox="0 0 24 24" fill="currentColor" stroke="none"><path d="M12 15.5c-2.9 0-5.6-.8-7.9-2.1-.5-.3-.6-1-.2-1.4l2-2.2c.3-.3.8-.4 1.2-.2 1 .4 2 .6 3 .7.5.1.9.5.9 1v2.2c0 .5.3.9.8 1 .07.02.13.03.2.02z" opacity="0"/><path d="M21.6 15.2c-1.2-1.2-4.8-3.1-8.2-3.4-4.6-.4-8.4 1.6-10.9 3.4-.7.5-.8 1.5-.2 2.1l2.1 2.1c.5.5 1.3.6 1.9.2.9-.6 2.1-1.2 2.1-1.2.4-.2.6-.6.5-1l-.4-1.7c1.7-.5 3.6-.5 5.3 0l-.4 1.7c-.1.4.1.8.5 1 0 0 1.2.6 2.1 1.2.6.4 1.4.3 1.9-.2l2.1-2.1c.6-.6.5-1.6-.2-2.1z"/></svg>'; }
  function stageMicOffBadgeSvg(){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><line x1="2" y1="2" x2="22" y2="22"/><path d="M9 9v3a3 3 0 0 0 4.83 2.37"/><path d="M15 9.34V4a3 3 0 0 0-5.94-.6"/><path d="M19 10v2a7 7 0 0 1-9.9 6.4"/></svg>'; }
  function emojiSmileySvg(){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"><circle cx="12" cy="12" r="9"/><path d="M8.5 14s1.2 2 3.5 2 3.5-2 3.5-2"/><line x1="9" y1="9" x2="9.01" y2="9"/><line x1="15" y1="9" x2="15.01" y2="9"/></svg>'; }

  // Conecta en silencio (sin publicar audio) apenas se entra a la comunidad,
  // así cualquiera puede oír si hay alguien hablando sin tener que "unirse".
  function ensureVoiceRoomConnected(){
    if(!currentUser || !currentCommunity) return Promise.resolve();
    if(typeof LivekitClient === 'undefined') return Promise.resolve();
    if(voiceRoom && voiceRoomCommunityId !== currentCommunity.id){
      // Había una conexión viva a la sala de voz de OTRA comunidad (esto
      // pasa, por ejemplo, si se navega con atrás/adelante del navegador
      // entre dos comunidades sin pasar por closeCommunityDetail). La
      // cortamos antes de conectar la de esta, para que nunca se mezclen
      // ni el audio ni la gente entre comunidades distintas.
      try{ voiceRoom.disconnect(); }catch(_e){}
      voiceRoom = null;
      voiceRoomCommunityId = null;
      voiceMuted = false;
      voiceChatActive = false;
      voiceChatStartedBy = null;
      qsa('[data-livekit-audio]', document.body).forEach(function(mediaEl){ mediaEl.remove(); });
    }
    if(voiceRoom && (voiceRoom.state === 'connected' || voiceRoom.state === 'connecting')) return Promise.resolve();

    return supabase.rpc('create_livekit_token', { p_community_id: currentCommunity.id }).then(function(res){
      if(res.error || !res.data) return;
      var token = res.data;
      voiceRoomCommunityId = currentCommunity.id;
      voiceRoom = new LivekitClient.Room({ adaptiveStream:true, dynacast:true });
      wireVoiceRoomEvents(voiceRoom);
      return voiceRoom.connect(LIVEKIT_WS_URL, token);
    }).then(function(){
      // Si ya hay alguien hablando cuando entramos, el chat de voz ya
      // estaba encendido por un admin antes de que llegáramos.
      if(getVoiceSpeakers().length > 0) voiceChatActive = true;
      renderVoiceBar();
    }).catch(function(){
      // El chat de voz es ambiente/opcional: si falla la conexión pasiva,
      // no interrumpimos el resto de la comunidad con un error.
    });
  }

  function wireVoiceRoomEvents(room){
    room.on(LivekitClient.RoomEvent.TrackSubscribed, function(track, _pub, participant){
      if(track.kind === 'audio'){
        var mediaEl = track.attach();
        mediaEl.setAttribute('data-livekit-audio', participant.identity);
        mediaEl.style.display = 'none';
        document.body.appendChild(mediaEl);
      }
      renderVoiceBar();
    });
    room.on(LivekitClient.RoomEvent.TrackUnsubscribed, function(track){
      track.detach().forEach(function(mediaEl){ mediaEl.remove(); });
      renderVoiceBar();
    });
    room.on(LivekitClient.RoomEvent.ParticipantConnected, renderVoiceBar);
    room.on(LivekitClient.RoomEvent.ParticipantDisconnected, renderVoiceBar);
    room.on(LivekitClient.RoomEvent.LocalTrackPublished, renderVoiceBar);
    room.on(LivekitClient.RoomEvent.LocalTrackUnpublished, renderVoiceBar);
    room.on(LivekitClient.RoomEvent.ActiveSpeakersChanged, function(speakers){
      voiceSpeakingIdentities = {};
      speakers.forEach(function(p){ voiceSpeakingIdentities[p.identity] = true; });
      qsa('.voice-participant', document).forEach(function(el){
        el.classList.toggle('speaking', !!voiceSpeakingIdentities[el.getAttribute('data-identity')]);
      });
      // Antes esto solo actualizaba la barra grande dentro de la
      // comunidad; si ya estabas con la burbuja flotante minimizada
      // (viendo otra pantalla), el nombre/avatar de quién habla se
      // quedaba pegado en el que hablaba al momento de minimizar. Ahora
      // también se refresca la burbuja en cada cambio de quién habla.
      if(communityVoiceMinimized) renderCommunityVoiceFloat();
    });
    room.on(LivekitClient.RoomEvent.Reconnecting, function(){ toast('Reconectando el chat de voz...'); });
    room.on(LivekitClient.RoomEvent.Reconnected, function(){ renderVoiceBar(); });
    room.on(LivekitClient.RoomEvent.Disconnected, function(){
      voiceRoom = null;
      voiceRoomCommunityId = null;
      voiceMuted = false;
      voiceChatActive = false;
      voiceChatStartedBy = null;
      qsa('[data-livekit-audio]', document.body).forEach(function(mediaEl){ mediaEl.remove(); });
      renderVoiceBar();
    });
    room.on(LivekitClient.RoomEvent.DataReceived, function(payload){
      var msg = null;
      try{ msg = JSON.parse(new TextDecoder().decode(payload)); }catch(_e){ return; }
      if(!msg || !msg.type) return;
      if(msg.type === 'voice_on'){
        voiceChatActive = true;
        voiceChatStartedBy = msg.by || null;
        renderVoiceBar();
      } else if(msg.type === 'voice_off'){
        voiceChatActive = false;
        voiceChatStartedBy = null;
        if(voiceRoom && voiceRoom.localParticipant && voiceRoom.localParticipant.isMicrophoneEnabled){
          voiceRoom.localParticipant.setMicrophoneEnabled(false).then(renderVoiceBar);
        } else {
          renderVoiceBar();
        }
        toast('Un admin apagó el chat de voz.');
      }
    });
  }

  // Manda un evento a todo el mundo conectado a la sala (encendido/apagado
  // del chat de voz). No depende de ninguna tabla propia: viaja directo
  // por el canal de datos de LiveKit.
  function broadcastVoiceEvent(obj){
    if(!voiceRoom || !voiceRoom.localParticipant) return;
    try{
      var payload = new TextEncoder().encode(JSON.stringify(obj));
      voiceRoom.localParticipant.publishData(payload, { reliable:true });
    }catch(_e){}
  }

  // Dejar constancia en el chat de texto de la comunidad de quién encendió
  // o apagó el chat de voz, igual que cualquier otro evento del sistema.
  function postVoiceSystemMessage(body){
    if(!currentUser || !currentCommunity) return;
    supabase.from('community_messages').insert({
      community_id: currentCommunity.id, sender_id: currentUser.id, body: body, type:'system'
    }).then(function(){ loadCommunityMessages(); });
  }

  function roleLabel(role){
    return role === 'admin' ? 'Admin' : role === 'co_admin' ? 'Co-Admin' : 'Miembro';
  }

  // Nombre legible de cada actividad, para los mensajes de sistema
  // ("fulano activó/cerró ___") en comunidades y grupos.
  function activityLabelFor(mode){
    return mode === 'cinema' ? 'la Sala de Cine' : mode === 'roleplay' ? 'el Roleplay' : mode === 'voice' ? 'el chat de voz' : 'la actividad';
  }

  // Encender el chat de voz para toda la comunidad. Solo admin/co-admin.
  function activateVoiceChat(){
    if(!currentUser || !currentCommunity) return;
    var role = myCommunityRole();
    if(role !== 'admin' && role !== 'co_admin'){
      toast('Solo un admin o co-admin puede encender el chat de voz.');
      return;
    }
    var proceed = voiceRoom ? Promise.resolve() : ensureVoiceRoomConnected();
    proceed.then(function(){
      if(!voiceRoom){ toast('No se pudo conectar al chat de voz.'); return; }
      voiceChatActive = true;
      voiceChatStartedBy = currentUser.username;
      broadcastVoiceEvent({ type:'voice_on', by: currentUser.username, role: role });
      postVoiceSystemMessage(currentUser.username + ' (' + roleLabel(role) + ') encendió el chat de voz.');
      renderVoiceBar();
    });
  }

  // Apagar el chat de voz para toda la comunidad. Solo admin/co-admin.
  function deactivateVoiceChat(){
    if(!currentUser || !currentCommunity) return;
    var role = myCommunityRole();
    if(role !== 'admin' && role !== 'co_admin'){
      toast('Solo un admin o co-admin puede apagar el chat de voz.');
      return;
    }
    voiceChatActive = false;
    voiceChatStartedBy = null;
    broadcastVoiceEvent({ type:'voice_off', by: currentUser.username });
    postVoiceSystemMessage(currentUser.username + ' (' + roleLabel(role) + ') apagó el chat de voz.');
    if(voiceRoom && voiceRoom.localParticipant && voiceRoom.localParticipant.isMicrophoneEnabled){
      voiceRoom.localParticipant.setMicrophoneEnabled(false).then(renderVoiceBar);
    } else {
      renderVoiceBar();
    }
  }

  // Quiénes están hablando (con el micrófono realmente activo) ahora mismo,
  // leído directo del estado en vivo de LiveKit — no de una tabla propia.
  function getVoiceSpeakers(){
    if(!voiceRoom) return [];
    var list = [];
    if(voiceRoom.localParticipant && voiceRoom.localParticipant.isMicrophoneEnabled){
      list.push({ identity: voiceRoom.localParticipant.identity, name: (currentUser && currentUser.username) || 'tú', isLocal:true });
    }
    if(voiceRoom.remoteParticipants){
      voiceRoom.remoteParticipants.forEach(function(p){
        if(p.isMicrophoneEnabled){
          list.push({ identity: p.identity, name: p.name || 'usuario', isLocal:false });
        }
      });
    }
    return list;
  }

  function memberRoleFor(userId){
    var m = communityMembers.filter(function(x){ return x.user_id === userId; })[0];
    return m ? m.role : null;
  }

  // Perfil completo (foto, color de nombre, insignia de cuenta) de un
  // miembro de la comunidad a partir de su user id. Se usa para que el
  // chat de voz y la Sala de Cine muestren la MISMA foto de perfil,
  // color de nombre e insignia que configuró cada quien, en vez de
  // caer siempre en las iniciales genéricas.
  function voiceParticipantProfile(p){
    if(p.isLocal){
      return currentUser ? { avatarUrl: currentUser.avatarUrl, nameColor: currentUser.nameColor, role: currentUser.role, verified: currentUser.verified } : null;
    }
    var m = communityMembers.filter(function(x){ return x.user_id === p.identity; })[0];
    if(!m || !m.profiles) return null;
    return { avatarUrl: m.profiles.avatar_url, nameColor: m.profiles.name_color, role: m.profiles.role, verified: m.profiles.verified };
  }

  // Si quien habla tiene un personaje de Roleplay activo en esta
  // comunidad, la barra de voz muestra su foto y nombre de personaje
  // en vez de los reales (mismo patrón que en grupos privados).
  function voiceParticipantRoleplayIdentity(p){
    if(!currentCommunity || currentCommunity.active_activity !== 'roleplay') return null;
    if(typeof roleplayVoiceIdentityFor !== 'function') return null;
    return roleplayVoiceIdentityFor(p.identity, 'community');
  }

  function renderVoiceBar(){
    var el = $('communityVoiceBar');
    if(!el) return;
    var activity = currentCommunity ? currentCommunity.active_activity : null;
    // Sin actividad activa, o con el Roleplay activo (ahí el control de
    // micrófono vive en la tarjeta del personaje, no en una barra aparte):
    // no mostramos ninguna caja de "chat de voz" flotando sin nada que hacer.
    if(!voiceRoom || !activity || activity === 'roleplay'){
      el.hidden = true; el.innerHTML = ''; voiceStageExpanded = false;
      if(activity === 'roleplay' && typeof rpEntity !== 'undefined' && rpEntity && typeof renderRoleplayWrap === 'function'){
        renderRoleplayWrap();
      }
      return;
    }

    var myRole = myCommunityRole();
    var isStaff = myRole === 'admin' || myRole === 'co_admin';
    // La comunidad (active_activity, guardado en la base de datos) es la
    // única fuente de verdad de si una actividad está realmente encendida.
    // Sin esto, voiceChatActive podía quedar pegado en "true" de una
    // comunidad anterior y mostrar "activo" aunque nadie la haya activado.
    voiceChatActive = true;
    var speakers = getVoiceSpeakers();
    var amSpeaking = voiceRoom.localParticipant && voiceRoom.localParticipant.isMicrophoneEnabled;
    var activityLabel = activity === 'cinema' ? 'Sala de Cine' : activity === 'roleplay' ? 'Roleplay' : 'Chat de voz';
    var isCinema = activity === 'cinema';

    el.hidden = false;
    el.classList.toggle('expanded', voiceStageExpanded && !isCinema);

    var participantsHtml = speakers.length
      ? speakers.map(function(p){
          var pRole = p.isLocal ? myRole : memberRoleFor(p.identity);
          var roleTagHtml = pRole ? '<span class="role-tag '+pRole+'">'+(pRole==='admin'?'Admin':pRole==='co_admin'?'Co-Admin':'Miembro')+'</span>' : '';
          var muted = p.isLocal ? voiceMuted : !!p.isMutedRemote;
          var profile = voiceParticipantProfile(p);
          var rpIdentity = voiceParticipantRoleplayIdentity(p);
          var avatarUrl = rpIdentity ? rpIdentity.avatarUrl : (profile ? profile.avatarUrl : null);
          var nameColor = rpIdentity ? null : (profile ? profile.nameColor : null);
          var acctRole = rpIdentity ? null : (profile ? profile.role : null);
          var acctVerified = rpIdentity ? null : (profile ? profile.verified : null);
          var displayName = rpIdentity ? rpIdentity.name : (p.isLocal ? 'Tú' : p.name);
          return '<div class="voice-participant" data-identity="'+escapeHtml(p.identity)+'" data-role="'+(pRole||'')+'" data-uid="'+escapeHtml(p.identity)+'">' +
            '<div class="voice-participant-avatar-wrap">' +
              avatarSpanHtml(rpIdentity ? rpIdentity.name : p.name, avatarUrl, 'voice-participant-avatar', rpIdentity ? null : p.identity) +
              (muted ? '<span class="voice-mute-badge">'+stageMicOffBadgeSvg()+'</span>' : '') +
            '</div>' +
            '<span class="voice-participant-name"'+(nameColor?' style="color:'+escapeHtml(nameColor)+'"':'')+'>'+escapeHtml(displayName)+'</span>' +
            (rpIdentity ? '<span class="rp-char-badge">🎭</span>' : roleBadgeHtml(acctRole, acctVerified)) +
            roleTagHtml +
          '</div>';
        }).join('')
      : (voiceChatActive
          ? '<div class="voice-bar-empty">'+voiceIconSvg()+' '+activityLabel+' activo — nadie está hablando ahora</div>'
          : '<div class="voice-bar-empty">'+voiceIconSvg()+' Sin actividad activa'+(isStaff ? ' — elige una abajo' : ' — un admin debe activar una') +'</div>');

    var controlsHtml = '';
    if(amSpeaking){
      controlsHtml =
        '<button class="voice-control-btn mic" id="btnVoiceMuteToggle" aria-label="Silenciar">'+(voiceMuted ? micOffSvg() : micOnSvg())+'</button>' +
        '<button class="voice-control-btn hangup" id="btnVoiceStepDown" type="button" aria-label="Bajar">'+hangupPhoneSvg()+'</button>';
    } else if(myRole && voiceChatActive){
      controlsHtml = '<button class="voice-control-btn up pill" id="btnVoiceJoin" type="button" aria-label="Unirme"><span>👋</span> Unirme</button>';
    } else if(myRole && !isStaff){
      controlsHtml = '<span class="voice-bar-hint">Un admin debe activar una actividad</span>';
    } else if(!myRole){
      controlsHtml = '<span class="voice-bar-hint">Únete para participar</span>';
    }

    // El header tipo "Chat de Voz" con flecha/hexágono/cerrar solo aplica al
    // modo voz (en Cine, los avatares van pegados debajo del video, sin header).
    var headerHtml = (!isCinema)
      ? '<div class="voice-stage-header">' +
          '<button class="voice-stage-title" id="btnVoiceStageToggle" type="button">' +
            voiceIconSvg()+' <span>'+activityLabel+'</span> '+chevronRightSvg() +
          '</button>' +
          '<div class="voice-stage-header-actions">' +
            (isStaff ? '<button class="icon-btn" id="btnVoiceStageOptions" type="button" aria-label="Opciones">'+hexagonSvg()+'</button>' : '') +
            '<button class="icon-btn" id="btnVoiceStageClose" type="button" aria-label="Cerrar">'+closeXSvg()+'</button>' +
          '</div>' +
        '</div>'
      : '';

    var extraControlsHtml = (!isCinema)
      ? '<button class="voice-control-btn ghost" id="btnVoiceStageList" type="button" aria-label="Miembros">'+stageListSvg()+'</button>'
      : '';
    var extraControlsHtmlEnd = (!isCinema)
      ? '<button class="voice-control-btn ghost" id="btnVoiceStageMinus" type="button" aria-label="Minimizar">'+stageMinusSvg()+'</button>' +
        '<button class="voice-control-btn ghost" id="btnVoiceStageExpand" type="button" aria-label="Expandir">'+stageExpandSvg()+'</button>'
      : '';

    el.innerHTML =
      headerHtml +
      '<div class="voice-bar-row"><div class="voice-participants-row">'+participantsHtml+'</div></div>' +
      (controlsHtml ? '<div class="voice-call-controls'+(isCinema?' cinema-mode':'')+'">'+extraControlsHtml+controlsHtml+extraControlsHtmlEnd+'</div>' : '');

    // Reaplica el aro verde a quien ya estaba hablando antes de este re-render.
    qsa('.voice-participant', el).forEach(function(pEl){
      pEl.classList.toggle('speaking', !!voiceSpeakingIdentities[pEl.getAttribute('data-identity')]);
    });

    var joinBtn = $('btnVoiceJoin'); if(joinBtn) joinBtn.addEventListener('click', raiseHandToSpeak);
    var stepDownBtn = $('btnVoiceStepDown'); if(stepDownBtn) stepDownBtn.addEventListener('click', stepDownFromSpeaking);
    var muteBtn = $('btnVoiceMuteToggle'); if(muteBtn) muteBtn.addEventListener('click', toggleVoiceMute);
    var stageToggleBtn = $('btnVoiceStageToggle'); if(stageToggleBtn) stageToggleBtn.addEventListener('click', function(){ voiceStageExpanded = !voiceStageExpanded; renderVoiceBar(); });
    var stageExpandBtn = $('btnVoiceStageExpand'); if(stageExpandBtn) stageExpandBtn.addEventListener('click', function(){ voiceStageExpanded = true; renderVoiceBar(); });
    var stageMinusBtn = $('btnVoiceStageMinus'); if(stageMinusBtn) stageMinusBtn.addEventListener('click', function(){ voiceStageExpanded = false; renderVoiceBar(); });
    var stageCloseBtn = $('btnVoiceStageClose'); if(stageCloseBtn) stageCloseBtn.addEventListener('click', function(){
      voiceStageExpanded = false;
      if(!isStaff){ toast('Solo un admin o co-admin puede apagar el chat de voz.'); return; }
      if(typeof setCommunityActivity === 'function') setCommunityActivity(null);
    });
    var stageListBtn = $('btnVoiceStageList'); if(stageListBtn) stageListBtn.addEventListener('click', function(){ openCommunityMembersView(); });
    var stageOptionsBtn = $('btnVoiceStageOptions'); if(stageOptionsBtn) stageOptionsBtn.addEventListener('click', function(){ var popup = $('activitiesPopup'); if(popup) popup.classList.toggle('open'); });
  }

  function raiseHandToSpeak(){
    if(!currentUser || !currentCommunity) return;
    var role = myCommunityRole();
    if(!role){ toast('Únete a la comunidad para poder hablar.'); return; }
    var isStaff = role === 'admin' || role === 'co_admin';
    if(!voiceChatActive && !isStaff){
      toast('Un admin o co-admin debe encender el chat de voz primero.');
      return;
    }
    var proceed = voiceRoom ? Promise.resolve() : ensureVoiceRoomConnected();
    proceed.then(function(){
      if(!voiceRoom){ toast('No se pudo conectar al chat de voz.'); return; }
      return voiceRoom.localParticipant.setMicrophoneEnabled(true);
    }).then(function(){
      voiceMuted = false;
      // Si un admin/co-admin sube el micrófono con el chat de voz apagado,
      // eso mismo lo enciende para toda la comunidad.
      if(!voiceChatActive && isStaff){
        voiceChatActive = true;
        voiceChatStartedBy = currentUser.username;
        broadcastVoiceEvent({ type:'voice_on', by: currentUser.username, role: role });
        postVoiceSystemMessage(currentUser.username + ' (' + roleLabel(role) + ') encendió el chat de voz.');
      }
      renderVoiceBar();
    }).catch(function(){
      toast('No se pudo activar tu micrófono. Revisa los permisos del navegador.');
    });
  }

  function stepDownFromSpeaking(){
    if(!voiceRoom) return;
    voiceRoom.localParticipant.setMicrophoneEnabled(false).then(function(){
      renderVoiceBar();
    });
  }

  // OJO: antes esto cambiaba voiceMuted y volvía a dibujar la barra ANTES
  // de que LiveKit confirmara el cambio real del micrófono (setMicrophoneEnabled
  // es asíncrono). Como renderVoiceBar() decide qué botones mostrar leyendo
  // voiceRoom.localParticipant.isMicrophoneEnabled (el estado real, no
  // voiceMuted), ese redibujo de más veía todavía el estado viejo y mostraba
  // el botón "Subir" en vez de los controles de hablar — o sea, parecía que
  // te había bajado del chat de voz aunque tu micrófono sí se hubiera
  // reactivado. Ahora esperamos la confirmación real antes de tocar el
  // estado y volver a dibujar.
  var voiceMuteToggleBusy = false;
  function toggleVoiceMute(){
    if(!voiceRoom || !voiceRoom.localParticipant || voiceMuteToggleBusy) return;
    var nextMuted = !voiceMuted;
    voiceMuteToggleBusy = true;
    voiceRoom.localParticipant.setMicrophoneEnabled(!nextMuted).then(function(){
      voiceMuteToggleBusy = false;
      voiceMuted = nextMuted;
      renderVoiceBar();
    }).catch(function(){
      voiceMuteToggleBusy = false;
      renderVoiceBar();
      toast('No se pudo cambiar el micrófono. Intenta de nuevo.');
    });
  }

  // Corta la conexión de audio del todo: al eliminar la comunidad, salir
  // de su membresía, o tocar la X de la burbuja flotante y confirmar.
  function leaveVoiceChat(){
    if(voiceGraceTimer){ clearTimeout(voiceGraceTimer); voiceGraceTimer = null; }
    if(voiceRoom){ try{ voiceRoom.disconnect(); }catch(_e){} voiceRoom = null; }
    voiceRoomCommunityId = null;
    voiceMuted = false;
    voiceChatActive = false;
    voiceChatStartedBy = null;
    voiceSpeakingIdentities = {};
    qsa('[data-livekit-audio]', document.body).forEach(function(mediaEl){ mediaEl.remove(); });
    communityVoiceMinimized = false;
    communityVoiceReopenFn = null;
    renderVoiceBar();
    renderCommunityVoiceFloat();
  }

  /* =========================================================
     BURBUJA FLOTANTE del chat de voz de comunidades. Antes, al
     volver a la lista de comunidades (botón "atrás") se llamaba a
     leaveVoiceChat() y te sacaba del chat de voz sin avisar — por
     ESO no aparecía ninguna burbuja: nunca se minimizaba, se
     colgaba directo. Ahora, si hay conexión de voz activa, solo se
     minimiza a esta burbuja arrastrable; leaveVoiceChat() de arriba
     solo se usa para colgar de verdad (X confirmada, salir de la
     comunidad, o eliminarla).
  ========================================================= */
  var communityVoiceMinimized = false;
  var communityVoiceReopenFn = null;
  var communityVoiceFloatPos = null;
  var communityVoiceFloatDrag = null;

  function minimizeVoiceChat(reopenFn){
    if(!voiceRoom){ return; } // nada conectado que minimizar: sí navegamos normal
    communityVoiceMinimized = true;
    communityVoiceReopenFn = reopenFn || null;
    renderCommunityVoiceFloat();
  }

  function restoreCommunityVoiceFromFloat(){
    if(!communityVoiceMinimized) return;
    communityVoiceMinimized = false;
    var reopen = communityVoiceReopenFn;
    communityVoiceReopenFn = null;
    renderCommunityVoiceFloat();
    if(reopen) reopen();
  }

  function communityVoiceFloatCurrentSpeaker(){
    var speakers = getVoiceSpeakers();
    var talking = speakers.filter(function(p){ return voiceSpeakingIdentities[p.identity]; });
    var p = talking[0] || speakers[0];
    if(!p) return null;
    var rpIdentity = voiceParticipantRoleplayIdentity(p);
    var profile = voiceParticipantProfile(p) || {};
    return {
      name: rpIdentity ? rpIdentity.name : (p.isLocal ? 'Tú' : p.name),
      avatarUrl: rpIdentity && rpIdentity.avatarUrl ? rpIdentity.avatarUrl : profile.avatarUrl,
      isSpeaking: !!voiceSpeakingIdentities[p.identity],
      uid: rpIdentity ? null : p.identity
    };
  }

  // Mientras esté minimizada, si la comunidad está en Sala de Cine el
  // "cuadradito" se agranda a un rectángulo y nos llevamos el propio
  // reproductor de video adentro (el mismo nodo, sin recrearlo, para no
  // cortar la reproducción). Al restaurar, regresa a su lugar original.
  function communityVoiceFloatIsCinema(){
    return !!(currentCommunity && currentCommunity.active_activity === 'cinema');
  }

  function ensureCommunityVoiceFloatEl(){
    var el = $('communityVoiceFloat');
    if(el) return el;
    el = document.createElement('div');
    el.id = 'communityVoiceFloat';
    el.className = 'activity-voice-float';
    el.hidden = true;
    el.innerHTML =
      '<button type="button" class="activity-voice-float-x" id="communityVoiceFloatClose" aria-label="Cerrar y salir">×</button>' +
      '<div class="activity-voice-float-body" id="communityVoiceFloatBody">' +
        '<div class="activity-voice-float-avatar" id="communityVoiceFloatAvatar"></div>' +
        '<div class="activity-voice-float-label" id="communityVoiceFloatLabel"></div>' +
        '<div class="activity-voice-float-video" id="communityVoiceFloatVideo" hidden></div>' +
      '</div>';
    document.body.appendChild(el);

    $('communityVoiceFloatClose').addEventListener('click', function(e){
      e.stopPropagation();
      if(confirm('Vas a salir del chat de voz de la comunidad. ¿Seguro que quieres colgar?')){
        leaveVoiceChat();
      }
    });
    $('communityVoiceFloatBody').addEventListener('click', function(e){
      if(communityVoiceFloatDrag && communityVoiceFloatDrag.moved) return;
      restoreCommunityVoiceFromFloat();
    });
    wireCommunityVoiceFloatDrag(el);
    return el;
  }

  function wireCommunityVoiceFloatDrag(el){
    function startDrag(clientX, clientY){
      var rect = el.getBoundingClientRect();
      communityVoiceFloatDrag = {
        startX: clientX, startY: clientY,
        startRight: window.innerWidth - rect.right,
        startBottom: window.innerHeight - rect.bottom,
        moved: false
      };
    }
    function moveDrag(clientX, clientY){
      if(!communityVoiceFloatDrag) return;
      var dx = clientX - communityVoiceFloatDrag.startX;
      var dy = clientY - communityVoiceFloatDrag.startY;
      if(Math.abs(dx) > 4 || Math.abs(dy) > 4) communityVoiceFloatDrag.moved = true;
      var right = Math.max(6, communityVoiceFloatDrag.startRight - dx);
      var bottom = Math.max(6, communityVoiceFloatDrag.startBottom - dy);
      communityVoiceFloatPos = { right: right, bottom: bottom };
      el.style.right = right + 'px';
      el.style.bottom = bottom + 'px';
    }
    function endDrag(){ communityVoiceFloatDrag = null; }
    el.addEventListener('mousedown', function(e){ if(e.target.id === 'communityVoiceFloatClose') return; startDrag(e.clientX, e.clientY); e.preventDefault(); });
    document.addEventListener('mousemove', function(e){ moveDrag(e.clientX, e.clientY); });
    document.addEventListener('mouseup', endDrag);
    el.addEventListener('touchstart', function(e){ if(e.target.id === 'communityVoiceFloatClose') return; var t = e.touches[0]; startDrag(t.clientX, t.clientY); }, { passive:true });
    document.addEventListener('touchmove', function(e){ if(!communityVoiceFloatDrag) return; var t = e.touches[0]; moveDrag(t.clientX, t.clientY); }, { passive:true });
    document.addEventListener('touchend', endDrag);
  }

  var communityCinemaHomeParent = null; // dónde vive el reproductor cuando NO está minimizado

  function renderCommunityVoiceFloat(){
    var show = communityVoiceMinimized && !!voiceRoom;
    var el = show ? ensureCommunityVoiceFloatEl() : $('communityVoiceFloat');
    if(!el) return;
    el.hidden = !show;

    var isCinema = show && communityVoiceFloatIsCinema();
    el.classList.toggle('cinema', isCinema);

    var videoSlot = $('communityVoiceFloatVideo');
    var player = $('communityCinemaPlayer');
    if(isCinema && player){
      if(!communityCinemaHomeParent) communityCinemaHomeParent = player.parentNode;
      if(videoSlot && player.parentNode !== videoSlot){ videoSlot.appendChild(player); }
      if(videoSlot) videoSlot.hidden = false;
    } else if(player && communityCinemaHomeParent && player.parentNode !== communityCinemaHomeParent){
      communityCinemaHomeParent.appendChild(player);
      if(videoSlot) videoSlot.hidden = true;
    }

    if(!show) return;

    if(communityVoiceFloatPos){
      el.style.right = communityVoiceFloatPos.right + 'px';
      el.style.bottom = communityVoiceFloatPos.bottom + 'px';
    }

    var avatarEl = $('communityVoiceFloatAvatar');
    var labelEl = $('communityVoiceFloatLabel');
    if(isCinema){
      if(avatarEl) avatarEl.hidden = true;
      if(labelEl) labelEl.hidden = true;
      return;
    }
    if(avatarEl) avatarEl.hidden = false;
    if(labelEl) labelEl.hidden = false;
    var speaker = communityVoiceFloatCurrentSpeaker();
    if(avatarEl){
      avatarEl.innerHTML = avatarSpanHtml(speaker ? speaker.name : '', speaker ? speaker.avatarUrl : null, 'activity-voice-float-avatar-inner', speaker ? speaker.uid : null);
      avatarEl.classList.toggle('speaking', !!(speaker && speaker.isSpeaking));
    }
    if(labelEl) labelEl.textContent = speaker ? speaker.name : (voiceChatActive ? 'Chat de voz activo' : 'Chat de voz');
  }

  // Gracia de 2 minutos: si alguien se va de la pestaña (cambia de app,
  // minimiza, revisa una notificación, apaga pantalla) mientras está
  // conectado al chat de voz, le damos tiempo para volver y seguir
  // hablando en el mismo lugar sin que la actividad se desconecte sola.
  // Si no vuelve en ese tiempo, se le baja el micrófono y se le
  // desconecta del chat de voz automáticamente.
  // (Antes eran solo 5s, lo que provocaba desconexiones falsas por
  // cualquier distracción corta — la actividad parecía "apagarse sola".)
  var VOICE_GRACE_MS = 120000;
  document.addEventListener('visibilitychange', function(){
    if(!voiceRoom) return;
    // Mientras la Sala de Cine está activa, NO contamos "pestaña oculta"
    // como "el usuario se fue": en iOS, poner un <video> en pantalla
    // completa nativa marca document.hidden = true aunque la persona
    // siga viendo el video en primer plano. Sin este freno, a los 5s se
    // desconectaba solo del chat de voz mientras estaba viendo algo.
    if(currentCommunity && currentCommunity.active_activity === 'cinema') return;
    if(document.hidden){
      if(voiceGraceTimer) clearTimeout(voiceGraceTimer);
      voiceGraceTimer = setTimeout(function(){
        voiceGraceTimer = null;
        if(document.hidden && voiceRoom){ leaveVoiceChat(); }
      }, VOICE_GRACE_MS);
    } else if(voiceGraceTimer){
      clearTimeout(voiceGraceTimer);
      voiceGraceTimer = null;
    }
  });

