# Filmest – hátralévő teendők

Ellenőrizve 2026. december 6-án. A GitHub `main` ága a `dd542e1` kiadást tartalmazza. A Supabase-en a 015-ös migráció alkalmazva van. A forrásellenőrzés és négy archiválás után **1954 aktív cím és 46 archivált rekord** van. A legkisebb műfaj a dokumentumfilm, 288 aktív címmel. [Élesítési útmutató](../deploy/README.md)

## 1. Nyilvános próba és kiadás

- [ ] **ReelDB-feltételek tisztázása.** Ellenőrizni kell, hogy a kulcshoz tartozó feltételek engedik-e a mentett poszterlinkek, IMDb-pontszámok és forrásszöveg alapján írt leírások tartós közzétételét. A tárolt adatok a kulcs kihagyása esetén is megjelennek. [ReelDB dokumentáció](https://reeldb.io/)
- [ ] **Supabase panel beállításainak ellenőrzése.** A `film_app` séma maradjon ki a Data API-n kitett sémákból. Ha a projektet csak a Filmest használja, a Data API kikapcsolható. Ellenőrizni kell az SSL megkövetelését a kapcsolatokhoz. [Supabase ellenőrzőlépések](../deploy/README.md#1-készítsd-elő-a-supabase-adatbázist)
- [ ] **Render Free telepítés ellenőrzése vagy indítása.** A `main` ágat és a `render.yaml` Blueprintet kell használni. A négy beállítandó mező a korlátozott `DATABASE_URL`, az állandó `ROOM_SESSION_SECRET`, a `VITE_PRIVACY_OPERATOR_NAME` és a `VITE_PRIVACY_CONTACT_EMAIL`. A Render `Live` állapotát és a nyilvános címet még ellenőrizni kell. [Render-telepítés](../deploy/README.md#2-csatlakoztasd-a-github-repót-a-renderhez)
- [ ] **Éles próbakör PC-n és iPhone Safariban.** A `/readyz` válasz legyen `200`. Az oldal alján az **Adatkezelés** gombbal ellenőrizd az üzemeltető nevét és e-mail-címét. A meghívó, az egyéni kör és a két eszközös társas szavazás menjen végig. Frissítés után maradjon meg a leadott szavazat, és egyezzen a Top 3. Külön ellenőrizni kell a WSS-t és a csak pollinggal működő szobát. [Éles próba](../deploy/README.md#4-keresd-meg-a-nyilvános-linket-és-próbáld-ki)
- [ ] **Render Free ébredésének kipróbálása.** Legalább 15 perc forgalommentes idő után új meghívómegnyitással próbáld ki az ébredést. Ezután a `/readyz` ismét adjon `200`-at. [Render Free működése](https://render.com/docs/free#spinning-down-on-idle)
- [ ] **Opcionális külső riasztás.** Ha naplón kívüli értesítés is kell, az `ALERT_WEBHOOK_URL` értékét és a próbakézbesítést még be kell állítani. [Hibajelzés](../deploy/README.md#hibajelzés-és-megőrzés)

## 2. Katalógus és filmadatok

- [ ] **42 új önálló film felvétele.** A javított Wikidata import külön kezeli a film formátumát és a műfajcímkéit. A négy most archivált cím pótlás nélkül marad, így a 42 új filmmel ennek az ütemnek a célja 1996 aktív cím. Felvétel után ellenőrizni kell az egyedi IMDb-azonosítókat és a műfajonkénti lefedettséget. [Katalógusimport](../README.md#a-magyar-filmes-katalógus-betöltése)
- [ ] **Három poszter és két IMDb-pontszám pótlása.** A célzott ReelDB-előnézet egyik hiányzó mezőre sem adott menthető értéket. Csak az adott IMDb-azonosítóhoz visszakapott érték menthető.
- [x] **45 jelzett eltérés felülvizsgálata.** A 39 műfaji és 7 játékidő-döntés alapján 43 rekord mezői változtak a Supabase-ben. Az archiválás a koncertfelvételre épülő Ariana Grande-, Taylor Swift- és Eric Clapton-címet, valamint az ötrészes O. J.-dokumentumfilmet érintette.
- [ ] **A Jó utat a tudatmódosítók világában! játékidejének pontosítása.** A katalógus és az Apple 125 percet, a tárolt ReelDB-adat 85 percet mutat. A Netflix sajtóoldalán nincs játékidő. [Apple TV](https://tv.apple.com/us/movie/have-a-good-trip-adventures-in-psychedelics/umc.cmc.174axwnji9fpvmoat2xg6yu19) · [Netflix](https://media.netflix.com/en/only-on-netflix/80231917)
- [ ] **Új filmek kártyaadatainak ellenőrzése az import után.** A 42 pótlásnál nézd meg a magyar címet, évszámot, játékidőt, műfajt, spoilermentes leírást, posztert és IMDb-pontszámot. Ebből készülhet a következő hiánylista.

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
