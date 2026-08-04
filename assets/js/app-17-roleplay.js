'use strict';

  /* =========================================================
     ROLEPLAY: actividad de grupos privados Y de comunidades
     públicas (igual patrón que la Sala de Cine,
     active_activity === 'roleplay' en private_groups o en
     communities). Los admins/co-admins crean personajes
     (hexágonos con foto); cualquier miembro puede "tomar" un
     personaje libre para hablar en el chat con su foto y nombre
     en vez de los suyos. El chat de voz de siempre se reusa tal
     cual, solo se puede apagar/prender desde "Ajustes → Audio".

     rpScope indica dónde está montado el Roleplay ahora mismo:
     'group' (grupo privado) o 'community' (comunidad pública).
     RP_SCOPES centraliza todo lo que cambia entre uno y otro
     (nombre de tablas, id de contenedor en el DOM, cómo obtener
     la entidad actual, etc.) para no duplicar la lógica del panel.
  ========================================================= */
  var rpScope = 'group';
  var rpEntity = null;
  var rpMyRole = null;
  var rpCharacters = [];
  var rpClaims = [];           // [{ group_id|community_id, character_id, user_id, claimed_at }]
  var rpPollTimer = null;
  var rpOpenInfoId = null;
  var rpSettingsTab = 'characters';

  var RP_SCOPES = {
    group: {
      entityTable: 'private_groups',
      characterTable: 'group_characters',
      claimTable: 'group_character_claims',
      entityIdField: 'group_id',
      wrapId: 'groupRoleplayWrap',
      closeConfirmMsg: '¿Apagar el Roleplay? Se dejará de ver para todo el grupo.',
      offLabel: 'todo el grupo',
      setActivity: function(mode){ if(typeof setGroupActivity === 'function') setGroupActivity(mode); },
      getCurrentEntity: function(){ return (typeof currentGroup !== 'undefined') ? currentGroup : null; },
      syncCurrentEntity: function(patch){ if(typeof currentGroup !== 'undefined' && currentGroup) Object.assign(currentGroup, patch); }
    },
    community: {
      entityTable: 'communities',
      characterTable: 'community_characters',
      claimTable: 'community_character_claims',
      entityIdField: 'community_id',
      wrapId: 'communityRoleplayWrap',
      closeConfirmMsg: '¿Apagar el Roleplay? Se dejará de ver para toda la comunidad.',
      offLabel: 'toda la comunidad',
      setActivity: function(mode){ if(typeof setCommunityActivity === 'function') setCommunityActivity(mode); },
      getCurrentEntity: function(){ return (typeof currentCommunity !== 'undefined') ? currentCommunity : null; },
      syncCurrentEntity: function(patch){ if(typeof currentCommunity !== 'undefined' && currentCommunity) Object.assign(currentCommunity, patch); }
    }
  };

  function rpConf(){ return RP_SCOPES[rpScope] || RP_SCOPES.group; }

  function rpIsStaff(){ return rpMyRole === 'admin' || rpMyRole === 'co_admin'; }

  function rpClaimByCharacter(charId){
    return rpClaims.filter(function(c){ return c.character_id === charId; })[0] || null;
  }
  function rpMyClaim(){
    if(!currentUser) return null;
    return rpClaims.filter(function(c){ return c.user_id === currentUser.id; })[0] || null;
  }
  function rpCharacterById(id){
    return rpCharacters.filter(function(c){ return c.id === id; })[0] || null;
  }

  // Usado por app-08-groups.js / app-06-communities.js al enviar un
  // mensaje: si tengo un personaje activo, el mensaje se firma con su
  // foto y su nombre.
  function myActiveRoleplayCharacter(){
    var claim = rpMyClaim();
    if(!claim) return null;
    return rpCharacterById(claim.character_id);
  }

  // Usado por app-11-voice-activities.js / app-10-voice.js: si quien
  // está hablando en el chat de voz tiene un personaje activo en el
  // Roleplay, el chat de voz muestra su foto y nombre en vez de los
  // reales. scope es opcional; si no se pasa, usa el scope actualmente
  // montado (rpScope).
  function roleplayVoiceIdentityFor(userId, scope){
    if(scope && scope !== rpScope) return null;
    var entity = rpConf().getCurrentEntity();
    if(!rpEntity || !entity || entity.active_activity !== 'roleplay') return null;
    var claim = rpClaims.filter(function(c){ return c.user_id === userId; })[0];
    if(!claim) return null;
    var ch = rpCharacterById(claim.character_id);
    if(!ch) return null;
    return { name: ch.name, avatarUrl: ch.avatar_url || null };
  }
  window.roleplayVoiceIdentityFor = roleplayVoiceIdentityFor;

  // entity: el grupo o la comunidad actual. role: mi rol ahí.
  // scope: 'group' (default, compatibilidad hacia atrás) o 'community'.
  function initRoleplayPanel(entity, role, scope){
    rpScope = scope === 'community' ? 'community' : 'group';
    rpEntity = entity;
    rpMyRole = role;
    rpOpenInfoId = null;
    loadRoleplayData().then(renderRoleplayWrap);
    if(rpPollTimer) clearInterval(rpPollTimer);
    rpPollTimer = setInterval(function(){
      var current = rpConf().getCurrentEntity();
      if(!rpEntity || !current || current.active_activity !== 'roleplay') return;
      loadRoleplayData().then(renderRoleplayWrap);
    }, 5000);
  }

  function stopRoleplayPanel(){
    if(rpPollTimer){ clearInterval(rpPollTimer); rpPollTimer = null; }
    rpEntity = null; rpMyRole = null; rpCharacters = []; rpClaims = []; rpOpenInfoId = null;
  }

  function loadRoleplayData(){
    if(!rpEntity) return Promise.resolve();
    var conf = rpConf();
    var filter = {}; filter[conf.entityIdField] = rpEntity.id;
    return Promise.all([
      supabase.from(conf.characterTable).select('*').eq(conf.entityIdField, rpEntity.id).order('created_at', {ascending:true}),
      supabase.from(conf.claimTable).select('*').eq(conf.entityIdField, rpEntity.id)
    ]).then(function(results){
      rpCharacters = results[0].error ? [] : (results[0].data || []);
      rpClaims = results[1].error ? [] : (results[1].data || []);
    });
  }

  function rpPlusSvg(){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="12" y1="5" x2="12" y2="19"/><line x1="5" y1="12" x2="19" y2="12"/></svg>'; }
  function rpGearSvg(){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 0 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/></svg>'; }
  function rpXSvg(){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><line x1="5" y1="5" x2="19" y2="19"/><line x1="19" y1="5" x2="5" y2="19"/></svg>'; }
  function rpPencilSvg(){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>'; }
  function rpTrashSvg(){ return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><polyline points="3 6 5 6 21 6"/><path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6"/><path d="M10 11v6"/><path d="M14 11v6"/><path d="M9 6V4a2 2 0 0 1 2-2h2a2 2 0 0 1 2 2v2"/></svg>'; }

  // Cada personaje agarra un color fijo (según su id) de esta paleta
  // variada, para que el grid de hexágonos se vea colorido como el de
  // referencia, en vez de que todos tengan el mismo tono.
  var RP_HEX_COLORS = ['#f0ab54','#22d3ee','#b0362e','#2563eb','#16a34a','#ec4899','#a855f7','#eab308'];
  function rpCharColor(seed){
    var h = 0;
    for(var i=0;i<(seed||'').length;i++){ h = (h*31 + seed.charCodeAt(i)) % 997; }
    return RP_HEX_COLORS[h % RP_HEX_COLORS.length];
  }

  function renderRoleplayWrap(){
    var wrap = $(rpConf().wrapId);
    if(!wrap || !rpEntity) return;
    var isStaff = rpIsStaff();
    var myClaim = rpMyClaim();

    var hexesHtml = rpCharacters.map(function(ch){
      var claim = rpClaimByCharacter(ch.id);
      var isMine = !!(myClaim && myClaim.character_id === ch.id);
      var color = rpCharColor(ch.id || ch.name);
      var bgStyle = ch.avatar_url ? ' style="background-image:url(&quot;'+encodeURI(ch.avatar_url).replace(/"/g,'%22').replace(/\'/g,'%27')+'&quot;)'+(isMine?'':';box-shadow:0 0 0 2px '+color+', 0 0 12px '+hexToRgba(color,.5))+'"' : (isMine ? '' : ' style="box-shadow:0 0 0 2px '+color+', 0 0 12px '+hexToRgba(color,.5)+'"');
      var tagHtml = claim ? '<div class="rp-hex-claimed-tag">'+(isMine ? 'Tu personaje' : 'En uso')+'</div>' : '<div class="rp-hex-claimed-tag">Libre</div>';
      return '<div class="rp-hex-item" data-char-id="'+escapeHtml(ch.id)+'">' +
        (isStaff ? '<button type="button" class="rp-hex-edit-btn" data-act="edit" data-char="'+escapeHtml(ch.id)+'" aria-label="Editar personaje">'+rpPencilSvg()+'</button>' : '') +
        '<button type="button" class="rp-hex'+(isMine?' rp-hex-mine':'')+'"'+bgStyle+' data-act="open-claim" data-char="'+escapeHtml(ch.id)+'" aria-label="'+escapeHtml(ch.name)+'">' +
          (ch.avatar_url ? '' : '<span class="rp-hex-placeholder">'+escapeHtml(initials(ch.name))+'</span>') +
        '</button>' +
        '<div class="rp-hex-label" style="background:'+hexToRgba(color,.16)+';border-color:'+hexToRgba(color,.45)+';color:'+color+'">'+escapeHtml(ch.name)+'</div>' +
        tagHtml +
      '</div>';
    }).join('');

    var addHexHtml = isStaff ?
      '<div class="rp-hex-item">' +
        '<button type="button" class="rp-hex rp-hex-add" data-act="add" aria-label="Crear personaje">'+rpPlusSvg()+'</button>' +
        '<div class="rp-hex-label">Nuevo</div>' +
      '</div>' : '';

    var emptyHint = (!rpCharacters.length && !isStaff)
      ? '<p class="rp-empty-hint">Todavía no hay personajes en este Roleplay. Un admin o co-admin puede crear el primero.</p>' : '';

    var myCharBarHtml = '';
    if(myClaim){
      var myCh = rpCharacterById(myClaim.character_id);
      if(myCh){
        // En comunidades ya no hay una barra de chat de voz aparte durante
        // el Roleplay: el mic (encender/silenciar/bajar) vive aquí, pegado
        // al personaje que estás usando.
        var micHtml = '';
        if(rpScope === 'community' && typeof voiceRoom !== 'undefined'){
          var amSpeakingNow = !!(voiceRoom && voiceRoom.localParticipant && voiceRoom.localParticipant.isMicrophoneEnabled);
          if(amSpeakingNow){
            micHtml =
              '<button type="button" class="icon-btn rp-mic-btn" data-act="rp-mic-toggle" aria-label="Silenciar">'+(voiceMuted ? micOffSvg() : micOnSvg())+'</button>' +
              '<button type="button" class="icon-btn rp-mic-btn" data-act="rp-mic-down" aria-label="Bajar micrófono">'+downArrowSvg()+'</button>';
          } else {
            micHtml = '<button type="button" class="icon-btn rp-mic-btn" data-act="rp-mic-up" aria-label="Encender micrófono">'+micOffSvg()+'</button>';
          }
        }
        myCharBarHtml = '<div class="rp-my-char-bar">' +
          avatarSpanHtml(myCh.name, myCh.avatar_url) +
          '<span>Estás hablando como <span class="rp-char-tag">'+escapeHtml(myCh.name)+'</span></span>' +
          micHtml +
          '<button type="button" data-act="release">Dejar personaje</button>' +
        '</div>';
      }
    }

    wrap.innerHTML =
      '<div class="roleplay-topbar">' +
        '<div class="roleplay-topbar-title">🎭 Roleplay</div>' +
        (isStaff ?
          '<div style="position:relative;">' +
            '<button class="icon-btn" type="button" id="btnRpSettings" aria-label="Ajustes del Roleplay">'+rpGearSvg()+'</button>' +
            '<div class="rp-settings-popup" id="rpSettingsPopup">' +
              '<div class="chat-actions-tabs">' +
                '<button type="button" class="chat-actions-tab'+(rpSettingsTab==='characters'?' active':'')+'" data-rptab="characters">Personajes</button>' +
                '<button type="button" class="chat-actions-tab'+(rpSettingsTab==='audio'?' active':'')+'" data-rptab="audio">Audio</button>' +
              '</div>' +
              '<div class="rp-settings-body" id="rpSettingsBody"></div>' +
            '</div>' +
          '</div>'
        : '') +
        (isStaff ? '<button class="icon-btn rp-close-btn" type="button" id="btnRpClose" aria-label="Apagar Roleplay" title="Apagar Roleplay">'+rpXSvg()+'</button>' : '') +
      '</div>' +
      '<div class="rp-hex-grid">' + hexesHtml + addHexHtml + '</div>' +
      emptyHint + myCharBarHtml;

    renderRpSettingsBody();
    wireRoleplayEvents(wrap);
  }

  function renderRpSettingsBody(){
    var body = $('rpSettingsBody');
    if(!body) return;
    if(rpSettingsTab === 'characters'){
      var rows = rpCharacters.map(function(ch){
        return '<div class="rp-char-row">' +
          avatarSpanHtml(ch.name, ch.avatar_url) +
          '<span class="rp-char-row-name">'+escapeHtml(ch.name)+'</span>' +
          '<div class="rp-char-row-actions">' +
            '<button type="button" data-act="edit" data-char="'+escapeHtml(ch.id)+'" aria-label="Editar">'+rpPencilSvg()+'</button>' +
            '<button type="button" class="rp-del" data-act="delete" data-char="'+escapeHtml(ch.id)+'" aria-label="Eliminar">'+rpTrashSvg()+'</button>' +
          '</div>' +
        '</div>';
      }).join('');
      body.innerHTML = (rows || '<p class="rp-audio-hint">Todavía no hay personajes.</p>') +
        '<button type="button" class="rp-add-char-btn" id="btnRpAddCharacter">'+rpPlusSvg()+' Agregar personaje</button>';
    } else {
      var enabled = rpEntity.roleplay_voice_enabled !== false;
      body.innerHTML =
        '<label class="toggle-row"><span>Permitir chat de voz mientras el Roleplay está activo</span><input type="checkbox" id="rpVoiceToggle"'+(enabled?' checked':'')+'></label>' +
        '<p class="rp-audio-hint">Solo un admin o co-admin puede cambiar esto. Los usuarios siempre pueden entrar y jugar al Roleplay, esto solo prende o apaga el chat de voz mientras tanto.</p>';
    }
  }

  function wireRoleplayEvents(wrap){
    wrap.addEventListener('click', function(e){
      var btn = e.target.closest('[data-act]');
      if(!btn) return;
      e.stopPropagation();
      var act = btn.getAttribute('data-act');
      var charId = btn.getAttribute('data-char');
      if(act === 'open-claim'){
        openCharacterClaimModal(charId);
      } else if(act === 'add'){
        openCharacterModal(null);
      } else if(act === 'edit'){
        openCharacterModal(rpCharacterById(charId));
      } else if(act === 'delete'){
        deleteCharacterConfirm(charId);
      } else if(act === 'claim'){
        claimRoleplayCharacter(charId);
      } else if(act === 'release'){
        releaseRoleplayCharacter();
      } else if(act === 'rp-mic-up'){
        if(typeof raiseHandToSpeak === 'function') raiseHandToSpeak();
      } else if(act === 'rp-mic-toggle'){
        if(typeof toggleVoiceMute === 'function') toggleVoiceMute();
      } else if(act === 'rp-mic-down'){
        if(typeof stepDownFromSpeaking === 'function') stepDownFromSpeaking();
      }
    });

    var settingsBtn = $('btnRpSettings'), settingsPopup = $('rpSettingsPopup');
    if(settingsBtn) settingsBtn.addEventListener('click', function(e){ e.stopPropagation(); settingsPopup.classList.toggle('open'); });
    if(settingsPopup) settingsPopup.addEventListener('click', function(e){ e.stopPropagation(); });
    qsa('.chat-actions-tab', wrap).forEach(function(tabBtn){
      tabBtn.addEventListener('click', function(e){
        e.stopPropagation();
        rpSettingsTab = tabBtn.getAttribute('data-rptab');
        qsa('.chat-actions-tab', wrap).forEach(function(t){ t.classList.remove('active'); });
        tabBtn.classList.add('active');
        renderRpSettingsBody();
      });
    });
    var addBtn = $('btnRpAddCharacter');
    if(addBtn) addBtn.addEventListener('click', function(){ openCharacterModal(null); });
    var voiceToggle = $('rpVoiceToggle');
    if(voiceToggle) voiceToggle.addEventListener('change', function(){ setRoleplayVoiceEnabled(voiceToggle.checked); });
    var closeBtn = $('btnRpClose');
    if(closeBtn) closeBtn.addEventListener('click', function(){
      if(confirm(rpConf().closeConfirmMsg)) rpConf().setActivity(null);
    });
  }

  document.addEventListener('click', function(){
    var p = $('rpSettingsPopup');
    if(p) p.classList.remove('open');
  });

  /* ---------- modal de confirmación al tocar un personaje ---------- */
  var rpClaimModalCharId = null;

  function openCharacterClaimModal(charId){
    var ch = rpCharacterById(charId);
    if(!ch) return;
    rpClaimModalCharId = charId;
    renderCharacterClaimModal();
    $('rpClaimBackdrop').classList.add('open');
  }
  function closeCharacterClaimModal(){
    var b = $('rpClaimBackdrop'); if(b) b.classList.remove('open');
    rpClaimModalCharId = null;
  }
  function renderCharacterClaimModal(){
    var body = $('rpClaimModalBody');
    var ch = rpCharacterById(rpClaimModalCharId);
    if(!body || !ch) return;
    var claim = rpClaimByCharacter(ch.id);
    var myClaim = rpMyClaim();
    var isMine = !!(myClaim && myClaim.character_id === ch.id);
    var bgStyle = ch.avatar_url ? ' style="background-image:url(&quot;'+encodeURI(ch.avatar_url).replace(/"/g,'%22').replace(/\'/g,'%27')+'&quot;)"' : '';
    var actionHtml = '';
    if(isMine){
      actionHtml = '<button type="button" class="terminal-btn full-width" id="rpClaimModalAccept" data-act="release">Dejar personaje</button>';
    } else if(!claim){
      actionHtml = '<button type="button" class="terminal-btn full-width" id="rpClaimModalAccept" data-act="claim">Aceptar y hablar como '+escapeHtml(ch.name)+'</button>';
    } else {
      actionHtml = '<p class="rp-audio-hint">Alguien más está usando este personaje ahora mismo.</p>';
    }
    body.innerHTML =
      '<div class="rp-hex rp-claim-modal-hex"'+bgStyle+'>'+(ch.avatar_url ? '' : '<span class="rp-hex-placeholder">'+escapeHtml(initials(ch.name))+'</span>')+'</div>' +
      '<h4 class="rp-claim-modal-name">'+escapeHtml(ch.name)+'</h4>' +
      (ch.age ? '<div class="rp-info-age">Edad: '+escapeHtml(ch.age)+'</div>' : '') +
      (ch.info ? '<p class="rp-info-text">'+escapeHtml(ch.info)+'</p>' : '') +
      (ch.extra_info ? '<p class="rp-info-extra">'+escapeHtml(ch.extra_info)+'</p>' : '') +
      '<div class="rp-claim-modal-actions">'+actionHtml+'</div>';
    var acceptBtn = $('rpClaimModalAccept');
    if(acceptBtn) acceptBtn.addEventListener('click', function(){
      var act = acceptBtn.getAttribute('data-act');
      if(act === 'claim') claimRoleplayCharacter(ch.id);
      else if(act === 'release') releaseRoleplayCharacter();
      closeCharacterClaimModal();
    });
  }
  $('rpClaimClose').addEventListener('click', closeCharacterClaimModal);
  $('rpClaimBackdrop').addEventListener('click', function(e){ if(e.target===this) closeCharacterClaimModal(); });

  /* ---------- crear / editar / borrar personajes ---------- */
  function openCharacterModal(char){
    $('rpCharacterForm').reset();
    $('rpCharacterId').value = char ? char.id : '';
    $('rpCharacterModalTitle').textContent = char ? 'Editar personaje' : 'Nuevo personaje';
    $('rpCharacterSubmitBtn').textContent = char ? 'Guardar cambios' : 'Crear personaje';
    if(char){
      $('rpCharacterName').value = char.name || '';
      $('rpCharacterAge').value = char.age || '';
      $('rpCharacterInfo').value = char.info || '';
      $('rpCharacterExtra').value = char.extra_info || '';
    }
    $('rpCharacterBackdrop').classList.add('open');
  }
  function closeCharacterModal(){ $('rpCharacterBackdrop').classList.remove('open'); $('rpCharacterForm').reset(); }
  $('rpCharacterClose').addEventListener('click', closeCharacterModal);
  $('rpCharacterBackdrop').addEventListener('click', function(e){ if(e.target===this) closeCharacterModal(); });

  $('rpCharacterForm').addEventListener('submit', function(e){
    e.preventDefault();
    if(!currentUser || !rpEntity) return;
    var conf = rpConf();
    var id = $('rpCharacterId').value || null;
    var name = $('rpCharacterName').value.trim();
    if(!name) return;
    var age = $('rpCharacterAge').value.trim();
    var info = $('rpCharacterInfo').value.trim();
    var extra = $('rpCharacterExtra').value.trim();
    var avatarFile = $('rpCharacterAvatar').files[0];
    var btn = $('rpCharacterSubmitBtn');
    btn.disabled = true; btn.textContent = 'Guardando...';

    var uploadAvatar = avatarFile ? uploadFiles([avatarFile], 'roleplay/' + rpEntity.id) : Promise.resolve([]);
    uploadAvatar.then(function(uploaded){
      var avatarUrl = uploaded[0] ? uploaded[0].url : null;
      var patch = { name: name, age: age || null, info: info || null, extra_info: extra || null };
      if(avatarUrl) patch.avatar_url = avatarUrl;

      var query;
      if(id){
        query = supabase.from(conf.characterTable).update(patch).eq('id', id).select().single();
      } else {
        patch[conf.entityIdField] = rpEntity.id;
        patch.created_by = currentUser.id;
        query = supabase.from(conf.characterTable).insert(patch).select().single();
      }
      return query;
    }).then(function(res){
      btn.disabled = false; btn.textContent = id ? 'Guardar cambios' : 'Crear personaje';
      if(res.error){ toast('No se pudo guardar el personaje: ' + res.error.message); return; }
      closeCharacterModal();
      toast(id ? 'Personaje actualizado.' : 'Personaje creado.');
      loadRoleplayData().then(renderRoleplayWrap);
    }).catch(function(){
      toast('No se pudo subir la foto del personaje.');
      btn.disabled = false; btn.textContent = id ? 'Guardar cambios' : 'Crear personaje';
    });
  });

  function deleteCharacterConfirm(charId){
    var ch = rpCharacterById(charId);
    if(!ch) return;
    if(!confirm('¿Eliminar a "'+ch.name+'"? Esto también libera a quien lo esté usando.')) return;
    supabase.from(rpConf().characterTable).delete().eq('id', charId).then(function(res){
      if(res.error){ toast('No se pudo eliminar: ' + res.error.message); return; }
      toast('Personaje eliminado.');
      loadRoleplayData().then(renderRoleplayWrap);
    });
  }

  /* ---------- tomar / dejar un personaje ---------- */
  function claimRoleplayCharacter(charId){
    if(!currentUser || !rpEntity) return;
    var conf = rpConf();
    var existing = rpMyClaim();
    var doInsert = function(){
      var row = { character_id: charId, user_id: currentUser.id };
      row[conf.entityIdField] = rpEntity.id;
      supabase.from(conf.claimTable).insert(row).then(function(res){
        if(res.error){ toast('Ese personaje ya lo está usando alguien más.'); loadRoleplayData().then(renderRoleplayWrap); return; }
        rpOpenInfoId = null;
        toast('Ahora estás hablando como '+(rpCharacterById(charId)?rpCharacterById(charId).name:'ese personaje')+'.');
        loadRoleplayData().then(renderRoleplayWrap);
      });
    };
    if(existing){
      supabase.from(conf.claimTable).delete().eq('character_id', existing.character_id).then(doInsert);
    } else {
      doInsert();
    }
  }

  function releaseRoleplayCharacter(){
    if(!currentUser || !rpEntity) return;
    var existing = rpMyClaim();
    if(!existing) return;
    supabase.from(rpConf().claimTable).delete().eq('character_id', existing.character_id).then(function(res){
      if(res.error){ toast('No se pudo soltar el personaje: ' + res.error.message); return; }
      rpOpenInfoId = null;
      toast('Dejaste el personaje.');
      loadRoleplayData().then(renderRoleplayWrap);
    });
  }

  /* ---------- ajustes de audio ---------- */
  function setRoleplayVoiceEnabled(enabled){
    if(!currentUser || !rpEntity || !rpIsStaff()) return;
    var conf = rpConf();
    supabase.from(conf.entityTable).update({ roleplay_voice_enabled: enabled }).eq('id', rpEntity.id).select().single().then(function(res){
      if(res.error){ toast('No se pudo cambiar el audio del Roleplay: ' + res.error.message); return; }
      rpEntity.roleplay_voice_enabled = res.data.roleplay_voice_enabled;
      conf.syncCurrentEntity({ roleplay_voice_enabled: res.data.roleplay_voice_enabled });
      toast(enabled ? 'Chat de voz permitido en el Roleplay.' : 'Chat de voz apagado en el Roleplay.');
    });
  }
