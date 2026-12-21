import { catalogHybridIds } from '../shared/catalog-editorial.js'
import { movieSeriesKey } from '../shared/movie-series.js'
import { allocateMovies } from './movie-allocation.js'
import { firstCatalogYear, bundledMovieImdbId, isSelectableCatalogMovie } from '../shared/movie-catalog-policy.js'
import { roundSize, type Genre, type Movie, type MovieSelection, type Preference } from './movie-types.js'

export { genres, roundSize } from './movie-types.js'
export type { Familiarity, Genre, Movie, MovieSelection, Preference } from './movie-types.js'

type CatalogEntry = [
  id: string,
  title: string,
  year: number,
  duration: number,
  genres: Genre[],
  synopsis: string,
]

const known: CatalogEntry[] = [
  ['arrival', 'Érkezés', 2016, 116, ['scifi', 'drama'], 'Földön kívüli űrhajók jelennek meg világszerte. Egy nyelvésznek meg kell fejtenie a látogatók nyelvét, mielőtt a kormányok elveszítik a türelmüket.'],
  ['inception', 'Eredet', 2010, 148, ['scifi', 'thriller', 'action'], 'Egy tolvaj mások álmaiból lop titkokat. Az új megbízásán most egy gondolatot kell elültetnie a célpont fejében.'],
  ['interstellar', 'Csillagok között', 2014, 169, ['scifi', 'adventure', 'drama'], 'A Föld egyre kevésbé lakható. Egy egykori pilóta a családját hátrahagyva indul új otthont keresni az emberiségnek.'],
  ['the-martian', 'Mentőexpedíció', 2015, 144, ['scifi', 'adventure', 'drama'], 'Egy űrhajós egy vihar után egyedül marad a Marson. A készletei szűkösek, és a Föld még azt sem tudja, hogy életben van.'],
  ['mad-max-fury-road', 'Mad Max – A harag útja', 2015, 120, ['action', 'adventure', 'scifi'], 'Egy sivatagi zsarnok üldözőbe veszi a vezére ellen forduló Furiosát. A menekülők útjába kerül egy magányos vándor is.'],
  ['the-dark-knight', 'A sötét lovag', 2008, 152, ['action', 'crime', 'thriller'], 'Batman a kerületi ügyésszel összefogva szorítja vissza a gothami alvilágot. Egy Joker nevű bűnöző hamarosan felborítja a város erőviszonyait.'],
  ['the-matrix', 'Mátrix', 1999, 136, ['scifi', 'action'], 'Egy hacker üzenetet kap egy idegentől, aki szerint az ismert világ csak látszat. Egy találkozó után magának kell eldöntenie, meddig megy el az igazságért.'],
  ['knives-out', 'Tőrbe ejtve', 2019, 130, ['crime', 'comedy', 'thriller'], 'Egy híres krimiírót holtan találnak a családi birtokon. A nyomozó szinte minden rokonnál talál valamilyen indítékot.'],
  ['the-grand-budapest-hotel', 'A Grand Budapest Hotel', 2014, 99, ['comedy', 'adventure', 'drama'], 'Egy elegáns szálloda főportása és új segédje egy értékes festmény körüli örökösödési viszályba keveredik.'],
  ['groundhog-day', 'Idétlen időkig', 1993, 101, ['comedy', 'romance', 'fantasy'], 'Egy mogorva időjós egy kisvárosi ünnepségről tudósít. Másnap reggel arra ébred, hogy ugyanaz a nap kezdődik újra.'],
  ['the-truman-show', 'Truman Show', 1998, 103, ['comedy', 'drama', 'scifi'], 'Egy kertvárosban élő férfi apró furcsaságokat vesz észre a jól megszokott életében. Gyanakodni kezd, hogy valaki tudatosan rendezi körülötte az eseményeket.'],
  ['love-actually', 'Igazából szerelem', 2003, 135, ['comedy', 'romance', 'drama'], 'Londonban több, egymásba fonódó történet szereplői keresik a módját, hogy karácsony előtt kimondják, mit éreznek.'],
  ['notting-hill', 'Sztárom a párom', 1999, 124, ['comedy', 'romance'], 'Egy londoni könyvesboltba besétál egy világhírű színésznő. A tulajdonos egy véletlen találkozás után azon kapja magát, hogy randevúra készül vele.'],
  ['la-la-land', 'Kaliforniai álom', 2016, 128, ['romance', 'drama'], 'Egy színésznő és egy jazz-zongorista egymásra talál Los Angelesben. Mindketten olyan álmot kergetnek, amely egyre több időt követel tőlük.'],
  ['the-shining', 'Ragyogás', 1980, 146, ['horror', 'thriller'], 'Egy író téli gondnoknak szegődik egy elzárt hegyi szállodába. Ahogy a hó körbezárja az épületet, a családja nyugtalanító jelenségekkel találkozik.'],
  ['alien', 'A nyolcadik utas: a Halál', 1979, 117, ['horror', 'scifi', 'thriller'], 'Egy teherűrhajó legénysége segélykérésnek tűnő jelet fog. A helyszínről egy veszélyes potyautas kerül a fedélzetre.'],
  ['a-quiet-place', 'Hang nélkül', 2018, 90, ['horror', 'scifi', 'thriller'], 'Egy család a legkisebb neszre is felfigyelő lények elől rejtőzik. A mindennapok minden mozzanatát veszélyessé teszi, ha zajjal jár.'],
  ['get-out', 'Tűnj el!', 2017, 104, ['horror', 'thriller'], 'Egy fiatal fotós először látogat el a barátnője családjához. A hétvége során a házigazdák túláradó kedvessége egyre furcsábbnak tűnik.'],
  ['the-thing', 'A dolog', 1982, 109, ['horror', 'scifi', 'thriller'], 'Egy antarktiszi kutatóállomás lakói egy élőlénnyel találkoznak, amely képes magára ölteni mások alakját. Hamarosan egymásban sem bízhatnak.'],
  ['se7en', 'Hetedik', 1995, 127, ['crime', 'thriller', 'drama'], 'Két nyomozó olyan gyilkosságsorozatot vizsgál, amelynek eseteit a hét főbűn köti össze.'],
  ['the-prestige', 'A tökéletes trükk', 2006, 130, ['drama', 'thriller', 'scifi'], 'Két bűvész rivalizálása egy színpadi tragédia után megszállottsággá válik. Mindketten olyan mutatványon dolgoznak, amelyet a másik képtelen megfejteni.'],
  ['the-lord-of-the-rings', 'A Gyűrűk Ura: A Gyűrű Szövetsége', 2001, 178, ['fantasy', 'adventure', 'action'], 'Egy hobbit a világ sorsát fenyegető gyűrűt örököl. Társakat gyűjt, hogy eljuttassa az egyetlen helyre, ahol a gyűrű elpusztítható.'],
  ['spirited-away', 'Chihiro Szellemországban', 2001, 125, ['animation', 'fantasy', 'adventure'], 'Egy kislány a szüleivel egy látszólag elhagyott helyre téved. Mire besötétedik, egy szellemek lakta világban kell boldogulnia.'],
  ['spider-man-into-the-spider-verse', 'Pókember: Irány a Pókverzum!', 2018, 117, ['animation', 'action', 'scifi'], 'Miles Morales különleges képességekre tesz szert. Hamarosan más világokból érkezett Pókemberekkel találkozik, akiknek segítségre van szükségük.'],
  ['wall-e', 'WALL·E', 2008, 98, ['animation', 'scifi', 'adventure'], 'Egy kis takarítórobot magányosan dolgozik a lakatlan Földön. Egy látogató robot érkezése mindent megváltoztat.'],
  ['coco', 'Coco', 2017, 105, ['animation', 'fantasy', 'adventure'], 'Egy zenésznek készülő fiú a holtak birodalmában találja magát. A hazajutáshoz meg kell ismernie a családja múltját.'],
  ['how-to-train-your-dragon', 'Így neveld a sárkányodat', 2010, 98, ['animation', 'fantasy', 'adventure'], 'Egy viking fiú összebarátkozik egy sebesült sárkánnyal. A falujában viszont mindenkinek azt tanítják, hogy a sárkányok az ellenségeik.'],
  ['free-solo', 'Free Solo – Mászókötél nélkül', 2018, 100, ['documentary'], 'A film Alex Honnold felkészülését követi, amint biztosítókötél nélkül készül megmászni a Yosemite Nemzeti Park egyik leghíresebb sziklafalát.'],
  ['apollo-11', 'Apollo 11', 2019, 93, ['documentary'], 'Archív felvételek követik az első holdraszállás résztvevőit a kilövéstől a hazatérésig.'],
  ['march-of-the-penguins', 'Pingvinek vándorlása', 2005, 80, ['documentary'], 'Császárpingvinek indulnak útnak az Antarktiszon a költőhelyük felé. A fiókák felneveléséhez a szülőknek át kell vészelniük a telet.'],
]

const hidden: CatalogEntry[] = [
  ['coherence', 'Összefüggés', 2013, 89, ['scifi', 'thriller'], 'Egy baráti társaság vacsorázni gyűlik össze egy üstökös elhaladásának estéjén. Áramszünet után a szomszéd házból olyan jeleket kapnak, amelyeket nem tudnak megmagyarázni.'],
  ['primer', 'Találmány', 2004, 77, ['scifi', 'thriller', 'drama'], 'Két mérnök a garázsában kísérletezve olyan szerkezetet épít, amely lehetővé teszi az időutazást. Először csak kis előnyöket próbálnak szerezni vele.'],
  ['moon', 'Hold', 2009, 97, ['scifi', 'drama'], 'Egy holdbázis magányos munkatársa már a hazautazását tervezi. Egy baleset után olyan emberrel találkozik, akinek ott sem szabadna lennie.'],
  ['timecrimes', 'Időbűnök', 2007, 92, ['scifi', 'thriller'], 'Egy férfi furcsa alakot pillant meg a háza közelében. Ahogy utánajár a dolognak, egy kísérleti eszköz visszaküldi a közelmúltba.'],
  ['upgrade', 'Upgrade – Javított verzió', 2018, 100, ['scifi', 'action', 'thriller'], 'Egy támadás után mozgásképtelenné vált férfi kísérleti implantátumot kap. Az eszköz új képességeket ad neki, és a saját elképzelései szerint segít felkutatni a támadóit.'],
  ['attack-the-block', 'Idegen arcok', 2011, 88, ['scifi', 'action', 'comedy'], 'Dél-londoni tinédzserek egy ismeretlen lénybe botlanak a lakótelepükön. Hamarosan rájönnek, hogy az égből több is érkezett.'],
  ['hunt-for-the-wilderpeople', 'Vademberek hajszája', 2016, 101, ['comedy', 'adventure', 'drama'], 'Egy nevelőotthonból érkező fiú és mogorva gondviselője az új-zélandi vadonban találja magát. Miközben együtt próbálnak boldogulni, keresni kezdi őket a rendőrség.'],
  ['sing-street', 'Sing Street', 2016, 106, ['comedy', 'drama', 'romance'], 'Egy dublini tizenéves zenekart alapít, hogy lenyűgözzön egy lányt. A tagokkal közben megpróbálják kitalálni, milyen zenét is akarnak játszani.'],
  ['the-lunchbox', 'Ezerízű szerelem', 2013, 104, ['romance', 'drama'], 'Mumbaiban egy gondosan csomagolt ebéd tévedésből rossz irodába kerül. A szakács és az ismeretlen címzett az ételhordóba rejtett levelekkel ismerkedik meg.'],
  ['past-lives', 'Előző életek', 2023, 106, ['romance', 'drama'], 'Két gyerekkori barát élete külön országokban folytatódik. Felnőttként New Yorkban találkoznak újra, ahol egyikük már családot alapított.'],
  ['the-worst-person-in-the-world', 'A világ legrosszabb embere', 2021, 128, ['romance', 'drama', 'comedy'], 'Egy oslói nő különböző szakmák és kapcsolatok között keresi a helyét. Egy váratlan találkozás után újragondolja, mit szeretne a következő évektől.'],
  ['the-fall', 'Zuhanás', 2006, 117, ['fantasy', 'adventure', 'drama'], 'Egy sérült kaszkadőr kalandmesét mond egy kórházban lábadozó kislánynak. A történet alakjaihoz a kislány a kórházban megismert emberek arcát képzeli.'],
  ['song-of-the-sea', 'A tenger dala', 2014, 93, ['animation', 'fantasy', 'adventure'], 'Egy ír kisfiú a húgával együtt visszaindul a tengerpartra. Útközben kiderül, hogy a húga különleges kapcsolatban áll a régi ír mesék alakjaival.'],
  ['wolfwalkers', 'Wolfwalkers – Farkasok népe', 2020, 103, ['animation', 'fantasy', 'adventure'], 'Egy vadász lánya megismerkedik egy erdőben élő kislánnyal. Kettejük barátsága veszélybe kerül, amikor a város elhatározza, hogy kiirtja a környék farkasait.'],
  ['the-secret-of-kells', 'Kells titka', 2009, 75, ['animation', 'fantasy', 'adventure'], 'Egy fiatal szerzetes tanonc segít befejezni egy különleges kéziratot. A munkához szükséges anyagokért ki kell merészkednie a kolostor falain túlra.'],
  ['a-town-called-panic', 'Pánikfalva', 2009, 75, ['animation', 'comedy', 'adventure'], 'Két játékfigura születésnapi ajándékot készítene a barátjának. Az elszámolt alapanyagok miatt az egész háztartás egy képtelen kalandba csöppen.'],
  ['let-the-right-one-in', 'Engedj be!', 2008, 114, ['horror', 'drama', 'romance'], 'Egy magányos fiú összebarátkozik a szomszédba költöző lánnyal. A környéken közben különös támadások kezdődnek.'],
  ['the-babadook', 'A Babadook', 2014, 94, ['horror', 'thriller', 'drama'], 'Egy özvegy anya különös mesekönyvet olvas a kisfiának. A gyerek attól kezdve biztos benne, hogy a könyvben szereplő lény a házukban lakik.'],
  ['train-to-busan', 'Vonat Busanba – Zombi expressz', 2016, 118, ['horror', 'action', 'thriller'], 'Egy apa elkíséri a lányát Busanba. A vonat indulásakor még nem tudják, hogy egy gyorsan terjedő fertőzés egyik áldozata is felszállt.'],
  ['the-descent', 'A barlang', 2005, 99, ['horror', 'adventure', 'thriller'], 'Egy baráti társaság feltérképezetlen barlangba ereszkedik. Egy omlás után odalent kell másik kijáratot keresniük.'],
  ['tucker-and-dale-vs-evil', 'Trancsírák', 2010, 89, ['horror', 'comedy'], 'Két barát hétvégi házat vesz az erdőben. A közelben táborozó egyetemisták egy félreértés miatt azt hiszik, hogy veszélyes bűnözőkkel van dolguk.'],
  ['locke', 'Locke – Nincs visszaút', 2013, 85, ['drama', 'thriller'], 'Egy építésvezető a munkája legfontosabb napjának előestéjén autóba ül. Útközben telefonhívások sorával próbálja rendezni a döntése következményeit.'],
  ['blue-ruin', 'Blue Ruin', 2013, 90, ['crime', 'thriller', 'drama'], 'Egy magányosan élő férfi megtudja, hogy kiszabadult a szülei gyilkosa. Visszatér a szülővárosába, ahol régi ismerősöket keres fel.'],
  ['the-nice-guys', 'Rendes fickók', 2016, 116, ['crime', 'comedy', 'action'], 'Egy sikertelen magándetektív és egy verőember ugyanazt az eltűnt nőt keresi a hetvenes évek Los Angelesében.'],
  ['the-hunt-2012', 'A vadászat', 2012, 115, ['drama'], 'Egy óvodai dolgozó életét felforgatja egy ellene tett súlyos állítás. A kisvárosban, ahol mindenki ismeri, a vád gyorsan terjed.'],
  ['jiro-dreams-of-sushi', 'Sushiálmok', 2011, 81, ['documentary'], 'Egy tokiói szusiséf és a fiai mindennapjait látjuk egy apró étteremben, ahol évtizedek munkája áll minden tál mögött.'],
  ['honeyland', 'Mézkirálynő', 2019, 89, ['documentary'], 'Egy észak-macedón méhész hagyományos módszerekkel gondozza a kaptárait. Az érkező szomszédok is mézet szeretnének termelni, más módszerekkel.'],
  ['man-on-wire', 'Ember a magasban', 2008, 94, ['documentary'], 'Philippe Petit kötéltáncos és társai felidézik, hogyan készültek fel arra, hogy engedély nélkül kötelet feszítsenek a Világkereskedelmi Központ két tornya közé.'],
  ['the-rescue', 'A mentőakció', 2021, 114, ['documentary'], 'Búvárok próbálnak kijuttatni egy ifjúsági futballcsapatot az elárasztott thaiföldi barlangból, mielőtt megérkezik a következő eső.'],
  ['blackfish', 'Blackfish', 2013, 83, ['documentary'], 'Egy fogságban tartott kardszárnyú delfin történetén keresztül idomárok és kutatók beszélnek a tengeri állatbemutatók világáról.'],
]

export const bundledCatalog: readonly Movie[] = (['known', 'hidden'] as const).flatMap((familiarity) => {
  const entries = familiarity === 'known' ? known : hidden
  return entries.map(([id, title, year, duration, genres, synopsis]) => ({
    id, title, year, duration, genres, familiarity, synopsis,
  }))
})

export const catalog = bundledCatalog.filter(({ id, year, duration }) => {
  const imdbId = bundledMovieImdbId(id)
  return year >= firstCatalogYear && imdbId !== undefined && isSelectableCatalogMovie(year, imdbId, duration)
})

type SelectionCandidate = Movie & { imdbId?: string }

function publicMovie({ imdbId: _imdbId, ...movie }: SelectionCandidate): Movie {
  return movie
}

// Mulberry32 makes the server's random seed replayable, including on a wider fallback query.
function randomSource(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let n = Math.imul(seed ^ (seed >>> 15), seed | 1)
    n ^= n + Math.imul(n ^ (n >>> 7), n | 61)
    return ((n ^ (n >>> 14)) >>> 0) / 0x100000000
  }
}

function shuffle<T>(items: T[], random: () => number) {
  for (let i = 0; i < items.length - 1; i++) {
    const j = i + Math.floor(random() * (items.length - i))
    const item = items[i]
    items[i] = items[j]
    items[j] = item
  }
  return items
}

// Allocate whole places by largest remainder. Each player splits one vote across 1–3 genres.
// Six units per player keep all possible fractions exact. Break equal remainders randomly.
function genreSlots(demand: Map<Genre, number>, random: () => number): (Genre | undefined)[] {
  if (!demand.size) return Array(roundSize).fill(undefined)
  const total = [...demand.values()].reduce((a, b) => a + b)
  const quotas = [...demand.keys()].sort().map(genre => {
    const units = demand.get(genre)! * roundSize
    return { genre, count: Math.floor(units / total), remainder: units % total }
  })
  const slots = quotas.flatMap(({ genre, count }) => Array<Genre>(count).fill(genre))
  shuffle(quotas, random).sort((a, b) => b.remainder - a.remainder)
  for (const { genre } of quotas.slice(0, roundSize - slots.length)) slots.push(genre)
  return shuffle(slots, random)
}

export function selectMovies(
  preferences: Preference[],
  offset = 0,
  source: readonly SelectionCandidate[] = catalog,
  excludeMovieIds: readonly string[] = [],
): MovieSelection {
  const demand = new Map<Genre, number>()
  let knownWeight = 0
  for (const preference of preferences) {
    const selected = new Set(preference.genres)
    for (const genre of selected) demand.set(genre, (demand.get(genre) ?? 0) + 6 / selected.size)
    if (preference.familiarity === 'known') knownWeight++
    if (preference.familiarity === 'any') knownWeight += 0.5
  }

  const knownShare = preferences.length ? knownWeight / preferences.length : 0.5
  const proportionalTarget = Math.round(roundSize * knownShare)
  const knownTarget = knownShare > 0 && knownShare < 1
    ? Math.max(1, Math.min(roundSize - 1, proportionalTarget))
    : proportionalTarget
  const remaining = { known: knownTarget, hidden: roundSize - knownTarget }
  const random = randomSource(offset)
  // History is newest first. Rank each film by its last appearance, even in a small pool.
  const recent = new Map([...new Set(excludeMovieIds)].map((id, index) => [id, index]))
  const usedSeries = new Set<string>()
  const matching: SelectionCandidate[] = []
  const other: SelectionCandidate[] = []
  for (const movie of source) {
    const imdbId = movie.imdbId ?? bundledMovieImdbId(movie.id) ?? movie.id
    if (!isSelectableCatalogMovie(movie.year, imdbId, movie.duration)) continue
    if (!demand.has('animation') && movie.genres.includes('animation') && !catalogHybridIds.has(imdbId)) continue
    if (!demand.size || movie.genres.some(g => demand.has(g))) matching.push(movie)
    else other.push(movie)
  }

  // Shuffle matching titles independently so filtering them in PostgreSQL preserves the draw.
  shuffle(matching, random)
  const slots = genreSlots(demand, random)
  if (matching.length < roundSize) shuffle(other, random)

  // Fill scarce genres first, so a crossover isn't spent on a genre with plenty of alternatives.
  // Keep the shuffled slot indices for display. Defer unfillable places until all matches are used.
  const byGenre = new Map<Genre | undefined, SelectionCandidate[]>()
  for (const genre of new Set(slots)) {
    byGenre.set(genre, genre && demand.size > 1 ? matching.filter(m => m.genres.includes(genre)) : matching)
  }
  const order = slots.map((genre, index) => ({ index, pool: byGenre.get(genre)! }))
  order.sort((a, b) => Math.min(a.pool.length, roundSize) - Math.min(b.pool.length, roundSize))
  const used = new Set<string>()
  let expanded = false

  function differentSeries(movie: SelectionCandidate) {
    const series = movieSeriesKey(movie)
    return !series || !usedSeries.has(series)
  }

  function choose(pool: SelectionCandidate[], requireFamiliarity: boolean): SelectionCandidate | undefined {
    let sequel: SelectionCandidate | undefined
    const repeats: SelectionCandidate[] = []
    for (const movie of pool) {
      if (used.has(movie.id) || (requireFamiliarity && remaining[movie.familiarity] <= 0)) continue
      if (recent.has(movie.id)) repeats.push(movie)
      else if (differentSeries(movie)) return movie
      else sequel ??= movie
    }
    if (sequel) return sequel
    // Only a depleted pool needs to revisit earlier rounds, oldest first.
    repeats.sort((a, b) => recent.get(b.id)! - recent.get(a.id)!)
    return repeats.find(differentSeries) ?? repeats[0]
  }

  function take(pool: SelectionCandidate[]): Movie | undefined {
    const candidate = choose(pool, true) ?? choose(pool, false)
    if (!candidate) return
    if (remaining[candidate.familiarity] <= 0) expanded = true
    const series = movieSeriesKey(candidate)
    if (series) usedSeries.add(series)
    used.add(candidate.id)
    remaining[candidate.familiarity]--
    return publicMovie(candidate)
  }
  const selected = order.map(({ index, pool }) => ({ index, movie: take(pool) }))
  // A valid quota split can still needlessly reuse a recent film in a scarce genre.
  if (matching.length >= roundSize && (expanded || used.size < roundSize ||
      selected.some(({ movie }) => movie && recent.has(movie.id)))) {
    const exact = allocateMovies(order, knownTarget, recent)
    if (exact) return { movies: exact.map(publicMovie), expanded: false }
  }
  selected.sort((a, b) => a.index - b.index)
  const movies = selected.flatMap(({ movie }) => movie ? [movie] : [])
  while (movies.length < roundSize) {
    const movie = take(matching) ?? take(other)
    if (!movie) break
    expanded = true
    movies.push(movie)
  }

  return { movies, expanded }
}
