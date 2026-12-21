# Filmest – katalógusbővítés 4991 filmre

Az eredeti 5000-es tervből öt hely üresen maradt, négy új címet kihagytunk. Az 1994 aktív filmből 1991 maradt, melléjük 3000 új film került. [Projektleírás](../../README.md) · [Korábbi adatjavítások](../hatralvo-teendok.md)

## Haladás

| Fázis | Feladat | Állapot |
|---|---|---|
| 0 | Dokumentáció és nyomon követés | Kész |
| 1 | Adatbázis felmérése | Kész |
| 2 | Meglévő hiányosságok | 3 hiányos film archiválva, 1 játékidő javítva |
| 3 | Folytatható import | Folyamatban |
| 4 | Filmgyűjtés | 3605 jelölt |
| 4.1 | Letterboxd TOP 500 | 302 aktív, 198 kiemelt jelölt |
| 5 | Szűrés és besorolás | Folyamatban |
| 6 | Poszterek és értékelések | 3000/3000 előkészítve |
| 7 | Excel-fájlok | 3/3 fő fájl kész |
| 8 | Magyar leírások | 3000/3000 helyben beolvasva |
| 9 | Éles import | Kész, 4991 aktív film visszaellenőrizve |
| 10 | Tesztelés és optimalizálás | Helyi tesztek készen, [kézi próba következik](teszteles.md#kézi-próba) |
| 11 | Várószoba és arányos filmválogatás | [Helyben ellenőrizve](teszteles.md#várószoba-és-arányos-filmválogatás) |

### 0–1. Dokumentáció és kiindulási állapot

- [x] A projekt fő README-jéből elérhető fázislista.
- [x] A 2026. december 14-i felmérésben 1994 egyedi aktív IMDb-azonosító és 46 archivált rekord szerepelt. A 33 katalógusteszt sikeres volt.
- [x] Mind az 1994 leírás ki van töltve, nincs két szövegszerűen azonos leírás. A 1991 mentett poszterlink elérhetőségét külön mérjük.

| Mutató | Kezdet | Cél |
|---|---:|---:|
| Aktív film | 1994 | 4991 |
| Ismert / kevésbé ismert | 997 / 997 | 2496 / 2495 |
| Magyar leírás | 1994 | 4991 |
| Poszter | 1991 | 4991 |
| IMDb-pontszám | 1992 | 4991 |

### 2. Meglévő adatlapok

- [x] Új egyéni és társas körbe csak aktív, kitöltött adatlap kerülhet. A poszter és az IMDb-pontszám ugyanahhoz a filmhez és IMDb-azonosítóhoz tartozzon. Hiány esetén a pótlást követő új válogatás már felhasználhatja a filmet.
- [x] Ha tíznél kevesebb film választható, a rendszer újrapróbálható hibát jelez. A már elindult szavazások listája megmarad.

Az adatbázis aktív filmjeinek posztereit teljesen letölti és dekódolja az `npm.cmd run movies:catalog:expand -- posters --refresh` parancs. Megszakítás után a `--refresh` elhagyásával folytatható. Az eredmény helyi jelentés. Egy hibásnak jelzett hivatkozást javítani kell, vagy a filmet inaktiválni. Szavazáskor nincs külső képellenőrzés.

- [x] A táblázat három hiányos filmjét archiváltuk.
- [x] Mind a 4991 aktív film poszterének elérhetőségét és képtípusát ellenőriztük. 2026. december 21-én a mentett kiadás mind a 4991 különböző képét sikerült teljesen dekódolni.
- [x] A *Jó utat a tudatmódosítók világában!* játékideje a tárolt forrás és a szerkesztői javítás szerint 85 perc. A próbaimport a 125 perces értéket javította.
Külön pótlást nem keresünk.

| Film | IMDb | Hiány |
|---|---|---|
| George Harrison: Living in the Material World | tt1113829 | Poszter és értékelés |
| Nővér – feleség | tt0317731 | Poszter és értékelés |
| Turkui csata | tt1673431 | Poszter |

### 3. Folytatható import

- [x] A decemberi változat pontosan 4991 címet fogad el. Az általános 5000-es ellenőrzés változatlan.
- [ ] Helyi mentések, megszakítás utáni folytatás és állapotjelentés az `outputs/catalog-5000/` könyvtárban. A fájlok Gitből kizárva maradnak.
- [ ] Közös API-keret, előnézet, változásellenőrzés és biztonsági mentés.

### 4. Filmgyűjtés

- [ ] Legalább 3605 lehetséges új cím gyűjtése a [Wikidatából](https://www.wikidata.org/wiki/Wikidata:SPARQL_query_service/API). Kisebb lekérdezések, mentett eredmények, hibás részek újrapróbálása.
- [ ] Ha a tartalék elfogy, további jelöltek keresése azonos feltételekkel.

### 4.1. Letterboxd TOP 500

A [VictorvdB-lista](https://letterboxd.com/victorvdb/list/letterboxd-500-most-watched-movies-of-all/) 2026. december 14-i sorrendjét a [mentett IMDb-azonosítók és évszámok](../../shared/letterboxd-500.json) rögzítik. A rangsor a feldolgozás és az Excel sorrendjét határozza meg. Szavazáskor nem ad többletsúlyt.

- [x] Az 500 egyedi címből 302 aktív. A 49 kevésbé ismert film besorolása is megmarad.
- [x] 74 előkészített és 124 további film került az első 198 helyre ismertként. A 42 korábbi cím csak egyező IMDb-azonosítóval és évvel kap kivételt az 1990-es határ alól.
- [x] A hiányzó magyar címkékhez külön névlista készült.
- [x] A 198 kiemelt filmhez megvan a helyben ellenőrzött poszter és az IMDb-pontszám. Négy eltérő játékidőt a moziváltozat alapján egyeztettünk.
- [ ] A magyar forgalmazási címek végső átnézése és a kézzel készített leírások visszaolvasása.
- [x] Az első Excel élén a 198 kiemelt film szerepel a mentett rangsor szerint.
A három fő fájl elég ehhez a frissítéshez.

A projekt gyökeréből futtatható parancsok következnek. A snapshot csak az első helyi mentés elkészítéséhez kell. Az enrich első száma a kérések felső határa, a második opcionális szám az összes előkészített film célértéke. Az `enrich 500 2000` legfeljebb 500 kérést indít, és 2000 kész filmnél megáll. A select teljes adagokat készít az Excelhez.

```powershell
npm.cmd run movies:catalog:expand -- snapshot
npm.cmd run movies:catalog:expand -- collect
npm.cmd run movies:catalog:expand -- status
npm.cmd run movies:catalog:expand -- priority 198
npm.cmd run movies:catalog:expand -- enrich 50
npm.cmd run movies:catalog:expand -- select
python -B server/scripts/expansion-workbooks.py export
```

### 5. Szűrés és besorolás

- [ ] Magyar címmel rendelkező, már bemutatott, 1990-től megjelent, legalább 60 perces önálló filmek. Kizárjuk a sorozatokat, epizódokat, rövidfilmeket, koncertfelvételeket és a korábbi tiltólistát.
- [ ] Egyedi IMDb-azonosítók, korábbi aktív és archivált filmek, azonos filmhez tartozó több azonosító ellenőrzése.
- [ ] Külön animációellenőrzés. Csak a korábban igazolt élőszereplős hibridek kaphatnak kivételt.
- [ ] Előny a szűkebb műfajoknak. Mindkét ismertségi csoport és több évtized képviseltesse magát. A ténylegesen választható kínálatot animáció nélkül is mérjük.

| Műfaj | Kezdet | Műfaj | Kezdet |
|---|---:|---|---:|
| Romantikus | 318 | Dokumentumfilm | 319 |
| Animáció | 330 | Horror | 328 |
| Sci-fi | 336 | Fantasy | 337 |
| Krimi | 338 | Vígjáték | 341 |
| Thriller | 353 | Akció | 356 |
| Kaland | 360 | Dráma | 377 |

Egy film több műfajba is tartozhat.

### 6. Poszterek és értékelések

- [x] 2026. december 14. – A 239 előkészített film után újabb 50 jelöltet dolgoztunk fel. 49 átment az ellenőrzéseken, a *Taxi Teherán* (`tt4359416`) műfaji eltérés miatt félretéve. Mind a 288 előkészített cím IMDb-azonosítója és poszterlinkje egyedi. Az első Excelhez még 712 film kell. Mind a 46 metaadat- és 34 katalógusteszt sikerült.

- [x] 2026. december 14. – A következő 50 jelöltből 44 átment az ellenőrzéseken. Négyet játékidő-eltérés, egyet műfaji eltérés, egyet hiányzó poszter miatt félretettünk. A 332 előkészített film IMDb-azonosítója és poszterlinkje egyedi. Az első Excelhez még 668 film kell. Mind a 46 metaadat- és 34 katalógusteszt sikerült.

- [x] 2026. december 14. – Az első 500-as adagból 488 film átment az ellenőrzéseken. Nyolcat játékidő-eltérés, egyet műfaji eltérés, hármat lekérési hiba miatt félretettünk. Mind a 820 előkészített film IMDb-azonosítója és poszterlinkje egyedi. Az első Excelhez még 180 film kell. Mind a 46 metaadat- és 34 katalógusteszt sikerült.

- [x] 2026. december 14. – A második 500-as adagból 474 film ment át az ellenőrzésen. Az első 188 kérésből 180 film került az első Excelbe. A további 312 kérésből 294 film készült elő a másodikhoz, 10 játékidő-eltérést és 8 hiányos vagy sikertelen találatot félretettünk. A ReelDB 22:47-kor magyar idő szerint 546/1000 szabad kérést jelzett. Mind a 98 teszt sikerült.

- [x] 2026. december 14. – A harmadik 500-as adagból 489 film átment az ellenőrzéseken. Hat játékidő-eltérést, egy műfaji eltérést és négy hiányos vagy sikertelen találatot félretettünk. Mind az 1783 IMDb-azonosító és poszterlink egyedi, az első ezer mentett sorrendje változatlan. Mind a 99 teszt sikerült. A ReelDB magyar idő szerint 23:04-kor 46/1000 szabad kérést jelzett.

A `status` az eredeti gyűjtési célt mutatja. A decemberi csomaghoz a `npm.cmd run movies:catalog:expand -- preview` készíti el a `release.json` és `review.json` fájlokat. A `selection.json` az Excel-sorrend ellenőrzéséhez megmarad.

#### Kiadás előtti poszterellenőrzés

A projekt gyökeréből futtasd a következő parancsokat. A képek dekódolásához a fejlesztői függőségek között szereplő `sharp` szükséges (`npm.cmd ci --include=dev`). A helyi előnézethez és a képek ellenőrzéséhez nincs szükség adatbázis-kapcsolatra.

```powershell
npm.cmd run movies:catalog:expand -- preview
npm.cmd run movies:catalog:expand -- posters --release
npm.cmd run movies:catalog:expand -- preview
```

Az első előnézet elkészíti a teljes kiadási listát az `outputs/catalog-5000/` mappában. A régi `posters.json` csak a fájlok fejlécét igazolta. A vizsgálat az eredményeket külön, a `posters-v2.json` fájlba menti. Amíg ez hiányzik, mind a 4991 cím függőben van. A második előnézetben ellenőrizd a négy darabszámot.

| Mező | Jelentés | Teendő |
|---|---|---|
| `ok` | Teljesen dekódolt, egyképes JPEG, PNG vagy WebP, legfeljebb 8 MiB és 8 millió képpont | A decemberi kiadásnál az elvárt érték 4991. |
| `pending` | Még nincs eredmény az adott URL-hez | Futtasd újra a `posters --release` parancsot. |
| `retry` | Átmeneti hiba vagy nem igazolható képformátum | Próbáld újra, tartós hiba esetén ellenőrizd a képet. |
| `broken` | Hibás hivatkozás, sérült, túl nagy vagy nem támogatott kép | Javítsd a forrásadatot, majd készíts új előnézetet. |

Megszakítás után a `posters --release` kihagyja az elmentett `ok` címeket. A `--release` elhagyásával az adatbázis aktív filmjeit vizsgálod. Mindkét mód ugyanazt a gyorsítótárat használja. A `--refresh` üres eredménylistával indítja újra a vizsgálatot, ezért a korábbi listát az első mentés felülírja. Egyszerre egy ellenőrzést futtass.

Az adatbázis frissítése külön lépés. Csak jóváhagyott kiadásnál futtasd az `npm.cmd run movies:catalog:expand -- apply <selection>` parancsot, a helyőrző helyére a legutóbbi ellenőrzött előnézet `selection` értékét írva. Minden képhez `ok` állapot kell. A program összeveti a helyi forrásokból újra összeállított kiadást a `release.json` és `review.json` tartalmával, majd zárolás alatt ellenőrzi az adatbázis állapotát is.

- [ ] [ReelDB](https://reeldb.io/) fiókkeret és felhasználási feltételek ellenőrzése, majd 50 filmes próba.
- [ ] Azonosító, filmtípus, ténylegesen megnyitható kép, 1–10 közötti IMDb-érték, műfaj és játékidő ellenőrzése. A hiányos jelöltet tartalék váltja.
- [x] A helyi katalógusbővítés az aktuális kulcs szolgáltatói keretét követi. Egyszerre egy importot futtassunk. A folyamat percenként legfeljebb 40 lekérést indít, nulla maradéknál vagy HTTP 429 esetén megáll. A kulcsot a tulajdonos kezeli a `server/.env` fájlban. Az éles alkalmazás közös korlátja változatlan.

A `status` az aktuális kulcs utolsó naplózott keretét és a mérés UTC-időpontját mutatja. Hiányzó adat esetén a maradék ismeretlen. A helyi `outputs/catalog-5000/reeldb-usage.jsonl` napló a kulcs helyett annak rövidített SHA-256 lenyomatát tárolja.

### 7–8. Excel és magyar leírások

| Elkészült | Fájl | Film | Visszaellenőrizve |
|---|---|---:|---|
| Igen | Filmest-filmleirasok-01.xlsx | 1000 | 1000 |
| Igen | Filmest-filmleirasok-02.xlsx | 1000 | 1000 |
| Igen | Filmest-filmleirasok-03.xlsx | 1004 | 1004 |

- [x] 2026. december 14. – A harmadik Excel első 500 lekéréséből 488 film átment az ellenőrzésen (245 ismert, 243 kevésbé ismert). Tíz játékidő-eltérést, egy műfaji eltérést és egy hiányos vagy sikertelen találatot félretettünk. Mind a 99 teszt sikerült, az első két fájl és a 2000 soros mentett lista változatlan maradt. A ReelDB magyar idő szerint 23:37-kor 273/1000 szabad kérést jelzett.
- [x] 2026. december 14. – Elkészült a harmadik Excel 500 filmes előzetese (250 ismert és 250 kevésbé ismert film). A 13 új lekérésből 12 filmet elfogadtunk, egyet játékidő-eltérés miatt félretettünk. A ReelDB 23:40-kor magyar idő szerint 260/1000 szabad kérést jelzett. Mind az 500 sort és hivatkozást ellenőriztük, a megnyitást és szerkesztést Excelben teszteltük. Ha az előzetesben készülnek leírások, azokat IMDb-azonosító szerint kell átvinni a végleges fájlba.
- [x] 2026. december 15. – Elkészült a harmadik Excel 1004 filmmel (452 ismert, 552 kevésbé ismert). Az előzetes első 500 sora változatlan sorrendben szerepel. Az 528 lekérésből 504 új film ment át az ellenőrzésen, 17 játékidő-eltérést, 6 műfaji eltérést és 1 hiányos vagy sikertelen találatot félretettünk. A ReelDB magyar idő szerint 11:58-kor 471/1000 szabad kérést jelzett. Mind a 100 teszt sikerült. A fájlt Microsoft Excelben megnyitottuk, a szerkesztést és az 1004 IMDb-hivatkozást ellenőriztük. A magyar leírásokhoz a végleges fájlt használjuk.
Az öt további hely a tulajdonos kérésére kimarad.

- [x] 2026. december 14. – Elkészült a második Excel 492 ismert és 508 kevésbé ismert filmmel. Az utolsó 226 lekérésből 217 adatlapot fogadtunk el. A ReelDB magyar idő szerint 23:22-kor 773/1000 szabad kérést jelzett. Az első fájl változatlan maradt. A második fájl 1000 sorát és IMDb-hivatkozását visszaellenőriztük, a megnyitást és a szerkesztést Microsoft Excelben teszteltük. Mind a 99 teszt sikerült.

- [x] Az első fájl elkészült az `outputs/catalog-5000/` mappában. Mind az 1000 címet, évszámot, IMDb-azonosítót és hivatkozást visszaellenőriztük. A leírásokhoz az 1000 soros fájlt használjuk, mert a 866 soros előzeteshez képest a 831. filmtől változott a sorrend.
- [x] Mindhárom Excel visszaérkezett. A megmaradó sorok címe, éve és IMDb-azonosítója egyezik a helyi válogatással.
- [x] 2026. december 15. – Az első visszaküldött fájl 1000 sora technikailag érvényes. A tartalmi mintavétel elcsúszott szövegeket mutatott. Az eredeti fájl megmaradt. A helyi munkapéldányban 64 leírást egy sorral lejjebb helyeztünk ellenőrzésre (941–1004). A javítási lista az eredeti szövegeket is tartalmazza. Mindkét munkafüzet megnyílt Excelben, és mind az öt export- és importteszt sikerült.
- [x] 2026. december 15. – Az első javított fájl 1000 leírását IMDb-azonosító alapján beolvastuk a helyi `outputs/catalog-5000/descriptions.json` állományba. A négy pótlás elkészült, mind a 64 áthelyezett szöveg frissült. A D843 (`tt0150218`) a tulajdonos kérésére változatlan maradt, ismert tartalmi kivételként. A tartalmat mintavétellel vizsgáltuk. Visszaolvasáskor mind az 1000 szöveg pontosan egyezett az Excellel. A 2038 korábbi leírással sem találtunk ismétlődést. Mind a 100 teszt sikerült. Az éles katalógus változatlan.
- [x] 2026. december 15. – A második javított fájl (v2) 1000 leírását helyben beolvastuk és visszaellenőriztük. A hét javítás és két pontosítás rendben van. Az Anyáim története (`tt12216968`) évét 2020-ra, a `tt5815434` címét Ukonvaajára javítottuk. Az első ezer leírás változatlan maradt. Mind a 39 katalógusteszt és 5 Excel-teszt sikerült.
- [x] A második fájlból a Ghost – 2 BIG TO RIG (`tt43683692`) és az Inni (`tt2011232`), a harmadikból Az orosz bárka (`tt0318034`) és a Real (`tt2280964`) kimaradt. A harmadik fájl 1004 sorából 1002 leírást olvastunk be. Az első két fájlból megmaradt 1998 szöveggel együtt mind a 3000 leírást visszaellenőriztük. A 2038 korábbi leírással sem volt ismétlődés.
- [ ] IMDb-azonosító szerint ellenőrizzük a visszaérkezett sorokat, a képleteket, az üres, ismétlődő vagy szokatlanul hosszú szövegeket. A gyanús hasonlóságokat, spoilereket és tartalmi egyezést külön átnézzük.

### 9. Egyszeri aktiválás

- [x] Az élesítés előtti teljes mentés az `outputs/catalog-5000/backup-1797371140942.json` fájlban van. A mentés és az előnézet helyi, Gitből kizárt fájlok.
- [x] Az előnézet 4991 egyedi, hiánytalan aktív filmet tartalmaz, 2496 ismert és 2495 kevésbé ismert címmel. Az éles kiinduló adatok egyeztek. Változás esetén új előnézet szükséges.
- [x] Az első tranzakció három már létező metaadatsor miatt visszagördült. Mindhárom IMDb-azonosító, poszter és pontszám pontosan egyezett. A frissítést és a visszaállítást a mentésből létrehozott helyi PostgreSQL-adatbázison teszteltük. A sikeres éles tranzakció 3000 filmet hozzáadott, egy játékidőt javított és három filmet archivált. Az éles visszaolvasáskor mind a 4991 aktív adatlap egyezett az előnézettel. Összesen 49 archivált film maradt.

### 10. Tesztek és optimalizálás

- [x] A régi és az új kínálattal is 1000 szimulált egyéni és társas válogatás sikerült mind a 12 műfajban. A helyi válogatás medián ideje 1,29-ről 4,79 ms-ra változott, a 95. percentilis 2,02-ről 7,90 ms-ra.
- [x] A [helyi mérések](teszteles.md) szerint az 4991 filmes katalógusban a műfaji előszűrés az egyéni válogatás p95 válaszidejét 331-ről 46 ms-ra, az adatbázisból érkező adatmennyiséget 75,6%-kal csökkentette. Az eredeti és az előszűrt válogatás mind a 894 beállításnál azonos sorrendet adott az újraválogatáskor is.
- [x] 2026. december 16. – 193 alkalmazásteszt, 6 Excel-teszt és a production build sikerült. A Chrome és az Edge 12 képernyőméreten teljesítette a próbákat. Mindkét tízfős tesztben sikerült mind a 100 szavazat és az eredmények egyezése. A mobilos Top 3 a korábban letöltött posztereket használta.
- [ ] [Valódi készülékek és hálózatok kézi próbája](teszteles.md#kézi-próba) a tesztelt verzióval. Az éles szolgáltatás sebessége helyi mérésből nem állapítható meg.

### 11. Várószoba és arányos filmválogatás

- [x] A várószobában a házigazda megerősítéssel eltávolíthat aktív vagy lekapcsolódott vendéget. Ellenőriztük a jogosultságot, a megszakítást, az újracsatlakozást és az új kör elindítását.
- [x] A 3–1–1 műfaji szavazat 100 próbából 100-szor teljesítette a 6–2–2 elosztást. A több műfajú film helyét egyszer számoltuk. A két külön háromműfajos választás 100 próbája is sikerült.
- [x] Mind a 12 műfajnál és mindhárom ismertségi módban öt körön át 50 különböző cím szerepelt. Egy listán belül nem ismétlődött felismert filmsorozat. A legutóbbi öt lista kezelését egyéni és közös módban hét körön keresztül is ellenőriztük.
- [x] Emulált érintőképernyőn a Thriller kijelölésének visszavonása után a szín is visszaállt. A körök kezdetén a gombok egységesen kijelöletlenek voltak.
- [x] 2026. december 17-én mind a 210 alkalmazásteszt, a 6 Excel-teszt, a TypeScript-ellenőrzés és a build sikerült. A változtatásokat helyben teszteltük. Élesítés nem történt.

## Költség és idő

A tervezett többletköltség 0 Ft. A 15 MB-os kiinduló adatbázisban csak képhivatkozásokat tárolunk. Ellenőrizzük a [Supabase kereteit](https://supabase.com/docs/guides/platform/billing-on-supabase) és az adatforgalmat. Fizetős csomagra nem váltunk.

Az importáló fejlesztésére és a gyűjtésre külön-külön 1–2 napot, a képek és értékelések beszerzésére 4–7 napot, a véglegesítésre egy napot becsültünk. A kézi leírások ezalatt is készülhetnek. Az időigény a külső szolgáltatásoktól és az elérhető címektől függ.
