// Pruebas con boletos reales y resultados oficiales guardados. Ejecutar: node --test test/
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const L = require('../web/logic.js');

const fx = (g) => JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures', `fx_${g}.json`), 'utf8'))[0];

// QR leídos de las fotos de los resguardos del usuario
const QR_EMIL = 'A=1331607021492058661344999796952972;P=7;S=10015DIC26:2;W=1;.1=0813363945:0108;T=37300-0;RI=11[S=10015DIC26:2,JGB91992];';
const QR_EDMS = 'A=1331614021130152397815201231429574;P=14;S=10014DIC26:2;W=1;.1=031320222832:01;T=37300-0;';

test('QR Euromillones con El Millón', () => {
  const t = L.parseSelaeQR(QR_EMIL);
  assert.equal(t.game, 'EMIL');
  assert.deepEqual(t.fechas, ['2026-12-15', '2026-12-18']);
  assert.deepEqual(t.apuestas, [{ main: [8, 13, 36, 39, 45], special: [1, 8] }]);
  assert.deepEqual(t.millon, ['JGB91992']);
});

test('QR EuroDreams', () => {
  const t = L.parseSelaeQR(QR_EDMS);
  assert.equal(t.game, 'EDMS');
  assert.deepEqual(t.fechas, ['2026-12-14', '2026-12-17']);
  assert.deepEqual(t.apuestas, [{ main: [3, 13, 20, 22, 28, 32], special: [1] }]);
});

test('QR Bonoloto y Nacional (ejemplos del formato)', () => {
  const b = L.parseSelaeQR('A=123;P=2;S=33501DIC23:10;.1=122022273446;R=3');
  assert.equal(b.game, 'BONO');
  assert.equal(b.reintegro, 3);
  assert.equal(b.fechas.length, 10);
  assert.equal(b.fechas[1], '2023-12-02');
  // Abono de Bonoloto de una semana: de lunes a domingo
  assert.deepEqual(L.fechasSorteo('BONO', '2026-12-14', 7).slice(-2), ['2026-12-19', '2026-12-20']);
  const n = L.parseSelaeQR('A=123;P=5;S=10222DIC19:1;N=40008;F=1;SE=2');
  assert.equal(n.game, 'LNAC');
  assert.equal(n.numero, '40008');
});

test('décimo de Navidad (código impreso)', () => {
  const d = L.leerBoleto(['5102601167>0529299204']);
  assert.deepEqual({ ...d }, { kind: 'decimo', game: 'LNAC', sorteo: 102, anyo: 2026, fraccion: 1, serie: 167, numero: '52929' });
});

test('cupón ONCE (código impreso) → Cuponazo', () => {
  const o = L.leerBoleto(['905901070518122682039060']);
  assert.deepEqual(o, { kind: 'once', juego: 'cuponazo', fecha: '2026-12-18', numero: '82039', serie: '060' });
});

test('Euromillones: 3 + 1 y El Millón', () => {
  const s = fx('EMIL'); // 21 23 39 44 49 + 04 11, millón GRF94523
  const t = { game: 'EMIL', apuestas: [{ main: [21, 23, 39, 1, 2], special: [4, 9] }], millon: ['GRF94523'] };
  const r = L.comprobarSelae(t, s);
  assert.equal(r.lineas[0].tipo, '9ª 3 + 1');
  assert.equal(r.lineas[1].texto, 'El Millón');
  assert.equal(r.total, 12.93 + 1000000);
  const sin = L.comprobarSelae({ game: 'EMIL', apuestas: [{ main: [1, 2, 3, 5, 6], special: [1, 2] }], millon: [] }, s);
  assert.equal(sin.ganador, false);
});

test('Euromillones múltiple: 6 números', () => {
  const s = fx('EMIL');
  const r = L.comprobarSelae({ game: 'EMIL', apuestas: [{ main: [21, 23, 39, 44, 1, 2], special: [5, 6] }], millon: [] }, s);
  // C(6,5)=6 apuestas: 2 con 4 aciertos (4+0) y 4 con 3 aciertos (3+0)
  assert.deepEqual(r.lineas.map((l) => [l.tipo, l.veces]), [['7ª 4 + 0', 2], ['10ª 3 + 0', 4]]);
});

test('Primitiva: 5 + complementario, reintegro y Joker', () => {
  const s = fx('LAPR'); // 02 05 26 40 42 45 C(23) R(9), joker 4781884
  const t = { game: 'LAPR', apuestas: [{ main: [2, 5, 26, 40, 42, 23] }], reintegro: 9, joker: '4781000' };
  const r = L.comprobarSelae(t, s);
  assert.deepEqual(r.lineas.map((l) => [l.texto, l.tipo, l.premio]), [
    ['Apuesta 1', '2ª (5 Aciertos + C)', 46102.13],
    ['Apuesta 1', 'Reintegro', 1],
    ['Joker', '4ª (4 primeras o últimas cifras)', 300],
  ]);
});

test('Bonoloto: 3 aciertos', () => {
  const r = L.comprobarSelae({ game: 'BONO', apuestas: [{ main: [8, 11, 21, 1, 2, 3] }], reintegro: 0 }, fx('BONO'));
  assert.equal(r.total, 4);
});

test('El Gordo: 2 + clave y solo clave', () => {
  const s = fx('ELGR'); // 05 27 43 49 52 R(4)
  assert.equal(L.comprobarSelae({ game: 'ELGR', apuestas: [{ main: [5, 27, 1, 2, 3], special: [4] }] }, s).total, 7.21);
  assert.equal(L.comprobarSelae({ game: 'ELGR', apuestas: [{ main: [5, 1, 2, 3, 6], special: [4] }] }, s).total, 1.5);
});

test('EuroDreams: 3 aciertos (sueño indiferente); 6+1 sin importe → pendiente', () => {
  const s = fx('EDMS'); // 03 04 06 19 30 36 C(2)
  assert.equal(L.comprobarSelae({ game: 'EDMS', apuestas: [{ main: [3, 4, 6, 1, 2, 5], special: [2] }] }, s).total, 4.88);
  const top = L.comprobarSelae({ game: 'EDMS', apuestas: [{ main: [3, 4, 6, 19, 30, 36], special: [2] }] }, s);
  assert.equal(top.ganador, true);
  assert.equal(top.pendienteImporte, true);
});

test('ONCE: RSS y premios del Cuponazo', () => {
  const rss = L.leerRssOnce(fs.readFileSync(path.join(__dirname, 'fixtures', 'once-rss.xml'), 'utf8'));
  const cup = rss.find((x) => x.tipo === 'Cuponazo');
  assert.deepEqual([cup.fecha, cup.numero, cup.serie], ['2026-12-18', '34930', '034']);
  assert.equal(rss.find((x) => x.tipo === 'Cupón Diario').numero, '49867');
  const finde = rss.filter((x) => x.tipo === 'Sueldazo Fin de Semana');
  assert.equal(finde[0].adicionales[0].numero, '20592');
  // El cupón del usuario (82039) no tiene premio
  const mio = L.comprobarOnce({ juego: 'cuponazo', numero: '82039', serie: '060' }, cup, null);
  assert.equal(mio.ganador, false);
  // Mismas 3 primeras cifras → 50 €
  assert.equal(L.comprobarOnce({ juego: 'cuponazo', numero: '34911', serie: '001' }, cup, null).total, 50);
  assert.equal(L.comprobarOnce({ juego: 'cuponazo', numero: '34930', serie: '034' }, cup, null).total, 6000000);
});

test('ONCE: tabla de premios leída de la página', () => {
  const texto = `1 premio de 6.000.000 € a las 5 cifras y serie
  134 premios de 40.000 € a las 5 cifras
  1.215 premios de 500 € a las 4 primeras cifras
  1.215 premios de 500 € a las 4 últimas cifras
  12.150 premios de 50 € a las 3 primeras cifras
  1.202.850 premios de 3 € a la primera cifra
  1.093.500 premios de 3 € a la última cifra`;
  assert.deepEqual(L.leerTablaOnce(texto), { '5s': 6000000, 5: 40000, '4p': 500, '4u': 500, '3p': 50, '1p': 3, '1u': 3 });
});

test('URL de resultados ONCE', () => {
  assert.equal(L.urlOnce('cuponazo', '2026-12-18'), 'https://www.juegosonce.es/resultados-cuponazo-18-diciembre-2026');
});
