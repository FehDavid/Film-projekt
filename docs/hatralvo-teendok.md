# Filmest – hátralévő teendők

Ellenőrizve 2026. december 7-én. A Supabase-en a 015-ös migráció alkalmazva van. A négy archiválás és a 42 új film felvétele után **1996 aktív cím és 46 archivált rekord** van. Minden aktív filmhez tartozik magyar leírás és legalább 60 perces játékidő. A legkisebb műfaj a romantikus film, 318 aktív címmel. [Élesítési útmutató](../deploy/README.md)

## 1. Nyilvános próba és kiadás

- [ ] **ReelDB-feltételek és forrásmegjelölés tisztázása.** A TMDB képkiszolgálójáról betöltött posztereknél a [forrásmegjelölés feltételeit](../deploy/README.md#1-készítsd-elő-a-supabase-adatbázist) is ellenőrizni kell. Ellenőrizni kell, hogy a kulcshoz tartozó feltételek engedik-e a mentett poszterlinkek, IMDb-pontszámok és forrásszöveg alapján írt leírások tartós közzétételét. A tárolt adatok a kulcs kihagyása esetén is megjelennek. [ReelDB dokumentáció](https://reeldb.io/)
- [ ] **Supabase panel beállításainak ellenőrzése.** A `film_app` séma maradjon ki a Data API-n kitett sémákból. Ha a projektet csak a Filmest használja, a Data API kikapcsolható. Ellenőrizni kell az SSL megkövetelését a kapcsolatokhoz. [Supabase ellenőrzőlépések](../deploy/README.md#1-készítsd-elő-a-supabase-adatbázist)
- [ ] **Render Free telepítés ellenőrzése vagy indítása.** A `main` ágat és a `render.yaml` Blueprintet kell használni. A két beállítandó mező a korlátozott `DATABASE_URL` és az állandó `ROOM_SESSION_SECRET`. A kiadás előtt ellenőrizni kell a `016_room_join_code.sql` migráció alkalmazását. A Render `Live` állapotát és a nyilvános címet még ellenőrizni kell. [Render-telepítés](../deploy/README.md#2-csatlakoztasd-a-github-repót-a-renderhez)
- [ ] **Éles próbakör PC-n és iPhone Safariban.** A `/readyz` válasz legyen `200`. A meghívó, az egyéni kör és a két eszközös társas szavazás menjen végig. Frissítés után maradjon meg a leadott szavazat, és egyezzen a Top 3. Külön ellenőrizni kell a WSS-t és a csak pollinggal működő szobát. [Éles próba](../deploy/README.md#4-keresd-meg-a-nyilvános-linket-és-próbáld-ki)
- [ ] **Render Free ébredésének kipróbálása.** Legalább 15 perc forgalommentes idő után új meghívómegnyitással próbáld ki az ébredést. Ezután a `/readyz` ismét adjon `200`-at. [Render Free működése](https://render.com/docs/free#spinning-down-on-idle)
- [ ] **Opcionális külső riasztás.** Ha naplón kívüli értesítés is kell, az `ALERT_WEBHOOK_URL` értékét és a próbakézbesítést még be kell állítani. [Hibajelzés](../deploy/README.md#hibajelzés-és-megőrzés)

## 2. Katalógus és filmadatok

- [x] **42 új önálló film felvétele.** Az egyenként ellenőrzött IMDb-azonosítókat és a filmforrásokat az alábbi táblázat rögzíti. A Supabase-ben 1996 egyedi aktív IMDb-azonosító van. Mind a 12 műfaj eléri a 150 címet és tartalmaz ismert, illetve kevésbé ismert filmeket. [Katalógusimport](../README.md#a-magyar-filmes-katalógus-betöltése)
- [ ] **A teljes Wikidata v4 előnézet ellenőrzése.** A 24 lekérdezésből 21 sikerült. A 2010-től megjelent drámák és az animációs filmek két időszakának lekérdezése időtúllépéssel leállt. A 42 film felvétele célzott Wikidata- és filmforrás-ellenőrzés alapján megtörtént. [Hivatalos Wikidata-végpontok](https://www.wikidata.org/wiki/Wikidata:SPARQL_query_service/API)
- [ ] **Három poszter és két IMDb-pontszám pótlása.** A pontos IMDb-azonosítóval megismételt ReelDB-próbák egyik hiányzó mezőre sem adtak menthető értéket.
- [x] **45 jelzett eltérés felülvizsgálata.** A 39 műfaji és 7 játékidő-döntés alapján 43 rekord mezői változtak a Supabase-ben. Az archiválás a koncertfelvételre épülő Ariana Grande-, Taylor Swift- és Eric Clapton-címet, valamint az ötrészes O. J.-dokumentumfilmet érintette.
- [ ] **A Jó utat a tudatmódosítók világában! játékidejének pontosítása.** A katalógus és az Apple 125 percet, a tárolt ReelDB-adat 85 percet mutat. A Netflix sajtóoldalán nincs játékidő. [Apple TV](https://tv.apple.com/us/movie/have-a-good-trip-adventures-in-psychedelics/umc.cmc.174axwnji9fpvmoat2xg6yu19) · [Netflix](https://media.netflix.com/en/only-on-netflix/80231917)
- [x] **Új filmek kártyaadatainak ellenőrzése az import után.** Mind a 42 film címe, évszáma, játékideje, műfaja és spoilermentes magyar leírása egyezik az ellenőrzött előnézettel. Mindegyikhez van mentett IMDb-pontszám, és mind a 42 poszterhivatkozás JPEG-képet adott vissza.

### Hiányzó aktív metaadatok

| Film | IMDb-azonosító | Hiányzik | ReelDB-próba |
| --- | --- | --- | --- |
| George Harrison: Living in the Material World | `tt1113829` | Poszter, IMDb-pontszám | A válasz nem felelt meg a film- és azonosítóellenőrzésnek. |
| Nővér – feleség | `tt0317731` | Poszter, IMDb-pontszám | HTTP 404. |
| Turkui csata | `tt1673431` | Poszter | A válasz nem adott menthető posztert. |

### A 45 eltérés felülvizsgálata

| Film | IMDb | Játékidő | Katalógusműfaj | Forrás |
| --- | --- | --- | --- | --- |
| A kód feltörése | `tt0115749` | 90 perc, BBC-változat | dráma | [Elsődleges adatlap](https://tv.apple.com/gb/show/breaking-the-code/umc.cmc.6hpo5b3krqku6qzy4obo51r0o) · [British Council](https://filmsandfestivals.britishcouncil.org/projects/breaking-the-code) |
| A szobalány | `tt4016934` | 144 perc, magyar moziváltozat | — | [Elsődleges adatlap](https://www.koreanfilm.or.kr/eng/films/index/filmsView.jsp?movieCd=20144444) · [Mozinet, 144 perc](https://mozinet.hu/film/a-szobalany/) |
| Celine: A világ szemén keresztül | `tt1570982` | 117 perc, eredeti moziváltozat | — | [Elsődleges adatlap](https://catalog.afi.com/Catalog/moviedetails/66883) · [Ausztrál besorolás, 173 perces DVD](https://www.classification.gov.au/titles/celine-through-eyes-world-0) |
| Chopin – Párizsi szonáta | `tt33305572` | 113 perc, magyar moziváltozat | — | [Elsődleges adatlap](https://puskinmozi.hu/filmek/chopin-parizsi-szonata) · [Lengyel forgalmazó, 133 perc](https://dystrybucjakinowa.tvp.pl/84731560/chopin-chopin) |
| Jó utat a tudatmódosítók világában! | `tt12133722` | Nyitott. Az Apple 125 percet közöl, a tárolt ReelDB 85-öt, a Netflix sajtóoldalán nincs játékidő. | — | [Elsődleges adatlap](https://media.netflix.com/en/only-on-netflix/80231917) · [Apple TV, 125 perc](https://tv.apple.com/us/movie/have-a-good-trip-adventures-in-psychedelics/umc.cmc.174axwnji9fpvmoat2xg6yu19) |
| Mr. Nobody | `tt0485947` | 115 perc, magyar moziváltozat | — | [Elsődleges adatlap](https://corvinmozi.hu/filmek/mr-nobody-0) |
| Oroszlánbecsület | `tt0363908` | 90 perc, BBC One egyszeri vetítés | dráma | [Elsődleges adatlap](https://johndownerproductions.co.uk/our-vision) · [Andy Pryor, BBC One 1 × 90 perc](https://andypryor.co.uk/Andy_Pryor_CV_Oct_2020.pdf#page=5) |
| Pokémon 3. – Az öntudatlan betűi | `tt0235679` | 73 perc, az önálló film bónusz rövidfilm nélkül | — | [Elsődleges adatlap](https://tv.apple.com/jp/movie/pokemon-3-the-movie/umc.cmc.5yewcm5q8b3gqm3whsw0dqlfv?l=en) |
| A da Vinci-kód | `tt0382625` | — | krimi, dráma, thriller, akció | [Elsődleges adatlap](https://www.sonypictures.com/movies/thedavincicode) |
| A fiúk nem sírnak | `tt0171804` | — | krimi, dráma, romantikus | [Elsődleges adatlap](https://catalog.afi.com/Film/60916-BOYS-DON%27T-CRY) |
| A három testőr | `tt1509767` | — | akció, kaland | [Elsődleges adatlap](https://www.bbfc.co.uk/release/the-three-musketeers-q29sbgvjdglvbjpwwc0znza0mza) |
| A hét mesterlövész | `tt2404435` | — | akció, kaland, dráma | [Elsődleges adatlap](https://www.bbfc.co.uk/release/the-magnificent-seven-q29sbgvjdglvbjpwwc00mzm1odq) |
| A hűtlen | `tt0250797` | — | thriller, dráma | [Elsődleges adatlap](https://tv.apple.com/us/movie/unfaithful/umc.cmc.3uwafb0hip6yz1jjkyfi6ttwy) |
| A róka és a gyerek | `tt0756648` | — | kaland, dráma | [Elsődleges adatlap](https://tv.apple.com/us/movie/the-fox-and-the-child/umc.cmc.2twc6c7t04hw5ri6vswvld1wx) |
| A szeretet szimfóniája | `tt0426931` | — | dráma | [Elsődleges adatlap](https://tv.apple.com/us/movie/august-rush/umc.cmc.4t23vwwe563c4sf3q05avbbzi) |
| Amazónia | `tt1240899` | — | kaland, dokumentumfilm | [Elsődleges adatlap](https://medias.unifrance.org/medias/190/172/109758/presse/amazonia-presskit-english.pdf#page=2) |
| Angyalok és démonok | `tt0808151` | — | krimi, dráma, thriller, akció | [Elsődleges adatlap](https://www.sonypictures.com/movies/angelsdemons) |
| Az élet Ricardóéknál | `tt4995540` | — | dráma | [Elsődleges adatlap](https://www.primevideo.com/detail/0NW685MFWL5K7KGRO7DN2JGLD0) |
| Az ügynökség | `tt0343737` | — | thriller, dráma | [Elsődleges adatlap](https://www.universalpicturesathome.com/movies/the-good-shepherd) |
| Belfast | `tt12789558` | — | dráma | [Elsődleges adatlap](https://www.bbfc.co.uk/release/belfast-q29sbgvjdglvbjpwwc01mzm0mtk) |
| Bright | `tt5519340` | — | thriller, akció, fantasy | [Elsődleges adatlap](https://www.netflix.com/title/80119234) |
| Csapda | `tt0882977` | — | akció, krimi, thriller, dráma | [Elsődleges adatlap](https://www.netflix.com/au/title/70241758) |
| Csoda New Yorkban | `tt0110527` | — | vígjáték, dráma, fantasy | [Elsődleges adatlap](https://watch.afi.com/movie/miracle-on-34th-street-1994) · [Disney műfajcímke a vígjátékhoz](https://www.disneyplus.com/browse/entity-a1bab185-9b77-44d8-9572-d601917de732) |
| Dreamgirls | `tt0443489` | — | dráma | [Elsődleges adatlap](https://www.paramountplus.com/movies/video/O6D4dl_kxPL5saFa72bkOesLwsh5nUMf/) |
| Élet négyszer | `tt1646975` | — | dokumentumfilm | [Elsődleges adatlap](https://kinolorber.com/film/lequattrovolte) · [A gyártó a fikcióval határos dokumentumfilmként írja le](https://invisibilefilm.it/portfolio-item/le-quattro-volte/) |
| Ezen a világon | `tt0310154` | — | dráma | [Elsődleges adatlap](https://www.hautetcourt.com/wp-content/uploads/2025/09/in-this-world-droits-echus-dossier-presse.pdf#page=2) · [A British Council drámaként sorolja be](https://filmsandfestivals.britishcouncil.org/projects/in-this-world) |
| Felkavar a szél | `tt0460989` | — | dráma | [Elsődleges adatlap](https://international.pathefilms.com/en/movies/the-wind-that-shakes-the-barley/) |
| Flyboys – Égi lovagok | `tt0454824` | — | akció, kaland, dráma, romantikus | [Elsődleges adatlap](https://watch.afi.com/movie/flyboys) |
| Ha maradnék | `tt1355630` | — | dráma, romantikus, thriller | [Elsődleges adatlap](https://www.20thcenturystudios.com/movies/if-i-stay) |
| Halálos szívdobbanás | `tt0411270` | — | krimi, dráma | [Elsődleges adatlap](https://smd-entertainment.com/wp-content/uploads/2023/09/sandrew2021filmkatalog.pdf#page=57) |
| Hét élet | `tt0814314` | — | dráma, romantikus | [Elsődleges adatlap](https://www.sonypictures.com/movies/sevenpounds) |
| Isten haragja | `tt0264616` | — | horror, thriller, krimi | [Elsődleges adatlap](https://www.netflix.com/title/60022055) · [Lionsgate kiadás besorolása](https://insignia.claycountygov.com/library/ItemDetail?i=53248&l=all&ti=0) |
| Jonah Hex | `tt1075747` | — | akció, kaland, fantasy | [Elsődleges adatlap](https://tv.apple.com/us/movie/jonah-hex/umc.cmc.1xkzr4x4xjvk9hsdg05y04wha) |
| Kéjutazás | `tt0206314` | — | horror, thriller | [Elsődleges adatlap](https://tv.apple.com/us/movie/joy-ride/umc.cmc.6u582m7nzjx67tjbbc3cxlqsp) |
| Letaszítva | `tt0119099` | — | thriller, krimi, dráma, horror | [Elsődleges adatlap](https://tv.apple.com/us/movie/fallen/umc.cmc.gks6zztq8kxlbjnrhjhjj26z) |
| Meztelen ebéd | `tt0102511` | — | horror, dráma, fantasy | [Elsődleges adatlap](https://www.bbfc.co.uk/release/naked-lunch-q29sbgvjdglvbjpwwc0zmji3mjk) · [Criterion filmadatlap](https://www.criterion.com/films/634-naked-lunch) |
| Monte Cristo grófja | `tt0245844` | — | akció, kaland, dráma | [Elsődleges adatlap](https://www.bbfc.co.uk/release/the-count-of-monte-cristo-q29sbgvjdglvbjpwwc0zmzkxnjm) · [Netflix műfajcímke a kalandhoz](https://www.netflix.com/title/60020806) |
| Öld meg Rómeót! | `tt0165929` | — | akció, krimi, thriller | [Elsődleges adatlap](https://tv.apple.com/us/movie/romeo-must-die/umc.cmc.5wbl9w3inrkw4rznqi6f8kapf) |
| Swades | `tt0367110` | — | dráma | [Elsődleges adatlap](https://www.netflix.com/title/70019491) |
| Sztálingrád | `tt1966566` | — | akció, dráma | [Elsődleges adatlap](https://www.sonypictures.com/movies/stalingrad) |
| Szuper felsőtagozat | `tt0405325` | — | vígjáték, sci-fi, akció, kaland | [Elsődleges adatlap](https://movies.disney.com/sky-high) |
| The Straight Story – Igaz történet | `tt0166896` | — | dráma | [Elsődleges adatlap](https://movies.disney.com/the-straight-story) |
| Túszdráma | `tt0340163` | — | akció, krimi, thriller | [Elsődleges adatlap](https://tv.apple.com/us/movie/hostage/umc.cmc.6m5benj2egaeorecz6673zag5) |
| Vad vágyak | `tt0120890` | — | krimi, thriller | [Elsődleges adatlap](https://www.sonypictures.com/movies/wildthings) |
| Végzetes hazugságok | `tt1764183` | — | thriller, dráma | [Elsődleges adatlap](https://tv.apple.com/us/movie/arbitrage/umc.cmc.6tjqzv153at8lw4qv5n7lnp0g) |

### A 42 új film forrásai

Az IMDb-azonosítókat és az első megjelenés évét a Wikidata filmrekordjaival egyeztettem. A feltüntetett filmforrások a címhez és a választott kiadás játékidejéhez adnak támpontot.

| Film | IMDb-azonosító | Év | Perc | Műfaj | Források |
| --- | --- | ---: | ---: | --- | --- |
| Interior. Leather Bar. | `tt2352488` | 2013 | 60 | dráma, dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q3153175) · [Filmforrás](https://www.filmlinc.org/films/interior-leather-bar/) |
| Vito | `tt1444284` | 2011 | 93 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q4015045) · [Filmforrás](https://firstrunfeatures.com/vitodvd.html) |
| Val | `tt14731254` | 2021 | 108 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q107202403) · [Filmforrás](https://originalsfactory.com/en/films/val/) |
| Sárkány közeleg | `tt5463378` | 2016 | 105 | thriller, kaland | [Wikidata](https://www.wikidata.org/wiki/Q22092289) · [Filmforrás](https://corvinmozi.hu/filmek/sarkany-kozeleg) |
| Stonewall-lázadás | `tt1562450` | 2010 | 82 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q4443197) · [Filmforrás](https://www.frameline.org/films/frameline34/stonewall-uprising) |
| Két víz között | `tt6157294` | 2018 | 136 | dráma | [Wikidata](https://www.wikidata.org/wiki/Q56816671) · [Filmforrás](https://www.sansebastianfestival.com/2018/sections_and_films/official_selection/7/660091/in) |
| Feketék jogai | `tt1592527` | 2011 | 100 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q14955193) · [Filmforrás](https://nmi.hu/wp-content/uploads/2017/11/anjou_cirko_mozinet_muvhazlista_2017.pdf#page=43) |
| Szellemváros | `tt6333056` | 2017 | 90 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q30163735) · [Filmforrás](https://www.independentfilmco.com/films/city-of-ghosts) |
| Vakító fények: Főszerepben Carrie Fisher és Debbie Reynolds | `tt5651050` | 2016 | 95 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q24590815) · [Filmforrás](https://www.festival-cannes.com/en/f/bright-lights-starring-carrie-fisher-and-debbie-reynolds/) |
| Stonewall után | `tt0244955` | 1999 | 87 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q1270632) · [Filmforrás](https://hatter.hu/sites/default/files/dokumentum/kiadvany/lmbt-torteneti-honap-programfuzet-v20140126.pdf#page=8) |
| Háborús műsor | `tt5719108` | 2016 | 100 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q26883847) · [Filmforrás](https://www.verzio.org/hu/2017/filmek/haborus-musor) |
| Mindent apámról | `tt0310622` | 2002 | 71 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q1763585) · [Filmforrás](https://www.nb.no/filmografi/show?id=793714) |
| Rocco | `tt5788462` | 2016 | 103 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q26864793) · [Filmforrás](https://en.unifrance.org/movie/42260/rocco) |
| A szabadság vihara | `tt0322332` | 2006 | 90 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q4316371) · [Filmforrás](https://andyvajna.com/hu/filmek) |
| Pingvinek vándorlása 2. | `tt5852632` | 2017 | 82 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q28497072) · [Filmforrás](https://www.sulimozi.hu/wp-content/uploads/2017/08/2017-2018_SULI-MOZI-_katalogus_k.pdf#page=14) |
| Kék mélység | `tt0365109` | 2003 | 91 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q1182350) · [Filmforrás](https://greenlightmedia.com/projects/deep-blue/) · [További forrás 2](https://www.classification.gov.au/titles/deep-blue-2) |
| Lumière! | `tt5954462` | 2016 | 90 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q26899296) · [Filmforrás](https://corvinmozi.hu/filmek/lumiere) |
| Bergman 100 | `tt6109168` | 2018 | 117 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q60410288) · [Filmforrás](https://www.swedishfilm.com/sv/filmer/b/bergman---ett-ar-ett-liv/) · [További forrás 2](https://en.aiff.gr/archive_24th_aiff_2018_bergman_100/arthro/bergman_a_year_in_a_life-15553524/) · [További forrás 3](https://www.apollopecs.hu/art18/) |
| Brazil ritmus | `tt0456321` | 2005 | 90 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q793837) · [Filmforrás](https://www.arsenal-berlin.de/assets/Legacy/user_upload/pdf_files/20050200.pdf#page=1) · [További forrás 2](https://swissfilms.ch/en/movie/brasileirinho/c62a0129a9d046f782c040e490511fca) · [További forrás 3](https://lumiere.obs.coe.int/movie/23989) |
| A művészet templomai – Botticelli: Dante pokla | `tt6114606` | 2016 | 96 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q27451991) · [Filmforrás](https://tv-plus.de/de/mediathek/botticelli-inferno/) · [További forrás 2](https://www.nordmedia.de/meta_downloads/103093/filme_2016.pdf#page=32) · [További forrás 3](https://www.nexostudios.it/movie/botticelli-inferno/) · [További forrás 4](https://vimeo.com/ondemand/botticellidantepokla) |
| Parancsra tettük | `tt0896866` | 2008 | 116 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q846000) · [Filmforrás](https://www.sonypictures.com/movies/standardoperatingprocedure) · [További forrás 2](https://oneworld.ro/en/archive/movie/858/Standard-Operating-Procedure) |
| Egy nő fogságban | `tt7240516` | 2017 | 89 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q56604343) · [Filmforrás](https://nfi.hu/en/core-films-1/films-3/documentaries-1/a-woman-captured.html) · [További forrás 2](https://www.idfa.nl/en/film/652fa88c-e0db-4abe-a108-30c428e0ee1e/a-woman-captured/) |
| Kislány vagyok | `tt11753696` | 2020 | 85 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q84810567) · [Filmforrás](https://www.agatfilms-exnihilo.com/catalogue/films/petite-fille/) · [További forrás 2](https://www.berlinale.de/en/2020/programme/202010327.html) · [További forrás 3](https://bidf.hu/movies/show/62) |
| A Maria Callas-sztori | `tt7364566` | 2017 | 113 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q52554791) · [Filmforrás](https://www.hautetcourt.com/en/documentaires/maria-by-callas/) · [További forrás 2](https://www.sonyclassics.com/mariabycallas/) · [További forrás 3](https://lumiere.obs.coe.int/movie/73514) |
| Oscar, a csimpánz | `tt1222815` | 2012 | 78 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q2963686) · [Filmforrás](https://thewaltdisneycompany.com/press-releases/meet-oscar-the-young-chimp-whose-playful-curiosity-and-zest-for-discovery-light-up-the-african-forest/) · [További forrás 2](https://www.disneyplus.com/browse/entity-605fd7fc-a931-4c90-9878-6dbdec43ed6c) |
| Ailo – Egy kis rénszarvas nagy utazása | `tt8242340` | 2018 | 86 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q60617134) · [Filmforrás](https://www.selmermedia.com/ailo-1) · [További forrás 2](https://media.dohafilm.com/sites/default/files/prod/2025-04/Ajyal2019Catalogue-EN.pdf#page=43) |
| Otthon a romokon | `tt16377920` | 2022 | 87 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q111043036) · [Filmforrás](https://www.finalcutforreal.dk/a-house-made-of-splinters) · [További forrás 2](https://www.idfa.nl/en/film/35452fdb-b7f9-4922-ae85-67bffb73876a/a-house-made-of-splinters/) · [További forrás 3](https://bidf.hu/news/bidf-2023-versenyprogram/67) |
| Véres románc | `tt1175709` | 2010 | 101 | thriller, krimi, romantikus, dráma | [Wikidata](https://www.wikidata.org/wiki/Q49903) · [Filmforrás](https://www.magnoliapictures.com/drama-gallery) · [További forrás 2](https://www.swank.com/digital-campus/details/7090-all-good-things?bucketName=Related+Titles&movieName=All+Good+Things&widget=RELATED-FILMS-15607) · [További forrás 3](https://www.traversecityfilmfest.org/wp-content/uploads/programguides/TCFF2011ProgramWeb.pdf#page=18) · [További forrás 4](https://szinkronhangok.hu/?szinkron=10249) |
| Ai Weiwei: Never Sorry | `tt1845773` | 2012 | 91 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q3700510) · [Filmforrás](https://www.independentfilmco.com/films/ai-weiwei-never-sorry) · [További forrás 2](https://www.pbs.org/independentlens/documentaries/ai-weiwei/) |
| London Boulevard | `tt1213648` | 2010 | 103 | krimi, thriller, romantikus | [Wikidata](https://www.wikidata.org/wiki/Q164933) · [Filmforrás](https://www.independentfilmco.com/films/london-boulevard) · [További forrás 2](https://filmsandfestivals.britishcouncil.org/projects/london-boulevard) |
| Egy apa harca az igazságért | `tt21688772` | 2022 | 125 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q113714249) · [Filmforrás](https://www.nfb.ca/distribution/film/to-kill-a-tiger) · [További forrás 2](https://www.netflix.com/hu/title/81766865) |
| Az útvesztő | `tt1790864` | 2014 | 113 | akció, kaland, sci-fi, thriller | [Wikidata](https://www.wikidata.org/wiki/Q13099455) · [Filmforrás](https://www.20thcenturystudios.com/movies/the-maze-runner) · [További forrás 2](https://catalog.afi.com/Film/70738-THE-MAZERUNNER) |
| Az aranyszirmok átka | `tt0473444` | 2006 | 114 | akció, dráma | [Wikidata](https://www.wikidata.org/wiki/Q51737) · [Filmforrás](https://www.sonypictures.com/movies/curseofthegoldenflower) · [További forrás 2](https://www.sonyclassics.com/awards/curse.html) |
| Egy botrány részletei | `tt13651794` | 2023 | 117 | dráma, vígjáték | [Wikidata](https://www.wikidata.org/wiki/Q115367024) · [Filmforrás](https://www.festival-cannes.com/en/f/may-december/) · [További forrás 2](https://media.netflix.com/en/only-on-netflix/81702955) · [További forrás 3](https://virginiafilmfestival.org/festival/2023/films/may-december) |
| Sound City | `tt2306745` | 2013 | 108 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q2855067) · [Filmforrás](https://catalog.afi.com/Film/69239-SOUND-CITY) · [További forrás 2](https://www.sundance.org/blogs/2013-sundance-film-festival-announces-films-in-premieres-and-documentary-premieres-3/) |
| Super/Man: Christopher Reeve története | `tt27902121` | 2024 | 104 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q124460441) · [Filmforrás](https://press.wbd.com/us/media-release/hbo-0/superman-christopher-reeve-story/hbo-announces-ian-bonhote-peter-ettedguis-award-winning-superman-christopher-reeve) · [További forrás 2](https://sede.mcu.gob.es/CatalogoICAA/Peliculas/GetPdf?Pelicula=174824) |
| Sugarcane: Az eltemetett igazság | `tt30319854` | 2024 | 107 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q124309715) · [Filmforrás](https://films.nationalgeographic.com/sugarcane) · [További forrás 2](https://www.idfa.nl/en/film/4113b729-dc3d-4b14-9346-f79b5f05107d/sugarcane/) |
| Vörös hadsereg | `tt3264102` | 2014 | 85 | dokumentumfilm | [Wikidata](https://www.wikidata.org/wiki/Q18127471) · [Filmforrás](https://www.sonyclassics.com/redarmy/redarmy_presskit.pdf) |
| Csillagközi invázió | `tt0120201` | 1997 | 129 | sci-fi, akció | [Wikidata](https://www.wikidata.org/wiki/Q478626) · [Filmforrás](https://www.sonypictures.com/movies/starshiptroopers) · [További forrás 2](https://www.classification.gov.au/titles/starship-troopers-1) |
| Scott Pilgrim a világ ellen | `tt0446029` | 2010 | 113 | akció, vígjáték | [Wikidata](https://www.wikidata.org/wiki/Q753899) · [Filmforrás](https://www.universalpicturesathome.com/movies/scott-pilgrim-vs-the-world) |
| Kong: Koponya-sziget | `tt3731562` | 2017 | 118 | akció, kaland | [Wikidata](https://www.wikidata.org/wiki/Q21203766) · [Filmforrás](https://www.legendary.com/film/kong-skull-island/) · [További forrás 2](https://www.classification.gov.au/titles/kong-skull-island) |
| Halálos iramban 9. | `tt5433138` | 2021 | 143 | akció, kaland | [Wikidata](https://www.wikidata.org/wiki/Q29466808) · [Filmforrás](https://www.universalpicturesathome.com/movies/f9-the-fast-saga) · [További forrás 2](https://cbfcindia.gov.in/assets/pdf/Films_certified_2021.pdf#page=88) |
