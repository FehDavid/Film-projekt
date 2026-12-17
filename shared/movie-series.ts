// Reviewed stems from the Hungarian catalog. Only these can group unnumbered
// titles with their sequels. Matching every prefix before a colon would join
// unrelated films such as "Fedőneve: Donnie Brasco" and "Fedőneve: Pipő".
const stems = new Set([
  'őslények országa', 'a művészet templomai', 'halálos kitérő', 'amerikai pite',
  'végső állomás', 'a szépség és a szörnyeteg', 'toy story',
  'amerika kapitány', 'thor', 'alkonyat', 'a majmok bolygója', 'my little pony',
  'a lény', 'men in black', 'csillagközi invázió', 'bad boys', 'underworld',
  'spongyabob', 'nagyon vadon', 'hotel transylvania', 'így neveld a sárkányodat', 'a kis hableány',
  'john wick', 'kung fu panda', 'démonok között', 'insidious', 'éjszaka a múzeumban',
  'inuyasha, a film', 'a félelem utcája', 'tremors', 'addams family', 'rémálom az elm utcában',
  'hellraiser', 'csillagkapu', 'hattyúhercegnő', 'sárkányszív', 'a notre dame-i toronyőr',
  'penge', 'mulan', 'taxi', 'lilo és stitch', 'hamupipőke', 'verdák', 'a védelmező',
  'hívatlanok', 'elrabolva', 'gonosz halott', 'mancs őrjárat', 'avatar', 'szemfényvesztők',
  'az útvesztő', 'annabelle',
  'utódok', 'hang nélkül', 'narnia krónikái', 'szellemirtók', 'bionicle', 'sharknado',
  'bloodrayne', 'csúcsformában', 'rémségek könyve', 'robotzsaru', 'eating out', 'tökéletes katona',
  'fullmetal alchemist', '300', 'reszkessetek, betörők!', 'rocky', 'elemi ösztön',
  'halálos fegyver', 'szabadítsátok ki willyt!', 'a flintstone család', 'három szín', 'pocahontas',
  'a függetlenség napja', 'bölcsek kövére', 'space jam', 'anakonda', 'mimic', 'csibefutam',
  'átkozott boszorkák', 'eszeveszett birodalom', 'árnyék nélkül',
  'stuart little, kisegér', 'gladiátor', 'ideglelés', 'kéjutazás', 'a sejt', 'beépített szépség',
  'atlantisz', 'susi és tekergő', 'a szellemlovas', 'aki bújt, aki nem', 'kill bill',
  'a skorpiókirály', 'balto', 'a dzsungel könyve', 'pillangó-hatás', 'a kör', 'pán péter',
  'a hihetetlen család', '101 kiskutya', 'mackótestvér', 'szigorúan piszkos ügyek', 'táncoló talpak',
  'a nemzet aranya', 'silent hill', 'a szállító', 'átok', 'sin city', 'hellboy', 'a hírnök',
  'pingvinek vándorlása', 'csizmás, a kandúr', 'motel', 'elhagyott szoba', 'crank', 'croodék',
  'jack reacher', 'sziklák szeme', 'kedvencek temetője', 'derült égből fasírt', '365 nap',
  'az árva', 'dűne', 'csillagkutyák', 'vaiana', 'az', 'rio',
  'a lego-kaland', 'zombieland', 'demóna', 'a fekete ruhás nő', 'repcsik', 'top gun',
  'red', 'fekete párduc', 'sinister', 'másnaposok', 'wicked', 'angry birds', 'agymanók',
  'jégvarázs', 'zootropolis', 'mosolyogj', '47 méter mélyen', 'állati csetepata',
  'bébi úr', 'lego batman', 'vaksötét', 'paddington', 'öt éjjel freddy pizzázójában', 'meg',
  'az apáca', 'fekete telefon', 'aki bújt', 'a rosszfiúk', 'az ördög pradát visel', 'doktor szöszi',
  'neveletlen hercegnő', 'venom', 'jumanji', 'ted', 'holtak háza',
  'lovagok háborúja', 'bolondos dallamok', 'sherlock holmes',
  'boldog halálnapot!', 'bazi nagy görög lagzi', 'hegylakó', 'szex és new york', 'a szem',
  'rebel moon', 'pumpkinhead', 'rec', 'lara croft', 'jöttünk, láttunk, visszamennénk',
  'tekken', 'a bébiszitter', 'szellemharcosok', 'darkman', 'bajkeverő majom', 'a fűnyíróember',
  'a titkok könyvtára', 'halálfutam', 'ouija', 'boogeyman', 'vissza a jelenbe',
  'sammy nagy kalandja', 'ruróni kensin', 'bleach', 'scanner cop', 'sabrina, a tiniboszorkány',
  'sütimanók', 'az elhagyott bolygó', 'alienoid', 'x-akták',
  'tini szuperhősök', 'agyfürkészők', 'csoszoni nyomozó', 'joker', 'a holló', 'a dolog',
])

// Index alternate titles once, including titles whose colon is part of the name.
const aliases = new Map<string, string>()
for (const [family, ...names] of [
  ['a gyűrűk ura', 'the lord of the rings', 'lord of the rings'],
  ['a hobbit', 'the hobbit'],
  ['vissza a jövőbe', 'back to the future'],
  ['a keresztapa', 'the godfather'],
  ['mátrix', 'the matrix', 'matrix', 'the matrix reloaded', 'the matrix revolutions', 'the matrix resurrections'],
  ['pókember', 'a csodálatos pókember', 'spider-man', 'the amazing spider-man'],
  ['az éhezők viadala', 'the hunger games'],
  ['sikoly', 'scream'],
  ['terminátor', 'the terminator', 'terminator'],
  ['halálos iramban', 'halálosabb iramban', 'fast & furious', 'the fast and the furious', 'fast x'],
  ['star wars', 'csillagok háborúja', 'a birodalom visszavág', 'a jedi visszatér', 'zsivány egyes', 'solo: egy star wars-történet'],
  ['a sötét lovag', 'batman: kezdődik!', 'the dark knight', 'batman begins', 'the dark knight rises'],
  ['shrek', 'harmadik shrek'],
  ['a galaxis őrzői', 'guardians of the galaxy'],
  ['jurassic park', 'jurassic world', 'az elveszett világ: jurassic park'],
  ['bosszúállók', 'avengers', 'the avengers'],
  ['a karib-tenger kalózai', 'pirates of the caribbean'],
  ['a kaptár', 'resident evil'],
  ['fűrész', 'saw', 'fűrész 3d', 'spirál: fűrész hagyatéka'],
  ['az igazság ligája', 'zack snyder: az igazság ligája'],
  ['a beavatott', 'a beavatott-sorozat'],
  ['vasember', 'a vasember', 'iron man'],
  ['gru', 'despicable me'],
  ['a hangya', 'a hangya és a darázs'],
  ['az ördögűző', 'ördögűző'],
  ['a szürke ötven árnyalata', 'a sötét ötven árnyalata', 'a szabadság ötven árnyalata'],
  ['mielőtt felkel a nap', 'mielőtt lemegy a nap', 'mielőtt éjfélt üt az óra'],
  ['28 nappal később', '28 héttel később', '28 évvel később'],
  ['a bourne-rejtély', 'a bourne-csapda', 'a bourne-ultimátum', 'a bourne-hagyaték', 'jason bourne'],
  ['madagaszkár', 'a madagaszkár pingvinjei'],
  ['szörny rt.', 'szörny egyetem'],
  ['a múmia', 'a múmia visszatér'],
  ['deadpool', 'deadpool & rozsomák'],
  ['szárnyas fejvadász', 'szárnyas fejvadász 2049', 'blade runner', 'blade runner 2049'],
  ['wonder woman', 'wonder woman 1984'],
  ['a texasi láncfűrészes', 'a texasi láncfűrészes mészárlás', 'bőrpofa'],
  ['gyilkos bábok', 'a gyilkos bábok', 'puppet master', 'puppet master vs demonic toys'],
  ['exhibition on screen', 'exhibition'],
  ['thomas és barátai', 'thomas, a gőzmozdony'],
  ['énekelj!', 'énekelj'],
  ['m3gan', 'm3gan 2.0'],
  ['a hálózat csapdájában', 'a hálózat csapdájában 2.0'],
  ['alien', 'aliens', 'a nyolcadik utas: a halál', 'a bolygó neve: halál', 'a végső megoldás: halál'],
  ['alien vs. predator', 'aliens vs. predator'],
  ['halloween', 'h20 – halloween húsz évvel később', 'gyilkos halloween', 'a halloween véget ér'],
  ['péntek 13', 'péntek 13.', 'jason x', 'freddy vs. jason'],
  ['gyerekjáték', 'chucky ivadéka', 'chucky átka', 'chucky kultusza'],
  ['tudom, mit tettél tavaly nyáron', 'még mindig tudom, mit tettél tavaly nyáron', 'örökké tudom, mit tettél tavaly nyáron'],
  ['a megtisztulás éjszakája', 'a bűn éjszakája', 'megtisztulás éjjel-nappal'],
  ['horrorra akadva', 'horrorra akadva, avagy tudom, kit ettél tavaly nyárson'],
  ['parajelenségek', 'újabb parajelenségek'],
  ['ragyogás', 'álom doktor'],
  ['a fiú', 'brahms: a fiú 2.'],
  ['piranha', 'piranha 3d', 'piranha 3dd'],
  ['az élőhalottak éjszakája', 'az élőhalottak éjszakája 3d'],
  ['kocka', 'a kocka'],
  ['cloverfield', 'cloverfield lane 10', 'the cloverfield paradox'],
  ['ragadozó', 'predator'],
  ['star trek', 'sötétségben – star trek'],
  ['mad max', 'furiosa: történet a mad maxből'],
  ['riddick', 'pitch black', 'a sötétség krónikája'],
  ['transformers', 'transformers egy', 'transformers prime beast hunters'],
  ['godzilla', 'sin godzilla'],
  ['die hard', 'drágán add az életed!', 'még drágább az életed', 'die hard 4.0'],
  ['rambo', 'john rambo'],
  ['ocean’s eleven', 'ocean’s twelve', 'ocean’s thirteen', 'ocean’s 8'],
  ['james bond', 'casino royale', 'a quantum csendje', 'skyfall', 'spectre – a fantom visszatér'],
  ['kingsman', 'king’s man'],
  ['21 jump street', '22 jump street'],
  ['a bárányok hallgatnak', 'hannibal', 'hannibal ébredése', 'a vörös sárkány'],
  ['a da vinci-kód', 'angyalok és démonok'],
  ['gyilkosság az orient expresszen', 'halál a níluson', 'szeánsz velencében'],
  ['tőrbe ejtve', 'ébredj fel, halott ember'],
  ['fantasztikus négyes', 'the fantastic four', 'a fantasztikus négyes és az ezüst utazó', 'a fantasztikus 4-es'],
  ['x-men', 'logan – farkas'],
  ['hulk', 'a hihetetlen hulk', 'hulk világa'],
  ['batman', 'mindörökké batman'],
  ['doctor strange', 'doktor strange'],
  ['öngyilkos osztag', 'suicide squad', 'the suicide squad'],
  ['shazam!', 'shazam! az istenek haragja'],
  ['zöld lámpás', 'a zöld lámpás'],
  ['step up', 'streetdance – step up 2.', 'step up 3d'],
  ['szerelmes hangjegyek', 'high school musical'],
  ['percy jackson', 'villámtolvaj – percy jackson és az olimposziak'],
  ['alice csodaországban', 'alice tükörországban'],
  ['hófehér és a vadász', 'a vadász és a jégkirálynő'],
  ['aladdin', 'aladdin és jafar'],
  ['az oroszlánkirály', 'mufasa: az oroszlánkirály'],
  ['némó nyomában', 'szenilla nyomában'],
  ['minyonok', 'minyonok és szörnyek'],
  ['jégkorszak', 'vad buck jégkorszaki kalandjai'],
  ['trollok', 'trollok a világ körül'],
  ['hupikék törpikék', 'a hupikék törpikék'],
  ['niko', 'niko, a rénszarvas'],
  ['belle és sebastien', 'belle és sébastien'],
  ['tarzan', 'tarzan és jane', 'tarzan legendája'],
  ['a lármás család', 'karácsony a lármás házban', 'egy igazi lármás halloween', 'nincs idő kémkedni: egy lármás család film'],
  ['tini nindzsa teknőcök', 'a tini nindzsa teknőcök felemelkedése'],
  ['scooby-doo', 'scooby!', 'scooby és az idegen megszállók', 'aloha, scooby-doo!', 'happy halloween, scooby-doo!',
    'lego scooby-doo', 'lego scooby-doo! lidérces hollywood', 'straight outta nowhere: scooby-doo! meets courage the cowardly dog'],
  ['páncélba zárt szellem', 'ghost in the shell'],
  ['final fantasy', 'ősök gyűrűje: final fantasy xv.'],
  ['super mario bros.', 'super mario brothers', 'super mario galaxis'],
]) {
  stems.add(family)
  for (const name of names) aliases.set(name, family)
}

// Identical localized titles outside the series (e.g. the 1998 Avengers).
const homonyms = new Set(['tt0118661', 'tt2231253', 'tt35538033', 'tt1486192', 'tt2345759', 'tt2316801', 'tt0119947'])

// These titles are too ambiguous to identify without their IMDb ID.
const seriesById = new Map([
  ['tt1424381', 'ragadozó'], // Ragadozók (2010)
  ['tt11866324', 'ragadozó'], // Préda (2022)
  ['tt1430132', 'x-men'], // Farkas (2013)
  ['tt13560574', 'x'], ['tt18925334', 'x'], ['tt22048412', 'x'], // X, Pearl, MaXXXine
])

// Some recurring characters are followed directly by a subtitle without punctuation.
const namedSeries = /^(harry potter|barbie|bridget jones|batman|scooby-doo|tom és jerry|csingiling|micimackó|superman|phineas és ferb|garfield|wallace és gromit|mamma mia!|doctor strange|tini titánok|pettson és findus|beavis és butt-head|tini nindzsa teknőcök|legendás állatok|indiana jones|asterix|star wars|pokémon|godzilla|sailor moon|mission: impossible|mad max|shrek|a sötét lovag|az igazság ligája|sonic, a sündisznó|alvin és a mókusok|mickey egér|shaun, a bárány|x-men)(?=[\s:!,]|$)/u
const installment = /\s+(?:(?:vol\.?|part)\s*)?(?:[1-9]|1\d|i{1,3}|iv|vi{0,3}|ix|x(?:i{1,3}|iv|v)?)\.?(?:\s+(?:rész|fejezet))?$/u

export function movieSeriesKey(movie: { title: string; imdbId?: string; id: string }): string | undefined {
  const imdbId = movie.imdbId ?? movie.id
  if (homonyms.has(imdbId)) return undefined
  const byId = seriesById.get(imdbId)
  if (byId) return byId

  const title = movie.title.trim().normalize('NFC').toLowerCase()
    .replace(/\s+/gu, ' ').replaceAll("'", '’').replaceAll('ː', ':')
  const exact = aliases.get(title) ?? namedSeries.exec(title)?.[1]
  if (exact) return exact

  const head = title.split(/:| [–—-] /u, 1)[0].trim()
  // A number can be part of an alias rather than a sequel marker (Ocean’s 8).
  const subtitleAlias = aliases.get(head)
  if (subtitleAlias) return subtitleAlias
  const stem = head.replace(installment, '')
  const alias = aliases.get(stem)
  if (alias) return alias
  if (stems.has(stem)) return stem

  // For unknown series, match only clear installment markers. A bare number
  // could be part of a name, e.g. Apollo 11 and Apollo 18.
  if (head !== stem && !stem.endsWith('.') && /(?:\.| rész| fejezet| [ivx]{2,})$/u.test(head)) return stem
  return undefined
}
