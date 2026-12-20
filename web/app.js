// Pantalla y consultas. La lógica de boletos y premios está en logic.js.
(function () {
  'use strict';
  const L = window.Logic;
  const SELAE = 'https://www.loteriasyapuestas.es/servicios/';
  const ONCE_RSS = 'https://www.juegosonce.es/rss/sorteos2.xml';
  const ONCE_HISTORICO = 'https://raw.githubusercontent.com/pablocasaubon/loterias/main/data/once.json';
  const $ = (s) => document.querySelector(s);
  const hoy = () => new Date().toLocaleDateString('sv-SE'); // AAAA-MM-DD en hora local
  const euros = (n) => n.toLocaleString('es-ES', { style: 'currency', currency: 'EUR' });
  const fechaBonita = (f) => new Date(f + 'T12:00:00').toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });
  const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

  // ---------- Puente con Android ----------
  let seq = 0;
  const pendientes = {};
  window.__nativeCb = (id, ok, data) => {
    const p = pendientes[id];
    if (!p) return;
    delete pendientes[id];
    ok ? p.res(data) : p.rej(new Error(data));
  };
  function nativo(metodo, ...args) {
    if (!window.Android) return Promise.reject(new Error('Esta función solo está en la app de Android'));
    return new Promise((res, rej) => {
      const id = String(++seq);
      pendientes[id] = { res, rej };
      window.Android[metodo](id, ...args);
    });
  }
  // Descarga directa (RSS de la ONCE, GitHub)
  const http = (url) => window.Android ? nativo('http', url) : fetch(url).then((r) => r.text());
  // Carga en un navegador invisible del móvil (webs oficiales que no aceptan descargas directas)
  const navegador = (url, json) => window.Android ? nativo('browser', url, !!json) : fetch(url).then((r) => r.text());
  const cache = {};
  const json = (url) => (cache[url] ||= navegador(url, true).then((t) => JSON.parse(t)).catch((e) => { delete cache[url]; throw e; }));

  // ---------- Boletos guardados ----------
  const cargar = () => JSON.parse(localStorage.getItem('boletos') || '[]');
  const guardar = (b) => localStorage.setItem('boletos', JSON.stringify(b));
  let boletos = cargar();
  // Recalcula las fechas de sorteo de los boletos ya guardados (por si cambia el calendario de un juego)
  for (const b of boletos) {
    if (b.t.kind !== 'selae' || !b.t.fechas) continue;
    b.t.fechas = L.fechasSorteo(b.t.game, b.t.fecha, b.t.semanas);
    for (const k of Object.keys(b.checks)) if (/^\d{4}-/.test(k) && !b.t.fechas.includes(k)) delete b.checks[k];
  }

  function anadir(t, raw) {
    const clave = raw || JSON.stringify(t);
    if (boletos.some((b) => b.clave === clave)) { aviso('Ese boleto ya estaba guardado'); return; }
    const b = { id: Date.now() + '' + Math.random().toString(36).slice(2, 6), clave, t, checks: {} };
    boletos.unshift(b);
    guardar(boletos);
    pintar();
    comprobar(b).then(() => { guardar(boletos); pintar(); });
  }

  // ---------- Consultas de resultados ----------
  async function sorteoSelae(game, fecha) {
    const d = fecha.replace(/-/g, '');
    const arr = await json(`${SELAE}buscadorSorteos?game_id=${game}&celebrados=true&fechaInicioInclusiva=${d}&fechaFinInclusiva=${d}`);
    return (Array.isArray(arr) ? arr : []).find((x) => String(x.fecha_sorteo).startsWith(fecha)) || null;
  }

  // Sorteo de Lotería Nacional por número de sorteo (los décimos no llevan la fecha en el código)
  async function sorteoNacionalPorNumero(num, anyo) {
    const est = new Date(Date.UTC(anyo, 0, 1) + (num - 1) * (365 / 104) * 864e5);
    const ini = new Date(est.getTime() - 20 * 864e5), fin = new Date(Math.min(est.getTime() + 20 * 864e5, Date.now()));
    if (ini > fin) return null;
    const f = (d) => d.toISOString().slice(0, 10).replace(/-/g, '');
    const arr = await json(`${SELAE}buscadorSorteos?game_id=LNAC&celebrados=true&fechaInicioInclusiva=${f(ini)}&fechaFinInclusiva=${f(fin)}`);
    return (Array.isArray(arr) ? arr : []).find((x) => Number(x.num_sorteo) === num && Number(x.anyo) === anyo) || null;
  }

  async function premioDecimo(numero, idSorteo) {
    const arr = await json(`${SELAE}premioDecimoWebParaVariosSorteos?decimo=${numero}&serie=&fraccion=&importeComunEnCentimos&idSorteos=${idSorteo}`);
    const lista = Array.isArray(arr) ? arr : [arr];
    const x = lista.find((r) => String(r.idSorteo) === String(idSorteo)) || lista[0];
    if (!x || x.premioEnCentimos == null) throw new Error('Respuesta de premios no reconocida');
    return x.premioEnCentimos / 100;
  }

  let onceDatos = null;
  async function datosOnce() {
    if (onceDatos) return onceDatos;
    let items = [];
    try { items = items.concat(L.leerRssOnce(await http(ONCE_RSS))); } catch (e) { console.warn('RSS ONCE', e); }
    try { items = items.concat(JSON.parse(await http(ONCE_HISTORICO))); } catch (e) { console.warn('Histórico ONCE', e); }
    return (onceDatos = items);
  }

  // Comprueba un boleto en todos sus sorteos. Guarda el resultado de cada sorteo en b.checks
  async function comprobar(b) {
    const t = b.t;
    try {
      if (t.kind === 'selae' && t.game && t.game !== 'LNAC' && t.game !== 'LAQU') {
        for (const f of t.fechas) {
          if (b.checks[f]?.final) continue;
          if (f > hoy()) { b.checks[f] = { estado: 'pendiente' }; continue; }
          const s = await sorteoSelae(t.game, f);
          if (!s) { b.checks[f] = { estado: 'pendiente', texto: 'Aún sin resultado' }; continue; }
          if (!s.escrutinio?.length) { b.checks[f] = { estado: 'pendiente', texto: 'Premios aún sin publicar', comb: s.combinacion }; continue; }
          const r = L.comprobarSelae(t, s);
          // Códigos ganadores de El Millón (Euromillones) y del Joker (Primitiva)
          const extra = [s.millon?.combinacion && `El Millón: ${s.millon.combinacion}`, t.game === 'LAPR' && s.joker?.combinacion && `Joker: ${s.joker.combinacion}`].filter(Boolean).join(' · ');
          b.checks[f] = { estado: r.ganador ? 'premio' : 'nada', final: !r.pendienteImporte, r, comb: s.combinacion, extra };
        }
      } else if (t.game === 'LNAC') {
        const key = t.fecha || `sorteo ${t.sorteo}`;
        if (b.checks[key]?.final) return;
        if (t.fecha && t.fecha > hoy()) { b.checks[key] = { estado: 'pendiente' }; return; }
        const s = t.fecha ? await sorteoSelae('LNAC', t.fecha) : await sorteoNacionalPorNumero(t.sorteo, t.anyo);
        if (!s) { b.checks[key] = { estado: 'pendiente', texto: 'Aún sin resultado' }; return; }
        const premio = await premioDecimo(t.numero, s.id_sorteo);
        const esp = s.premioEspecial;
        const especial = esp && esp.numero === t.numero && Number(esp.serie) === Number(t.serie) && Number(esp.fraccion) === Number(t.fraccion);
        const total = premio + (especial ? esp.premio / 100 : 0);
        b.checks[key] = {
          // El sorteo dura horas (Navidad): se vuelve a comprobar hasta el día siguiente
          estado: total > 0 ? 'premio' : 'nada', final: s.fecha_sorteo.slice(0, 10) < hoy(), fecha: s.fecha_sorteo.slice(0, 10), nombre: (s.nombre || '').trim(),
          r: { total, lineas: [{ texto: especial ? 'Premio especial (fracción y serie)' : 'Premio por décimo', premio: total, veces: 1 }] },
          comb: s.primerPremio?.decimo ? `1º ${s.primerPremio.decimo}${s.segundoPremio?.decimo ? ' · 2º ' + s.segundoPremio.decimo : ''}` : '',
        };
      } else if (t.kind === 'once') {
        const f = t.fecha;
        if (b.checks[f]?.final) return;
        if (f > hoy()) { b.checks[f] = { estado: 'pendiente' }; return; }
        const tipo = L.ONCE_JUEGOS[t.juego].rss;
        const g = (await datosOnce()).find((x) => x.tipo === tipo && x.fecha === f);
        if (!g) { b.checks[f] = { estado: 'pendiente', texto: 'Aún sin resultado' }; return; }
        let tabla = null;
        try { tabla = L.leerTablaOnce(await navegador(L.urlOnce(t.juego, f), false)); } catch (e) { console.warn('Tabla ONCE', e); }
        const r = L.comprobarOnce(t, g, tabla);
        b.checks[f] = { estado: r.ganador ? 'premio' : 'nada', final: !!tabla && !r.pendienteImporte, r, comb: `${g.numero} serie ${g.serie}` };
      } else {
        b.checks._ = { estado: 'error', texto: 'Este juego aún no se puede comprobar automáticamente' };
      }
    } catch (e) {
      const key = Object.keys(b.checks).find((k) => !b.checks[k].final) || '_';
      b.checks[key] = { ...(b.checks[key] || {}), estado: 'error', texto: 'No se pudo consultar: ' + e.message };
    }
  }

  async function comprobarTodo() {
    estado('Comprobando…');
    for (const b of boletos) { await comprobar(b); guardar(boletos); pintar(); }
    estado('Actualizado a las ' + new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }));
  }

  // ---------- Pintar ----------
  function nombreBoleto(t) {
    if (t.kind === 'once') return L.ONCE_JUEGOS[t.juego].nombre + ' (ONCE)';
    return L.GAMES[t.game]?.nombre || `Juego desconocido (P=${t.producto})`;
  }

  function bolas(t, comb) {
    const res = comb && t.game && L.GAMES[t.game]?.main ? L.leerCombinacion(t.game, comb) : null;
    if (t.kind === 'once') return `<div class="bolas"><span class="bola">${esc(t.numero)}</span><span class="bola esp">Serie ${esc(t.serie)}</span></div>`;
    if (t.game === 'LNAC') return `<div class="bolas"><span class="bola">${esc(t.numero)}</span>${t.serie ? `<span class="bola esp">Serie ${esc(t.serie)}</span>` : ''}${t.fraccion ? `<span class="bola esp">Fracción ${esc(t.fraccion)}</span>` : ''}</div>`;
    return t.apuestas.map((a) => `<div class="bolas">${a.main.map((n) => `<span class="bola ${res?.main.includes(n) ? 'acierto' : ''}">${pad(n)}</span>`).join('')}${a.special.map((n) => `<span class="bola esp ${res?.special?.includes(n) ? 'acierto' : ''}">${pad(n)}</span>`).join('')}</div>`).join('')
      + (t.reintegro != null ? `<div class="detalle">Reintegro ${t.reintegro}</div>` : '')
      + (t.joker ? `<div class="detalle">Joker ${esc(t.joker)}</div>` : '')
      + (t.millon?.length ? `<div class="detalle">El Millón ${t.millon.map(esc).join(', ')}</div>` : '');
  }
  const pad = (n) => String(n).padStart(2, '0');

  function chip(c) {
    if (!c) return '<span class="chip">Sin comprobar</span>';
    if (c.estado === 'premio') return `<span class="chip si">${c.r.total ? '¡' + euros(c.r.total) + '!' : '¡Premio!'}</span>`;
    if (c.estado === 'nada') return '<span class="chip no">Sin premio</span>';
    if (c.estado === 'error') return '<span class="chip err">Error</span>';
    return '<span class="chip">Pendiente</span>';
  }

  function pintar() {
    const lista = $('#lista');
    if (!boletos.length) { lista.innerHTML = '<p class="vacio">Escanea el QR de un resguardo o el código de un cupón o décimo para empezar.</p>'; return; }
    lista.innerHTML = boletos.map((b) => {
      const t = b.t;
      const checks = Object.entries(b.checks);
      const total = checks.reduce((s, [, c]) => s + (c.estado === 'premio' ? c.r.total : 0), 0);
      const hayPremio = checks.some(([, c]) => c.estado === 'premio');
      const ultimaComb = checks.map(([, c]) => c.comb).filter(Boolean).pop();
      const fechas = t.fechas ? t.fechas.map(fechaBonita).join(', ') : t.fecha ? fechaBonita(t.fecha) : `Sorteo ${t.sorteo}/${t.anyo}`;
      return `<div class="tarjeta ${hayPremio ? 'premio' : ''}">
        <div class="cab"><div><h3>${esc(nombreBoleto(t))}</h3><div class="sub">${esc(fechas)}</div></div>
          <button class="borrar" data-borrar="${b.id}" aria-label="Borrar">✕</button></div>
        ${bolas(t, t.kind === 'selae' && t.game !== 'LNAC' ? ultimaComb : null)}
        ${checks.map(([k, c]) => `<div class="sorteo"><div class="linea"><span>${esc(c.nombre || (k === '_' ? '' : /^\d{4}-/.test(k) ? fechaBonita(k) : (c.fecha ? fechaBonita(c.fecha) : k)))}</span>${chip(c)}</div>
          ${c.comb ? `<div class="detalle">Resultado: ${esc(c.comb)}</div>` : ''}
          ${c.extra ? `<div class="detalle">${esc(c.extra)}</div>` : ''}
          ${c.texto ? `<div class="detalle">${esc(c.texto)}</div>` : ''}
          ${c.estado === 'premio' ? c.r.lineas.map((l) => `<div class="detalle">${esc(l.texto)}: ${esc(l.tipo || '')} ${l.veces > 1 ? '×' + l.veces : ''} ${l.premio ? euros(l.premio * l.veces) : '(importe por confirmar)'}</div>`).join('') : ''}
          ${c.r?.orientativo && c.estado === 'premio' ? '<div class="detalle">Importe orientativo: no se pudo leer la tabla de premios de la ONCE.</div>' : ''}
        </div>`).join('')}
        ${total ? `<div class="total">Total: ${euros(total)}</div>` : ''}
      </div>`;
    }).join('');
  }

  async function pintarResultados() {
    const cont = $('#resultados');
    cont.innerHTML = '<p class="vacio">Cargando resultados…</p>';
    const filas = [];
    const desde = new Date(Date.now() - 7 * 864e5).toISOString().slice(0, 10).replace(/-/g, '');
    const hasta = hoy().replace(/-/g, '');
    for (const g of ['EMIL', 'LAPR', 'BONO', 'ELGR', 'EDMS', 'LNAC']) {
      try {
        const arr = await json(`${SELAE}buscadorSorteos?game_id=${g}&celebrados=true&fechaInicioInclusiva=${desde}&fechaFinInclusiva=${hasta}`);
        const s = (Array.isArray(arr) ? arr : []).sort((a, b) => b.fecha_sorteo.localeCompare(a.fecha_sorteo))[0];
        if (s) filas.push({ juego: L.GAMES[g].nombre, fecha: s.fecha_sorteo.slice(0, 10), num: g === 'LNAC' ? `1º ${s.primerPremio?.decimo || '?'} · 2º ${s.segundoPremio?.decimo || '?'}` : s.combinacion });
      } catch (e) { filas.push({ juego: L.GAMES[g].nombre, num: 'No se pudo consultar' }); }
      cont.innerHTML = filas.map(filaRes).join('') + '<p class="vacio">Cargando…</p>';
    }
    for (const x of await datosOnce().then((d) => d.filter((i, n, a) => a.findIndex((j) => j.tipo === i.tipo) === n))) {
      filas.push({ juego: x.tipo + ' (ONCE)', fecha: x.fecha, num: x.numero + (x.serie ? ` · ${/,/.test(x.serie) ? 'soles' : 'serie'} ${x.serie}` : '') + (x.sorteo ? ` · sorteo ${x.sorteo}` : '') });
    }
    cont.innerHTML = filas.map(filaRes).join('') || '<p class="vacio">Sin resultados</p>';
  }
  const filaRes = (f) => `<div class="tarjeta"><div class="res-juego">${esc(f.juego)}</div>${f.fecha ? `<div class="sub">${fechaBonita(f.fecha)}</div>` : ''}<div class="res-num">${esc(f.num)}</div></div>`;

  // ---------- Avisos ----------
  const estado = (s) => { $('#estado').textContent = s; };
  const aviso = (s) => { estado(s); };

  // ---------- Botones ----------
  async function leerYAnadir(origen) {
    try {
      const datos = JSON.parse(await nativo(origen));
      const textos = [...(datos.codigos || []), datos.texto || ''];
      const t = L.leerBoleto(textos);
      if (!t) { aviso('No he reconocido el boleto. Prueba otra foto o mételo a mano.'); return; }
      anadir(t, (datos.codigos || []).find((c) => /^A=/.test(c)));
      aviso('Boleto añadido: ' + nombreBoleto(t));
    } catch (e) {
      if (!/cancel/i.test(e.message)) aviso('Error: ' + e.message);
    }
  }

  $('#btn-escanear').onclick = () => leerYAnadir('scan');
  $('#btn-foto').onclick = () => leerYAnadir('photo');
  $('#btn-actualizar').onclick = () => {
    for (const k in cache) delete cache[k];
    onceDatos = null;
    comprobarTodo();
    if (!$('#tab-resultados').hidden) pintarResultados();
  };
  $('#btn-manual').onclick = () => $('#dlg-manual').showModal();
  $('#dlg-manual').addEventListener('close', () => {
    const d = $('#dlg-manual');
    const fd = new FormData($('#form-manual'));
    $('#form-manual').reset();
    if (d.returnValue !== 'ok') return;
    const numero = String(fd.get('numero')).padStart(5, '0'), serie = String(fd.get('serie') || ''), fecha = String(fd.get('fecha'));
    if (fd.get('tipo') === 'once') anadir({ kind: 'once', juego: L.onceJuegoPorFecha(fecha), fecha, numero, serie: serie.padStart(3, '0') });
    else anadir({ kind: 'decimo', game: 'LNAC', fecha, numero, serie: serie || null, fraccion: null });
  });
  $('#lista').onclick = (e) => {
    const id = e.target.dataset?.borrar;
    if (id && confirm('¿Borrar este boleto?')) { boletos = boletos.filter((b) => b.id !== id); guardar(boletos); pintar(); }
  };
  document.querySelectorAll('.pestanas button').forEach((btn) => btn.onclick = () => {
    document.querySelectorAll('.pestanas button').forEach((x) => x.classList.toggle('activa', x === btn));
    $('#tab-boletos').hidden = btn.dataset.tab !== 'boletos';
    $('#tab-resultados').hidden = btn.dataset.tab !== 'resultados';
    if (btn.dataset.tab === 'resultados') pintarResultados();
  });

  // Al abrir (y al volver a la app) se comprueba todo de nuevo
  pintar();
  comprobarTodo();
  document.addEventListener('visibilitychange', () => { if (!document.hidden) { for (const k in cache) delete cache[k]; onceDatos = null; comprobarTodo(); } });
})();
