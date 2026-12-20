// Lógica pura (sin red ni pantalla): leer boletos y calcular premios.
// Se usa en la app y en las pruebas de Node (test/logic.test.js).
(function (root) {
  'use strict';

  const MESES = { ENE: 1, FEB: 2, MAR: 3, ABR: 4, MAY: 5, JUN: 6, JUL: 7, AGO: 8, SEP: 9, OCT: 10, NOV: 11, DIC: 12 };
  const MESES_NOMBRE = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

  // Juegos de Loterías y Apuestas del Estado
  const GAMES = {
    LAPR: { nombre: 'La Primitiva', dias: [1, 4, 6], main: 6, special: 0 },
    BONO: { nombre: 'Bonoloto', dias: [0, 1, 2, 3, 4, 5, 6], main: 6, special: 0 },
    EMIL: { nombre: 'Euromillones', dias: [2, 5], main: 5, special: 2 },
    ELGR: { nombre: 'El Gordo de la Primitiva', dias: [0], main: 5, special: 1 },
    EDMS: { nombre: 'EuroDreams', dias: [1, 4], main: 6, special: 1 },
    LNAC: { nombre: 'Lotería Nacional', dias: [], main: 0, special: 0 },
    LAQU: { nombre: 'La Quiniela', dias: [], main: 0, special: 0 },
  };
  // Campo P= del QR → juego (formato observado en resguardos reales)
  const QR_PRODUCTO = { 1: 'LAPR', 2: 'BONO', 3: 'LAQU', 4: 'ELGR', 5: 'LNAC', 7: 'EMIL', 10: 'LNAC', 14: 'EDMS' };

  const pad = (n, l = 2) => String(n).padStart(l, '0');
  const ymd = (d) => `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`;
  const pares = (s) => (s || '').match(/\d{2}/g)?.map(Number) || [];

  // Importes oficiales: "234499,79" o "1000000"
  function importe(s) {
    if (s == null || s === '') return 0;
    const t = String(s).trim();
    return t.includes(',') ? Number(t.replace(/\./g, '').replace(',', '.')) : Number(t);
  }

  // Fechas de sorteo de un boleto: la primera y las siguientes según los días del juego
  function fechasSorteo(game, primera, semanas) {
    const out = [primera];
    const dias = GAMES[game]?.dias || [];
    if (!dias.length) return out;
    const d = new Date(primera + 'T12:00:00Z');
    while (out.length < semanas) {
      d.setUTCDate(d.getUTCDate() + 1);
      if (dias.includes(d.getUTCDay())) out.push(ymd(d));
    }
    return out;
  }

  // ---------- Lectura de boletos ----------

  // QR de resguardo SELAE: "A=...;P=7;S=10015DIC26:2;W=1;.1=0813363945:0108;T=...;RI=11[S=...,JGB91992];"
  function parseSelaeQR(raw) {
    if (!raw || !/^A=\d+;/.test(raw)) return null;
    const f = {};
    for (const campo of raw.split(';')) {
      if (campo.startsWith('.')) { f.comb = campo; continue; }
      const i = campo.indexOf('=');
      if (i > 0 && !(campo.slice(0, i) in f)) f[campo.slice(0, i)] = campo.slice(i + 1);
    }
    const game = QR_PRODUCTO[Number(f.P)] || null;
    const m = (f.S || '').match(/^(\d{3})(\d{2})([A-Z]{3})(\d{2}):?(\d+)?/);
    if (!m || !MESES[m[3]]) return null;
    const fecha = `20${m[4]}-${pad(MESES[m[3]])}-${m[2]}`;
    const semanas = Number(m[5] || 1);
    const apuestas = [];
    for (const parte of (f.comb || '').split('.')) {
      const v = parte.replace(/^\d+=/, '');
      if (!v) continue;
      const [main, special] = v.split(':');
      apuestas.push({ main: pares(main), special: pares(special) });
    }
    const millon = (raw.match(/RI=\d*\[[^,\]]*,([^\]]+)\]/) || [])[1];
    return {
      kind: 'selae', game, producto: f.P, sorteo: m[1], fecha, semanas,
      fechas: fechasSorteo(game, fecha, semanas),
      apuestas,
      reintegro: f.R != null && f.R !== '' ? Number(f.R) : null,
      joker: f.J && /^\d+$/.test(f.J) ? f.J : null,
      millon: millon ? millon.split('-') : [],
      numero: f.N || null, serie: f.SE || null, fraccion: f.F || null,
    };
  }

  // Código de barras de un décimo de Lotería Nacional: "5102601167" + "0529299204"
  // pos 1-3 nº de sorteo, 4 último dígito del año, 5-6 fracción, 7-9 serie, 11-15 número
  function parseDecimo(digits) {
    const d = (digits || '').replace(/\D/g, '');
    if (d.length !== 20) return null;
    const sorteo = Number(d.slice(1, 4));
    if (!sorteo) return null;
    const anyoBase = new Date().getFullYear();
    let anyo = anyoBase - (anyoBase % 10) + Number(d[4]);
    if (anyo > anyoBase + 1) anyo -= 10;
    return {
      kind: 'decimo', game: 'LNAC', sorteo, anyo,
      fraccion: Number(d.slice(5, 7)), serie: Number(d.slice(7, 10)), numero: d.slice(11, 16),
    };
  }

  const ONCE_JUEGOS = {
    diario: { nombre: 'Cupón Diario', rss: 'Cupón Diario', slug: 'cupon-diario' },
    cuponazo: { nombre: 'Cuponazo', rss: 'Cuponazo', slug: 'cuponazo' },
    finde: { nombre: 'Sueldazo Fin de Semana', rss: 'Sueldazo Fin de Semana', slug: 'sueldazo-fin-de-semana' },
  };
  // Juego del cupón según el día: lunes-jueves Diario, viernes Cuponazo, sábado-domingo Sueldazo
  function onceJuegoPorFecha(fecha) {
    const dow = new Date(fecha + 'T12:00:00Z').getUTCDay();
    return dow === 5 ? 'cuponazo' : (dow === 6 || dow === 0) ? 'finde' : 'diario';
  }

  // Código de un cupón ONCE: "...DDMMAA" + número (5) + serie (3), p. ej. 905901070518122682039060
  function parseOnce(digits) {
    const d = (digits || '').replace(/\D/g, '');
    const m = d.match(/^\d{8,12}?(\d{2})(\d{2})(\d{2})(\d{5})(\d{3})$/);
    if (!m || d.length < 22 || d.length > 26) return null;
    const [, dd, mm, aa, numero, serie] = m;
    if (+dd < 1 || +dd > 31 || +mm < 1 || +mm > 12) return null;
    const fecha = `20${aa}-${mm}-${dd}`;
    return { kind: 'once', juego: onceJuegoPorFecha(fecha), fecha, numero, serie };
  }

  // Busca un boleto en lo que devuelve el escáner o el reconocimiento de texto de una foto
  function leerBoleto(textos) {
    for (const t of textos) {
      const s = String(t || '').trim();
      const qr = parseSelaeQR(s);
      if (qr) return qr;
    }
    const candidatos = [];
    for (const t of textos) {
      const s = String(t || '');
      candidatos.push(s.replace(/[^\d]/g, ''));
      for (const m of s.matchAll(/\d[\d >]{15,}\d/g)) candidatos.push(m[0].replace(/\D/g, ''));
    }
    for (const c of candidatos) { const r = parseOnce(c); if (r) return r; }
    for (const c of candidatos) { const r = parseDecimo(c); if (r) return r; }
    return null;
  }

  // ---------- Premios de Loterías ----------

  function combinaciones(arr, k) {
    if (k <= 0) return [[]];
    if (arr.length < k) return [];
    const out = [];
    const rec = (start, acc) => {
      if (acc.length === k) { out.push(acc.slice()); return; }
      for (let i = start; i < arr.length; i++) { acc.push(arr[i]); rec(i + 1, acc); acc.pop(); }
    };
    rec(0, []);
    return out;
  }

  function leerCombinacion(game, comb) {
    const c = (comb || '').match(/C\((\d+)\)/);
    const r = (comb || '').match(/R\((\d+)\)/);
    const nums = (comb || '').split(/[CR]\(/)[0].match(/\d{1,2}/g)?.map(Number) || [];
    if (game === 'EMIL') return { main: nums.slice(0, 5), special: nums.slice(5, 7) };
    if (game === 'ELGR') return { main: nums.slice(0, 5), special: r ? [Number(r[1])] : [] };
    if (game === 'EDMS') return { main: nums.slice(0, 6), special: c ? [Number(c[1])] : [] };
    return { main: nums.slice(0, 6), comp: c ? Number(c[1]) : null, reint: r ? Number(r[1]) : null };
  }

  const buscar = (escr, pred) => (escr || []).find((e) => pred(String(e.tipo || '').replace(/\s+/g, ' ')));
  const parAciertos = (t) => (t.match(/(\d+)\s*\+\s*([\d/]+)/) || []).slice(1);

  // Categoría de una apuesta sencilla. Devuelve {tipo, premio} o null
  function categoria(game, main, special, res, escr) {
    const hits = main.filter((n) => res.main.includes(n)).length;
    if (game === 'EMIL') {
      const st = special.filter((n) => res.special.includes(n)).length;
      return buscar(escr, (t) => { const [a, b] = parAciertos(t); return +a === hits && +b === st; });
    }
    if (game === 'ELGR') {
      const clave = special[0] != null && special[0] === res.special[0] ? 1 : 0;
      const cat = hits >= 2 && buscar(escr, (t) => { const [a, b] = parAciertos(t); return +a === hits && +b === clave; });
      return cat || (clave ? buscar(escr, (t) => /reintegro/i.test(t)) : null);
    }
    if (game === 'EDMS') {
      const sueno = special[0] != null && special[0] === res.special[0] ? '1' : '0';
      return buscar(escr, (t) => { const [a, b] = parAciertos(t); return +a === hits && (b === '0/1' || b === sueno); });
    }
    // Primitiva / Bonoloto
    const fallo = main.filter((n) => !res.main.includes(n));
    if (hits === 6) return buscar(escr, (t) => /6 Aciertos\)/i.test(t) && !/Especial/i.test(t));
    if (hits === 5 && fallo.length === 1 && fallo[0] === res.comp) return buscar(escr, (t) => /5 Aciertos \+ C/i.test(t));
    if (hits >= 3) return buscar(escr, (t) => new RegExp(`${hits} Aciertos\\)`, 'i').test(t));
    return null;
  }

  // Comprueba todas las apuestas de un boleto contra un sorteo ya celebrado
  function comprobarSelae(ticket, sorteo) {
    const game = ticket.game;
    const res = leerCombinacion(game, sorteo.combinacion);
    const escr = sorteo.escrutinio || [];
    const g = GAMES[game];
    const lineas = [];
    let total = 0, ganador = false, pendienteImporte = false;
    const sumar = (texto, cat, veces = 1) => {
      const p = importe(cat.premio);
      ganador = true;
      if (!p) pendienteImporte = true;
      total += p * veces;
      lineas.push({ texto, tipo: String(cat.tipo).replace(/\s+/g, ' ').trim(), premio: p, veces });
    };

    ticket.apuestas.forEach((ap, i) => {
      const simples = [];
      for (const m of combinaciones(ap.main, g.main))
        for (const s of combinaciones(ap.special, g.special)) simples.push([m, s]);
      const cuenta = {};
      for (const [m, s] of simples) {
        let cat = categoria(game, m, s, res, escr);
        // Especial de la Primitiva: 6 aciertos + reintegro
        if (game === 'LAPR' && cat && /6 Aciertos\)/.test(cat.tipo) && ticket.reintegro === res.reint)
          cat = buscar(escr, (t) => /Especial/i.test(t)) || cat;
        if (cat) { const k = cat.tipo; cuenta[k] = cuenta[k] || { cat, n: 0 }; cuenta[k].n++; }
      }
      for (const { cat, n } of Object.values(cuenta)) sumar(`Apuesta ${i + 1}`, cat, n);
      // Reintegro de Primitiva y Bonoloto: se cobra además de otros premios
      if ((game === 'LAPR' || game === 'BONO') && ticket.reintegro != null && ticket.reintegro === res.reint) {
        const r = buscar(escr, (t) => /reintegro/i.test(t));
        const yaEspecial = Object.values(cuenta).some(({ cat }) => /Especial/i.test(cat.tipo));
        if (r && !yaEspecial) sumar(`Apuesta ${i + 1}`, r, simples.length);
      }
    });

    // El Millón (Euromillones)
    if (game === 'EMIL' && sorteo.millon?.combinacion && ticket.millon?.includes(sorteo.millon.combinacion)) {
      const em = (sorteo.escrutinio_millon || [])[0];
      sumar('El Millón', { tipo: `El Millón ${sorteo.millon.combinacion}`, premio: em?.premio ?? sorteo.millon.importe });
    }
    // Joker (Primitiva): cifras iguales por delante o por detrás
    if (game === 'LAPR' && ticket.joker && sorteo.joker?.combinacion) {
      const a = ticket.joker.padStart(7, '0'), b = String(sorteo.joker.combinacion).padStart(7, '0');
      let pre = 0, suf = 0;
      while (pre < 7 && a[pre] === b[pre]) pre++;
      while (suf < 7 && a[6 - suf] === b[6 - suf]) suf++;
      const n = Math.max(pre, suf);
      const ej = sorteo.escrutinio_joker || [];
      const cat = n === 7 ? ej[0] : n === 1 ? buscar(ej, (t) => /\(primera o última/i.test(t)) : n > 1 && buscar(ej, (t) => t.includes(`(${n} primeras`));
      if (cat) sumar('Joker', cat);
    }

    return {
      ganador, total, pendienteImporte, lineas,
      resultado: res, fecha: (sorteo.fecha_sorteo || '').slice(0, 10),
    };
  }

  // ---------- Cupones de la ONCE ----------

  // Premios por defecto (por cupón) si no se puede leer la tabla del sorteo en la web de la ONCE
  const ONCE_PREMIOS_DEFECTO = {
    diario: { '5s': 500000, 5: 35000, '4p': 250, '4u': 250, '3p': 25, '3u': 25, '2p': 6, '2u': 6, '1p': 2, '1u': 2 },
    cuponazo: { '5s': 6000000, 5: 40000, '4p': 500, '4u': 500, '3p': 50, '3u': 50, '2p': 6, '2u': 6, '1p': 3, '1u': 3 },
    finde: { '5s': 300000, 5: 20000, '4u': 200, '3u': 30, '2u': 4 },
  };

  // Lee la tabla de premios del texto de la página de resultados de la ONCE
  // p. ej. "1.215 premios de 500 € a las 4 primeras cifras"
  function leerTablaOnce(texto) {
    const tabla = {};
    const re = /premios?\s+de\s+([\d.]+(?:,\d+)?)\s*(?:€|euros)\s+a\s+(?:las?\s+)?(5 cifras y serie|5 cifras|(\d)\s+(primeras|últimas)\s+cifras|primera cifra|última cifra)/gi;
    for (const m of String(texto || '').matchAll(re)) {
      const v = Number(m[1].replace(/\./g, '').replace(',', '.'));
      const k = /serie/i.test(m[2]) ? '5s' : /^5 cifras$/i.test(m[2]) ? '5'
        : m[3] ? m[3] + (/^p/i.test(m[4]) ? 'p' : 'u') : /primera/i.test(m[2]) ? '1p' : '1u';
      if (!(k in tabla)) tabla[k] = v;
    }
    return Object.keys(tabla).length >= 3 ? tabla : null;
  }

  function comprobarOnce(ticket, ganador, tabla) {
    const t = tabla || ONCE_PREMIOS_DEFECTO[ticket.juego] || {};
    const n = ticket.numero, g = ganador.numero;
    const lineas = [];
    let mejor = null;
    const prueba = (k, texto) => { if (t[k] != null && (!mejor || t[k] > mejor.premio)) mejor = { k, texto, premio: t[k] }; };
    if (n === g && Number(ticket.serie) === Number(ganador.serie)) prueba('5s', '5 cifras y serie');
    if (n === g) prueba('5', '5 cifras');
    for (let c = 4; c >= 1; c--) {
      if (n.slice(0, c) === g.slice(0, c)) prueba(c + 'p', c === 1 ? 'Primera cifra' : `${c} primeras cifras`);
      if (n.slice(-c) === g.slice(-c)) prueba(c + 'u', c === 1 ? 'Última cifra' : `${c} últimas cifras`);
    }
    if (mejor) lineas.push({ texto: 'Número principal', tipo: mejor.texto, premio: mejor.premio, veces: 1 });
    for (const a of ganador.adicionales || []) {
      if (a.numero === n) lineas.push({ texto: 'Número adicional', tipo: `${a.numero} serie ${a.serie}${Number(a.serie) === Number(ticket.serie) ? ' (con serie)' : ''}`, premio: 0, veces: 1 });
    }
    const total = lineas.reduce((s, l) => s + l.premio, 0);
    return {
      ganador: lineas.length > 0, total, lineas, orientativo: !tabla,
      pendienteImporte: lineas.some((l) => !l.premio),
      resultado: ganador,
    };
  }

  // RSS de la ONCE (https://www.juegosonce.es/rss/sorteos2.xml) → lista de resultados
  function leerRssOnce(xml) {
    const dec = (s) => String(s || '').replace(/<!\[CDATA\[|\]\]>/g, '').trim()
      .replace(/&([a-z])(acute|tilde|uml);/gi, (_, l, t) => (({ acute: { a: 'á', e: 'é', i: 'í', o: 'ó', u: 'ú', A: 'Á', E: 'É', I: 'Í', O: 'Ó', U: 'Ú' }, tilde: { n: 'ñ', N: 'Ñ' }, uml: { u: 'ü' } })[t.toLowerCase()] || {})[l] || l)
      .replace(/&amp;/g, '&');
    const out = [];
    for (const it of String(xml).matchAll(/<item>([\s\S]*?)<\/item>/g)) {
      const get = (tag) => dec((it[1].match(new RegExp(`<${tag}>([\\s\\S]*?)</${tag}>`)) || [])[1]);
      const fm = get('fecha').match(/(\d{2})\/(\d{2})\/(\d{4})(?:.*?Sorteo\s*(\d+))?/);
      if (!fm) continue;
      out.push({
        tipo: get('tipo'), fecha: `${fm[3]}-${fm[2]}-${fm[1]}`, sorteo: fm[4] ? Number(fm[4]) : null,
        numero: get('numero'), serie: get('serie'),
        adicionales: get('adic') ? get('adic').split('-').filter((x) => /^\d{8}$/.test(x)).map((x) => ({ numero: x.slice(0, 5), serie: x.slice(5) })) : [],
      });
    }
    return out;
  }

  function urlOnce(juego, fecha) {
    const [y, m, d] = fecha.split('-').map(Number);
    return `https://www.juegosonce.es/resultados-${ONCE_JUEGOS[juego].slug}-${d}-${MESES_NOMBRE[m - 1]}-${y}`;
  }

  const api = {
    GAMES, ONCE_JUEGOS, ONCE_PREMIOS_DEFECTO, importe, fechasSorteo,
    parseSelaeQR, parseDecimo, parseOnce, leerBoleto, onceJuegoPorFecha,
    combinaciones, leerCombinacion, comprobarSelae, leerTablaOnce, comprobarOnce, leerRssOnce, urlOnce,
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.Logic = api;
})(this);
