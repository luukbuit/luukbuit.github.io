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
    "CREATE INDEX IF NOT EXISTS betekenis_woord ON betekenis(woord); CREATE INDEX IF NOT EXISTS vorm_woord ON vorm(woord)");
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
  const k = soort + "\u0000" + filterSql + "\u0000" + sleutel;  // met en zonder filter apart (zonderFilter)
  if (!cache.has(k)) cache.set(k, f());
  return cache.get(k);
}

// Het woord zelf als de klank bekend is, anders het langste bekende laatste deel (knuffeltijd ->
// tijd). Heeft het woord een geschatte klank, dan moet dat deel precies die klank hebben en geen
// onbeklemtoonde uitgang zijn: houding niet via ding, en identificatie (asi) niet via tie (i), want
// dan valt de klinker met de klemtoon weg. Eindigt een woord dat niet in de database
// staat op een onbeklemtoonde uitgang, dan moet het begin een woord of voorvoegsel zijn
// (wandelings|tijd wel, kroe|lig en onverklaar|lijk niet). Een deel na een woord gaat voor een
// langer deel, en na een woord zonder tussenklank eerst (meiden|avond, niet meid|e|navond).
// Na een streepje is het deel ook met 2 letters een woord, en ook op -ing een echt deel: make-up,
// back-up, drive-in en nl-vertaling (woorden met een streepje staan niet in de database) via up, in
// en vertaling.
export const zoekSleutel = (w) => onthoud("sleutel", w, () => {
  const r = rijen("SELECT herkomst FROM woord WHERE woord = ?", [w]);
  if (r.length && r[0][0] !== 2) return w;
  const delen = [...w].map((_, i) => w.slice(i)).filter((d, i) => i > 0 && (d.length >= 3 || w[i - 1] === "-") && bekend(d));
  if (r.length) return delen.find((d) => klankVan(w) === klankVan(d) && !onbeklemtoond(klankVan(d))) ?? w;
  if (gespeld(w)) return klankWoord(LETTER[w.at(-1)][1]);
  const kan = delen.filter((d) => !onbeklemtoondDeel(w, d));
  const deel = kan.find((d) => samenstelling(w, d, [""])) ?? kan.find((d) => samenstelling(w, d))
    ?? (/(lijk|ig|ing|nis)(e|en|er|s|ste)?$/.test(w) && !w.includes("-") ? null : kan.find((d) => !middenInKlinker(w, d)));
  const nk = naamKlank(w);
  if (nk) return deel && klankVan(deel) === nk ? deel : naamWoord(w) ?? (deel && nk.endsWith(klankVan(deel)) ? deel : null);
  return deel ?? alsWoord(w);
});
// Een afkorting die je letter voor letter zegt: een onbekend woord van alleen medeklinkers, eventueel
// met één klinker aan het eind (psv, kfc, klm, cda, fbi). Die rijmt op de naam van de laatste letter:
// psv (pee-es-vee) op zee, klm op hem. Alleen zonder uitspraak in de tabel naam: die gaat voor,
// want zo zegt men het (FBI /ɛv.biˈɑj/ rijmt op ai, niet op zie). Niet bij klanknabootsingen: hmm,
// pff, brr, sst, pst.
const LETTER = Object.fromEntries(("a aa a,b bee e,c cee e,d dee e,e ee e,f ef ɛf,g gee e,h haa a,i ie i,j jee e,k kaa a," +
  "l el ɛl,m em ɛm,n en ɛn,o oo o,p pee e,q kuu y,r er ɛr,s es ɛs,t tee e,u uu y,v vee e,w wee e,x iks ɪks,y ij ɛi,z zet ɛt")
  .split(",").map((x) => { const [l, naam, klank] = x.split(" "); return [l, [naam, klank]]; }));
const letters = (w) => /^[bcdfghjklmnpqrstvwxz]+[aeiouy]?$/.test(w) && w.length > 1
  && !(/^[bfghmprstz]+$/.test(w) && (/(.)\1/.test(w) || /^(hm|sh|pst|pft|pfft|st|ts|tsk|mhm|sht)$/.test(w)));
export const gespeld = (w) => letters(w) && !naamKlank(w) ? [...w].map((l) => LETTER[l][0]).join("-") : null;
// Het gewoonste woord met klank k.
const klankWoord = (k) => rijen(`SELECT b.woord FROM klank k JOIN woord b ON b.klank = k.id AND b.herkomst < 2 AND NOT b.engels
  WHERE k.klank = ? AND ${WOORD} ORDER BY b.rang IS NULL, b.rang, b.woord LIMIT 1`, [k])[0]?.[0] ?? null;
// Een eigennaam met een echte uitspraak (tabel naam: Groningen, Spanje, Lisa, Londen) rijmt als het
// gewoonste woord met dezelfde klank: groningen als woningen, londen als vonden. De uitspraak gaat
// voor een laatste deel met een andere klank (lunteren niet via teren, céline niet via line, achilles
// niet via les); met dezelfde klank blijft het deel (amsterdam via dam). Rijmt er geen woord op de
// klank van de naam, dan via een deel waarvan de klank aan het eind van die van de naam zit
// (utrecht ytrɛxt via recht: echt), en anders niet gevonden (simon imɔn).
const naamKlank = (w) => rijen("SELECT k.klank FROM naam n JOIN klank k ON k.id = n.klank WHERE n.woord = ?", [w])[0]?.[0];
// Een Engels woord alleen als er geen ander is (een Engelse naam: brandon als random).
const naamWoord = (w) => rijen(`SELECT b.woord FROM naam n JOIN woord b ON b.klank = n.klank AND b.herkomst < 2
  WHERE n.woord = ? AND ${WOORD} ORDER BY b.engels, b.rang IS NULL, b.rang, b.woord LIMIT 1`, [w])[0]?.[0] ?? null;
// Een onbekend woord van één lettergreep met een klinker die in het Nederlands maar één klank heeft
// (ij, ei, ui, aa, uu, eu) rijmt als het gewoonste bekende woord van één lettergreep met dezelfde
// spelling na de beginmedeklinkers: heijn als zijn, gaal als taal. Oude spelling in namen: eij en ey
// vóór een medeklinker zijn ij (Heijn, Heyn). Niet bij ee, oo, ie, oe en ou: die klinken in Engelse
// woorden anders (queen, moon, soul), en daar is niet gevonden beter dan toevallig rijm.
const alsWoord = (w) => {
  const m = w.replace(/eij|ey(?=[^aeiouy])/g, "ij").match(/^[^aeiouy]*((ij|ei|ui|aa|uu|eu)[^aeiouy]*)$/);
  if (!m) return null;
  return rijen(`SELECT woord FROM woord WHERE woord LIKE ? AND woord <> ? AND herkomst < 2 AND NOT engels AND lettergrepen = 1
    ORDER BY rang IS NULL, rang, woord`, ["%" + m[1], w]).map(([x]) => x)
    .find((x) => /^[^aeiouy]*$/.test(x.slice(0, -m[1].length))) ?? null;
};
// Een laatste deel dat in een onbekend woord vrijwel altijd onbeklemtoond is: een klank die met ə
// begint (queen niet via een) of, na een klinker, één lettergreep op -en, -er(s) of -els (londen
// niet via den, lappen niet via pen, napels niet via els; gwen wel via wen); zo ook bij het schatten
// in maak_database.py. Bij bekende woorden die zo eindigen, klopte zo'n deel 1 op de 50 keer. Is het
// begin geen woord of voorvoegsel, dan ook niet midden in een klinker (pieter niet via eter, lauren
// niet via uren; wel daan via aan, york via ork en sebastiaan via aan: i-aan zijn twee lettergrepen).
// Een -ie na een dubbele medeklinker is een onbeklemtoond verkleinwoord (pakkie, schattie, honnie,
// meissie): niet via kie, tie of nie (rijmden op nee en die), wel via akkie of assie.
const onbeklemtoondDeel = (w, d) => klankVan(d).startsWith("ə")
  || /^[^aeiouy]*e(n|rs?|ls)$/.test(d) && /[aeiouy]/.test(w.slice(0, -d.length))
  || /^[^aeiouy]*ies?$/.test(d) && /(([^aeiouy])\2|ck)ies?$/.test(w);
const middenInKlinker = (w, d) => {
  const b = w.slice(0, -d.length);
  return /^[aeiouy]/.test(d) && /[aeiou]$/.test(b) && !(/i$/.test(b) && /^aa/.test(d));
};
// Is w een samenstelling met zijn laatste deel d: is het begin een woord van minstens 3 letters
// (eventueel met tussen-s/-e/-en/-er na een woord van minstens 3 letters, niet z|en|uwen of ma|e|stro) of een voorvoegsel?
// Zoals bepaal_stammen in maak_database.py, voor woorden die niet in de database staan:
// knuffel|tijd, liefde|s|vuur, weg|gekust.
const VOORVOEGSELS = new Set(("aan af achter al be bij binnen boven buiten door er ge her in mee mis na om on onder ont op " +
  "over rond samen te ter terug toe tussen uit ver voor weer weg").split(" "));
const samenstelling = (w, d, tussen = ["", "s", "e", "en", "er"]) => {
  const b = w.slice(0, -d.length).replace(/-$/, "");
  return VOORVOEGSELS.has(b) || b.length >= 3 && tussen.some((t) => b.length - t.length >= 3 && b.endsWith(t) && bekend(b.slice(0, b.length - t.length)));
};
export const bekend = (w) => onthoud("bekend", w, () => rijen("SELECT 1 FROM woord WHERE woord = ? AND herkomst < 2", [w]).length > 0);
// Een woord als rij voor een lijst ([lettergrepen, woord, klemtoon, bijklemtoon]), of null als het
// niet door het filter komt.
const rijVan = (w) => rijen(`SELECT coalesce(b.lettergrepen, 0), b.woord, b.klemtoon, b.bijklemtoon FROM woord b
  WHERE b.woord = ? ${filterSql}`, [w])[0] ?? null;
// Is w een samenstelling met zijn sleutel (identiek rijm)? Wat maak_database.py daarover vond (de
// stam): kerstfilmpje en filmpje wel, kregen en regen niet. Voor een woord dat niet in de database
// staat dezelfde regel als daar (samenstelling): knuffeltijd en tijd wel, parijs en rijs niet.
const zelfdeStam = (w, sleutel) => {
  const r = rijen(`SELECT coalesce(a.stam, a.id) = coalesce(b.stam, b.id) FROM woord a JOIN woord b ON b.woord = ?
    WHERE a.woord = ?`, [sleutel, w]);
  return r.length ? r.every(([x]) => x) : samenstelling(w, sleutel);
};
export const klankVan = (w) => onthoud("klank", w, () => rijen("SELECT k.klank FROM woord w JOIN klank k ON k.id = w.klank WHERE w.woord = ?", [w])[0]?.[0]);

// Geen losse letters en zeldzame afkortingen zonder klinker als rijmwoord (t en d bij zee, sm en
// tm bij stem): die staan door de ondertitels hoog in de frequentielijst. Wel u en o, dat zijn
// woorden, en gewone afkortingen (rang <= 10000: tv, cd, sms, wc, dj, pc). Van een spellingtweeling
// (vind/vindt, beloofd/belooft: zelfde grondwoord en klank) alleen de gewoonste; zie tweelingen in
// maak_database.py.
const WOORD = `(length(b.woord) > 1 OR b.woord IN ('u', 'o')) AND b.tweeling IS NULL
  AND (b.woord GLOB '*[aeiouyàáâäèéêëìíîïòóôöùúûü]*' OR coalesce(b.rang, 999999) <= 10000)`;

// Filter op aantal lettergrepen en op de lettergreep met de klemtoon, los of samen, voor alles
// wat het paneel toont (rijmwoorden, aanvullen, -e/-en, slap rijm, zelfde woord, synoniemen). Het
// werkt in de query's, dus vóór het maximum: je krijgt de 100 beste woorden die passen. Alleen de
// hoofdklemtoon telt (KERSTfilmpje bij 1, niet bij 2): het rijm begint altijd op een (bij)klemtoon
// die bij alle rijmwoorden even ver van het eind ligt, dus met de bijklemtoon erbij filterde
// "klemtoon op 3" bij rijmwoorden van 3 lettergrepen niets weg (weggepest: huisarrest, manifest).
// lettergrepen 5 = 5 of meer, klemtoon 4 = 4 of later.
export let filter = { lettergrepen: null, klemtoon: null };
let filterSql = "";
const filterVan = (kol, { lettergrepen: l, klemtoon: k }) => [
  l && (l >= 5 ? `${kol("lettergrepen")} >= 5` : `${kol("lettergrepen")} = ${l}`),
  k && (k >= 4 ? `${kol("klemtoon")} >= 4` : `${kol("klemtoon")} = ${k}`),
].filter(Boolean).map((c) => " AND " + c).join("");
export function zetFilter(f = {}) {
  const getal = (x, max) => Number.isInteger(x) && x >= 1 ? Math.min(x, max) : null;
  filter = { lettergrepen: getal(f.lettergrepen, 5), klemtoon: getal(f.klemtoon, 4) };
  filterSql = filterVan((c) => "b." + c, filter);
  cache.clear();
}
export const filterAan = () => Boolean(filter.lettergrepen || filter.klemtoon);
// Hetzelfde aantal zonder filter, zodat de pagina "3/5" kan tonen (3 passen, 5 zonder filter);
// undefined als het filter uit staat.
const zonderFilter = (f) => { const oud = filterSql; filterSql = ""; try { return f(); } finally { filterSql = oud; } };
const alles = (f) => filterSql ? zonderFilter(f) : undefined;
// Op frequentie, maar achteraan: een geschatte klank (herkomst 2; een vervoegde vorm als zong of
// bleven niet, die klopt vrijwel altijd) en een Engels leenwoord, tenzij gewoon (rang <= 20000).
// Een samenstelling telt alsof ze 5 keer zo zeldzaam is (SAMEN): ziekenhuis, zonsondergang,
// levenslang en terugkomen schuiven achter gewone woorden als geruis, gezang en stromen, die in
// liedjes vaker het rijmwoord zijn dan de ondertitels doen denken (controle/lied.mjs, beide sets).
// Een woord met alleen een voorvoegsel voor zijn stam (gezang, gemoed, verdriet, berekening) is
// geen samenstelling.
const VOORVOEGSEL = "'be', 'ge', 'ver', 'ont', 'er', 'her', 'te', 'on', 'mis', 'onge', 'onbe', 'onver'";
const SAMEN = `(SELECT substr(b.woord, 1, length(b.woord) - length(s.woord)) FROM woord s
  WHERE s.id = b.stam AND substr(b.woord, -length(s.woord)) = s.woord) NOT IN (${VOORVOEGSEL})`;
// Woorden zonder eigen frequentie op die van hun grondwoord (gedroomde via dromen), niet alfabetisch.
const GRONDRANG = "(SELECT l.rang FROM woord l WHERE l.id = b.lemma)";
const VOLGORDE = `ORDER BY b.herkomst = 2 AND (b.lemma IS NULL OR coalesce(b.rang, 999999) > 20000),
             b.engels AND coalesce(b.rang, 999999) > 20000, b.rang IS NULL,
             b.rang * (CASE WHEN ${SAMEN} THEN 5 ELSE 1 END), ${GRONDRANG} IS NULL, ${GRONDRANG}, b.woord`;

// Samenstellingen met het woord zelf (jaarvergadering bij vergadering, veranderen bij anderen)
// staan apart in samenLijst: die komen helemaal achteraan, na het aanvullen en het slappe rijm.
// zonder: het getypte woord, als dat via een laatste deel gaat (kregen via regen), want het rijmt
// zelf ook op dat deel; zijn eigen samenstellingen zijn dan ook identiek rijm (bracht via acht:
// gebracht, meegebracht).
const RIJM = (op) => `FROM woord a JOIN woord b ON b.klank = a.klank AND b.id <> a.id LEFT JOIN woord z ON z.woord = ?
  WHERE a.woord = ? AND b.woord <> ? AND ${WOORD} ${filterSql}
    ${op === "*" ? "" : `AND coalesce(b.stam, b.id) ${op === "=" ? "IN" : "NOT IN"} (coalesce(a.stam, a.id), coalesce(z.stam, z.id, 0))`}`;
const lijstMet = (op, w, max, zonder) => max > 0 ? onthoud("lijst" + op, [w, max, zonder].join("\u0000"), () => rijen(`SELECT coalesce(b.lettergrepen, 0), b.woord, b.klemtoon, b.bijklemtoon ${RIJM(op)}
    ${VOLGORDE} LIMIT ?`, [zonder, w, zonder, max])) : [];
const aantalMet = (op, w, zonder) => onthoud("aantal" + op, w + "\u0000" + zonder, () => rijen(`SELECT count(*) ${RIJM(op)}`, [zonder, w, zonder])[0][0]);
// Alles met dezelfde klank, zonder samenstellingen apart (op "*"): voor een woord dat als een ander
// rijmt (heijn als zijn), want de samenstellingen van zijn zijn geen identiek rijm met heijn.
const alleLijst = (w, max) => lijstMet("*", w, max, w), aantalAlle = (w) => aantalMet("*", w, w);
export const rijmlijst = (w, max, zonder = w) => lijstMet("<>", w, max, zonder), samenLijst = (w, max, zonder = w) => lijstMet("=", w, max, zonder);
export const aantalRijm = (w, zonder = w) => aantalMet("<>", w, zonder), aantalSamen = (w, zonder = w) => aantalMet("=", w, zonder);

// Slap rijm: woorden die rijmen op de onbeklemtoonde uitgang van een klank. houding (ɑudɪŋ)
// rijmt slap op ding, ring en ontspring (ɪŋ), houdingen op dingen. Een klank begint bij de klinker,
// dus -nis (nɪs) rijmt slap op vis en is (ɪs). Ook een uitgang met een volle klinker na de klemtoon
// (VOL: -baar, -heid, -schap, -zaam, -waarts, -maals): meestal draagt die zelf de klank (dankbaar:
// ar, waarheid: ɛit), maar ligt de klemtoon op de stam, dan rijmt het woord slap op de uitgang
// (onvoorSTELbaar op maar, ZELDzaam op naam, BLIJDschap op stap, NOORDwaarts op voorwaarts).
const VOL = /^([bp]ar|hɛit|sxɑp|[sz]am|warts|mals)$/;
const slappeKlanken = (k, vol = true) => [...k].map((_, i) => k.slice(i)).filter((u, i) => i > 0 && (onbeklemtoond(u) || vol && VOL.test(u)))
  .map((u) => u.replace(/^(n|[bp]|h|sx|[sz]|w|m)(?=[aɛɪɑ])/, ""));
// Via de index op woord(klank): met een join op klank liep SQLite heel woord door (300 ms per regel).
const SLAP = (n) => `FROM woord b WHERE b.klank IN (SELECT id FROM klank WHERE klank IN (${Array(n).fill("?").join(",")})) AND ${WOORD} ${filterSql}`;
// Per stam één woord, het gewoonste: anders vullen vormen van hetzelfde woord (ging, uitging,
// omging, doodging) het slappe rijm en blijft er geen plaats over voor "zelfde woord".
export const slapLijst = (k, max, u = slappeKlanken(k)) => u.length && max > 0 ? rijen(`SELECT coalesce(b.lettergrepen, 0), b.woord, b.klemtoon, b.bijklemtoon
    FROM (SELECT b.*, row_number() OVER (PARTITION BY coalesce(b.stam, b.id) ${VOLGORDE}) n ${SLAP(u.length)}) b
    WHERE n = 1 ${VOLGORDE} LIMIT ?`, [...u, max]) : [];
export const aantalSlap = (k, u = slappeKlanken(k)) => u.length ? rijen(`SELECT count(DISTINCT coalesce(b.stam, b.id)) ${SLAP(u.length)}`, u)[0][0] : 0;
// -e en -en rijmen bij het zingen: de n valt weg (Hanne op ontspannen, lange op vangen, ontspannen
// op spanne). Een eigen groep na het aanvullen via een deel en vóór het slappe rijm, zonder vormen
// van hetzelfde woord (lange niet op langen als vorm van lang; wel op het werkwoord langen).
export const nKlank = (k) => /[^ə]ən$/.test(k) ? k.slice(0, -1) : /[^ə]ə$/.test(k) ? k + "n" : null;
const NRIJM = () => `FROM woord b LEFT JOIN woord a ON a.woord = ?
  WHERE b.klank = (SELECT id FROM klank WHERE klank = ?) AND ${WOORD} ${filterSql} AND coalesce(b.stam, b.id) <> coalesce(a.stam, a.id, 0)`;
const nLijst = (w, k, max) => max > 0 ? rijen(`SELECT coalesce(b.lettergrepen, 0), b.woord, b.klemtoon, b.bijklemtoon ${NRIJM()} ${VOLGORDE} LIMIT ?`, [w, k, max]) : [];
const aantalN = (w, k) => rijen(`SELECT count(*) ${NRIJM()}`, [w, k])[0][0];
const nGroep = (w, k, max) => {
  const nk = nKlank(k), n = nk ? aantalN(w, nk) : 0;
  return n ? { deel: null, kop: `ook op ${nk.endsWith("n") ? "-en" : "-e"} (de n zing je niet)`, klank: nk, n, alle: alles(() => aantalN(w, nk)),
    lijst: nLijst(w, nk, max) } : null;
};

// Een woord dat niet in de database staat en geen bekend laatste deel heeft, maar wel eindigt op -ing
// na een bekend woord of werkwoord (knuffel|ing, wiegel(en)|ing): de uitgang, waarop het slap rijmt.
const ING = { ing: "ɪŋ", ings: "ɪŋs", ingen: "ɪŋən" };
const ingUitgang = (w) => { const m = w.match(/^(.+?)(ing|ings|ingen)$/); return m && (bekend(m[1]) || bekend(m[1] + "en")) ? ING[m[2]] : null; };

// Synoniemen van een woord, of als het er zelf geen heeft van zijn grondwoord (doet: die van doen), als [betekenis, woord, rijmt], per betekenis
// en daarbinnen op frequentie. rijmt is 1 als de klank in `klanken` staat; die woorden vallen nooit
// door het maximum af. Een woord met meer betekenissen staat alleen bij de eerste.
// Volgorde van de betekenissen: eerst wat de bron van het woord zelf zegt (de pagina angst: vrees,
// schrik; een synset van ODWN), dan de pagina's van andere woorden die het woord noemen, op het
// paginawoord: de pagina benauwing (angst, druk, spanning) staat bij angst op de plaats van benauwing,
// niet van druk. Binnen een groep eerst die woorden zelf (leugen: bedenksel, dan idee en gedachte),
// dan op frequentie. Is het woord een werkwoordsvorm met eigen synoniemen (maan, toon, geluk), dan
// die eerst en die van het werkwoord erna (maan: satelliet voor zet, drijf; verkeerd: fout voor geweest).
// Het maximum schaalt mee met dat van de rijmwoorden (de − en + gelden voor het hele paneel):
// 15 %, minstens 10; bij 200 rijmwoorden 30 synoniemen, bij 1000 er 150.
export const synMax = (aantal) => Math.max(10, Math.round(aantal * 0.15));
export const SYN_AANTAL = synMax(200);
// Is het woord een vorm van zijn grondwoord (doet: de hij-vorm van doen), dan staan de synoniemen
// van het grondwoord in dezelfde vorm (maakt, verricht), als die bekend is. De eigen synoniemen
// van het woord niet: verdriet is ook een vorm van verdrieten, maar lijden blijft lijden. rijmt
// gaat over de getoonde vorm. s is MATERIALIZED: gk en t gebruiken hem allebei, en anders rekent
// SQLite hem twee keer uit, één keer met een scan van heel betekenis (400 ms per woord in plaats van 2).
const SYN = (n, metFilter = true) => `WITH a AS (SELECT id FROM woord WHERE woord = :w UNION SELECT lemma FROM woord WHERE woord = :w AND lemma IS NOT NULL),
  ws AS (SELECT min(v.soort) soort FROM woord w JOIN vorm v ON v.lemma = w.lemma AND v.woord = w.id WHERE w.woord = :w),
  s AS MATERIALIZED (SELECT g.groep, coalesce(f.woord, b.woord) woord,
           -- kern 2: met de hand toegevoegd (correcties.txt), altijd binnen het maximum en vooraan.
           CASE WHEN max(x.kern, g.kern) = 2 THEN 0 ELSE coalesce(b.rang, 999999) END r,
           k.klank IN (${Array(n).fill(0).map((_, i) => ":k" + i).join(",")}) rijmt,
           (1 - max(x.kern, g.kern)) * 10000000 + (x.woord <> e.id AND (SELECT soort FROM ws) <= 5) * 20000000 achter
    FROM a JOIN betekenis x ON x.woord = a.id JOIN betekenis g ON g.groep = x.groep JOIN woord b ON b.id = g.woord
    LEFT JOIN woord e ON e.woord = :w
    LEFT JOIN vorm v ON v.lemma = b.id AND v.soort = (SELECT soort FROM ws) AND x.woord <> e.id
    LEFT JOIN woord f ON f.id = v.woord
    JOIN klank k ON k.id = coalesce(f.klank, b.klank)
    WHERE b.id NOT IN a AND coalesce(f.woord, b.woord) <> :w
      ${metFilter ? filterVan((c) => `(CASE WHEN f.id IS NULL THEN b.${c} ELSE f.${c} END)`, filter) : ""}
      -- Geen vorm van hetzelfde werkwoord (soort 0-5 in VORMSOORTEN): dacht niet → gedacht, is niet →
      -- zijn, zijn niet → is. Een meervoud of verkleinwoord mag wel (zaak: zaken, stel: stelletje), ook
      -- als het daarnaast een werkwoordsvorm is (tranen: traan, waren: waar).
      AND (coalesce(f.id, b.id) NOT IN (SELECT woord FROM vorm WHERE soort <= 5 AND lemma IN a
                                        UNION SELECT lemma FROM vorm WHERE soort <= 5 AND woord IN a)
        OR coalesce(f.id, b.id) IN (SELECT woord FROM vorm WHERE soort > 5 AND lemma IN a
                                    UNION SELECT lemma FROM vorm WHERE soort > 5 AND woord IN a))
      -- Bij een werkwoordsvorm geen synoniem van het grondwoord zonder vorm van die soort: dat is een
      -- infinitief (liep: uitkomen) of een zelfstandig naamwoord (kuste: hoofdkussen). Bij een verbogen
      -- bijvoeglijk naamwoord geen zelfstandig naamwoord: een synoniem met een meervoud of verkleinwoord
      -- en geen enkele vorm van een bijvoeglijk naamwoord (arme: afdeling via de arm, gekke: mafkees). Een
      -- bijvoeglijk naamwoord zonder die vorm (volwassen, onvolwassen) blijft staan, en ook een werkwoord:
      -- dat is vaak een bijvoeglijk naamwoord op -en (eenzame: verlaten, ontspannen).
      AND NOT (f.woord IS NULL AND x.woord <> e.id AND ((SELECT soort FROM ws) <= 5
        OR (SELECT soort FROM ws) <= 11 AND EXISTS (SELECT 1 FROM vorm WHERE lemma = b.id AND soort >= 12)
          AND NOT EXISTS (SELECT 1 FROM vorm WHERE lemma = b.id AND soort BETWEEN 6 AND 11)))),
  gk AS (SELECT groep, min(r + achter) * 100000 + groep k FROM s GROUP BY groep),
  t AS (SELECT s.woord, min(s.r) r, max(s.rijmt) rijmt, min(gk.k) k, min(s.achter) achter FROM s JOIN gk USING (groep) GROUP BY s.woord)`;
export const synoniemen = (w, klanken, max = SYN_AANTAL) => rijen(`${SYN(klanken.length)}
  SELECT k, woord, rijmt FROM (SELECT * FROM t ORDER BY rijmt DESC, r, woord LIMIT :max) ORDER BY k, achter, r, woord`,
  { ":w": w, ":max": max, ...Object.fromEntries(klanken.map((k, i) => [":k" + i, k])) });
export const aantalSyn = (w, metFilter = true) => onthoud("synaantal" + metFilter, w, () => rijen(`${SYN(0, metFilter)} SELECT count(*) FROM t`, { ":w": w })[0][0]);
export const heeftEigenSyn = (w) => onthoud("syneigen", w, () => rijen("SELECT 1 FROM woord w JOIN betekenis b ON b.woord = w.id WHERE w.woord = ? LIMIT 1", [w]).length > 0);
export const lemmaVan = (w) => onthoud("lemma", w, () => rijen("SELECT l.woord FROM woord w JOIN woord l ON l.id = w.lemma WHERE w.woord = ?", [w])[0]?.[0]);

// ---------------------------------------------------------------- tekst

// Het rijmwoord van een regel en de onbeklemtoonde woordjes erna: "ik voel me" -> voel (me),
// "ik hou van je" -> hou (van je), "ik geef het aan je" -> geef (het aan je). Met de plek van het
// rijmwoord in de regel (van, tot), zodat een klik op een rijmwoord het kan vervangen.
// Ook "maar" en "'s" als partikel (kom maar, kijk 's, ook gespeld als 'ns en es) en 't en 'm zonder
// apostrof (ik weet t). Niet "eens": dat is ook beklemtoond (ik ben het met je eens).
const LOS = new Set(["je", "me", "ze", "we", "het", "er", "ie", "zich", "'t", "'m", "'k", "'r", "d'r", "'n", "'s", "ns", "es", "t", "m", "maar"]);
const VOORZETSEL = new Set("aan bij door in met naar om op tot uit van voor".split(" "));
// Een herhaalteken aan het eind van een regel is geen rijmwoord: in de nacht (2x), [2x], x2, 2x, (bis).
const HERHAAL = /\s*(?:[([]\s*(?:\d+\s*[x×]|[x×]\s*\d+|bis)\s*[)\]]|\d+[x×]|[x×]\d+)\s*$/iu;
// Een ad-lib of echo tussen haakjes achter de regel (backing vocals) ook niet: ik ben de baas (yeah),
// alleen (alleen). Alleen als er daarvoor nog een woord staat; een regel als (oh oh) blijft een regel.
const ADLIB = /(?<=[\p{L}\p{N}].*?)\s*\([^()]*\)[\s\p{P}]*$/u;
// De woorden van een regel zoals je ze zingt, als { w, van, tot }: zonder herhaalteken en ad-lib aan
// het eind, getallen uitgeschreven, klemtoontekens en uitrekking weg (zie rijmdeel).
export function woordenVan(regel) {
  for (let kaal; (kaal = regel.replace(HERHAAL, "").replace(ADLIB, "")) !== regel;) regel = kaal; // ook (2x) (yeah)
  // Een getal met rangtelwoorduitgang (1e, 2de, 21ste) hoort erbij; <3 is een hartje, geen getal.
  // ie met een streepje aan het werkwoord vast (daar gaat-ie, zei-ie) is het onbeklemtoonde ie.
  return [...regel.matchAll(/['’]?\p{L}[\p{L}\p{M}'’-]*|(?<![<\d])['’]?\d+(?:[.,:/]\d+)*(?:%|(?:ste|de|e)(?!\p{L}))?/gu)].flatMap((m) => {
    const ruw = m[0];
    if (/\d/.test(ruw)) return { w: getalWoord(ruw.replace(/^['’]/, "")), van: m.index, tot: m.index + ruw.length };
    const achter = ruw.length - ruw.replace(/['’-]+$/, "").length;
    const voor = /^['’]\p{L}{2}/u.test(ruw) && achter < ruw.length - 1 ? 1 : 0;
    const woord = ruw.slice(voor, ruw.length - achter).toLowerCase().normalize("NFC").replace(/’/g, "'");
    const ie = woord.match(/^(.+)-ie$/);
    if (ie && db && klankVan(ie[1])) return [{ w: ie[1], van: m.index + voor, tot: m.index + voor + ie[1].length }, { w: "ie" }];
    return { w: zonderRek(zonderKlemtoon(woord)), van: m.index + voor, tot: m.index + ruw.length - achter };
  }).filter((x) => x.w);
}
export function rijmdeel(regel) {
  const w = woordenVan(regel);
  const staart = [];
  const los = () => { while (w.length > 1 && LOS.has(w[w.length - 1].w)) staart.unshift(w.pop().w); };
  los();
  if (staart.length && w.length > 1 && VOORZETSEL.has(w[w.length - 1].w)) { staart.unshift(w.pop().w); los(); }
  if (!w.length) return null;
  const r = w[w.length - 1];
  // Aan het eind is een het telwoord, ook zonder accenten (ik wil er nog een, een voor een).
  return { woord: r.w === "een" ? "één" : r.w, staart: staart.join(" "), van: r.van, tot: r.tot };
}

// Nadruk van een woord in de zin, voor het klemtoonpatroon per regel (plan in AGENTS.md, open punt
// "Klemtoonpatroon per regel"; nog niet in de pagina). Bijna 4 op de 5 woorden in een liedje hebben één
// lettergreep, en hun klemtoon hangt af van de zin, niet van het woord:
// - zwak: een woordje met een sjwa of een afgekapte vorm (de, het, een, je, 't, m'n); vrijwel nooit
//   beklemtoond. Een klemtoonteken maakt het sterk (dé, hét, één staan niet in de lijst).
// - beide: de overige functiewoorden (voornaamwoorden, voorzetsels, voegwoorden, hulpwerkwoorden en
//   bijwoordjes als nog, al, wel): meestal onbeklemtoond, met nadruk wel (ik zie JOU). Bij een woord van
//   meer lettergrepen (deze, tegen, hebben, omdat) geldt het voor de lettergreep met de klemtoon.
// - sterk: al het andere (zelfstandige en bijvoeglijke naamwoorden, gewone werkwoorden, tussenwerpsels).
const ZWAK = new Set(("de het een je me we ze ie er te ter ten der des den ge 't 'k 'n 'm 's 'r ns es m'n z'n d'r " +
  "t k n m").split(" "));
const BEIDE = new Set((
  // voornaamwoorden
  "ik jij jou jouw hij zij wij mij hem haar hen hun u uw ons onze men zich mijn zijn gij uwe jullie " +
  "dit dat die deze wat wie welk welke wiens zulk zulke elk elke geen al alle alles iets niets niks " +
  // voorzetsels
  "aan bij door in met naar om op tot uit van voor na per sinds langs naast qua mits tegen onder over " +
  "achter zonder tussen boven binnen buiten via vanaf " +
  // voegwoorden
  "en of maar want dus als toen dan noch doch omdat terwijl hoewel zodat opdat tenzij " +
  // hulpwerkwoorden (zijn staat al bij de voornaamwoorden)
  "ben bent is was waren heb hebt heeft had hadden hebben kan kun kunt kon konden kunnen zal zul zult " +
  "zou zouden zullen wil wilt wou wilde wilden willen mag mocht mochten mogen moet moest moesten " +
  "moeten word wordt werd werden worden " +
  // bijwoordjes
  "nog ook wel niet toch nou nu zo weer hier daar waar hoe pas eens even toe mee").split(" "));
export const nadruk = (w) => ZWAK.has(w) ? "zwak" : BEIDE.has(w) ? "beide" : "sterk";

// Klemtoontekens (jóú, dát, níet) weg, maar alleen als het woord zo niet bestaat en zonder wel:
// één, café en rosé blijven staan. Trema's en andere accenten blijven altijd (coördinatie, crème).
function zonderKlemtoon(w) {
  if (!db || !/[áéíóúý]/.test(w) || klankVan(w)) return w;
  const kaal = w.normalize("NFD").replace(/́/g, "").normalize("NFC");
  return klankVan(kaal) ? kaal : w;
}

// Uitgerekt geschreven (neeeee, jaaa, nooooit, hallooo): bestaat het woord niet, dan mag een letter
// die drie keer of vaker staat, of aa, ii of uu aan het eind (jaa), terug naar één of twee keer.
// Het gewoonste woord met een klinker wint (zooo: zo, niet zoo; mmm wordt geen m). Een onbekende
// samentrekking op 's zonder apostrof als dat een woord is (hoe's: hoes).
function zonderRek(w) {
  if (!db || klankVan(w)) return w;
  if (/\p{L}'s$/u.test(w) && klankVan(w.replace("'", ""))) return w.replace("'", ""); // hoe's: hoes
  if (!/(\p{L})\1\1|([aiu])\2$/u.test(w)) return w;
  let opties = [""];
  for (const [stuk] of w.matchAll(/(.)\1*/gsu)) {
    const korter = stuk.length > 1 ? [stuk[0], stuk.slice(0, 2)] : [stuk];
    opties = opties.flatMap((o) => korter.map((k) => o + k));
    if (opties.length > 64) return w;
  }
  opties = opties.filter((o) => [...o].some((c) => KLINKER.includes(c)));
  if (!opties.length) return w;
  return rijen(`SELECT woord FROM woord WHERE woord IN (${opties.map(() => "?").join(",")})
    ORDER BY rang IS NULL, rang, woord LIMIT 1`, opties)[0]?.[0] ?? w;
}

// Een getal zoals je het zingt: 17 -> zeventien, '69 -> negenenzestig. Alleen hele getallen tot
// 9999; voor het rijm telt het laatste stuk, en dat ligt dan vast (1969 eindigt op negenenzestig,
// of je nu negentienhonderd of negentien zingt). Een tijd, kommagetal, 100% of 007 blijft
// staan zoals het is en is dus geen bekend woord: hoe je die zingt, raden we niet.
const EEN = "nul één twee drie vier vijf zes zeven acht negen tien elf twaalf dertien veertien vijftien zestien zeventien achttien negentien".split(" ");
const TIEN = ",,twintig,dertig,veertig,vijftig,zestig,zeventig,tachtig,negentig".split(",");
// Met een rangtelwoorduitgang (1e, 2de, 8ste): eerste, tweede, derde, achtste, twintigste, honderdste.
function getalWoord(g) {
  const [, getal, rang] = g.match(/^(.*?)(ste|de|e)?$/);
  if (rang && /^(0|[1-9]\d{0,3})$/.test(getal)) {
    const t = getalWoord(getal);
    return /(één|een)$/.test(t) ? t.replace(/(één|een)$/, "eerste") : /drie$/.test(t) ? t.replace(/drie$/, "derde")
      : /(acht|tig|honderd|duizend)$/.test(t) ? t + "ste" : t + "de";
  }
  if (!/^(0|[1-9]\d{0,3})$/.test(g)) return g;
  const n = +g, rest = n % 100;
  let honderd = Math.floor(n / 100), duizend = 0;
  if (honderd === 10 || honderd >= 20) { duizend = Math.floor(honderd / 10); honderd %= 10; } // 1969: negentienhonderd...
  const eenheid = (x) => (x === 1 ? "een" : EEN[x]);
  const tot100 = (x) => x < 20 ? EEN[x] : !(x % 10) ? TIEN[x / 10] :
    eenheid(x % 10) + (/e$/.test(EEN[x % 10]) ? "ën" : "en") + TIEN[Math.floor(x / 10)];
  return (duizend ? (duizend > 1 ? tot100(duizend) : "") + "duizend" : "") +
    (honderd ? (honderd > 1 ? tot100(honderd) : "") + "honderd" : "") +
    (rest === 1 && n > 1 ? "een" : rest || !n ? tot100(rest) : "");
}
export const naamVan = (d) => d.woord + (d.staart ? ` (${d.staart})` : "");

// Een onbeklemtoonde uitgang (-ing, -lijk, -nis, -ig): daarlangs aanvullen of rijmen telt niet.
export const onbeklemtoond = (k) => /^(ɪŋ(s|ən|əs)?|lək(ə|ən|s)?|nɪs(ən)?|əx(ə|ən)?)$/.test(k);

// Kan een laatste deel d (klank dk) van een woord met klank k het rijm dragen? Het deel ligt achter
// de klemtoon van het woord, dus het moet een echt woord zijn en geen stukje spelling: minstens 4
// letters (spectrometer via meter, niet positie via tie, basis via sis, cola via ola), geen klank
// die met ə begint (treinen niet via nen) en niet binnen een onbeklemtoonde uitgang van het woord
// (houding niet via ding, kennis niet via nis: nɪs). En het woord is daar samengesteld (opDeelgrens).
const draagtRijm = (w, k, d, dk) => d.length >= 4 && !dk.startsWith("ə") && !onbeklemtoond(dk)
  && !slappeKlanken(k, false).some((u) => u.endsWith(dk)) && !kortInGrondwoord(w, d) && opDeelgrens(w, d);
// Een vorm vult aan zoals zijn grondwoord: is het deel daar korter dan 4 letters of geen woord, dan
// telt het ook in de vorm niet (hippies niet via pies: hippie, pie; tralies, smerissen, weduwen,
// oorlogen; weekenden niet via kenden: weekend, kend; predikt niet via dikt), tenzij de herkomst
// van de vorm daar de grens noemt (een|heden: heid staat er niet in). Het grondwoord: het lemma, het
// begin voor een korte uitgang volgens de herkomst (tragedie|s), of het woord zonder -s of -en.
const kortInGrondwoord = (w, d) => {
  const b = w.slice(0, -d.length), g = grensVan(w);
  return [lemmaVan(w), g !== null && w.length - g < 3 && w.slice(0, g), w.endsWith("s") && w.slice(0, -1), w.endsWith("en") && w.slice(0, -2)]
    .some((x) => x && x !== w && x.startsWith(b) && bekend(x)
      && (x.length - b.length < 4 || g !== b.length && klankVan(x.slice(b.length)) === undefined));
};
// Begint het deel waar het woord uit twee delen bestaat? Dan heeft het een bijklemtoon en rijmt het
// (ei|land, spectro|meter, ant|woord); een lettergreep die alleen zo gespeld wordt niet (a|vond,
// fami|lies, ie|mand, zom|bies). Zo is het als het begin een woord of voorvoegsel is
// (verrassings|aanval, weder|opbouw), en anders alleen bij een deel dat met een medeklinker begint
// (een lettergreep pakt de medeklinker voor zijn klinker mee: car-na-val niet via aval, nog-maals),
// niet midden in ch (li-chaam niet via haam), en als de herkomst het zegt (kolom grens: ei|land, en
// verder in de rest: weder|op|bouw) of als er drie medeklinkers samenkomen, ook voor de grens
// (ant|woord, brain|stormen, count|down; niet bi|stro, mae|stro), wat binnen één deel bijna niet voorkomt. Eindigt het woord volgens de
// herkomst op een achtervoegsel (grens = lengte: bast|aard, onvoorstel|baar), dan nooit. Noemt de
// herkomst een grens, dan gaat die voor een begin dat toevallig een woord is: n|iemand niet via
// nie|mand, goeden|avond niet via goede|navond (een grens vóór een uitgang als antwoord|en telt niet).
const KLINKER = "aeiouyàáâäèéêëìíîïòóôöùúûü";
const opDeelgrens = (w, d) => {
  const b = w.slice(0, -d.length), g = grensVan(w);
  if (g === w.length || g !== null && g > b.length && w.length - g >= 3 && bekend(w.slice(g))) return false;
  if (g !== null && g < b.length) return opDeelgrens(w.slice(g), d);
  if (samenstelling(w, d)) return true;
  if (KLINKER.includes(d[0]) || b.endsWith("c") && d[0] === "h") return false;
  const medeklinkers = b.length - b.search(`[^${KLINKER}]*$`) + d.search(`[${KLINKER}]|$`);
  return medeklinkers >= 3 && !KLINKER.includes(b.at(-1)) || g === b.length;
};
const grensVan = (w) => onthoud("grens", w, () => rijen("SELECT grens FROM woord WHERE woord = ?", [w])[0]?.[0] ?? null);

// De klank van een woord en van zijn laatste delen die in het woord hetzelfde klinken en het rijm
// kunnen dragen (draagtRijm), als [klank, deel], het woord zelf eerst: spectrometer -> [ometər,
// spectrometer], [etər, meter].
export const deelKlanken = (w) => onthoud("delen", w, () => {
  const k = klankVan(w), uit = [[k, w]];
  for (let i = 1; i <= w.length - 3; i++) {
    const d = w.slice(i);
    if (!bekend(d)) continue;
    const dk = klankVan(d);
    if (k.endsWith(dk) && draagtRijm(w, k, d, dk)) uit.push([dk, d]);
  }
  return uit;
});

// ---------------------------------------------------------------- wat het paneel toont

// Rijmwoorden bij het laatste woord van een regel, aangevuld tot het maximum: eerst via steeds
// kortere laatste delen die in het woord hetzelfde klinken en het rijm kunnen dragen (spectrometer ->
// meter, zie draagtRijm), dan met slap rijm (houding -> ding), dat zonder eigen kopje achter de
// echte rijmwoorden komt. Samenstellingen
// met het woord zelf (identiek rijm: kerstfilmpje bij filmpje, bestelling bij voorstelling) staan
// apart in samen en krijgen wat er daarna van het maximum over is. Een onbekend woord op -ing
// (knuffeling) krijgt alleen slap rijm (ingUitgang).
// Uitkomst: null (geen woord), { naam, gevonden: false }, of { naam, gevonden: true, klank,
// totaal, alle, lijst, aangevuld: [{ deel, klank, n, alle, lijst }], samen: { n, alle, lijst } }; totaal telt de
// rijmwoorden en het slappe rijm, niet samen; alle is hetzelfde aantal zonder filter (undefined
// als het filter uit staat); een lijst bevat [lettergrepen, woord, klemtoon,
// bijklemtoon] (bijklemtoon: begin van de rijmklank als dat niet de hoofdklemtoon is, anders null).
export function rijmenBij(regel, aantal) {
  const deel = rijmdeel(regel);
  if (!deel) return null;
  const sleutel = zoekSleutel(deel.woord);
  if (!sleutel) {
    const u = ingUitgang(deel.woord);
    return u ? { naam: `${naamVan(deel)} (via -ing)`, gevonden: true, klank: u, totaal: aantalSlap(u, [u]), alle: alles(() => aantalSlap(u, [u])),
      lijst: slapLijst(u, aantal, [u]),
      aangevuld: [], samen: { n: 0, lijst: [] } } : { naam: naamVan(deel), gevonden: false };
  }
  const klank = klankVan(sleutel);
  // Rijmt het woord als een ander woord (heijn als zijn, groningen als woningen), dan horen alle
  // woorden met die klank bij de rijmwoorden, dat woord vooraan, en is er niets om aan te vullen
  // via een laatste deel: de delen van zijn zijn niet die van heijn.
  if (sleutel !== deel.woord && !deel.woord.endsWith(sleutel)) {
    const u = slappeKlanken(klank).filter((k) => k !== klank && k !== nKlank(klank));
    const zelf = rijVan(sleutel), n = aantalAlle(sleutel) + (zelf ? 1 : 0), slap = aantalSlap(klank, u);
    const g = nGroep(sleutel, klank, aantal - Math.min(n, aantal)), rest = aantal - Math.min(n, aantal) - Math.min(g?.n ?? 0, aantal - Math.min(n, aantal));
    return { naam: `${naamVan(deel)} (${gespeld(deel.woord) ?? `als ${sleutel}`})`, gevonden: true, klank, totaal: n + slap,
      alle: alles(() => aantalAlle(sleutel) + 1 + aantalSlap(klank, u)),
      lijst: [...(zelf ? [zelf] : []), ...alleLijst(sleutel, aantal - (zelf ? 1 : 0)), ...slapLijst(klank, rest, u)],
      aangevuld: g ? [g] : [], samen: { n: 0, lijst: [] } };
  }
  // Gaat het woord via een laatste deel (kregen -> regen), dan hoort dat deel er zelf ook bij: als
  // samenstelling bij identiek rijm (kerstfilmpje: filmpje), anders vooraan bij de rijmwoorden.
  const zelf = sleutel === deel.woord ? null : rijVan(sleutel), via = zelf ? [zelf] : [];
  const viaSamen = via.length && zelfdeStam(deel.woord, sleutel) ? via : [], viaRijm = viaSamen.length ? [] : via;
  const eigen = aantalRijm(sleutel, deel.woord) + viaRijm.length;

  let rest = aantal - Math.min(eigen, aantal);
  const gehad = new Set([klank]), aangevuld = [];
  for (let i = 1; i <= sleutel.length - 3 && rest > 0; i++) {
    const d = sleutel.slice(i);
    if (!bekend(d)) continue;
    const dk = klankVan(d);
    if (!klank.endsWith(dk) || gehad.has(dk) || !draagtRijm(sleutel, klank, d, dk)) continue;
    const n = aantalRijm(d);
    if (!n) continue;
    gehad.add(dk);
    aangevuld.push({ deel: d, klank: dk, n, alle: alles(() => aantalRijm(d)), lijst: rijmlijst(d, rest) });
    rest -= Math.min(n, rest);
  }

  const g = rest > 0 && nGroep(sleutel, klank, rest);
  if (g) { aangevuld.push(g); gehad.add(g.klank); rest -= Math.min(g.n, rest); }

  // Geen slap rijm op een klank die al via een deel kwam (ondenkbaar via denkbaar: ar).
  const u = slappeKlanken(klank).filter((k) => !gehad.has(k));
  const slap = aantalSlap(klank, u), totaal = eigen + slap, ruimte = rest - Math.min(slap, rest);
  return {
    naam: sleutel === deel.woord ? naamVan(deel) : `${naamVan(deel)} (via ${sleutel})`, gevonden: true, klank, totaal,
    alle: alles(() => aantalRijm(sleutel, deel.woord) + (sleutel !== deel.woord && !zelfdeStam(deel.woord, sleutel) ? 1 : 0) + aantalSlap(klank, u)),
    lijst: [...viaRijm.slice(0, aantal), ...rijmlijst(sleutel, aantal - viaRijm.length, deel.woord), ...slapLijst(klank, rest, u)],
    aangevuld,
    samen: { n: aantalSamen(sleutel, deel.woord) + viaSamen.length,
      alle: alles(() => aantalSamen(sleutel, deel.woord) + (sleutel !== deel.woord && zelfdeStam(deel.woord, sleutel) ? 1 : 0)),
      lijst: [...viaSamen.slice(0, ruimte), ...samenLijst(sleutel, ruimte - viaSamen.length, deel.woord)] },
  };
}

// Synoniemen van het laatste woord van een regel. Met een tweede regel: rijmt = 1 bij wat daarop
// rijmt, ook via een laatste deel (spectrometer -> beter). Uitkomst: null (geen synoniemen) of
// { woord, lemma, eigen, aantal, lijst: [[betekenis, woord, rijmt]] }; aantal is het totaal, de lijst
// hooguit max lang; eigen: het woord heeft zelf ook
// synoniemen (dunne: diarree), naast die van het grondwoord (dun).
export function synoniemenBij(regel, partnerRegel = null, max = SYN_AANTAL) {
  const deel = rijmdeel(regel);
  // Met een filter dat alle synoniemen weghaalt: aantal 0 (de pagina zegt dan dat het aan het filter ligt).
  if (!deel || !aantalSyn(deel.woord, false)) return null;
  const p = partnerRegel && rijmdeel(partnerRegel), ps = p && zoekSleutel(p.woord);
  const lijst = synoniemen(deel.woord, ps ? [...new Set(deelKlanken(ps).map(([k]) => k))] : [], max);
  return { woord: deel.woord, lemma: lemmaVan(deel.woord), eigen: heeftEigenSyn(deel.woord), aantal: aantalSyn(deel.woord),
    alle: filterAan() ? aantalSyn(deel.woord, false) : undefined, lijst };
}

// ---------------------------------------------------------------- rijmschema (de schrijfpagina)

// De keuze in de lijst schema van index.html: "AABB", "ABAB", ... , een sonnet, of "" (vrij).
// Een schema geldt per strofe (ABBA: elke strofe opnieuw), behalve de sonnetten: die tellen de
// regels van de hele tekst, zonder witregels, want ze rijmen over de witregels heen (de kwatrijnen
// van het klassieke sonnet op elkaar, de terzetten op elkaar; de witregels mogen ook weg).
export const HELE_TEKST = {
  sonnet: "ABBAABBACDCDCD",       // klassiek (Petrarca): ABBA ABBA CDC DCD
  "sonnet-vrij": "ABBACDDCEFEFEF",  // zoals Nijhoff: ABBA CDDC EFE FEF
  shakespeare: "ABABCDCDEFEFGG",  // ABAB CDCD EFEF GG
};
const heleTekst = (keuze) => Object.hasOwn(HELE_TEKST, keuze);
export const schemaVan = (keuze) => HELE_TEKST[keuze] ?? keuze ?? "";
// De letter van de p-de regel (vanaf 1) van een strofe, of bij een sonnet van de tekst. Is een
// strofe langer dan het schema, dan herhaalt het schema met nieuwe klanken: een couplet van acht
// regels in AABB is AABBCCDD, in ABAB ABABCDCD (regel 5 rijmt niet terug op regel 2). Niet bij
// AAAA (één klank per strofe) en de sonnetten (na 14 regels begint een nieuw sonnet).
export const letterVan = (keuze, p) => {
  const s = schemaVan(keuze);
  if (!s) return "";
  const l = s[(p - 1) % s.length], n = new Set(s).size;
  if (heleTekst(keuze) || n === 1) return l;
  return String.fromCharCode(65 + (l.charCodeAt(0) - 65 + Math.floor((p - 1) / s.length) * n) % 26);
};

// Een regel zonder letters of cijfers (..., ***, een streepje) of met alleen een label tussen
// blokhaken ([Refrein], [Couplet 2]) wordt niet gezongen: die telt als witregel. Zo ook een
// herhaalteken op een eigen regel ((2x), x2, (bis)) onder een refrein: dat sluit het blok af.
const geenRegel = (t) => !/[\p{L}\p{N}]/u.test(t) || /^\s*\[[^\]]*\]\s*$/.test(t) || !t.replace(HERHAAL, "").trim();

// De tekst ontleed (regels: de regels van de tekst, i: de regel van de cursor, vanaf 0): per regel
// de plaats in de strofe (0 = lege regel) en de eerste regel van de strofe. Op een lege regel direct
// na een strofe schrijf je de volgende regel van die strofe. Voor de sonnetten ook het hoeveelste
// niet-lege regel het is (nr) en welke regels dat zijn (c.vol); op een lege regel schrijf je de volgende.
// c: de cursor, met zijn regel (i), plaats (p), de eerste regel van zijn strofe (start) en nr.
export function strofen(regels, i) {
  const plaats = [], begin = [], nr = [], vol = [];
  regels.forEach((r, k) => {
    nr.push(geenRegel(r) ? 0 : vol.push(k));
    if (geenRegel(r)) { plaats.push(0); begin.push(k + 1); return; }
    const p = k > 0 && plaats[k - 1] ? plaats[k - 1] + 1 : 1;
    plaats.push(p);
    begin.push(p === 1 ? k : begin[k - 1]);
  });
  const c = plaats[i] ? { i, p: plaats[i], start: begin[i] }
    : i > 0 && plaats[i - 1] ? { i, p: plaats[i - 1] + 1, start: begin[i - 1] }
    : { i, p: 1, start: i };
  c.nr = nr[i] || vol.filter((j) => j < i).length + 1;
  c.vol = vol;
  return { regels, plaats, begin, nr, c };
}

// De regel (index) waarop de regel van de cursor moet rijmen, of -1. Per strofe: terug in de
// strofe; bij een sonnet: terug in hetzelfde sonnet (na 14 regels begint een nieuw).
export function partnerVan(a, keuze) {
  const { c } = a, heel = heleTekst(keuze);
  const p = heel ? c.nr : c.p, l = letterVan(keuze, p), s = schemaVan(keuze);
  if (!l) return -1;
  // Alleen in dezelfde herhaling van het schema (zie letterVan); bij AAAA in de hele strofe.
  const eerste = new Set(s).size > 1 ? p - (p - 1) % s.length : 1;
  for (let j = p - 1; j >= eerste; j--) if (letterVan(keuze, j) === l) return heel ? c.vol[j - 1] : c.start + j - 1;
  return -1;
}

// De letter in de kantlijn bij regel i, of "". Op een lege regel direct onder een strofe staat de
// letter van de regel die je daar gaat schrijven (alleen bij de cursor).
export function letterVanRegel(a, i, keuze) {
  const p = heleTekst(keuze) ? a.nr[i] || (i === a.c.i ? a.c.nr : 0) : a.plaats[i] || (i === a.c.i ? a.c.p : 0);
  return p ? letterVan(keuze, p) : "";
}

// Wat het paneel bij de cursor toont (als er geen woord is aangeklikt of geselecteerd), als indexen
// in de regels (-1: niets). Moet de regel ergens op rijmen: de synoniemen van je eigen woord (eigen;
// groen wat op de partner rijmt), die regel (partner) en zijn rijmwoorden (bron). Anders de
// rijmwoorden bij je eigen regel (nieuw rijm: alternatieven), of zonder schema op een lege regel
// die bij de regel erboven.
export function bijCursor(a, keuze) {
  const { regels, c } = a, j = partnerVan(a, keuze), eigen = !geenRegel(regels[c.i] || "") && !!rijmdeel(regels[c.i]);
  if (j >= 0) return { eigen, partner: j, bron: j };
  if (eigen) return { eigen, partner: -1, bron: c.i };
  if (!schemaVan(keuze) && c.p > 1) return { eigen, partner: c.i - 1, bron: c.i - 1 };
  return { eigen, partner: -1, bron: -1 };
}

// Het woord waarin de cursor staat (plek: de plaats in de regel), of null aan het einde van de
// regel (daarna alleen nog spaties of leestekens): zet je de cursor in een woord, dan zie je dat
// woord, aan het einde het schema. Ook een getal, zoals je het zingt (17: zeventien).
export function woordOpPlek(tekst, plek) {
  if (/^[\s\p{P}]*$/u.test(tekst.slice(plek))) return null;
  for (const m of tekst.matchAll(/['’]?\p{L}[\p{L}'’-]*|(?<![<\d])['’]?\d+(?:[.,:/]\d+)*(?:%|(?:ste|de|e)(?!\p{L}))?/gu))
    if (m.index <= plek && plek <= m.index + m[0].length) return rijmdeel(m[0])?.woord ?? null;
  return null;
}

// ⌥-klik op een rijmwoord: waar het in de regel (tekst) van de cursor komt, als { van, tot, invoeg }.
// Het rijmwoord van de regel wordt vervangen, met hoofdletter als het oude er een had ("ik voel me"
// -> "ik wil me"); is de regel leeg of eindigt hij op een spatie, dan komt het woord aan het eind.
export function vervangRijmwoord(tekst, w) {
  const d = rijmdeel(tekst);
  if (!d || /\s$/.test(tekst)) return { van: tekst.length, tot: tekst.length, invoeg: w };
  return { van: d.van, tot: d.tot, invoeg: /^\p{Lu}/u.test(tekst.slice(d.van)) ? w[0].toUpperCase() + w.slice(1) : w };
}

// ---------------------------------------------------------------- metrum

// Het klemtoonpatroon van een regel en hoe hij past op een metrum (plan in AGENTS.md, "Klemtoonpatroon
// per regel"). Per lettergreep een soort:
//   H  hoofdklemtoon van een woord van meer lettergrepen (onBEkend): altijd beklemtoond
//   S  een sterk woord van één lettergreep (nacht, loop, goed): meestal beklemtoond
//   B  kan allebei: een bijklemtoon (zonsonderGANG) of een functiewoord (ik, in, en, hebben; nadruk)
//   Z  een zwak woordje (de, het, een, je): vrijwel nooit beklemtoond
//   O  een onbeklemtoonde lettergreep van een woord van meer lettergrepen (ONbekend: on, kend)
// In de pagina: H en S ●, B ○, Z en O ·.
export const TEKEN = { H: "●", S: "●", B: "○", Z: "·", O: "·" };

// Lettergrepen uit de spelling, in Nederlandse klinkereenheden (zoals lettergrepen_spelling in
// wiktionary_rijm.py): een lange klinker of tweeklank is één lettergreep, een trema begint een nieuwe.
const KERN = /eeuw|ieuw|ieu(?![rsz])|eau|aai|ooi|oei|aa|ee|oo|uu|ie|oe|eu|ei|ij|ui|ou|au|ai|oi|ae|[aeo]y|é[eé]|[aeiouyéèêáóúàâ]/g;
export const spellingGrepen = (w) => {
  const x = w.toLowerCase().replace(/[ëïüöä]/g, (c) => "-" + c.normalize("NFD")[0])
    .replace(/que(?=s?$)|qu|^y(?=[aeiou])|(?<=[tsc])i(?=[aou])|i(?=è)/g, "k");
  return (x.match(KERN) || []).length;
};
const klankGrepen = (k) => (k.match(/[aeiouyøɑɛɪɔʏœəæ]+/g) || []).length;
const ONBEKLEMTOOND_VOOR = /^(be|ge|ver|ont|her|er)(?=[^aeiou])/;

// Het patroon van één woord: { grepen: [hoofd, bij, ...] als "●", "○" of "·" per lettergreep, bron }.
// bron: woord (database: klemtoon en bijklemtonen), naam (tabel naam: de klemtoon waar de rijmklank
// begint), delen (een samenstelling die niet in de database staat: gitaar|held, tandarts|dekking; de
// klemtoon van het eerste deel, het laatste deel krijgt een bijklemtoon), spelling (onbekend: de
// klemtoon vooraan, na be-, ge-, ver-, ont-, her-, er- op de tweede lettergreep).
const vanDatabase = (w) => rijen("SELECT lettergrepen, klemtoon, bijklemtonen FROM woord WHERE woord = ? AND lettergrepen IS NOT NULL", [w])[0];
const grepenVan = (n, k, bij) => {
  const b = new Set(String(bij ?? "").split(" ").filter(Boolean).map(Number));
  return Array.from({ length: n }, (_, i) => (i + 1 === k ? "●" : b.has(i + 1) ? "○" : "·"));
};
export const woordPatroon = (w) => onthoud("patroon", w, () => {
  const r = vanDatabase(w);
  if (r) return { grepen: grepenVan(r[0], r[1] ?? 1, r[2]), bron: "woord" };
  const nk = naamKlank(w), n = Math.max(1, spellingGrepen(w));
  if (nk) return { grepen: grepenVan(n, Math.max(1, n - klankGrepen(nk) + 1)), bron: "naam" };
  // Een samenstelling: het langste laatste deel (minstens 4 letters, zoals bij het rijm: naarden niet
  // via den) met een bekend eerste deel,
  // eventueel met tussen-s, -e- of -en- (levens|lust, kinder|lied); niet midden in een klinker
  // (naarden niet als na|arden).
  for (let i = 2; i <= w.length - 4; i++) {
    const kop = w.slice(0, i), staart = vanDatabase(w.slice(i));
    if (!staart || spellingGrepen(kop) + spellingGrepen(w.slice(i)) !== n) continue;
    const eerst = [kop, kop.replace(/(s|e|en|er)$/, "")].map(vanDatabase).find(Boolean);
    if (!eerst) continue;
    const nk1 = spellingGrepen(kop), a = grepenVan(eerst[0], eerst[1] ?? 1, eerst[2]);
    const voor = nk1 > a.length ? [...a, ...Array(nk1 - a.length).fill("·")] : a.slice(0, nk1);
    const achter = grepenVan(staart[0], staart[1] ?? 1, staart[2]).map((g) => (g === "●" ? "○" : g));
    return { grepen: [...voor, ...achter], bron: "delen" };
  }
  const k = ONBEKLEMTOOND_VOOR.test(w) && n > 1 ? 2 : 1;
  return { grepen: grepenVan(n, k), bron: "spelling" };
});

// De lettergrepen van een regel (of een deel ervan) als [{ soort, woord }], woord = index in
// woordenVan. Een woord van één lettergreep krijgt zijn soort uit nadruk; bij een functiewoord van
// meer lettergrepen (deze, tegen, hebben, omdat) is de klemtoon B.
export function regelGrepen(regel) {
  const uit = [];
  woordenVan(regel).forEach(({ w }, i) => {
    const g = woordPatroon(w).grepen, nd = nadruk(w);
    if (g.length === 1) uit.push({ soort: nd === "zwak" ? "Z" : nd === "beide" ? "B" : g[0] === "·" ? "Z" : "S", woord: i });
    else g.forEach((t) => uit.push({ soort: t === "●" ? (nd === "sterk" ? "H" : "B") : t === "○" ? "B" : "O", woord: i }));
  });
  return uit;
}

// De metra: een voet die zich herhaalt (jambe ·●), of een vaste reeks voeten met keuzes (de
// dactylische hexameter: vijf keer ●·· of een spondee ●● en dan ●● of ●·). × is vrij (beklemtoond of
// niet): de tweede lettergreep van een spondee, zodat die als één heffing telt.
export const METRA = {
  jambe: { naam: "jambe", voet: "·●" },
  trochee: { naam: "trochee", voet: "●·" },
  dactylus: { naam: "dactylus", voet: "●··" },
  anapest: { naam: "anapest", voet: "··●" },
  amfibrachys: { naam: "amfibrachys", voet: "·●·" },
  hexameter: { naam: "dactylische hexameter", voeten: [...Array(5).fill(["●··", "●×"]), ["●×"]] },
};
// Een eigen patroon: ●, -, —, x, X, / of ' = beklemtoond; ·, ., u, ˘, ∪, v of - = onbeklemtoond;
// ×, ? of * = vrij. Spaties tellen niet. Geeft null als er niets bruikbaars in staat.
export function eigenPatroon(tekst) {
  const t = [...(tekst || "").replace(/\s/g, "")].map((c) => ("●—/'xX".includes(c) ? "●" : "·.u˘∪vU".includes(c) ? "·" : "×?*".includes(c) ? "×" : c === "-" ? "●" : null));
  return t.length && t.every(Boolean) ? t.join("") : null;
}

// Kosten van een lettergreep op een plek van het metrum (● heffing, · daling, × vrij). Een
// hoofdklemtoon in een daling is een echte afwijking (1), een sterk woordje in een daling of een
// onbeklemtoonde lettergreep op een heffing een lichte (0,5): dat zingt meestal goed (de WIND waait
// DOOR het RIET, ver-GA-de-RING) en telt alleen mee bij het kiezen, de pagina toont het niet. Een lettergreep
// meer of minder in een daling kost 0,4 (ik LOOP al-LEEN door de NACHT is een jambe met een dubbele
// daling); een heffing meer of minder 1,5.
const KOST = { "●": { H: 0, S: 0, B: 0, Z: 0.5, O: 0.5 }, "·": { H: 1, S: 0.5, B: 0, Z: 0, O: 0 }, "×": { H: 0, S: 0, B: 0, Z: 0, O: 0 } };
const EXTRA = { H: 1.5, S: 0.8, B: 0.4, Z: 0.4, O: 0.4 };
const MIST = { "●": 1.5, "·": 0.4, "×": 0.4 };
export const AFWIJKING = 0.6;

// Uitlijnen van lettergrepen op een sjabloon (string van ●, ·, ×): kleinste kosten met overslaan en
// invoegen. Geeft { kost, paren: [[greep, plek]] (greep of plek -1 = ingevoegd of overgeslagen) };
// met prefix het beste begin (de lettergrepen tot een plek in het sjabloon, de rest open), en dan ook
// plek: tot waar het sjabloon gebruikt is.
function uitlijn(grepen, sjabloon, prefix = false) {
  const n = grepen.length, m = sjabloon.length, D = [], V = [];
  for (let i = 0; i <= n; i++) { D.push(new Float64Array(m + 1)); V.push(new Int8Array(m + 1)); }
  for (let i = 1; i <= n; i++) { D[i][0] = D[i - 1][0] + EXTRA[grepen[i - 1].soort]; V[i][0] = 1; }
  for (let j = 1; j <= m; j++) { D[0][j] = D[0][j - 1] + MIST[sjabloon[j - 1]]; V[0][j] = 2; }
  for (let i = 1; i <= n; i++) for (let j = 1; j <= m; j++) {
    const s = grepen[i - 1].soort, p = sjabloon[j - 1];
    const a = D[i - 1][j - 1] + KOST[p][s], b = D[i - 1][j] + EXTRA[s], c = D[i][j - 1] + MIST[p];
    if (a <= b && a <= c) { D[i][j] = a; V[i][j] = 0; } else if (b <= c) { D[i][j] = b; V[i][j] = 1; } else { D[i][j] = c; V[i][j] = 2; }
  }
  let j = m;
  if (prefix) for (let k = 0; k <= m; k++) if (D[n][k] < D[n][j]) j = k;
  const kost = D[n][j], plek = j, paren = [];
  for (let i = n; i > 0 || j > 0;) {
    const v = i === 0 ? 2 : j === 0 ? 1 : V[i][j];
    if (v === 0) paren.unshift([--i, --j]); else if (v === 1) paren.unshift([--i, -1]); else paren.unshift([-1, --j]);
  }
  return { kost, paren, plek };
}

// De sjablonen van een metrum voor een regel van n lettergrepen. Een herhaalde voet: 1 tot genoeg
// voeten, met aan het eind 0 tot 2 dalingen minder of 1 tot 2 meer (staand en slepend rijm), en
// vooraan een daling minder (een jambe die met de heffing begint). Een eigen patroon of een regel om
// op te lijken: precies dat.
export function sjablonen(metrum, n) {
  if (typeof metrum === "string") return [{ s: metrum, extra: 0 }];
  if (metrum.voeten) {
    let uit = [""];
    for (const keuzes of metrum.voeten) uit = uit.flatMap((u) => keuzes.map((k) => u + k));
    return uit.map((s) => ({ s, extra: 0 }));
  }
  const uit = [], v = metrum.voet;
  for (let k = 1; k * v.length <= n + v.length + 2; k++) {
    const basis = v.repeat(k);
    for (const kop of [basis, basis.replace(/^·/, "")]) {
      const romp = kop.replace(/·+$/, ""), dal = kop.length - romp.length;
      for (let staart = 0; staart <= dal + 2; staart++)
        uit.push({ s: romp + "·".repeat(staart), extra: (kop !== basis ? 0.2 : 0) + (staart > dal ? 0.05 : 0) });
    }
  }
  return uit;
}

// Hoe een regel past op een metrum (een van METRA, of een sjabloon als string: een eigen patroon of
// het patroon van een andere regel). Geeft { grepen, sjabloon, heffingen, afwijkingen: Set van
// indexen in grepen, ingevoegd: aantal lettergrepen te veel in een daling, gemist: aantal
// plekken in het sjabloon zonder lettergreep }, of null zonder lettergrepen.
export function pasOp(regel, metrum, grepen = regelGrepen(regel)) {
  if (!grepen.length || !metrum) return null;
  let best = null;
  for (const { s, extra } of sjablonen(metrum, grepen.length)) {
    const u = uitlijn(grepen, s), kost = u.kost + extra;
    if (!best || kost < best.kost - 1e-9) best = { ...u, kost, sjabloon: s };
  }
  const afwijkingen = new Set();
  let ingevoegd = 0, gemist = 0;
  for (const [g, p] of best.paren) {
    if (g < 0) gemist++;
    else if (p < 0) { ingevoegd++; if (EXTRA[grepen[g].soort] >= 0.8) afwijkingen.add(g); }
    else if (KOST[best.sjabloon[p]][grepen[g].soort] >= AFWIJKING) afwijkingen.add(g);
  }
  return { grepen, sjabloon: best.sjabloon, heffingen: [...best.sjabloon].filter((c) => c === "●").length, afwijkingen, ingevoegd, gemist, kost: best.kost };
}

// Het patroon van een regel als sjabloon, om een andere regel op te laten lijken: H en S worden ●,
// B ×, Z en O ·.
export const alsSjabloon = (grepen) => grepen.map((g) => ("HS".includes(g.soort) ? "●" : g.soort === "B" ? "×" : "·")).join("");

// De regel om op te lijken bij "zoals het eerste couplet": dezelfde regel in de eerste eerdere strofe
// met evenveel regels (een refrein van 4 regels lijkt op het eerste blok van 4 regels), of -1.
export function voorbeeldRegel(a, i) {
  const p = a.plaats[i];
  if (!p) return -1;
  const lengte = (start) => { let n = 0; while (a.plaats[start + n]) n++; return n; };
  const eigen = lengte(a.begin[i]);
  for (let s = 0; s < a.begin[i]; s++)
    if (a.plaats[s] === 1 && lengte(s) === eigen) return s + p - 1;
  return -1;
}

// Het metrum van een regel: een van METRA, een eigen patroon (sjabloon), of bij "couplet" het patroon
// van de voorbeeldregel. Geeft null als er niets is om op te passen.
export function metrumVoor(a, i, keuze, eigen = "") {
  if (keuze === "couplet") {
    const v = voorbeeldRegel(a, i);
    return v >= 0 && v !== i ? alsSjabloon(regelGrepen(a.regels[v])) || null : null;
  }
  if (keuze === "eigen") return eigenPatroon(eigen);
  return METRA[keuze] ?? null;
}

// Wat het metrum van het rijmwoord vraagt, voor het filter (stap 4 van het plan): hoeveel
// lettergrepen het nog mag hebben en waar de klemtoon valt, als { lettergrepen, klemtoon }, of null.
// De regel moet even lang worden als zijn partner (of de voorbeeldregel, of anders de regel erboven
// in de strofe); het begin van de regel wordt uitgelijnd op het sjabloon dat bij die regel past, en
// het rijmwoord vult de plekken tot de woordjes erna (staart: ik voel me). De klemtoon van het
// rijmwoord ligt op de laatste heffing in die plekken. Geen filter als er nog meer dan 4 lettergrepen
// open zijn.
export function maatVoorRijmwoord(a, keuze, metrumKeuze, eigen = "") {
  // Eindigt de regel op een spatie, dan is er nog geen rijmwoord (zoals bij vervangRijmwoord).
  const i = a.c.i, regel = a.regels[i] ?? "", d = /\s$/.test(regel) ? null : rijmdeel(regel);
  const metrum = metrumVoor(a, i, metrumKeuze, eigen);
  if (!metrum) return null;
  const voorbeeld = metrumKeuze === "couplet" ? voorbeeldRegel(a, i) : (() => {
    const j = partnerVan(a, keuze);
    if (j >= 0 && !geenRegel(a.regels[j])) return j;
    return i > 0 && a.plaats[i - 1] ? i - 1 : -1;
  })();
  if (voorbeeld < 0 || voorbeeld === i) return null;
  const maat = pasOp(a.regels[voorbeeld], typeof metrum === "string" ? metrum : metrum);
  if (!maat) return null;
  const sjabloon = typeof metrum === "string" ? metrum : maat.sjabloon;
  const begin = regelGrepen(d ? regel.slice(0, d.van) : regel);
  const staart = d?.staart ? regelGrepen(d.staart) : [];
  const plek = begin.length ? uitlijn(begin, sjabloon, true).plek : 0;
  // Meer dan 4 lettergrepen: de regel is nog lang niet af, dan komen er eerst andere woorden (geen filter).
  const tot = sjabloon.length - staart.length, n = tot - plek;
  if (n < 1 || n > 4) return null;
  const k = sjabloon.slice(plek, tot).lastIndexOf("●");
  return k < 0 ? null : { lettergrepen: n, klemtoon: k + 1 };
}
