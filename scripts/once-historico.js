// Guarda los resultados de la ONCE de su RSS (que solo trae el último sorteo de cada juego)
// en data/once.json, para poder comprobar cupones de días anteriores. Lo ejecuta GitHub cada hora.
const fs = require('node:fs');
const path = require('node:path');
const { leerRssOnce } = require('../web/logic.js');

const FICHERO = path.join(__dirname, '..', 'data', 'once.json');
const DIAS = 400;

(async () => {
  const r = await fetch('https://www.juegosonce.es/rss/sorteos2.xml');
  if (!r.ok) throw new Error('RSS ONCE: HTTP ' + r.status);
  const nuevos = leerRssOnce(await r.text());
  if (!nuevos.length) throw new Error('RSS ONCE vacío');
  const antes = fs.existsSync(FICHERO) ? JSON.parse(fs.readFileSync(FICHERO, 'utf8')) : [];
  const clave = (x) => `${x.tipo}|${x.fecha}|${x.sorteo ?? ''}`;
  const todos = new Map(antes.map((x) => [clave(x), x]));
  for (const x of nuevos) todos.set(clave(x), x);
  const limite = new Date(Date.now() - DIAS * 864e5).toISOString().slice(0, 10);
  const lista = [...todos.values()].filter((x) => x.fecha >= limite)
    .sort((a, b) => b.fecha.localeCompare(a.fecha) || a.tipo.localeCompare(b.tipo) || (a.sorteo ?? 0) - (b.sorteo ?? 0));
  fs.writeFileSync(FICHERO, JSON.stringify(lista, null, 1) + '\n');
  console.log(`${nuevos.length} en el RSS, ${lista.length} guardados`);
})().catch((e) => { console.error(e); process.exit(1); });
