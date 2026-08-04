'use strict';

  /* =========================================================
     AUTH: REGISTER — collects IP, device and approximate
     location, sends them as user metadata to Supabase Auth
     (the trigger on_auth_user_created copies them into
     public.profiles), then discloses exactly what was
     collected before the person continues into the forum.
  ========================================================= */
  $('registerForm').addEventListener('submit', function(e){
    e.preventDefault();
    var email = $('regEmail').value.trim();
    var name = $('regName').value.trim();
    var user = $('regUser').value.trim();
    var pass = $('regPass').value;
    var pass2 = $('regPass2').value;
    var errEl = $('regError');

    if(name.length < 2 || name.length > 32){
      errEl.textContent = 'Elige un nombre de usuario de 2 a 32 caracteres.';
      errEl.hidden = false;
      return;
    }
    if(!isValidHandle(user)){
      errEl.textContent = 'Elige un @ de 3 a 16 caracteres: solo letras, números y guion bajo.';
      errEl.hidden = false;
      return;
    }
    if(pass !== pass2){
      errEl.textContent = 'Las contraseñas no coinciden.';
      errEl.hidden = false;
      return;
    }
    errEl.hidden = true;

    var btn = $('registerSubmit');
    btn.disabled = true; btn.firstChild.textContent = 'Revisando @... ';

    isHandleAvailable(user).then(function(available){
      if(!available){
        btn.disabled = false; btn.firstChild.textContent = 'Crear cuenta ';
        errEl.textContent = 'Ese @ ya existe. Usa otro.';
        errEl.hidden = false;
        return;
      }
      btn.firstChild.textContent = 'Recopilando datos... ';
      suppressAuthListener = true;
      return createAccount();
    }).catch(function(){
      btn.disabled = false; btn.firstChild.textContent = 'Crear cuenta ';
      errEl.textContent = 'No se pudo comprobar el @. Intenta de nuevo.';
      errEl.hidden = false;
    });

    function createAccount(){
    return fetchIpAndLocation().then(function(net){
      var device = detectDevice();
      return supabase.auth.signUp({
        email: email,
        password: pass,
        options: {
          data: { username: user, name: name, ip: net.ip, location: net.location, device: device },
          emailRedirectTo: window.location.origin + '/verify.html'
        }
      }).then(function(res){
        if(res.error){
          btn.disabled = false; btn.firstChild.textContent = 'Crear cuenta ';
          suppressAuthListener = false;
          toast('No se pudo crear la cuenta: ' + res.error.message);
          return;
        }

        var record = {
          username: user, name: name, email: email, ip: net.ip, location: net.location,
          device: device, joinedAt: new Date().toISOString()
        };

        btn.disabled = false; btn.firstChild.textContent = 'Crear cuenta ';
        suppressAuthListener = false;
        $('registerForm').reset();

        // Se hace aquí, ANTES del if de abajo, para que aplique tanto si
        // el proyecto pide confirmar el correo como si no: esta cuenta
        // ya eligió su @ y su nombre en este formulario, así que nunca
        // más debe pedírselo de nuevo (eso es solo para cuentas viejas).
        markHandleSet(res.data.user.id, name);

        if(!res.data.session){
          // Confirmación de correo activada en el proyecto: no hay sesión todavía.
          toast('Cuenta creada. Revisa tu correo para confirmar el acceso.');
          showView('login');
          return;
        }

        return fetchProfile(res.data.user.id).then(function(profile){
          currentUser = profile || Object.assign({ id: res.data.user.id, threadsCount:0, repliesCount:0 }, record);
          currentUser.handleSet = true;
          toast('Cuenta creada. Bienvenido, ' + record.username + '.');
          startOnboarding(function(){
            enterForum();
            recordLoginStreak(currentUser.id);
          });
        });
      });
    });
    }
  });

  /* ---------- navigation between landing / login / register ---------- */
  $('btnGoLogin').addEventListener('click', function(){ showView('login'); });
  $('linkGoRegister').addEventListener('click', function(e){ e.preventDefault(); showView('register'); });
  $('goRegisterFromLogin').addEventListener('click', function(e){ e.preventDefault(); showView('register'); });
  $('goLoginFromRegister').addEventListener('click', function(e){ e.preventDefault(); showView('login'); });
  $('loginBack').addEventListener('click', function(){ showView('landing'); });
  $('registerBack').addEventListener('click', function(){ showView('landing'); });

  // Atrás/adelante del navegador entre landing, /login y /registro. Solo
  // actúa mientras no hay sesión: una vez adentro de la app, el popstate
  // de app-02-forum.js es el que manda (hilos, perfiles, comunidades...).
  window.addEventListener('popstate', function(){
    if(currentUser) return;
    if(location.pathname === '/login') showView('login');
    else if(location.pathname === '/registro') showView('register');
    else showView('landing');
  });

  /* ---------- OAuth: Google / GitHub ---------- */
  qsa('.oauth-btn').forEach(function(btn){
    btn.addEventListener('click', function(){
      var provider = btn.getAttribute('data-provider');
      qsa('.oauth-btn').forEach(function(b){ b.disabled = true; });
      supabase.auth.signInWithOAuth({
        provider: provider,
        options: { redirectTo: window.location.origin + window.location.pathname }
      }).then(function(res){
        if(res.error){
          qsa('.oauth-btn').forEach(function(b){ b.disabled = false; });
          toast('No se pudo iniciar sesión con ' + provider + ': ' + res.error.message);
        }
        // si no hay error, el navegador redirige al proveedor; no hay más que hacer aquí.
      });
    });
  });

  // Cuando Supabase confirma una sesión nueva (típicamente al volver del
  // redirect de Google/GitHub), entra al foro automáticamente. Los flujos
  // manuales de email/contraseña se manejan aparte y desactivan esto
  // temporalmente con suppressAuthListener para no disparar dos veces.
  supabase.auth.onAuthStateChange(function(event, session){
    if(suppressAuthListener) return;
    if(event === 'SIGNED_IN' && session && (!currentUser || currentUser.id !== session.user.id)){
      fetchProfile(session.user.id).then(function(profile){
        if(!profile){
          // Antes esto terminaba acá sin decir nada: la persona se
          // quedaba viendo la pantalla de login para siempre, como si
          // el clic en "Google" no hubiera hecho nada. La sesión de
          // Google SÍ se creó (por eso llegamos hasta acá) pero la fila
          // en profiles no se pudo crear ni sola ni con la autocuración
          // — normalmente porque el trigger on_auth_user_created de la
          // base de datos exige un "username" que Google nunca manda,
          // o porque una política RLS está bloqueando el insert manual.
          var reason = fetchProfile.lastSelfHealError && fetchProfile.lastSelfHealError.message;
          toast('No se pudo terminar de crear tu cuenta' + (reason ? (': ' + reason) : '.') + ' Contacta a soporte si sigue pasando.');
          console.error('[onAuthStateChange] SIGNED_IN pero no se pudo crear/leer el perfil de', session.user.id, fetchProfile.lastSelfHealError);
          return;
        }
        currentUser = profile;
        enterForum();
        recordLoginStreak(profile.id);
        toast('Bienvenido, ' + profile.username + '.');
      });
    } else if(event === 'SIGNED_OUT'){
      // Si esto pasa mientras la persona sigue adentro de la app (por
      // ejemplo, Supabase no pudo refrescar el token y cierra la sesión
      // sola), antes nos quedábamos con currentUser en null pero la
      // pantalla seguía mostrando el foro como si nada: el chip de
      // perfil, cerrar sesión, tienda, etc. simplemente dejaban de
      // responder sin ningún aviso. Ahora si esto pasa con la persona
      // ya adentro, la mandamos a la landing y avisamos qué pasó.
      var wasLoggedIn = !!currentUser;
      currentUser = null;
      if(wasLoggedIn && $('view-app') && $('view-app').classList.contains('active')){
        showView('landing');
        toast('Tu sesión expiró. Inicia sesión de nuevo.');
      }
    }
  });

