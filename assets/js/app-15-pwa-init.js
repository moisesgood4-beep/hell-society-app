'use strict';

  /* =========================================================
     PWA: registra el service worker y expone un botón real
     de "Instalar app" (Chrome/Edge/Android disparan
     beforeinstallprompt; en iOS no existe ese evento, así que
     el botón simplemente no aparece ahí — Safari usa su propio
     "Añadir a inicio" desde el menú Compartir).
  ========================================================= */
  if('serviceWorker' in navigator){
    window.addEventListener('load', function(){
      navigator.serviceWorker.register('sw.js').catch(function(){});
    });
  }

  var deferredInstallPrompt = null;
  function showInstallButtons(show){
    var l = $('btnInstallLanding'); if(l) l.hidden = !show;
    var a = $('btnInstallApp'); if(a) a.hidden = !show;
  }
  window.addEventListener('beforeinstallprompt', function(e){
    e.preventDefault();
    deferredInstallPrompt = e;
    showInstallButtons(true);
  });
  function triggerInstall(e){
    if(e && e.preventDefault) e.preventDefault();
    if(!deferredInstallPrompt) return;
    deferredInstallPrompt.prompt();
    deferredInstallPrompt.userChoice.then(function(){
      deferredInstallPrompt = null;
      showInstallButtons(false);
    });
  }
  var btnInstallLanding = $('btnInstallLanding');
  if(btnInstallLanding) btnInstallLanding.addEventListener('click', triggerInstall);
  var btnInstallApp = $('btnInstallApp');
  if(btnInstallApp) btnInstallApp.addEventListener('click', triggerInstall);
  window.addEventListener('appinstalled', function(){
    showInstallButtons(false);
    toast('App instalada. Ya la tienes en tu pantalla de inicio.');
  });

  /* ---------- init: restaura sesión si ya había una activa ---------- */
  supabase.auth.getSession().then(function(res){
    var session = res.data && res.data.session;
    if(!session){
      // Si la persona recargó estando en /login o /registro, quédate ahí
      // en vez de mandarla siempre a la landing.
      if(location.pathname === '/login') showView('login');
      else if(location.pathname === '/registro') showView('register');
      else showView('landing');
      return;
    }
    fetchProfile(session.user.id).then(function(profile){
      if(!profile){ showView('landing'); return; }
      currentUser = profile;
      enterForum();
      recordLoginStreak(profile.id);
    });
  });
