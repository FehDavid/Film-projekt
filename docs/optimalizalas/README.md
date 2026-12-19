# Filmest – Teljesítményoptimalizálási és kódtisztítási terv

[Projektleírás](../../README.md) · [UI/UX terv és időcélok](../ui-ux/README.md) · [Katalógusmérések](../katalogus-5000/teszteles.md) · [Tesztelési útmutató](#tesztelési-útmutató) · [Tesztnapló](#tesztnapló)

**Elsőként a társas játék két reprodukált hibáját javítsuk.** Tíz játékos gyorsított helyi próbájában a 66. szavazatnál a szerver már korlátozta az állapotlekéréseket. Egy másik próbában a linkkel belépő vendég ugyanabban a böngészőben kóddal visszatérve második helyet foglalt.

A sorrendben az 1–10 fős játék megbízhatósága az első, ezt követi a válaszidő, a szerverterhelés és a karbantarthatóság. Marad a jelenlegi arculat, a tízfilmes kör, a pontozás, a tízfős szobahatár és a meglévő technológiai alap.

## Haladás

| # | Feladat | Prioritás | Várható hatás | Becsült idő | Állapot |
|---:|---|---|---|---:|---|
| 1 | [Szobafrissítések szavazáskor](#1-szobafrissítések-szavazáskor) | 🔴 P1 | Nagyon magas | 4–6 óra | Tervezett |
| 2 | [Dupla vendégbelépés](#2-dupla-vendégbelépés) | 🔴 P1 | Nagyon magas | 3–5 óra | Tervezett |
| 3 | [Adatbázis-kapcsolatok hibakezelése](#3-adatbázis-kapcsolatok-hibakezelése) | 🔴 P1 | Magas | 3–5 óra | Tervezett |
| 4 | [Azonnali újrapróbálkozások](#4-azonnali-újrapróbálkozások) | 🔴 P1 | Magas | 1–2 óra | Tervezett |
| 5 | [SQL-műveletek szavazatonként](#5-sql-műveletek-szavazatonként) | 🟠 P2 | Magas | 5–8 óra | Tervezett |
| 6 | [Szobák elkülönített karbantartása](#6-szobák-elkülönített-karbantartása) | 🟠 P2 | Magas | 3–5 óra | Tervezett |
| 7 | [Felesleges React-frissítések](#7-felesleges-react-frissítések) | 🟠 P2 | Közepes | 2–4 óra | Tervezett |
| 8 | [Háttérfolyamatok üresjárata](#8-háttérfolyamatok-üresjárata) | 🟠 P2 | Közepes | 2–4 óra | Tervezett |
| 9 | [Filmadatok egységes ellenőrzése](#9-filmadatok-egységes-ellenőrzése) | 🟠 P2 | Közepes | 2–3 óra | Tervezett |
| 10 | [Válogatás szűk kínálatból](#10-válogatás-szűk-kínálatból) | 🟡 P3 | Közepes | 4–6 óra | Tervezett |
| 11 | [Nagy fájlok és ismétlődő kód](#11-nagy-fájlok-és-ismétlődő-kód) | 🟡 P3 | Közepes | 6–10 óra | Tervezett |
| 12 | [Katalóguskezelő szkriptek](#12-katalóguskezelő-szkriptek) | 🟡 P3 | Alacsony | 3–5 óra | Tervezett |
| 13 | [Kód és konfiguráció rendezése](#13-kód-és-konfiguráció-rendezése) | 🟢 P4 | Alacsony | 1–2 óra | Tervezett |

**Összesen 39–65 fejlesztői óra** egy fejlesztővel, teszteléssel együtt. A becslésből a stabilitásra 11–18, a teljesítményre 14–24, a logikára és a kódszerkezetre 13–21, a végső takarításra 1–2 óra jut.

### Munkamenet

1. Egyszerre egy feladat legyen **Folyamatban**. A módosítás előtt rögzítsd az aktuális értékeket, és készíts a hibát vagy a többletmunkát kimutató próbát.
2. Végezd el a módosítást, majd azonos körülmények között ismételd meg a mérést. A kódtisztításnál az azonos működést és a megszűnt ismétlést ellenőrizd.
3. A [tesztnaplóba](#tesztnapló) minden feladathoz kerüljön dátum, változat, tesztkörnyezet, előtte–utána eredmény és esetleges eltérés. Csak a teljesült lépéseket pipáld ki.
4. A feladat akkor **Kész**, ha az elfogadási próbája és a kapcsolódó tesztek sikerültek. Minden prioritási szakasz végén fusson le a teljes ellenőrzés.

## Kiinduló állapot

A 2026. december 19-i átvizsgálás a helyi munkapéldányt és a még nem commitolt szobakódos változtatásokat is tartalmazta. A célzott próbákhoz elkülönített PostgreSQL-adatbázist vagy szimulált válaszokat használtunk. A fizikai telefonok, valamint az éles Render és Supabase közötti kapcsolat mérése még hátravan.

| Ellenőrzés | Helyi eredmény |
|---|---|
| Node.js 24.21.0, 25 TypeScript-tesztfájl, mentett katalógusokkal | 217/217 sikeres, 0 kihagyás |
| Python, Excel-feldolgozás | 6/6 sikeres |
| Frontend és backend típusellenőrzése, Vite production build memóriában | Sikeres |
| Induló JavaScript / CSS gzip tömörítéssel | 91,5 kB / 6,3 kB |
| Helyi kiadási katalógus | 4991 aktív film |

A [december 18-i soros API-mérésben](../ui-ux/README.md#az-4991-filmes-katalógus-helyi-api-mérése) tíz játékosnál a válogatás p95 értéke 95,3 ms, a köztes szavazaté 14,3 ms volt. A mérőprogram a kéréseket egymás után küldi. A többi böngésző automatikus állapotlekéréseit az 1. feladat külön próbája méri.

## P1 – Stabilitás

### 1. Szobafrissítések szavazáskor

A [szavazat mentése](../../server/src/rooms.ts#L439) után a [szerver az egész szobát értesíti](../../server/src/room-events.ts#L118). A [kliens](../../src/room-updates.ts#L117) teljes állapotot kér, holott a játékos első kilenc szavazatánál csak a saját következő filmje változik. A [forrásonkénti korlát](../../server/src/room-rate-limits.ts#L15) percenként 600 állapotlekérés.

| Játékos | Szavazat | Más játékosok által indított GET jelenleg | Cél |
|---:|---:|---:|---:|
| 2 | 20 | 20 | ≤ 2 |
| 5 | 50 | 200 | ≤ 20 |
| 10 | 100 | 900 | ≤ 90 |

A táblázat játékosonként egy böngészőlapot, folyamatos WebSocket-kapcsolatot és egymástól elkülönülő szavazatokat feltételez. A tízfős kliensszimulációban 900 extra GET indult. A valódi helyi szerverrel 10 kezdeti és 590 sikeres szavazás közbeni GET után a 66. szavazatnál négy GET már HTTP 429-et kapott. Mind a 66 szavazat mentése sikerült.

- [ ] A köztes szavazatokról csak a szavazó saját lapjait értesítsd a meglévő `room-member` csatornán. A játékos utolsó szavazatát és a közös változásokat kapja meg az egész szoba.
- [ ] Csatornánként kövesd az utolsó elküldött revíziót. Egy személyes értesítés ne nyomhasson el közös eseményt. Maradjon a `room:changed` esemény és a `{ revision }` tartalom.
- [ ] A [HTTP-kliens](../../src/room-api.ts#L90) adja tovább a `Retry-After` értékét. A várakozás alatt tárold a legfrissebb revíziót, majd egyetlen kéréssel frissíts. A jelenlegi korlátok maradjanak érvényben.
- [ ] Bővítsd a [tízfős próbát](../../server/test/rooms.test.ts#L1083) tíz `subscribeRoomUpdates` feliratkozással. Minden mentés után várd meg az általa kiváltott olvasásokat. A kezdeti betöltést és a jelenlétjelzést külön számold.

**Elfogadás** – Száz mentés, legfeljebb 90 extra GET, nulla 429 és tíz azonos végeredmény. Külön próbáld ki a párhuzamos mentést, a kétlapos szavazót, a kapcsolatvesztést és a csak HTTP-vel működő frissítést. Szimulált 429 után az új események és a lap előtérbe hozása is tartsa be a várakozást.

### 2. Dupla vendégbelépés

A [kliens](../../src/room-api.ts#L110) a linkes vendégnél nem ismeri a rövid kód és a hosszú szobaazonosító kapcsolatát. A link → főoldal → kód útvonalon a helyi próba két különböző tagságot hozott létre, és a második token felülírta az elsőt.

- [ ] A linkes és a kódos visszatérés használjon közös munkamenet-visszaállítást.
- [ ] A [`POST /api/rooms/join-by-code` végpont](../../server/src/rooms.controller.ts#L31) fogadjon opcionális `knownRoomCodes` listát a mentett szobaazonosítókkal, tokenek nélkül. A [kérés ellenőrzése](../../server/src/room-dto.ts#L29) korlátozza a lista hosszát és ellenőrizze az azonosítókat.
- [ ] Egyezéskor új tagság helyett `{ resumeCode }` érkezzen a már ismert azonosítóval. A kliens a meglévő tokennel kérje le a szobát. Egyezés hiányában maradjon a jelenlegi `{ room, token }` válasz és az ismételt kérésekhez használt azonosító.
- [ ] Csak igazoltan érvénytelen tagságnál töröld az elavult társítást, majd próbálj újra belépni. Átmeneti hálózati hibánál őrizd meg a hozzáférést. A négybetűs kód továbbra is csak a házigazda szobaadataiban szerepeljen.

**Elfogadás** – Link → kód és kód → link sorrendben ugyanaz a játékos, egyetlen foglalt hely és változatlan token maradjon, megtelt vagy elindult szobánál is. Kilépés és eltávolítás után a váróba újra lehessen csatlakozni. Ellenőrizd a megszakadt választ és a lejárt kódot is.

### 3. Adatbázis-kapcsolatok hibakezelése

Az [indulási ellenőrzés](../../server/src/main.ts#L37) kezeli a kikért PostgreSQL-kapcsolat saját `error` eseményét. A [szobatranzakció](../../server/src/rooms.ts#L835), a [metaadatkezelés](../../server/src/movie-metadata.ts#L246) és a [leírásgenerálás](../../server/src/movie-synopsis.ts#L207) eltérően kezeli a hibákat. Szimulált megszakításkor a kikért kapcsolat hibája kezeletlen maradt.

- [ ] Vezess be közös `withDatabaseClient()` és `withTransaction()` segédfüggvényt. A kapcsolat a használat teljes ideje alatt kapjon saját hibakezelőt, és pontosan egyszer szabaduljon fel.
- [ ] Hibás kapcsolat, sikertelen `ROLLBACK` vagy sikertelen zároldás esetén dobd el a kapcsolatot. Őrizd meg az eredeti hibát. Bizonytalan kimenetelű `COMMIT` után ne ismételd meg automatikusan az írást.
- [ ] Állítsd át a szobákat, a háttérfeldolgozókat és az importáló műveleteket. Tartsd meg a zárolási sorrendet, a leírásgenerálás külső HTTP-hívásai alatt továbbra se legyen nyitott tranzakció.

**Elfogadás** – Szimulálj megszakítást lekérdezés és külső válaszra várakozás közben, valamint sikertelen visszagörgetést. A folyamat maradjon életben, a következő kérés sikerüljön, ne maradjon foglalt kapcsolat vagy eseményfigyelő.

### 4. Azonnali újrapróbálkozások

A [metaadat-feldolgozó](../../server/src/movie-metadata.ts#L127) sikertelen előtöltés után bekapcsolva hagyhatja a `wakeRequested` jelzőt. Az újabb ébresztés törli a tíz másodperces időzítőt. Szimulált adatbázishibával hat próbálkozás indult a várakozási időn belül. Ez a ReelDB-kulccsal és előtöltéssel futó környezetet érinti. [Renderen az előtöltés ki van kapcsolva](../../server/src/main.ts#L81).

- [ ] Az első aszinkron művelet előtt állítsd vissza a jelzőt. Feldolgozási hibánál a tíz másodperces várakozás élvezzen elsőbbséget az ébresztésekkel szemben.
- [ ] Vond össze az érkező ébresztéseket. Leállításkor töröld az időzítőt és várd meg a folyamatban lévő munkát.

**Elfogadás** – Szimulált órával 9999 ms-ig egy próbálkozás történjen, 10 000 ms-nál indulhasson a következő. Helyreálláskor a sor ürüljön ki, leállítás után ne induljon újabb kérés.

## P2 – Teljesítmény és erőforrás-használat

### 5. SQL-műveletek szavazatonként

A [szavazás](../../server/src/rooms.ts#L439) minden új voksnál beolvassa a teljes kör névsorát és preferenciáit, majd elkészíti a [személyre szabott szobaállapotot](../../server/src/rooms.ts#L676). A korábbi tízfős mérésben egy köztes szavazat átlagosan 11 SQL-művelettel, 10,2 kB adatbázisból érkező adattal és 7,4 kB JSON-válasszal járt.

- [ ] A szobazár megszerzése után egy lekérdezéssel olvasd ki a tagságot, az aktuális kört, a szavazó jogosultságát és a filmekhez tartozó saját szavazatait. Hagyd el a többi játékos preferenciáinak beolvasását.
- [ ] Őrizd meg a hibakódokat, a filmek sorrendjét és az ismételt beküldés kezelését. Azonos szavazat ismétlésekor ne változzon a revízió.
- [ ] A [mérőprogramban](../../server/test/catalog-benchmark.ts) kövesd külön az SQL-műveleteket, az adatforgalmat, a zárolásra várást és a zár megtartásának idejét.

**Elfogadás** – Egy sikeres új szavazat legfeljebb 8 SQL-műveletet végezzen a `BEGIN` és `COMMIT` utasításokkal együtt. A válasz formája maradjon változatlan. Párhuzamos, ismételt, ütköző, rossz sorrendű és előző körhöz tartozó kérésekkel is ellenőrizd a mentést.

### 6. Szobák elkülönített karbantartása

A [jelenlét ellenőrzése](../../server/src/rooms.ts#L257) egy tranzakcióban akár 25 szobát zárol. Két helyi tesztszobánál az egyikben szimulált sorbaállítási hiba a másikban is visszavonta a távol lévő vendég eltávolítását.

- [ ] Válaszd ki a feldolgozandó szobákat, majd mindegyikhez használj külön rövid tranzakciót. A foglalt szobákat hagyd későbbre a `SKIP LOCKED` használatával.
- [ ] A zárolás után ellenőrizd újra az aktuális kört és az utolsó jelenlétjelzést. A [távozások feldolgozásával](../../server/src/rooms.ts#L556) együtt egyetlen befejezettségvizsgálat történjen az adott zárolt körre.
- [ ] Csak sikeres véglegesítés után bontsd a kapcsolatokat és küldj értesítést. A hibás szobát naplózd, a többit dolgozd fel.

**Elfogadás** – Egy hibás szoba mellett a másik módosításai megmaradnak. A [szobaéletciklus tesztjeiben](../../server/test/room-lifecycle.test.ts) legyen versenyhelyzet jelenlétjelzéssel, 25-nél több inaktív szoba, ötperces türelmi idő, befejezett szavazólap és 24 órás törlés.

### 7. Felesleges React-frissítések

A [szobaállapot átvétele](../../src/main.tsx#L589) azonos revíziónál is új objektumot állíthat be. A [váró névsora](../../src/main.tsx#L919) minden új tömbnél ellenőrzi az animációkat. Élő kapcsolat nélkül a [kliens](../../src/room-updates.ts#L11) normál esetben 2,5 másodpercenként kér állapotot.

- [ ] Azonos revízió, néző, tagság és metaadatok mellett tartsd meg a korábbi állapotot. A kapcsolatjelzőket és a függőben lévő szinkronizációt ettől függetlenül frissítsd.
- [ ] Ha a névsor tartalma és sorrendje azonos, használd újra a tömböt. Az animációkat csak valódi névsorváltozáskor vizsgáld.
- [ ] React Profilerrel hasonlíts össze tíz változatlan állapotlekérést a módosítás előtt és után.

**Elfogadás** – Stabil kapcsolatjelzők mellett a tíz azonos válasz ne rajzolja újra a névsort. A névváltozás, a belépés, a kilépés, az azonos revízió mellett frissülő poszter és az újracsatlakozás továbbra is látszódjon.

### 8. Háttérfolyamatok üresjárata

Engedélyezett előtöltésnél a [metaadatkezelő](../../server/src/movie-metadata.ts#L149) üresjáratban 30 másodpercenként újra átnézheti a katalógust. Folyamatos működéssel ez napi 2880 időzített vizsgálat lehet. Ez számított érték. A [leírásgenerátor](../../server/src/movie-synopsis.ts#L286) külön időzítőt használ.

- [ ] A teljes katalógus vizsgálatát válaszd le a feladatsor ürítéséről. Fusson induláskor és 15 percenként. A szavazáshoz szükséges feladatok azonnal ébresszék a feldolgozót.
- [ ] A leírásgenerátor üresjárati várakozását 30 másodpercről lépésenként duplázd, legfeljebb öt percig. Sikeres munka után állítsd vissza az alapértéket.
- [ ] Őrizd meg a szolgáltatói kvótákat, a lefoglalt feladatok lejáratát és az újrapróbálkozási határidőket.

**Elfogadás** – Szimulált 24 órában az induláson felül legfeljebb 96 időzített teljes vizsgálat fusson. Az aktív kör feladata a kvóta és a hibák utáni várakozás keretein belül azonnal előre kerüljön.

### 9. Filmadatok egységes ellenőrzése

A [frontend](../../src/movie-data.ts#L3) elutasítja a `film_1` azonosítót, a [szerver](../../server/src/room-input.ts#L62) és az [adatbázis](../../server/migrations/005_movie_catalog.sql#L2) elfogadja. Egy 65 betűs azonosítónál fordított az eredmény. A helyi 4991 filmes kiadásban minden azonosító megfelelt a kliens ellenőrzésének.

- [ ] A `shared` modulban legyen közös film-azonosító-ellenőrzés az adatbázis `^[a-z0-9_-]{1,64}$` szabályával. Használd a kliensben, az API-ban, a metaadatoknál és az importnál.
- [ ] A film-azonosítókkal kulcsolt objektumokban csak saját kulcsot olvass. Tetszőleges érvényes azonosító tárolásához használj `Map`-et vagy prototípus nélküli objektumot.
- [ ] A [kiadás előnézete](../../server/src/movie-expansion-apply.ts#L54) már alkalmazás előtt jelezze a [kiadási tesztekben](../../server/test/catalog-release.test.ts) vizsgált ismétlődő posztercímet, azonos normalizált cím–év párt és 320 karakternél hosszabb leírást.

**Elfogadás** – Az egyéni és közös kör, a mentett munkamenet és az import azonosan kezelje az üres, 1, 64 és 65 karakteres azonosítókat, az aláhúzást és a különleges objektumkulcsokat. Az összes meglévő filmkártya maradjon használható.

## P3 – Válogatás és kódszerkezet

### 10. Válogatás szűk kínálatból

A [`selectMovies`](../../src/catalog.ts#L133) előbb elfogyaszthatja az ismert filmek keretét olyan műfajra, amelyhez kevésbé ismert alternatíva is lenne. A tesztkínálat sorrendben 10 ismert horrorból, 10 ismert akciófilmből és 10 kevésbé ismert akciófilmből állt. Az egyik játékos ismert horrort, a másik kevésbé ismert akciófilmet kért.

A 0–99 közötti kezdőértékekkel 100-ból 94 alkalommal sérült az elérhető 5/5-ös ismertségi arány. Ugyanezzel a két preferenciával az 4991 filmes kínálatban 100-ból 100 alkalommal teljesült az arány.

- [ ] Tartsd meg a jelenlegi gyors kiválasztást. Ha ez csak az arányok feladásával töltené ki a listát, előbb keress pontos kiosztást.
- [ ] Használj determinisztikus maximálisfolyam-algoritmust a műfaji helyek → egyedi filmek → ismertségi keretek sorrendben. Minden film legfeljebb egy helyet töltsön be. A bejárás kövesse a már kisorsolt sorrendet.
- [ ] Őrizd meg az előző öt lista és az azonos sorozatok kerülését. Csak tényleges hiánynál jelezz kibővített válogatást.

**Elfogadás** – A [válogatási tesztben](../../server/test/movie-selection.test.ts) a 30 filmes példán 100/100 esetben öt horror, öt akciófilm és 5/5-ös ismertségi arány kell, `expanded: false` mellett. Ellenőrizd az átfedő műfajokat, a tényleges hiányt és az előszűrt, illetve teljes kínálat azonos eredményét is.

### 11. Nagy fájlok és ismétlődő kód

Az átvizsgáláskor a [`main.tsx`](../../src/main.tsx) 1573, a [`rooms.ts`](../../server/src/rooms.ts) 854 soros volt. Az [egyéni](../../src/main.tsx#L410) és a [társas](../../src/main.tsx#L1087) szavazás külön állítja össze ugyanazt a filmkártyát, folyamatjelzőt és szavazófelületet.

- [ ] Először emeld ki a közös `VotingCard` komponenst. Paraméterként kapja meg az eltérő feliratokat, a mentési állapotot és a szavazás eseménykezelőjét.
- [ ] Kis lépésekben válaszd szét a képernyőket, a szobaműveleteket és a poszterkezelést. A `main.tsx` az alkalmazás indítását és a képernyők közötti váltást tartsa meg.
- [ ] A szerveren a `Rooms` publikus felületét megtartva emeld ki az állapotlekérést, a szavazást, a karbantartást és a válogatást. Használd a 3. feladat közös tranzakciókezelését.

Javasolt elrendezés a kiemelt részekhez

```text
src/
├── main.tsx
├── components/
│   ├── Home.tsx
│   ├── CodeJoin.tsx
│   ├── VotingCard.tsx
│   ├── MovieCard.tsx
│   ├── Results.tsx
│   └── RoomInvite.tsx
├── flows/
│   ├── SoloFlow.tsx
│   └── RoomFlow.tsx
└── hooks/
    ├── useRoomActions.ts
    ├── useVotingPosters.ts
    └── useAssemblyMessage.ts

server/src/
├── rooms.ts
├── room-snapshot.ts
├── room-voting.ts
├── room-maintenance.ts
├── catalog-selection.ts
└── database-transaction.ts
```

**Elfogadás** – Minden kiemelés után fussanak a kapcsolódó tesztek. Az egyéni és a társas szavazás, a fókusz, az animációk, a poszterek újrafelhasználása és a szerver válaszformátuma maradjon változatlan.

### 12. Katalóguskezelő szkriptek

A [hiányzó metaadatok pótlása](../../server/src/movie-metadata-fill.ts#L162) táblazárak mellett akár 42 külön írást végez. A [poszterellenőrző parancs](../../server/scripts/expand-movie-catalog.ts#L39) az adatbázis aktív filmjeit vizsgálja, miközben a kiadás alkalmazásához az összes új poszter igazolása is kell. A decemberi kiadásban 3000 új posztercím szerepelt.

- [ ] Készítsd elő a ténylegesen változó sorokat és a mentést. Egyetlen `jsonb_to_recordset` alapú SQL-utasítással pótold az üres mezőket. Ellenőrizd az IMDb-azonosságot és a módosított sorok számát. Tartsd meg a zárolási sorrendet és a visszagörgetést.
- [ ] Az `npm.cmd run movies:catalog:expand -- posters --release` új kapcsolója a helyi `release.json` listáján futtassa a [folytatható posztervizsgálatot](../../server/src/movie-expansion-files.ts#L49).
- [ ] Hiányzó gyorsítótár mellett az előnézet mutassa függőben a vizsgálatokat. Alkalmazáskor továbbra is minden képhez sikeres ellenőrzés és az előnézettel egyező tartalom kelljen.

**Elfogadás** – 42 módosítás egyetlen kötegelt írással történjen. Sikertelen mentésnél semmi ne változzon. Üres gyorsítótárral, megszakítás után és hibás képpel is próbáld ki a kiadás előkészítését. Az ismételt futtatás hagyja ki a már igazolt képeket.

## P4 – Kódtisztítás

### 13. Kód és konfiguráció rendezése

- [ ] A [`MovieRating`](../../src/main.tsx#L1526) mindkét hívója igaz `showMissing` értéket ad át. Távolítsd el a paramétert és a használaton kívüli ágat, a hiányzó érték felirata maradjon meg.
- [ ] A [`beginVoting`](../../src/session.ts#L87) szinkron műveleteket végez. Hagyd el az `async` jelölést és a felesleges `await` hívást. A [munkamenettesztben](../../server/test/frontend-session.test.ts) a hibát szinkron kivételként ellenőrizd.
- [ ] Ellenőrizd a belső segédfüggvények importjait, majd szüntesd meg a csak helyben használt exportokat, például a [`verifyMetadata`](../../server/src/movie-expansion-enrich.ts#L70) és a [`reserveMetadataLookup`](../../server/src/movie-metadata-fill.ts#L79) esetében.
- [ ] A [TMDB-logóra](../../public/tmdb-logo.svg) nincs kódhivatkozás. Törlés előtt ellenőrizd, szükség lesz-e rá a forrásmegjelöléshez.
- [ ] Egyeztesd a [Render-beállításokat](../../render.yaml) és a [telepítési útmutatót](../../deploy/README.md). Jelöld, hogy a jelenlegi felület nem olvassa a `VITE_PRIVACY_*` mezőket.
- [ ] A [projektleírásban](../../README.md) pontosítsd a korábbi 2000 filmes célértéket. Az [általános cél](../../shared/movie-catalog-policy.ts#L10) 5000, a [decemberi kiadás](../katalogus-5000/README.md) 4991 film.
- [ ] A [`package.json`](../../package.json) kapjon `test:all` parancsot, amely az összes `*.test.ts` fájlt felderíti, sorosan futtatja, majd elindítja a Python-teszteket. A mostani npm-csoportokból öt TypeScript-tesztfájl kimarad. A hiányzó mentések miatt kihagyott próbák száma legyen látható.

**Elfogadás** – A típusellenőrzés, a teljes tesztcsomag és a build sikeres. Maradjon működőképes a mentett kör visszaállítása, a hiányzó IMDb-adat jelzése és a katalógusimport.

**Megtartandó részek** – A beépített kis katalógust az [importáló](../../server/src/movie-catalog-import.ts#L319) használja, és nem kerül bele a böngésző JavaScript-csomagjába. A Socket.IO [második jogosultság-ellenőrzése](../../server/src/room-events.ts#L101) a csatlakozás közben megszűnő tagságot kezeli. A statikus vizsgálat nem azonosított biztosan törölhető CSS-osztályt.

## Tesztelési útmutató

### Automatikus ellenőrzés

A projekt gyökerében, Node.js 24-gyel és Pythonnal futtasd az alábbi PowerShell-parancsokat. A szobaműveletek gyors ellenőrzéséhez az `npm.cmd run test:rooms` és az `npm.cmd run test:security` együtt fedi le a szervert, a kliensfrissítéseket és a kéréskorlátokat.

A teljes, mentett katalógusos futáshoz az `outputs/catalog-5000/` mappában szükség van a `source.json`, `release.json` és `review.json` fájlokra. Ezek helyi, Gitből kizárt állományok. Az alábbi parancsokkal már a 13. feladat előtt is lefuttatható a teljes csomag.

```powershell
$env:FILMEST_ROUND_BASELINE = 'outputs/catalog-5000/source.json'
$env:FILMEST_ROUND_RELEASE = 'outputs/catalog-5000/release.json'
$tests = Get-ChildItem -File server/test -Filter '*.test.ts' | ForEach-Object { $_.FullName }
node_modules/.bin/tsx.cmd --tsconfig server/tsconfig.json --test --test-concurrency=1 $tests
python -X utf8 -B server/test/expansion-workbooks.test.py
npm.cmd run build
```

### Teljesítménymérés

A [helyi mérőprogram](../../server/test/catalog-benchmark.ts) az 4991 filmes adatbázist a `backup-1797371140942.json`, `release.json` és `review.json` fájlokból építi fel. Futtatás előtt az előző `outputs/catalog-5000/benchmark-ui-ux.json` eredményt őrizd meg külön néven, mert a program felülírja.

```powershell
node_modules/.bin/tsx.cmd --tsconfig server/tsconfig.json server/test/catalog-benchmark.ts --ui-ux
```

- [ ] Ugyanazon a gépen, azonos katalógussal és hálózati beállításokkal mérj. Az 1, 2, 5 és 10 fős esetekben öt bemelegítő kör után legalább 50 kör következzen. Ötven mintánál a növekvő sorrendbe rendezett idők 48. értéke adja a p95-öt.
- [ ] A soros API-mérést egészítsd ki az [1. feladat](#1-szobafrissítések-szavazáskor) tíz feliratkozójával. Külön rögzítsd a GET és PUT kéréseket, az SQL-műveleteket, a 429-es válaszokat, az elveszett és a kétszer mentett szavazatokat.
- [ ] Ellenőrizd a [894 műfaj- és ismertségkombinációt](../../server/test/catalog-release.test.ts), az ötkörös előzményeket és az [eredményszámítást](../../server/test/results-matrix.test.ts).
- [ ] Chrome-ban és Edge-ben ellenőrizd az egyéni és társas kört, a dupla érintést, az oldalfrissítést, a lassú hálózatot és az újracsatlakozást. Használj asztali és mobilnézetet, normál és csökkentett mozgást.
- [ ] A fizikai Android/Chrome és iPhone/Safari próbát Wi-Fi-n és mobilinterneten külön naplózd. Az éles mérés eredményei is külön sorba kerüljenek.

### Elfogadási célok

| Mérőszám | Kiinduló érték | Cél |
|---|---:|---:|
| Tíz kliens, száz elkülönülő szavazat, mások által indított GET | 900 szimulálva | ≤ 90 |
| HTTP 429 a gyorsított helyi tízfős próbában | 4 a 66. szavazatnál | 0 a teljes körben |
| Elveszett vagy kétszer mentett szavazat | 0 a korábbi párhuzamos próbában | 0 |
| Többlethely linkes és kódos visszatéréskor | 1 | 0 |
| SQL-művelet új szavazatonként | 11 | ≤ 8 |
| Teljes katalógusvizsgálat naponta, üresjáratban | 2880 lehetséges | ≤ 96 az induláson felül |
| Helyes arány a 30 filmes ellenpéldán | 6/100 | 100/100 |
| Következő film megjelenése áttűnéssel, helyi p95 | 187,6 ms | < 300 ms |
| Első film megjelenése, helyi p95 | 333,2 ms | < 2 s |

A felületi kiinduló értékek a [korábbi UI/UX mérésekből](../ui-ux/README.md#8-doherty-threshold--teljesítmény-és-végső-ellenőrzés) származnak. Az ott rögzített további időcélok is maradjanak érvényben. A kattintás első visszajelzését, a szerver válaszát és az animáció végét külön mérd.

## Tesztnapló

Az alábbi bejegyzések a felmérést rögzítik. Minden javítás és ismételt próba kapjon új, dátumozott sort a feladat sorszámával. Az elmaradt ellenőrzéseket a nyitott teendők között tüntesd fel.

| Dátum | Feladat | Változat és környezet | Próba és eredmény | Nyitott teendő |
|---|---|---|---|---|
| 2026. 12. 19. | Felmérés | Helyi munkapéldány, Node.js 24.21.0, Python, elkülönített PostgreSQL | 217/217 alkalmazásteszt, 6/6 Python-teszt, sikeres típusellenőrzés és memóriabeli Vite build | A célzott hibapróbák beépítése |
| 2026. 12. 19. | 1. | Helyi API, Socket.IO, 4991 film, 10 kliens | A 66. szavazatnál négy GET korlátozva | Teljes tízfős kör, 429 utáni várakozás |
| 2026. 12. 19. | 2. | Helyi API, közös kliensoldali tároló | A linkkel, majd kóddal visszatérő vendég két helyet foglalt. | Mindkét belépési sorrend, egyetlen tagság |
| 2026. 12. 19. | 3. | Szimulált PostgreSQL-kapcsolati hiba | A kikért kliens hibáját nem fogta meg a kapcsolatkészlet hibakezelője. | Megszakítás és helyreállás |
| 2026. 12. 19. | 4. | Szimulált előtöltési hiba | Hat azonnali előtöltési kísérlet | Időzítés és leállítás |
| 2026. 12. 18. | 5. | Korábbi soros API-mérés, 10 fő | 4950 köztes és 50 kört lezáró szavazat, egyenként 11 SQL-művelet | SQL-szám és zárolási idő visszamérése |
| 2026. 12. 19. | 6. | Két helyi tesztszoba, szimulált hiba az egyikben | Mindkét szoba módosításai visszagördültek. Ismétléskor mindkét szoba frissült. | Szobánkénti hibakezelés ellenőrzése |
| 2026. 12. 19. | 7. | Kódvizsgálat | A kliens azonos revíziónál is új névsort adhat át. | Tíz változatlan válasz mérése React Profilerrel |
| 2026. 12. 19. | 8. | Időzítők vizsgálata | Előtöltéssel 30 másodperces üresjárati időköz | 24 órás szimuláció |
| 2026. 12. 19. | 9. | Helyi azonosítópróba | A `film_1` és a 65 betűs azonosító ellenőrzése eltért. | Határértékek minden rétegben |
| 2026. 12. 19. | 10. | 100–100 helyi válogatás | Helyes arány 30 filmnél 6/100, 4991 filmnél 100/100 | Pontos kiosztás próbája |
| 2026. 12. 19. | 11. | Kódvizsgálat | Két helyen áll össze a szavazófelület. | Közös komponens ellenőrzése mindkét játékmódban |
| 2026. 12. 19. | 12. | Szkriptvizsgálat és a helyi katalógusmentések összevetése | 3000 új posztercím hiányzott a kiinduló kínálatból. | Kötegelt írás és kiadás előtti képaudit |
| 2026. 12. 19. | 13. | Importok, build és npm-parancsok ellenőrzése | A 25 TypeScript-tesztfájlból 20 szerepel a tesztcsoportokban. | Teljes tesztparancs és kódtisztítás ellenőrzése |
