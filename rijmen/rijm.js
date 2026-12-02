// De rijmlogica van de webversie, zonder pagina: rijmwoorden, rijmen twee regels, synoniemen.
// index.html tekent wat hier uitkomt; controle/test.mjs test het met node.

// ---------------------------------------------------------------- database

let db = null;

// De database (een sql.js-Database) instellen; de indexen maken we hier, want de database heeft
// er geen (kleiner om te downloaden).
export function zetDatabase(d) {
  db = d;
  cache.clear();
  db.run("CREATE INDEX IF NOT EXISTS woord_woord ON woord(woord); CREATE INDEX IF NOT EXISTS woord_klank ON woord(klank); " +
    "CREATE INDEX IF NOT EXISTS betekenis_woord ON betekenis(woord)");
}

function rijen(sql, params = []) {
  const st = db.prepare(sql);
  st.bind(params);
  const uit = [];
  while (st.step()) uit.push(st.get());
  st.free();
  return uit;
}

const cache = new Map();
function onthoud(soort, sleutel, f) {
  const k = soort + "\u0000" + sleutel;
  if (!cache.has(k)) cache.set(k, f());
  return cache.get(k);
}

// Het woord zelf als de klank bekend is, anders het langste bekende laatste deel (knuffeltijd ->
// tijd). Heeft het woord een geschatte klank, dan moet dat deel er hetzelfde klinken en geen
// onbeklemtoonde uitgang zijn: houding niet via ding.
export const zoekSleutel = (w) => onthoud("sleutel", w, () => {
  const r = rijen("SELECT herkomst FROM woord WHERE woord = ?", [w]);
  if (r.length && r[0][0] !== 2) return w;
  for (let i = 1; i <= w.length - 3; i++) {
    const d = w.slice(i);
    if (!bekend(d)) continue;
    if (!r.length) return d;
    const dk = klankVan(d);
    if (klankVan(w).endsWith(dk) && !onbeklemtoond(dk)) return d;
  }
  return r.length ? w : null;
});
export const bekend = (w) => onthoud("bekend", w, () => rijen("SELECT 1 FROM woord WHERE woord = ? AND herkomst < 2", [w]).length > 0);
export const klankVan = (w) => onthoud("klank", w, () => rijen("SELECT k.klank FROM woord w JOIN klank k ON k.id = w.klank WHERE w.woord = ?", [w])[0]?.[0]);

// Samenstellingen met het woord zelf (jaarvergadering bij vergadering, veranderen bij anderen)
// staan apart in samenLijst: die komen helemaal achteraan, na het aanvullen en het slappe rijm.
const RIJM = (op) => `FROM woord a JOIN woord b ON b.klank = a.klank AND b.id <> a.id
  WHERE a.woord = ? AND coalesce(b.stam, b.id) ${op} coalesce(a.stam, a.id)`;
const lijstMet = (op, w, max) => max > 0 ? onthoud("lijst" + op, w + "\u0000" + max, () => rijen(`SELECT coalesce(b.lettergrepen, 0), b.woord ${RIJM(op)}
    ORDER BY b.herkomst = 2, b.engels AND coalesce(b.rang, 999999) > 20000,
             b.rang IS NULL, b.rang, b.woord
    LIMIT ?`, [w, max])) : [];
const aantalMet = (op, w) => onthoud("aantal" + op, w, () => rijen(`SELECT count(*) ${RIJM(op)}`, [w])[0][0]);
export const rijmlijst = (w, max) => lijstMet("<>", w, max), samenLijst = (w, max) => lijstMet("=", w, max);
export const aantalRijm = (w) => aantalMet("<>", w), aantalSamen = (w) => aantalMet("=", w);

// Slap rijm: woorden die rijmen op de onbeklemtoonde uitgang van een klank. houding (ɑudɪŋ)
// rijmt slap op ding, ring en ontspring (ɪŋ), houdingen op dingen.
const slappeKlanken = (k) => [...k].map((_, i) => k.slice(i)).filter((u, i) => i > 0 && onbeklemtoond(u));
const SLAP = (n) => `FROM woord b JOIN klank k ON k.id = b.klank WHERE k.klank IN (${Array(n).fill("?").join(",")})`;
export const slapLijst = (k, max) => { const u = slappeKlanken(k); return u.length && max > 0 ? rijen(`SELECT coalesce(b.lettergrepen, 0), b.woord ${SLAP(u.length)}
    ORDER BY b.herkomst = 2, b.engels AND coalesce(b.rang, 999999) > 20000,
             b.rang IS NULL, b.rang, b.woord
    LIMIT ?`, [...u, max]) : []; };
export const aantalSlap = (k) => { const u = slappeKlanken(k); return u.length ? rijen(`SELECT count(*) ${SLAP(u.length)}`, u)[0][0] : 0; };

// Synoniemen van een woord, of als het er zelf geen heeft van zijn grondwoord (doet: die van doen), als [betekenis, woord, rijmt], per betekenis (de groep met het gewoonste woord eerst)
// en daarbinnen op frequentie. rijmt is 1 als de klank in `klanken` staat; die woorden vallen nooit
// door het maximum af. Een woord met meer betekenissen staat alleen bij de eerste.
// Het maximum schaalt mee met dat van de rijmwoorden (de − en + gelden voor het hele paneel):
// 15 %, minstens 10; bij 200 rijmwoorden 30 synoniemen, bij 1000 er 150.
export const synMax = (aantal) => Math.max(10, Math.round(aantal * 0.15));
export const SYN_AANTAL = synMax(200);
// Is het woord een vorm van zijn grondwoord (doet: de hij-vorm van doen), dan staan de synoniemen
// van het grondwoord in dezelfde vorm (maakt, verricht), als die bekend is. De eigen synoniemen
// van het woord niet: verdriet is ook een vorm van verdrieten, maar lijden blijft lijden. rijmt
// gaat over de getoonde vorm. s is MATERIALIZED: gk en t gebruiken hem allebei, en anders rekent
// SQLite hem twee keer uit, één keer met een scan van heel betekenis (400 ms per woord in plaats van 2).
const SYN = (n) => `WITH a AS (SELECT id FROM woord WHERE woord = :w UNION SELECT lemma FROM woord WHERE woord = :w AND lemma IS NOT NULL),
  ws AS (SELECT min(v.soort) soort FROM woord w JOIN vorm v ON v.lemma = w.lemma AND v.woord = w.id WHERE w.woord = :w),
  s AS MATERIALIZED (SELECT g.groep, coalesce(f.woord, b.woord) woord, coalesce(b.rang, 999999) r,
           k.klank IN (${Array(n).fill(0).map((_, i) => ":k" + i).join(",")}) rijmt
    FROM a JOIN betekenis x ON x.woord = a.id JOIN betekenis g ON g.groep = x.groep JOIN woord b ON b.id = g.woord
    LEFT JOIN vorm v ON v.lemma = b.id AND v.soort = (SELECT soort FROM ws)
      AND x.woord NOT IN (SELECT id FROM woord WHERE woord = :w)
    LEFT JOIN woord f ON f.id = v.woord
    JOIN klank k ON k.id = coalesce(f.klank, b.klank)
    WHERE b.id NOT IN a AND coalesce(f.woord, b.woord) <> :w),
  gk AS (SELECT groep, min(r) * 1000000 + groep k FROM s GROUP BY groep),
  t AS (SELECT s.woord, min(s.r) r, max(s.rijmt) rijmt, min(gk.k) k FROM s JOIN gk USING (groep) GROUP BY s.woord)`;
export const synoniemen = (w, klanken, max = SYN_AANTAL) => rijen(`${SYN(klanken.length)}
  SELECT k, woord, rijmt FROM (SELECT * FROM t ORDER BY rijmt DESC, r, woord LIMIT :max) ORDER BY k, r, woord`,
  { ":w": w, ":max": max, ...Object.fromEntries(klanken.map((k, i) => [":k" + i, k])) });
export const aantalSyn = (w) => onthoud("synaantal", w, () => rijen(`${SYN(0)} SELECT count(*) FROM t`, { ":w": w })[0][0]);
export const heeftEigenSyn = (w) => onthoud("syneigen", w, () => rijen("SELECT 1 FROM woord w JOIN betekenis b ON b.woord = w.id WHERE w.woord = ? LIMIT 1", [w]).length > 0);
export const lemmaVan = (w) => onthoud("lemma", w, () => rijen("SELECT l.woord FROM woord w JOIN woord l ON l.id = w.lemma WHERE w.woord = ?", [w])[0]?.[0]);

// ---------------------------------------------------------------- tekst

// Het rijmwoord van een regel en de onbeklemtoonde woordjes erna: "ik voel me" -> voel (me),
// "ik hou van je" -> hou (van je). Met de plek van het rijmwoord in de regel (van, tot), zodat
// een klik op een rijmwoord het kan vervangen.
const LOS = new Set(["je", "me", "ze", "we", "het", "er", "ie", "'t", "'m", "'k", "'r", "d'r", "'n"]);
const VOORZETSEL = new Set("aan bij door in met naar om op tot uit van voor".split(" "));
export function rijmdeel(regel) {
  const w = [...regel.matchAll(/['’]?\p{L}[\p{L}'’-]*/gu)].map((m) => {
    const ruw = m[0];
    const achter = ruw.length - ruw.replace(/['’-]+$/, "").length;
    const voor = /^['’]\p{L}{2}/u.test(ruw) && achter < ruw.length - 1 ? 1 : 0;
    return { w: ruw.slice(voor, ruw.length - achter).toLowerCase().replace(/’/g, "'"), van: m.index + voor, tot: m.index + ruw.length - achter };
  }).filter((x) => x.w);
  const staart = [];
  while (w.length > 1 && LOS.has(w[w.length - 1].w)) staart.unshift(w.pop().w);
  if (staart.length && w.length > 1 && VOORZETSEL.has(w[w.length - 1].w)) staart.unshift(w.pop().w);
  if (!w.length) return null;
  const r = w[w.length - 1];
  return { woord: r.w, staart: staart.join(" "), van: r.van, tot: r.tot };
}
export const naamVan = (d) => d.woord + (d.staart ? ` (${d.staart})` : "");

// Een onbeklemtoonde uitgang (-ing, -lijk, -nis, -ig): daarlangs aanvullen of rijmen telt niet.
export const onbeklemtoond = (k) => /^(ɪŋ(s|ən|əs)?|lək(ə|ən|s)?|nɪs(ən)?|əx(ə|ən)?)$/.test(k);

// De klank van een woord en van zijn laatste delen die in het woord hetzelfde klinken, als
// [klank, deel], het woord zelf eerst: spectrometer -> [ometər, spectrometer], [etər, meter].
export const deelKlanken = (w) => onthoud("delen", w, () => {
  const k = klankVan(w), uit = [[k, w]];
  for (let i = 1; i <= w.length - 3; i++) {
    const d = w.slice(i);
    if (!bekend(d)) continue;
    const dk = klankVan(d);
    if (k.endsWith(dk) && !onbeklemtoond(dk)) uit.push([dk, d]);
  }
  return uit;
});

// ---------------------------------------------------------------- wat het paneel toont

// Rijmwoorden bij het laatste woord van een regel, aangevuld tot het maximum: eerst via steeds
// kortere laatste delen die in het woord hetzelfde klinken (spectrometer -> meter), dan met slap
// rijm (houding -> ding), dat zonder eigen kopje achter de echte rijmwoorden komt. Samenstellingen
// met het woord zelf (identiek rijm: kerstfilmpje bij filmpje, bestelling bij voorstelling) staan
// apart in samen en krijgen wat er daarna van het maximum over is.
// Uitkomst: null (geen woord), { naam, gevonden: false }, of { naam, gevonden: true, klank,
// totaal, lijst, aangevuld: [{ deel, klank, n, lijst }], samen: { n, lijst } }; totaal telt de
// rijmwoorden en het slappe rijm, niet samen; een lijst bevat [lettergrepen, woord].
export function rijmenBij(regel, aantal) {
  const deel = rijmdeel(regel);
  if (!deel) return null;
  const sleutel = zoekSleutel(deel.woord);
  if (!sleutel) return { naam: naamVan(deel), gevonden: false };
  const klank = klankVan(sleutel);
  const eigen = aantalRijm(sleutel);

  let rest = aantal - Math.min(eigen, aantal);
  const gehad = new Set([klank]), aangevuld = [];
  for (let i = 1; i <= sleutel.length - 3 && rest > 0; i++) {
    const d = sleutel.slice(i);
    if (!bekend(d)) continue;
    const dk = klankVan(d);
    if (!klank.endsWith(dk) || gehad.has(dk) || onbeklemtoond(dk)) continue;
    const n = aantalRijm(d);
    if (!n) continue;
    gehad.add(dk);
    aangevuld.push({ deel: d, klank: dk, n, lijst: rijmlijst(d, rest) });
    rest -= Math.min(n, rest);
  }

  const slap = aantalSlap(klank), totaal = eigen + slap;
  return {
    naam: sleutel === deel.woord ? naamVan(deel) : `${naamVan(deel)} (via ${sleutel})`, gevonden: true, klank, totaal,
    lijst: [...rijmlijst(sleutel, aantal), ...slapLijst(klank, rest)],
    aangevuld,
    samen: { n: aantalSamen(sleutel), lijst: samenLijst(sleutel, rest - Math.min(slap, rest)) },
  };
}

// Synoniemen van het laatste woord van een regel. Met een tweede regel: rijmt = 1 bij wat daarop
// rijmt, ook via een laatste deel (spectrometer -> beter). Uitkomst: null (geen synoniemen) of
// { woord, lemma, eigen, aantal, lijst: [[betekenis, woord, rijmt]] }; aantal is het totaal, de lijst
// hooguit max lang; eigen: het woord heeft zelf ook
// synoniemen (dunne: diarree), naast die van het grondwoord (dun).
export function synoniemenBij(regel, partnerRegel = null, max = SYN_AANTAL) {
  const deel = rijmdeel(regel);
  if (!deel || !aantalSyn(deel.woord)) return null;
  const p = partnerRegel && rijmdeel(partnerRegel), ps = p && zoekSleutel(p.woord);
  const lijst = synoniemen(deel.woord, ps ? [...new Set(deelKlanken(ps).map(([k]) => k))] : [], max);
  return { woord: deel.woord, lemma: lemmaVan(deel.woord), eigen: heeftEigenSyn(deel.woord), aantal: aantalSyn(deel.woord), lijst };
}
