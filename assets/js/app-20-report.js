'use strict';

  /* =========================================================
     MENÚ DE TRES PUNTITOS (⋮) — Compartir / Reportar.
     Componente global reutilizable: se agrega junto a cualquier
     mensaje, publicación, perfil, marco o burbuja del sitio con
     kebabMenuHtml(targetType, targetId). Todos los usuarios lo ven.
     Un solo listener delegado en document maneja abrir/cerrar el
     menú y las dos acciones (compartir y reportar) sin importar en
     qué pantalla estén, así que agregar el botón en un lugar nuevo
     es solo pegar kebabMenuHtml(...) en el HTML de esa tarjeta.

     Reportar pide 2 capturas de pantalla + un motivo, y exige
     aceptar que un reporte falso/sin pruebas puede tener sanciones
     antes de dejar enviar. Se sube todo a la tabla "reports" y
     reusa el mismo bucket de Storage que ya usa el resto del sitio
     (uploadFiles, definida en app-01-core.js).

     Requiere en Supabase (crear una sola vez, ver notas al final
     de este archivo):
       - Tabla "reports" con RLS de insert para usuarios logueados.
  ========================================================= */

  var REPORT_LABELS = {
    message: 'este mensaje',
    post: 'esta publicación',
    profile: 'este perfil',
    frame: 'este marco',
    bubble: 'esta burbuja',
    community: 'esta comunidad'
  };

  function kebabMenuHtml(targetType, targetId){
    if(!targetId) return '';
    return '' +
      '<div class="kebab-menu" data-kebab-menu>' +
        '<button type="button" class="icon-btn kebab-btn" data-kebab-toggle data-target-type="'+escapeHtml(targetType)+'" data-target-id="'+escapeHtml(String(targetId))+'" aria-label="Más opciones" onclick="event.stopPropagation()">⋮</button>' +
        '<div class="kebab-dropdown" hidden>' +
          '<button type="button" class="kebab-item" data-kebab-action="share">🔗 Compartir</button>' +
          '<button type="button" class="kebab-item kebab-item-danger" data-kebab-action="report">🚩 Reportar</button>' +
        '</div>' +
      '</div>';
  }

  function closeAllKebabDropdowns(){
    qsa('.kebab-dropdown').forEach(function(dd){ dd.hidden = true; });
  }

  function shareTarget(targetType, targetId){
    var url = location.origin + location.pathname + '#'+targetType+'='+encodeURIComponent(targetId);
    if(navigator.share){ navigator.share({ url: url }).catch(function(){}); }
    else if(navigator.clipboard){ navigator.clipboard.writeText(url).then(function(){ toast('Enlace copiado.'); }); }
    else toast(url);
  }

  var reportTarget = null; // { type, id }
  var reportFiles = { 1:null, 2:null };

  function openReportModal(targetType, targetId){
    if(!currentUser){ toast('Inicia sesión para reportar.'); return; }
    reportTarget = { type: targetType, id: targetId };
    reportFiles = { 1:null, 2:null };
    var label = REPORT_LABELS[targetType] || 'esto';
    $('reportModalTitle').textContent = 'Reportar ' + label;
    $('reportReason').value = '';
    $('reportAccept').checked = false;
    $('reportShot1').value = '';
    $('reportShot2').value = '';
    $('reportShot1Name').textContent = 'Sin archivo';
    $('reportShot2Name').textContent = 'Sin archivo';
    updateReportSubmitState();
    $('reportBackdrop').classList.add('open');
  }

  function updateReportSubmitState(){
    var btn = $('reportSubmitBtn');
    if(!btn) return;
    var reasonOk = $('reportReason').value.trim().length >= 10;
    var ok = !!reportFiles[1] && !!reportFiles[2] && reasonOk && $('reportAccept').checked;
    btn.disabled = !ok;
  }

  function submitReport(){
    if(!reportTarget || !currentUser) return;
    var btn = $('reportSubmitBtn');
    btn.disabled = true;
    btn.textContent = 'Enviando...';
    uploadFiles([reportFiles[1], reportFiles[2]], 'reports/' + currentUser.id).then(function(uploaded){
      return supabase.from('reports').insert({
        reporter_id: currentUser.id,
        target_type: reportTarget.type,
        target_id: String(reportTarget.id),
        reason: $('reportReason').value.trim(),
        screenshot1_url: uploaded[0] ? uploaded[0].url : null,
        screenshot2_url: uploaded[1] ? uploaded[1].url : null
      });
    }).then(function(res){
      if(res && res.error) throw res.error;
      toast('Reporte enviado. El equipo lo va a revisar.');
      $('reportBackdrop').classList.remove('open');
    }).catch(function(err){
      console.error('[submitReport]', err);
      toast('No se pudo enviar el reporte' + (err && err.message ? (': '+err.message) : '.'));
    }).then(function(){
      btn.disabled = false;
      btn.textContent = 'Enviar reporte';
      updateReportSubmitState();
    });
  }

  // Delegado global: un solo listener para CUALQUIER menú de tres
  // puntitos que exista o que se agregue después (mensajes nuevos,
  // publicaciones cargadas por scroll, etc.) sin tener que re-enganchar
  // nada cada vez que se repinta una lista.
  // Fase de CAPTURA (el 3er argumento "true"), a propósito: muchas
  // tarjetas (post-card, la ZCard entera) tienen su propio click en
  // fase de burbuja que navega a otra pantalla (abrir el hilo, ir al
  // perfil completo...). Si este listener también fuera de burbuja en
  // document, esas tarjetas siempre se enterarían del click PRIMERO
  // (están más cerca del botón) y navegarían antes de que este
  // listener alcanzara a hacer stopPropagation. En captura, document
  // se entera ANTES que cualquier tarjeta intermedia, así que puede
  // frenar la propagación a tiempo.
  document.addEventListener('click', function(e){
    var toggle = e.target.closest('[data-kebab-toggle]');
    if(toggle){
      e.stopPropagation();
      var dd = toggle.parentElement.querySelector('.kebab-dropdown');
      var wasOpen = dd && !dd.hidden;
      closeAllKebabDropdowns();
      if(dd) dd.hidden = wasOpen;
      return;
    }
    var action = e.target.closest('[data-kebab-action]');
    if(action){
      e.stopPropagation();
      var menu = action.closest('[data-kebab-menu]');
      var toggleBtn = menu.querySelector('[data-kebab-toggle]');
      var targetType = toggleBtn.getAttribute('data-target-type');
      var targetId = toggleBtn.getAttribute('data-target-id');
      closeAllKebabDropdowns();
      if(action.getAttribute('data-kebab-action') === 'share') shareTarget(targetType, targetId);
      else openReportModal(targetType, targetId);
      return;
    }
    if(!e.target.closest('.kebab-dropdown')) closeAllKebabDropdowns();
  }, true);

  document.addEventListener('DOMContentLoaded', function(){
    var shot1 = $('reportShot1'), shot2 = $('reportShot2');
    if(shot1) shot1.addEventListener('change', function(){
      reportFiles[1] = shot1.files[0] || null;
      $('reportShot1Name').textContent = reportFiles[1] ? reportFiles[1].name : 'Sin archivo';
      updateReportSubmitState();
    });
    if(shot2) shot2.addEventListener('change', function(){
      reportFiles[2] = shot2.files[0] || null;
      $('reportShot2Name').textContent = reportFiles[2] ? reportFiles[2].name : 'Sin archivo';
      updateReportSubmitState();
    });
    var reason = $('reportReason');
    if(reason) reason.addEventListener('input', updateReportSubmitState);
    var accept = $('reportAccept');
    if(accept) accept.addEventListener('change', updateReportSubmitState);
    var submitBtn = $('reportSubmitBtn');
    if(submitBtn) submitBtn.addEventListener('click', submitReport);
    var closeBtn = $('reportClose');
    if(closeBtn) closeBtn.addEventListener('click', function(){ $('reportBackdrop').classList.remove('open'); });
    var backdrop = $('reportBackdrop');
    if(backdrop) backdrop.addEventListener('click', function(e){ if(e.target===this) this.classList.remove('open'); });
  });

  /* ---------------------------------------------------------
     CONFIGURACIÓN NECESARIA EN SUPABASE (una sola vez, en el
     SQL Editor del proyecto):

     create table public.reports (
       id uuid primary key default gen_random_uuid(),
       reporter_id uuid references public.profiles(id),
       target_type text not null,
       target_id text not null,
       reason text not null,
       screenshot1_url text,
       screenshot2_url text,
       status text not null default 'pending',
       created_at timestamptz not null default now()
     );

     alter table public.reports enable row level security;

     create policy "Usuarios autenticados pueden reportar"
       on public.reports for insert
       to authenticated
       with check (reporter_id = auth.uid());

     create policy "Solo admins pueden ver reportes"
       on public.reports for select
       to authenticated
       using (exists (
         select 1 from public.profiles
         where id = auth.uid() and role = 'admin'
       ));

     El bucket de Storage usado (uploadFiles -> "attachments") ya
     existe porque lo usa el resto del sitio, así que las capturas
     de pantalla del reporte no necesitan nada nuevo ahí.
  --------------------------------------------------------- */
