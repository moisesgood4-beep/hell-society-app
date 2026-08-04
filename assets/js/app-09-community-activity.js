'use strict';

  /* =========================================================
     ACTIVIDAD DE LA COMUNIDAD: son dos actividades DISTINTAS,
     mutuamente excluyentes — solo una a la vez, elegida por
     admin/co-admin:
       - "voice": solo hablar (el chat de voz de siempre).
       - "cinema": ver un video (YouTube o URL directa) juntos,
         Y además pueden hablar — la voz va incluida.
     Ya no es una sala aparte: vive dentro de cada comunidad.
  ========================================================= */
  var ytPlayer = null;
  var ytApiPromise = null;
  var communityCinemaPollTimer = null;

  function loadYouTubeApi(){
    if(ytApiPromise) return ytApiPromise;
    ytApiPromise = new Promise(function(resolve){
      if(window.YT && window.YT.Player){ resolve(window.YT); return; }
      var prevReady = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = function(){ if(prevReady) prevReady(); resolve(window.YT); };
      var tag = document.createElement('script');
      tag.src = 'https://www.youtube.com/iframe_api';
      document.head.appendChild(tag);
    });
    return ytApiPromise;
  }

  function parseVideoUrl(url){
    var yt = url.match(/(?:youtube\.com\/(?:watch\?v=|embed\/|shorts\/)|youtu\.be\/)([a-zA-Z0-9_-]{6,})/);
    if(yt) return { type:'youtube', id: yt[1] };
    return { type:'direct', id:null };
  }

  function playSvg(){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><polygon points="5 3 19 12 5 21 5 3"/></svg>'; }
  function pauseSvg(){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="6" y1="4" x2="6" y2="20"/><line x1="18" y1="4" x2="18" y2="20"/></svg>'; }

  // Cambia la actividad activa de la comunidad. Tocar la misma que ya
  // está activa la apaga. Solo admin/co-admin.
  function setCommunityActivity(mode){
    if(!currentUser || !currentCommunity) return;
    var role = myCommunityRole();
    if(role !== 'admin' && role !== 'co_admin'){ toast('Solo un admin o co-admin puede cambiar la actividad.'); return; }
    var prevMode = currentCommunity.active_activity;
    // mode === null significa "apaga lo que esté activo ahora mismo" (lo usan
    // los botones X de cada actividad); si se pasa un modo puntual, tocar la
    // misma que ya está activa la apaga igual que antes.
    var newMode = (mode === null) ? null : (prevMode === mode ? null : mode);
    var closedMode = newMode ? null : (mode || prevMode);
    var patch = { active_activity: newMode };
    if(newMode === 'cinema' && prevMode !== 'cinema'){
      patch.cinema_video_url = null; patch.cinema_is_playing = false; patch.cinema_position_seconds = 0;
    }
    supabase.from('communities').update(patch).eq('id', currentCommunity.id).select().single().then(function(res){
      if(res.error){ toast('No se pudo cambiar la actividad: ' + res.error.message); return; }
      currentCommunity = res.data;
      var proceed = voiceRoom ? Promise.resolve() : ensureVoiceRoomConnected();
      proceed.then(function(){
        if(newMode){
          voiceChatActive = true;
          voiceChatStartedBy = currentUser.username;
          broadcastVoiceEvent({ type:'voice_on', by: currentUser.username, role: role });
          postVoiceSystemMessage(currentUser.username + ' (' + roleLabel(role) + ') activó ' + activityLabelFor(newMode) + '.');
        } else {
          voiceChatActive = false;
          broadcastVoiceEvent({ type:'voice_off', by: currentUser.username });
          postVoiceSystemMessage(currentUser.username + ' (' + roleLabel(role) + ') cerró ' + activityLabelFor(closedMode) + '.');
          if(voiceRoom && voiceRoom.localParticipant && voiceRoom.localParticipant.isMicrophoneEnabled){
            voiceRoom.localParticipant.setMicrophoneEnabled(false);
          }
        }
        renderCommunityDetail();
      }).catch(function(err){
        // Aunque falle la voz (ej. sin permiso de micrófono, o probando
        // el sitio como archivo local en vez de http/https), la actividad
        // ya quedó guardada arriba: igual mostramos el panel en el mismo
        // lugar en vez de dejar la pantalla rota o a medias.
        console.error('Fallo al conectar la sala de voz:', err);
        renderCommunityDetail();
      });
    }).catch(function(err){
      console.error('Fallo al cambiar la actividad de la comunidad:', err);
      toast('No se pudo cambiar la actividad. Revisa tu conexión e intenta de nuevo.');
    });
  }

  function communityCinemaPosition(c){
    var base = Number(c.cinema_position_seconds) || 0;
    if(c.cinema_is_playing && c.cinema_updated_at){
      base += (Date.now() - new Date(c.cinema_updated_at).getTime()) / 1000;
    }
    return Math.max(0, base);
  }

  function mountCommunityCinemaPlayer(){
    var wrap = $('communityCinemaPlayer');
    if(!wrap) return;
    var c = currentCommunity;
    if(!c.cinema_video_url){ wrap.innerHTML = '<div class="cinema-player-empty">Todavía no hay ningún video puesto. Pega una URL abajo.</div>'; return; }
    var startPos = communityCinemaPosition(c);
    if(c.cinema_video_type === 'youtube'){
      var parsed = parseVideoUrl(c.cinema_video_url);
      wrap.innerHTML = '<div id="ytPlayerMount"></div>';
      loadYouTubeApi().then(function(YT){
        if(!$('ytPlayerMount')) return;
        ytPlayer = new YT.Player('ytPlayerMount', {
          videoId: parsed.id,
          playerVars: { autoplay: c.cinema_is_playing ? 1 : 0, start: Math.floor(startPos) },
          events: { 'onReady': function(ev){ if(c.cinema_is_playing) ev.target.playVideo(); else ev.target.pauseVideo(); } }
        });
      });
    } else {
      wrap.innerHTML = '<video id="directVideoEl" src="'+c.cinema_video_url+'" '+(c.cinema_is_playing ? 'autoplay' : '')+' controls></video>';
      var v = $('directVideoEl');
      if(v){ v.currentTime = startPos; if(!c.cinema_is_playing) v.pause(); }
    }
  }

  function setCommunityCinemaVideo(url){
    if(!currentUser || !currentCommunity) return;
    var parsed = parseVideoUrl(url);
    supabase.from('communities').update({
      cinema_video_url: url, cinema_video_type: parsed.type, cinema_is_playing: true, cinema_position_seconds: 0, cinema_updated_at: new Date().toISOString()
    }).eq('id', currentCommunity.id).select().single().then(function(res){
      if(res.error){ toast('No se pudo poner el video: ' + res.error.message); return; }
      currentCommunity = res.data;
      renderCommunityDetail();
    });
  }

  function toggleCommunityCinemaPlayPause(){
    if(!currentUser || !currentCommunity) return;
    var c = currentCommunity;
    var newPlaying = !c.cinema_is_playing;
    var pos = communityCinemaPosition(c);
    supabase.from('communities').update({
      cinema_is_playing: newPlaying, cinema_position_seconds: pos, cinema_updated_at: new Date().toISOString()
    }).eq('id', c.id).select().single().then(function(res){
      if(res.error) return;
      currentCommunity = res.data;
      applySyncedCommunityCinemaState(res.data);
      var btn = $('btnCommunityCinemaPlayPause');
      if(btn) btn.innerHTML = res.data.cinema_is_playing ? pauseSvg() : playSvg();
    });
  }

  function applySyncedCommunityCinemaState(c){
    var pos = communityCinemaPosition(c);
    if(c.cinema_video_type === 'youtube' && ytPlayer && ytPlayer.seekTo){
      ytPlayer.seekTo(pos, true);
      if(c.cinema_is_playing) ytPlayer.playVideo(); else ytPlayer.pauseVideo();
    } else {
      var v = $('directVideoEl');
      if(v){ v.currentTime = pos; if(c.cinema_is_playing) v.play().catch(function(){}); else v.pause(); }
    }
  }

  // Revisa cada pocos segundos si alguien más cambió el video o le dio
  // play/pausa, mientras la Sala de Cine esté activa en esta comunidad.
  function pollCommunityCinemaState(){
    if(!currentCommunity || currentCommunity.active_activity !== 'cinema') return;
    supabase.from('communities').select('*').eq('id', currentCommunity.id).single().then(function(res){
      if(res.error || !res.data) return;
      var c = res.data;
      var changed = c.cinema_updated_at !== currentCommunity.cinema_updated_at || c.active_activity !== currentCommunity.active_activity;
      var videoChanged = c.cinema_video_url !== currentCommunity.cinema_video_url;
      currentCommunity = c;
      if(!changed) return;
      if(videoChanged || c.active_activity !== 'cinema'){
        renderCommunityDetail();
      } else {
        applySyncedCommunityCinemaState(c);
        var btn = $('btnCommunityCinemaPlayPause');
        if(btn) btn.innerHTML = c.cinema_is_playing ? pauseSvg() : playSvg();
      }
    });
  }


  var COMMON_EMOJIS = ['😀','😂','😅','😍','😎','🤔','😢','😡','👍','👎','🙏','🔥','💀','👻','🎉','❤️','💯','🤝','🫡','😴','😱','🥳','😏','👀'];

  function renderChatActionsPopup(){
    var popup = $('chatActionsPopup');
    if(!popup) return;
    $('chatEmojiPanel').innerHTML = '<div class="emoji-grid">' + COMMON_EMOJIS.map(function(em){
      return '<button type="button" data-emoji="'+em+'">'+em+'</button>';
    }).join('') + '</div>';

    qsa('[data-emoji]', $('chatEmojiPanel')).forEach(function(btn){
      btn.addEventListener('click', function(){
        var input = $('communityChatInput');
        if(input){ input.value += btn.getAttribute('data-emoji'); input.focus(); }
      });
    });

    var actionsBtn = $('communityChatActionsBtn');
    if(actionsBtn) actionsBtn.addEventListener('click', function(e){
      e.stopPropagation();
      $('activitiesPopup').classList.remove('open');
      popup.classList.toggle('open');
    });
    popup.addEventListener('click', function(e){ e.stopPropagation(); });

    // ---------- popup de actividades: voz / cine / encuesta ----------
    var activitiesPopup = $('activitiesPopup');
    var activitiesBtn = $('btnCommunityActivities');
    if(activitiesBtn) activitiesBtn.addEventListener('click', function(e){
      e.stopPropagation();
      popup.classList.remove('open');
      activitiesPopup.classList.toggle('open');
    });
    activitiesPopup.addEventListener('click', function(e){ e.stopPropagation(); });
    $('btnActivityPickVoice').addEventListener('click', function(){ activitiesPopup.classList.remove('open'); setCommunityActivity('voice'); });
    $('btnActivityPickCinema').addEventListener('click', function(){ activitiesPopup.classList.remove('open'); setCommunityActivity('cinema'); });
    var roleplayPickBtn = $('btnActivityPickRoleplay');
    if(roleplayPickBtn) roleplayPickBtn.addEventListener('click', function(){ activitiesPopup.classList.remove('open'); setCommunityActivity('roleplay'); });

    // ---------- "más": encuesta (y espacio para más opciones futuras) ----------
    var morePopup = $('morePopup');
    var moreBtn = $('btnCommunityMore');
    if(moreBtn) moreBtn.addEventListener('click', function(e){
      e.stopPropagation();
      activitiesPopup.classList.remove('open');
      if(morePopup) morePopup.classList.toggle('open');
    });
    if(morePopup) morePopup.addEventListener('click', function(e){ e.stopPropagation(); });
    var pollBtn = $('btnActivityPickPoll');
    if(pollBtn) pollBtn.addEventListener('click', function(){ if(morePopup) morePopup.classList.remove('open'); openCommunityPollModal(); });
    var giftBtn = morePopup ? morePopup.querySelector('[data-act="open-gift-send"]') : null;
    if(giftBtn) giftBtn.addEventListener('click', function(){ if(morePopup) morePopup.classList.remove('open'); openGiftSend('community', currentCommunity.id, null, null); });

    // ---------- imagen ----------
    var imageBtn = $('btnCommunityImage');
    var imageInput = $('communityImageInput');
    if(imageBtn) imageBtn.addEventListener('click', function(e){ e.stopPropagation(); imageInput.click(); });
    if(imageInput) imageInput.addEventListener('change', function(){
      var file = imageInput.files[0];
      if(file) sendCommunityImage(file);
      imageInput.value = '';
    });

    // ---------- audio (grabar y enviar) ----------
    var audioBtn = $('btnCommunityAudio');
    if(audioBtn) audioBtn.addEventListener('click', function(e){ e.stopPropagation(); toggleCommunityAudioRecording(); });
  }

  document.addEventListener('click', function(){
    var popup = $('chatActionsPopup');
    if(popup) popup.classList.remove('open');
    var activitiesPopup = $('activitiesPopup');
    if(activitiesPopup) activitiesPopup.classList.remove('open');
    var morePopupEl = $('morePopup');
    if(morePopupEl) morePopupEl.classList.remove('open');
    var cinemaPopup = $('cinemaOptionsPopup');
    if(cinemaPopup) cinemaPopup.classList.remove('open');
  });

