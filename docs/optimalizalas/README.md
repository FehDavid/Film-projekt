# Filmest – Teljesítményoptimalizálási és kódtisztítási terv

[Projektleírás](../../README.md) · [UI/UX terv és időcélok](../ui-ux/README.md) · [Katalógusmérések](../katalogus-5000/teszteles.md) · [Tesztelési útmutató](#tesztelési-útmutató) · [Tesztnapló](#tesztnapló)

**Elkészült az eredeti 13 feladat és az [utóellenőrzés](#utóellenőrzés) mind a 6 javítása.** A [teljes tesztcsomag](#automatikus-ellenőrzés) az `npm.cmd run test:all` paranccsal futtatható. A méréseket és a helyi próbák korlátait a [tesztnapló](#tesztnapló) rögzíti.

A sorrendben az 1–10 fős játék megbízhatósága az első, ezt követi a válaszidő, a szerverterhelés és a karbantarthatóság. Marad a jelenlegi arculat, a tízfilmes kör, a pontozás, a tízfős szobahatár és a meglévő technológiai alap.

## Utóellenőrzés

**2026. december 21. · 6/6 javítva.** A december 20-i vizsgálat során a korábbi 298 TypeScript- és 6 Python-teszt sikeres volt. A külön próbákban talált hibák javítása után a mentett katalógusokkal 304 TypeScript- és 6 Python-teszt futott le hiba és kihagyás nélkül. Az éles Render- és Supabase-környezetet nem vizsgáltuk.

### 🔴 P1 – Belépés és mentett szavazás

- [x] **1. Egy vendég marad elveszett válasz után.** A [kliens](../../src/room-api.ts#L154) függőben lévő belépésnél ellenőrzi, hogy a link és a rövid kód ugyanazt a szobát jelöli-e. A [szerver](../../server/src/rooms.controller.ts#L31) a `lookupOnly` kérésre tagság létrehozása nélkül válaszol. Egyezésnél a kliens az eredeti kérésazonosítóval folytatja a belépést.
  - A [PostgreSQL-próbákban](../../server/test/rooms.test.ts#L1260) a kód → link és a link → kód sorrendben is két vendég jött létre a javítás előtt. Most mindkétszer megmarad az eredeti név és résztvevő-azonosító. Másik szobába közben is be lehet lépni, kilépés után új tagság jön létre. [Kéréskorlát vagy hibás válasz](../../server/test/room-api.test.ts#L303) után is megmarad az eredeti kérésazonosító.
- [x] **2. A meghívóból visszalépve folytatható az egyéni kör.** A [Kezdőlap gomb](../../src/main.tsx#L40) és a [hibaképernyő](../../src/app-error-boundary.tsx#L11) a szobanézet elhagyásakor megőrzi a lap egyéni munkamenetét. Az egyéni körből közvetlenül a kezdőlapra lépve továbbra is törlődik a mentés.
  - Chrome-ban és Edge-ben lejárt és hibás meghívó után is a harmadik film jelent meg. Frissítés után is egyezett a tízes lista és mindkét korábbi szavazat.

### 🟠 P2 – Válogatás és poszterek

- [x] **3. A válogatás elkerüli a szükségtelen ismétlést.** Ha a [gyors válogatás](../../src/catalog.ts#L220) korábbi filmet vesz vissza, a program a kívánt arányok teljesülése esetén is keres pontos kiosztást friss címekből. Hiány esetén a régebbi ajánlásokat engedi vissza először.
  - A [35 filmes próbában](../../server/test/movie-selection.test.ts#L57) 10 ismert és 5 kevésbé ismert horror, valamint 10 ismert és 10 kevésbé ismert akciófilm szerepel. Az öt kevésbé ismert horror az előzményekben van. Ismert horror és kevésbé ismert akciófilm kérésénél a 0–99 kezdőértékekkel 98 helyett 0 lista ismételt. Mind a 100 lista tíz különböző filmet adott 5/5 műfaji és 5/5 ismertségi aránnyal. Az 4991 filmes kiadáson is 0/100 lista ismételt.
- [x] **4. A kiadáshoz teljesen dekódolható poszter kell.** A [képellenőrzés](../../server/src/movie-expansion-files.ts#L37) a teljes képet letölti és dekódolja. A [kiadás alkalmazása](../../server/scripts/expand-movie-catalog.ts#L85) csak az új `posters-v2.json` eredményeit fogadja el. A [folytatható vizsgálat leírása](../katalogus-5000/README.md#kiadás-előtti-poszterellenőrzés) tartalmazza a méretkorlátokat.
  - A [képtesztek](../../server/test/movie-expansion-apply.test.ts#L38) elfogadják a teljes JPEG-, PNG- és WebP-képet, elutasítják a 3, 8 és 12 bájtos mintákat és a félbevágott fájlokat. A [kiadási próba](../../server/test/movie-expansion-apply.test.ts#L118) csonka kép esetén az adatbázis-kapcsolat előtt megáll. Mind a 4991 kiadási poszter átment az új vizsgálaton.

### 🟡 P3 – Tesztek és dokumentáció

- [x] **5. A tesztek típusellenőrzése is lefut.** A [Wikidata-próbában](../../server/test/movie-catalog-wikidata.test.ts#L200) és a [katalógusfelderítési próbában](../../server/test/movie-expansion-discovery.test.ts#L100) az `ids` típusa explicit `string[]`. A [külön konfiguráció](../../server/tsconfig.test.json) a teszteket és a segédfájlokat is ellenőrzi. Mindkét `TS2345` hiba megszűnt.
- [x] **6. Az évhatár leírása tartalmazza a kivételeket.** A [projektleírás](../../README.md#a-magyar-filmes-katalógus-betöltése) ismerteti a [Letterboxd-kivételeket](../katalogus-5000/README.md#41-letterboxd-top-500). A decemberi kiadás 42 aktív, 1990 előtti filmjénél az IMDb-azonosító és az év is egyezik a listával. A legrégebbi film 1939-es. A [kiválasztási szabály](../../shared/movie-catalog-policy.ts#L80) változatlan.

**Commit előtti ellenőrzés.** A december 20-án még nem követett 21 fájl a `6f2389d` commitba került. A javításokhoz az új `server/tsconfig.test.json` fájl is szükséges.

## Haladás

| # | Feladat | Prioritás | Várható hatás | Becsült idő | Állapot |
|---:|---|---|---|---:|---|
| 1 | [Szobafrissítések szavazáskor](#1-szobafrissítések-szavazáskor) | 🔴 P1 | Nagyon magas | 4–6 óra | Kész |
| 2 | [Dupla vendégbelépés](#2-dupla-vendégbelépés) | 🔴 P1 | Nagyon magas | 3–5 óra | Kész |
| 3 | [Adatbázis-kapcsolatok hibakezelése](#3-adatbázis-kapcsolatok-hibakezelése) | 🔴 P1 | Magas | 3–5 óra | Kész |
| 4 | [Azonnali újrapróbálkozások](#4-azonnali-újrapróbálkozások) | 🔴 P1 | Magas | 1–2 óra | Kész |
| 5 | [SQL-műveletek szavazatonként](#5-sql-műveletek-szavazatonként) | 🟠 P2 | Magas | 5–8 óra | Kész |
| 6 | [Szobák elkülönített karbantartása](#6-szobák-elkülönített-karbantartása) | 🟠 P2 | Magas | 3–5 óra | Kész |
| 7 | [Felesleges React-frissítések](#7-felesleges-react-frissítések) | 🟠 P2 | Közepes | 2–4 óra | Kész |
| 8 | [Háttérfolyamatok üresjárata](#8-háttérfolyamatok-üresjárata) | 🟠 P2 | Közepes | 2–4 óra | Kész |
| 9 | [Filmadatok egységes ellenőrzése](#9-filmadatok-egységes-ellenőrzése) | 🟠 P2 | Közepes | 2–3 óra | Kész |
| 10 | [Válogatás szűk kínálatból](#10-válogatás-szűk-kínálatból) | 🟡 P3 | Közepes | 4–6 óra | Kész |
| 11 | [Nagy fájlok és ismétlődő kód](#11-nagy-fájlok-és-ismétlődő-kód) | 🟡 P3 | Közepes | 6–10 óra | Kész |
| 12 | [Katalóguskezelő szkriptek](#12-katalóguskezelő-szkriptek) | 🟡 P3 | Alacsony | 3–5 óra | Kész |
| 13 | [Kód és konfiguráció rendezése](#13-kód-és-konfiguráció-rendezése) | 🟢 P4 | Alacsony | 1–2 óra | Kész |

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

Az első kilenc [szavazat mentésekor](../../server/src/rooms.ts#L342) csak a szavazó következő filmje változik. A [szerver](../../server/src/room-events.ts#L122) ilyenkor a szavazó összes megnyitott lapját értesíti. Amikor a játékos befejezi a szavazást, mindenki megkapja az új revíziót. A [forrásonkénti korlát](../../server/src/room-rate-limits.ts#L15) továbbra is percenként 600 állapotlekérés.

| Játékos | Mentett szavazat | Extra GET előtte (modell) | Cél | Extra GET utána (mért) | SQL-művelet szavazás közben |
|---:|---:|---:|---:|---:|---:|
| 2 | 20 | 20 | ≤ 2 | 2 | 224 |
| 5 | 50 | 200 | ≤ 20 | 20 | 590 |
| 10 | 100 | 900 | ≤ 90 | 90 | 1280 |

A modell játékosonként egy lapot, folyamatos WebSocket-kapcsolatot és egymástól elkülönülő szavazatokat feltételez. A javítás előtt a tízfős kliensszimulációban 900 extra GET indult. A helyi szerveren 10 kezdeti és 590 sikeres szavazás közbeni GET után a 66. szavazatnál négy GET már HTTP 429-et kapott. Mind a 66 mentés sikerült, a próba ekkor leállt.

A javítás utáni [mérés](../../server/test/live-round.ts) az 4991 filmes helyi katalógussal futott. A táblázat SQL-oszlopa a szavazatok mentését és az általuk kiváltott olvasásokat együtt méri. Az induló GET-ek és a jelenlétjelzések külön számítanak, játékosonként egy-egy kérés. Mindhárom körben nulla volt a 429-es válaszok, az elveszett és a kétszer mentett szavazatok száma. Minden résztvevő ugyanazt a háromfilmes végeredményt kapta a saját körében.

- [x] A köztes szavazatok a `room-member` csatornára kerülnek. Az utolsó szavazat és a közös változások az egész szobához eljutnak.
- [x] A szerver csatornánként követi az utolsó elküldött revíziót. Az esemény továbbra is `room:changed`, a tartalma `{ revision }`.
- [x] A [HTTP-kliens](../../src/room-api.ts#L64) továbbadja a `Retry-After` alapján számított határidőt. A [feliratkozás](../../src/room-updates.ts#L132) a legfrissebb revíziót őrzi meg, és a várakozás végén egyszer frissít.
- [x] A [tízfős próba](../../server/test/rooms.test.ts#L1390) tíz `subscribeRoomUpdates` feliratkozást használ. Minden mentés után megvárja a hozzá tartozó értesítéseket és olvasásokat.

**Elfogadási próbák** – A párhuzamos mentés, a kétlapos szavazás, a kapcsolatvesztés és a csak HTTP-vel történő frissítés tesztje is sikerült. A [szimulált 60 másodperces korlátozás](../../server/test/room-updates.test.ts#L74) alatt tíz új esemény, az újracsatlakozás, a kézi frissítés és a lap előtérbe hozása sem indított GET-et. A várakozás után egy GET töltötte be az aktuális állapotot.

### 2. Dupla vendégbelépés

A linkkel belépő vendég böngészője korábban csak a hosszú szobaazonosítót ismerte. A főoldalra visszatérve a négybetűs kóddal új tagságot kapott, ami felülírta az eredeti tokent. A javítás után ugyanabban a böngészőprofilban mindkét útvonal az eredeti játékost tölti be. Visszatéréskor a korábbi becenév marad érvényben.

- [x] A meghívólink megnyitása és mindkét belépési mód [közös munkamenet-visszaállítást](../../src/room-api.ts#L113) használ. Ismert kódnál a kliens közvetlenül lekéri a szobát a mentett tokennel.
- [x] A [`POST /api/rooms/join-by-code` végpont](../../server/src/rooms.controller.ts#L31) opcionális `knownRoomCodes` listát fogad. A [kérés ellenőrzése](../../server/src/room-dto.ts#L30) legfeljebb 64 szabályos szobaazonosítót enged meg. A lista nem tartalmaz tokeneket.
- [x] Egyezéskor a szerver `{ resumeCode }` választ ad. A kliens csak a beküldött azonosítók egyikét fogadja el, és hitelesített GET-tel ellenőrzi a tagságot. Új belépésnél marad a `{ room, token }` válasz és az ismételt kérésekhez használt azonosító.
- [x] A kliens `AUTH_REQUIRED` vagy `ROOM_NOT_FOUND` esetén törli az érintett régi hozzáférést és társításait. Visszavont tagságnál egyszer próbálkozik újra. Átmeneti hibánál megőrzi a hozzáférést. A négybetűs kód továbbra is csak a házigazda szobaadataiban szerepel.

A [helyi tároló](../../src/room-storage.ts) a legutóbb használt szobákat részesíti előnyben. A 64-es határon kívüli tokenek megmaradnak. Ha egy régebbi szoba rövid kódját még nem ismeri a böngésző, a meghívólinkkel lehet biztosan visszatérni. A frissítéshez nincs adatbázis-migráció. Külön kiadás esetén először a szervert kell frissíteni.

**Elfogadási próbák** – A [helyi integrációs tesztekben](../../server/test/rooms.test.ts#L1234) mindkét belépési sorrendben egyetlen hely, azonos játékos és változatlan token maradt. A visszatérés megtelt és elindult szobában is sikerült. Kilépés és eltávolítás után újra lehetett csatlakozni. Az elveszett szerverválasz utáni ismétlés egyetlen tagságot eredményezett, a lejárt kódot a szerver elutasította.

### 3. Adatbázis-kapcsolatok hibakezelése

A korábbi megoldásban a szobák, a háttérfolyamatok és az importálók külön kezelték a kikért PostgreSQL-kapcsolatokat. A metaadatkezelő próbájában a kikért kliensnek nem volt saját `error` eseményfigyelője, és sikertelen visszagörgetés után is visszakerült a készletbe.

- [x] A [közös kapcsolatkezelő](../../server/src/database-transaction.ts) a kikérés után saját hibakezelőt állít be. A `withDatabaseClient()` pontosan egyszer szabadítja fel a kapcsolatot, majd eltávolítja a saját figyelőjét. A `withTransaction()` végzi a tranzakció indítását, véglegesítését és visszagörgetését.
- [x] A sérült kapcsolatot a szerver eldobja, ahogy sikertelen tranzakcióvezérlés vagy zároldás esetén is. A takarítás hibája nem írja felül az eredeti hibát. Bizonytalan `COMMIT` után nincs automatikus írásismétlés. A [szobaváltozás értesítése](../../server/src/rooms.ts#L557) csak sikeres véglegesítés után indul.
- [x] Mind a kilenc korábbi kapcsolatkérési hely a közös kezelést használja. A zárolási sorrend megmaradt. A [leírásgeneráló](../../server/src/movie-synopsis.ts#L208) a külső kérés alatt csak a munkamenethez kötött zárat tartja. Kapcsolatvesztéskor megszakítja a HTTP-kérést vagy a kvótára várakozást.

**Elfogadási próbák** – A [15 célzott teszt](../../server/test/database-transaction.test.ts) mellett elkülönített PostgreSQL-ben két valódi kapcsolatot szakítottunk meg. A [lekérdezés közbeni bontás](../../server/test/room-lifecycle.test.ts#L72) után az egykapcsolatos készletben nulla foglalt kapcsolat maradt, majd sikerült új szobát létrehozni. A [szimulált HTTP-válaszra váró feldolgozó](../../server/test/movie-synopsis.test.ts#L369) megszakította a kérést. A film próbálkozásszáma nulla maradt, a következő feldolgozás sikerült.

### 4. Azonnali újrapróbálkozások

A [metaadat-feldolgozó](../../server/src/movie-metadata.ts#L134) korábban sikertelen előtöltés után azonnal újraindult. Előtöltés nélkül is előfordult korai újrapróbálkozás, ha az adatbázis-kapcsolat kikérése közben ébresztés érkezett. A javítás mindkét esetben tíz másodperc várakozást biztosít. [Renderen az előtöltés továbbra is ki van kapcsolva](../../server/src/main.ts#L72).

- [x] A feldolgozó az első aszinkron művelet előtt törli a `wakeRequested` jelzőt. Hiba után egyetlen időzítő indítja a következő próbálkozást. Az ébresztések nem változtatják meg a határidőt.
- [x] A futás közbeni ébresztések összevonódnak. A normál, 30 másodperces üresjáratot az új munka megszakíthatja. Leállításkor a feldolgozó törli az időzítőt és a függőben lévő ébresztést, megszakítja a HTTP-kérést és megvárja a futó művelet végét.

**Elfogadási próbák** – A szimulált előtöltési hibánál a javítás előtt hat azonnali kísérlet után leállítottuk a mérést. A javítás után 9999 ms-ig egyetlen próbálkozás történt. A második 10 000 ms-nál, a harmadik 20 000 ms-nál indult. A [célzott tesztekben](../../server/test/movie-metadata.test.ts#L180) várakozásonként száz ébresztés sem módosította ezt az ütemet. Helyreálláskor a sor kiürült. Leállítás után nem indult új kérés.

## P2 – Teljesítmény és erőforrás-használat

### 5. SQL-műveletek szavazatonként

A [szavazás](../../server/src/rooms.ts#L342) mentésenként **11 helyett 8 SQL-műveletet** végez a `BEGIN` és `COMMIT` utasításokkal együtt. Ez 27,3%-os csökkenés. A [személyre szabott szobaállapot](../../server/src/room-snapshot.ts#L13) és az értesítések szabályai változatlanok.

- [x] A szobazár megszerzése után [egyetlen lekérdezés](../../server/src/room-voting.ts#L15) ellenőrzi a tagságot, az aktuális kört és a részvételt, majd filmsorrendben visszaadja a szavazó saját voksait. A többiek preferenciáit kihagyja.
- [x] A hibakódok, az ellenőrzések sorrendje és a filmek sorrendje megmaradt. Az azonos voks ismétlésekor nincs új revízió vagy értesítés.
- [x] A [mérőprogram](../../server/test/catalog-benchmark.ts) külön összesíti a köztes és a kört lezáró szavazatok SQL-műveleteit, adatforgalmát és [zárolási idejét](../../server/test/database-meter.ts).

**Helyi mérés** – Azonos gépen és 4991 filmes katalógussal, létszámonként 5 bemelegítő és 50 mért körben futott a két változat. Az egyfős játék kontrollként szerepelt. A társas körökben mind a 8500 új szavazat teljesítette a 8 műveletes felső határt. A táblázatban minden érték a javítás előtti és utáni mérést mutatja.

| Fő | Szavazat | Minta | Zárra várás p95 (ms) | Zárt szakasz p95 (ms) | HTTP p95 (ms) |
|---:|---|---:|---:|---:|---:|
| 2 | Köztes | 950 | 0,366 → 0,402 | 4,402 → 4,510 | 6,052 → 6,358 |
| 2 | Körzáró | 50 | 0,360 → 0,345 | 4,245 → 4,278 | 6,041 → 6,327 |
| 5 | Köztes | 2450 | 0,394 → 0,403 | 4,591 → 4,405 | 6,182 → 6,181 |
| 5 | Körzáró | 50 | 0,394 → 0,382 | 4,404 → 4,798 | 5,926 → 6,815 |
| 10 | Köztes | 4950 | 0,391 → 0,383 | 4,956 → 4,489 | 6,575 → 6,126 |
| 10 | Körzáró | 50 | 0,344 → 0,404 | 5,117 → 4,535 | 6,515 → 6,132 |

A soros mérésben a `lockWaitMs` a `SELECT … FOR UPDATE` elküldésétől a válaszáig, a `lockHeldMs` onnan a `COMMIT` vagy `ROLLBACK` válaszáig tart. Mindkettő alkalmazásoldali becslés, a lekérdezés és az adatátvitel idejével együtt. Tíz főnél csökkent a HTTP p95, két főnél és az ötfős kör utolsó szavazatánál nőtt.

Tíz főnél egy köztes szavazatra átlagosan 10 270 → 9121 bájt érkezett az adatbázisból, 8267 → 8126 bájt ment az adatbázisba. A JSON-válasz átlaga 7447 → 7446 bájt volt. A filmválogatás futásonként változik.

**Elfogadási próbák** – A [kérésenkénti teszt](../../server/test/rooms.test.ts#L807) a befejező voksot is méri. A [zárolási próba](../../server/test/rooms.test.ts#L835) igazolja, hogy a várakozó kérés már látja az előző tranzakcióban mentett szavazatot. A párhuzamos, ismételt, ütköző, rossz sorrendű, jogosulatlan és előző körhöz tartozó kérések tesztjei is sikerültek.

### 6. Szobák elkülönített karbantartása

A [jelenlét ellenőrzése](../../server/src/room-maintenance.ts#L78) percenként legfeljebb 25 szobát választ ki zárolás nélkül. A szerver az előző lista utolsó szobaazonosítója után folytatja a keresést, majd visszatér a lista elejére. Így a tartósan hibás szobák mellett is sorra kerülnek a többiek. Újraindításkor a keresés elölről indul.

- [x] [Szobánként külön tranzakció](../../server/src/room-maintenance.ts#L121) fut. A `FOR UPDATE SKIP LOCKED` kihagyja a foglalt szobát. A további zárolásokra a tranzakció legfeljebb 500 ms-ot vár zárolásonként.
- [x] A szerver újra ellenőrzi a szoba érvényességét és állapotát, majd a szobazár alatt az aktuális kört és az utolsó jelenlétjelzést. A [távozások feldolgozása](../../server/src/rooms.ts#L415) szavazáskor egyszer ellenőrzi, hogy befejeződött-e a zárolt kör.
- [x] A kapcsolatbontás, az értesítés és a filmadatokat feldolgozó háttérfolyamat ébresztése csak sikeres `COMMIT` után indul. Hiba esetén a belső szobaazonosító kerül a helyi naplóba, meghívókód és hitelesítési adat nélkül. A feldolgozás a következő szobával folytatódik.

**Elfogadási próbák** – A [két szobával végzett hibapróbában](../../server/test/room-lifecycle.test.ts#L181) korábban mindkét módosítás visszagördült. A javítás után az egyik szoba lezárult, a másik változatlan maradt, majd a hiba megszűnésekor egyetlen új revízióval frissült. A [26 szobás próbában](../../server/test/room-lifecycle.test.ts#L241) az első 25 próbálkozás hibára futott. A második ciklusban a 26. szoba frissült, a fennmaradó 24 próbálkozás ismét hibára futott. A [közben újraindított és befejezett körök](../../server/test/room-lifecycle.test.ts#L268), a friss jelenlétjelzés, az ötperces türelmi idő, a befejezett szavazólapok és a 24 órás törlés tesztjei is sikerültek.

### 7. Felesleges React-frissítések

A [szobaállapot átvételekor](../../src/hooks/useRoomActions.ts#L44) a kliens megtartja a korábbi állapotot, ha az új válasz tartalma azonos. Élő kapcsolat nélkül a [lekérdezés](../../src/room-updates.ts#L11) továbbra is 2,5 másodpercenként indul normál esetben.

- [x] Az [összehasonlítás](../../src/room-snapshot.ts#L133) a nézőt, a tagságot, a kör állapotát és a filmadatokat is figyeli. Azonos revíziónál is megjelenhet új poszter vagy IMDb-értékelés. Az azonos válasz lezárja a függőben lévő szinkronizációt, a kapcsolatjelzők külön frissülnek.
- [x] A [váró](../../src/components/RoomParticipants.tsx#L6) és a [kör](../../src/components/RoomParticipants.tsx#L66) névsora megőrzi a korábbi tömböt, ha a sorok tartalma és sorrendje azonos. A váró csak megváltozott névsornál ellenőrzi az animációkat.
- [x] A React Profiler mindkét böngészőben ugyanazt mérte tíz azonos válasznál, stabil kapcsolatjelzőkkel. A táblázat a kezdeti megjelenítés utáni React-frissítéseket és animációellenőrzéseket mutatja.

| Mérés 10 válasznál | Előtte | Utána |
|---|---:|---:|
| Váró névsorának React-frissítése | 20 | 0 |
| Váró névsorának `getAnimations()` hívása | 10 | 0 |
| Szavazási névsor React-frissítése | 10 | 0 |

A váró korábban az új tömb átvételekor és az animációkhoz tárolt előző névsor cseréjekor is frissült. A [klienspróbák](../../server/test/room-api.test.ts#L21) mellett a böngészős ellenőrzésben a névváltozás, a belépés és kilépés animációs jelölése, az aktuális revízióval küldött eltávolítás, a szavazás előrehaladása és a később érkező poszter is működött. A kapcsolatjelző újracsatlakozáskor eltűnt, sikertelen mentés után az azonos válasz feloldotta a gombokat.

**Helyi ismétlés** – A projekt gyökeréből futtasd a `node outputs/catalog-5000/browser/room-profile.mjs ellenorzes chrome` parancsot, majd ismételd meg `msedge` értékkel. Válassz új mérésnevet minden ismétléshez. A Playwright-próba a fejlesztői Vite-szerveren, szimulált API-válaszokkal és kapcsolatváltásokkal fut. A Profiler csak a méréskor kerül a komponensekbe. A mérőszkript és a `room-profile-{before,final}-{chrome,msedge}.json` eredmények a Gitből kizárt helyi böngészőtesztek mellett találhatók.

### 8. Háttérfolyamatok üresjárata

Engedélyezett előtöltésnél a [metaadatkezelő](../../server/src/movie-metadata.ts#L165) az induláskor, majd sikeres vizsgálat után 15 percenként nézi át a teljes katalógust. Az üres feladatsort továbbra is 30 másodpercenként ellenőrzi, így a más folyamatokból érkező feladatokat is észleli. Renderen az előtöltés továbbra is ki van kapcsolva.

- [x] A metaadatkezelő egyetlen időzítővel figyeli a következő feladat és a katalógusvizsgálat határidejét. A körhöz tartozó munka azonnal megszakíthatja a normál várakozást. Folyamatos feldolgozáskor a szerver két film között ellenőrzi a vizsgálat esedékességét.
- [x] A [leírásgenerátor](../../server/src/movie-synopsis.ts#L317) egymást követő üres ellenőrzéseknél 30, 60, 120, 240, majd legfeljebb 300 másodpercet vár. Munka után 250 ms múlva folytatja a feldolgozást, a következő üres várakozás ismét 30 másodperc.
- [x] A leírásgenerátor a következő esedékes újrapróbálkozásig rövidíti az üresjárati várakozást. A szolgáltatói kvóták, a `Retry-After` és a foglalások lejárata továbbra is érvényesek. Adatbázishiba után a metaadatkezelő 10, a leírásgenerátor 60 másodpercet vár.

**Szimulált 24 órás üresjárat** – A két mérés a tényleges feldolgozók időzítését vizsgálta szimulált órával és üres adatbázis-válaszokkal. A számok az indulás utáni ellenőrzéseket mutatják, hiba nélküli működés mellett.

| Művelet | Előtte | Utána | Napi csökkenés |
|---|---:|---:|---:|
| [Teljes katalógusvizsgálat](../../server/test/movie-metadata.test.ts#L96) | 2880 | 96 | 2784 (96,7%) |
| Metaadat-feladatsor ellenőrzése | 2880 | 2880 | 0 |
| [Leírásgenerátor ellenőrzése](../../server/test/movie-synopsis.test.ts#L105) | 2880 | 290 | 2590 (89,9%) |

**Elfogadási próbák** – A [határidő előtti 100 ébresztés](../../server/test/movie-metadata.test.ts#L127) nem indított további teljes vizsgálatot. A következő vizsgálat 900 000 ms-nál elindult egyórás feladatvárakozás mellett is. A [folyamatos terhelési próbában](../../server/test/movie-metadata.test.ts#L154) az első és második film között futott le. A helyi PostgreSQL-próbákban az aktív kör a háttérkvóta elérése után is elsőbbséget kapott, a szolgáltatói korlátozás alatt nem indult korai HTTP-kérés.

### 9. Filmadatok egységes ellenőrzése

A kliens korábban elutasította a `film_1` azonosítót, és elfogadta a 65 betűs azonosítót. Mindkét esetben eltért a szervertől és az [adatbázistól](../../server/migrations/005_movie_catalog.sql#L2).

- [x] A kliens, az API, a metaadatkezelő és a [katalógusimport](../../server/src/movie-catalog-refresh.ts#L90) a [közös ellenőrzést](../../shared/movie-id.ts#L5) használja. A szabály `^[a-z0-9_-]{1,64}$`.
- [x] A [filmhez tartozó adatok olvasásakor](../../shared/movie-id.ts#L10) csak saját kulcs számít. A kliens prototípus nélküli objektumban gyűjti a szavazatokat és a metaadatokat. A `__proto__` és a `constructor` érvényes azonosító.
- [x] A [kiadás előnézete](../../server/src/movie-expansion-apply.ts#L55) mindkét kiadásnál jelzi az ismétlődő posztercímet, az azonos normalizált cím–év párt és a 320 karakternél hosszabb leírást. Az ütközésről szóló hibaüzenet mindkét film IMDb-azonosítóját tartalmazza.

**Elfogadási próbák** – Az [egyéni kör és a mentett munkamenet](../../server/test/frontend-session.test.ts#L31), a [közös kör](../../server/test/rooms.test.ts#L775) és az [import](../../server/test/movie-catalog-import.test.ts#L246) azonosan kezeli a [10 érvényes és 6 hibás azonosítót](../../server/test/movie-id-cases.ts). A [kiadási próbákban](../../server/test/movie-expansion-apply.test.ts#L191) a 320 karakteres leírás és az eltérő évű azonos cím megengedett. A [decemberi kiadás](../../server/test/catalog-release.test.ts) mind a 4991 kártyája használható maradt, a leghosszabb leírás 307 karakteres.

## P3 – Válogatás és kódszerkezet

### 10. Válogatás szűk kínálatból

A [`selectMovies`](../../src/catalog.ts#L138) korábban az ismert filmek keretéből választhatott akciófilmet akkor is, amikor a horrorhelyekhez már csak ismert filmek maradtak. A tesztkínálat sorrendben 10 ismert horrorból, 10 ismert akciófilmből és 10 kevésbé ismert akciófilmből állt. Az egyik játékos ismert horrort, a másik kevésbé ismert akciófilmet kért.

- [x] Ha a [gyors kiválasztás](../../src/catalog.ts#L220) tíz friss címmel teljesíti az arányokat, megmarad a kisorsolt lista. Legalább tíz megfelelő jelöltnél a hiányzó hely, a túllépett ismertségi keret vagy a korábbi ajánlás ismétlése pontos keresést indít.
- [x] A [maximális folyam keresése](../../src/movie-allocation.ts#L63) a műfaji helyeket az egyedi filmeken keresztül köti az ismertségi keretekhez. Egy film egyetlen helyet foglalhat el. Legfeljebb tíz javító út kell, új sorsolás nélkül.
- [x] Először az előző öt listán kívüli filmek kapnak helyet, szükség esetén a legrégebbi ajánlások térhetnek vissza. A [sorozatok ismétlődését](../../src/movie-allocation.ts#L132) azonos műfaji helyen és ismertségi csoporton belüli cserével kerüli a válogató. Ha a pontos kiosztás lehetetlen, marad a korábbi bővítés.

| Pontos tízes lista bővítés nélkül, 0–99 közötti kezdőértékekkel | Előtte | Utána |
|---|---:|---:|
| [30 film, öt horror és öt akciófilm, 5/5-ös ismertség](../../server/test/movie-selection.test.ts#L24) | 6/100 | 100/100 |
| [10 több műfajú film, 6/2/2 műfaji hely, 6/4-es ismertség](../../server/test/movie-selection.test.ts#L40) | 22/100 | 100/100 |
| 4991 film, az első példával azonos preferenciák | 100/100 | 100/100 |

**Elfogadási próbák** – Az előszűrt és a teljes kínálat ugyanazt a sorrendet és bővítési jelzést adta mindkét szűk példán és a 894 preferenciakombinációnál. A [hiánypróbákban](../../server/test/movie-selection.test.ts#L103) akkor is működött a bővítés, amikor a műfaji és ismertségi keretek külön-külön teljesíthetők voltak, együtt viszont nem. A két mentett katalógus [1000–1000 sorsolásánál](../../server/test/movie-expansion-rounds.test.ts) a filmek azonosítói, sorrendje és a bővítés jelzése megegyezett a javítás előttivel.

### 11. Nagy fájlok és ismétlődő kód

| Fájl | Átalakítás előtt | Utána | Megmaradt feladat |
|---|---:|---:|---|
| [`main.tsx`](../../src/main.tsx) | 1575 sor | 114 sor | Indítás, navigáció, fejléc és súgó |
| [`rooms.ts`](../../server/src/rooms.ts) | 883 sor | 562 sor | Szoba- és körműveletek összehangolása, zárolás, tranzakciók |

- [x] Az [egyéni](../../src/flows/SoloFlow.tsx#L108) és a [társas](../../src/flows/RoomFlow.tsx#L153) szavazás ugyanazt a [`VotingCard` komponenst](../../src/components/VotingCard.tsx#L22) használja. Filmenként újraindul a szavazat kiválasztása. A többiekre váró képernyő a társas játékban maradt.
- [x] A képernyők, a [szobaműveletek](../../src/hooks/useRoomActions.ts) és a [poszterkezelés](../../src/hooks/useVotingPosters.tsx) külön modulokba kerültek. A szavazás és az eredmény ugyanazt a körhöz tartozó poszterváltozatot használja.
- [x] A szerveren külön modul végzi az [állapotlekérést](../../server/src/room-snapshot.ts), a [szavazást](../../server/src/room-voting.ts), a [karbantartást](../../server/src/room-maintenance.ts) és a [válogatást](../../server/src/catalog-selection.ts). A `Rooms` publikus felülete és a [közös tranzakciókezelés](../../server/src/database-transaction.ts) megmaradt. Az értesítések a tranzakció sikeres lezárása után indulnak.

A kiemelt részek helye

```text
src/
├── main.tsx
├── room-errors.ts
├── components/
│   ├── Home.tsx
│   ├── CodeJoin.tsx
│   ├── Controls.tsx
│   ├── Preferences.tsx
│   ├── VotingCard.tsx
│   ├── MovieCard.tsx
│   ├── Results.tsx
│   ├── RoomParticipants.tsx
│   ├── RoomConfirmation.tsx
│   └── RoomInvite.tsx
├── flows/
│   ├── SoloFlow.tsx
│   └── RoomFlow.tsx
└── hooks/
    ├── useRoomActions.ts
    ├── useVotingPosters.tsx
    └── useAssemblyMessage.ts

server/src/
├── rooms.ts
├── room-snapshot.ts
├── room-voting.ts
├── room-maintenance.ts
├── catalog-selection.ts
└── database-transaction.ts
```

**Elfogadási próbák** – Minden kliensoldali kiemelés után lefutott az 58 kapcsolódó teszt. A szerveren a válogatás 7, az állapotlekérés 10, a szavazás 8, a karbantartás 21 célzott próbája sikerült. A két névsor profilozása a `RoomParticipants.tsx` komponenseiben folytatódik.

**Böngészős ismétlés** – A helyi build után a `node outputs/catalog-5000/browser/voting-card-task11.mjs` parancs Chrome-ban és Edge-ben ellenőrzi a két játékmódot, a dupla kattintást, a fókuszt, az animációkat és az elforgatás utáni poszterválasztást. Az élőben érkező eredmény animációja megjelenik, a visszaállított eredményé kimarad. A [7. feladat](#7-felesleges-react-frissítések) profilozójához hasonlóan a szkript Gitből kizárt helyi fájl, szimulált válaszokkal fut.

### 12. Katalóguskezelő szkriptek

- [x] A [metaadatok pótlása](../../server/src/movie-metadata-fill.ts#L149) a zárolás után újra ellenőrzi az IMDb-azonosságot és csak a még üres mezőkre készít módosítást. A [kötegelt SQL-írás](../../server/src/movie-metadata-fill.ts#L179) után a sorszámot is ellenőrzi. Eltérés vagy sikertelen biztonsági mentés esetén a tranzakció visszagördül.
- [x] A [poszterellenőrző parancs](../../server/scripts/expand-movie-catalog.ts#L53) a `--release` kapcsolóval a helyi `release.json` listáját vizsgálja. A [folytatható ellenőrzés](../../server/src/movie-expansion-files.ts#L68) a már igazolt URL-eket kihagyja.
- [x] Az [előnézet](../../server/scripts/expand-movie-catalog.ts#L75) külön számolja az igazolt, függőben lévő, hibás és újrapróbálandó képeket. A hiányzó gyorsítótár üresnek számít, a sérült fájl hibát jelez. Az alkalmazás feltétele az összes kép sikeres ellenőrzése, a kiadás, az előnézet és a megadott lenyomat egyezése.

**Elfogadási próbák** – A [42 filmes próba](../../server/test/movie-metadata.test.ts#L447) 42 helyett 1 írást mért, ismétléskor 0-t. A [megszakított vizsgálat](../../server/test/movie-expansion-apply.test.ts#L89) folytatásakor 12-ből csak 9 képet kellett újra lekérni. Az [előnézet és az alkalmazás próbája](../../server/test/movie-expansion-apply.test.ts#L118) a megváltoztatott kiadást és a hibás képeket is kiszűrte.

A [kiadás előtti poszterellenőrzés](../katalogus-5000/README.md#kiadás-előtti-poszterellenőrzés) lépései és a kapcsolók használata a katalógus útmutatójában találhatók.

## P4 – Kódtisztítás

### 13. Kód és konfiguráció rendezése

- [x] A [`MovieRating`](../../src/components/MovieCard.tsx#L87) mindkét képernyőn ugyanúgy kezeli a pontszámot, a betöltést és a „Nincs IMDb-adat” feliratot. A `showMissing` kapcsoló megszűnt.
- [x] A [`beginVoting`](../../src/session.ts#L88) szinkron módon adja vissza a munkamenetet. A [teszt](../../server/test/frontend-session.test.ts#L13) hiányzó válogatásnál szinkron kivételt vár.
- [x] A TypeScript hivatkozásvizsgálata alapján kilenc helyben használt deklaráció, köztük a [`verifyMetadata`](../../server/src/movie-expansion-enrich.ts#L70) exportját eltávolítottuk. A [`reserveMetadataLookup`](../../server/src/movie-metadata-fill.ts#L66) továbbra is elérhető a kapcsolatmegszakítási tesztekből.
- [x] A [TMDB-logót](../../public/tmdb-logo.svg) megtartottuk. A decemberi kiadás mind a 4991 képcíme a TMDB kiszolgálójára mutat. A ReelDB-n keresztül kapott címekre vonatkozó [forrásmegjelölési feltételek ellenőrzése](../../deploy/README.md#1-készítsd-elő-a-supabase-adatbázist) külön kiadási teendő.
- [x] A [Render Blueprint](../../render.yaml) két kézzel kitöltendő mezőt kér. A [telepítési útmutató](../../deploy/README.md) jelzi, hogy a felület nem olvassa a `VITE_PRIVACY_*` mezőket, és a legutóbbi migráció a `016_room_join_code.sql`.
- [x] A [projektleírás](../../README.md#a-magyar-filmes-katalógus-betöltése) megkülönbözteti az [5000 filmes általános célt](../../shared/movie-catalog-policy.ts#L10) és a [4991 filmes decemberi kiadást](../katalogus-5000/README.md).
- [x] A [`test:all` parancs](../../package.json) [futtatója](../../server/scripts/test-all.mjs) automatikusan felderíti a teszteket. A célzott parancsok által lefedett 21 TypeScript-fájlon túl további ötöt is futtat, majd a Python-próbákat indítja el.

**Elfogadási próbák** – A mentett kör visszaállítása, az IMDb-értékek megjelenítése és a katalógusimport sikeres volt. A típusellenőrzés, a teljes tesztcsomag és a build is átment.

**Megtartandó részek** – A beépített kis katalógust az [importáló](../../server/src/movie-catalog-import.ts#L319) használja, és nem kerül bele a böngésző JavaScript-csomagjába. A Socket.IO [második jogosultság-ellenőrzése](../../server/src/room-events.ts#L105) a csatlakozás közben megszűnő tagságot kezeli. A statikus vizsgálat nem azonosított biztosan törölhető CSS-osztályt.

## Tesztelési útmutató

### Automatikus ellenőrzés

A projekt gyökerében, Node.js 24-gyel és Pythonnal futtasd az alábbi PowerShell-parancsokat. A szobaműveletek gyors ellenőrzéséhez az `npm.cmd run test:rooms` és az `npm.cmd run test:security` együtt fedi le a szervert, a kliensfrissítéseket és a kéréskorlátokat. Az adatbázis-kapcsolatok hibakezelését az `npm.cmd run test:rooms` és az `npm.cmd run test:metadata` együtt ellenőrzi.

```powershell
npm.cmd run test:all
npm.cmd run build
```

A `test:all` először az önállóan is indítható `npm.cmd run typecheck:tests` paranccsal ellenőrzi a tesztek és a segédfájlok típusait. A futtató a `server/test` könyvtárban és alkönyvtáraiban keresi a `*.test.ts` és `*.test.py` fájlokat. A TypeScript-fájlokat név szerint rendezve, sorosan futtatja. Utána a Python-tesztek is lefutnak. Bármelyik tesztcsomag hibája esetén a parancs hibakóddal tér vissza.

A teljes kiadási próbához az `outputs/catalog-5000/` mappában legyen meg a `source.json`, a `release.json` és a `review.json`. Ezek a helyi fájlok nem részei a Git-tárolónak. Hiányos alapértelmezett készletnél a körpróbák generált adatokkal futnak. A négy mentésfüggő teszt kimarad, a számuk a `skipped` sorban látható.

Másik mentéshez a `FILMEST_ROUND_BASELINE` változóban a kiinduló katalógus, a `FILMEST_ROUND_RELEASE` változóban a kiadás útvonalát adhatod meg. A `review.json` a kiadás mellett legyen. A megadott útvonalak elsőbbséget élveznek. Kézzel megadott beállításnál a hiányos készlet hibát jelez.

### Teljesítménymérés

A [helyi mérőprogram](../../server/test/catalog-benchmark.ts) az 4991 filmes adatbázist a `backup-1797371140942.json`, `release.json` és `review.json` fájlokból építi fel. A `--output` kapcsolóval új fájlba mentheted az eredményt. Minden futáshoz válassz külön nevet. A kapcsoló nélkül a program felülírja az `outputs/catalog-5000/benchmark-ui-ux.json` fájlt.

```powershell
node_modules/.bin/tsx.cmd --tsconfig server/tsconfig.json server/test/catalog-benchmark.ts --ui-ux --output "outputs/catalog-5000/benchmark-$(Get-Date -Format yyyyMMdd-HHmmss).json"
```

- [x] Az 5. feladat két mérése ugyanazon a gépen, azonos katalógussal és hálózati beállításokkal futott. Az 1, 2, 5 és 10 fős esetekben öt bemelegítő kör után 50 kör következett. Ötven mintánál a növekvő sorrendbe rendezett idők 48. értéke adja a p95-öt.
- [x] Az [1. feladat](#1-szobafrissítések-szavazáskor) külön próbája 2, 5 és 10 feliratkozóval számolja a GET és PUT kéréseket, az SQL-műveleteket, a 429-es válaszokat, az elveszett és a kétszer mentett szavazatokat. A `node_modules/.bin/tsx.cmd --tsconfig server/tsconfig.json server/test/catalog-benchmark.ts --live` parancs a konzolra írja az eredményt, a korábbi mérési fájlokat megőrzi.
- [x] Ellenőrizd a [894 műfaj- és ismertségkombinációt](../../server/test/catalog-release.test.ts), az ötkörös előzményeket és az [eredményszámítást](../../server/test/results-matrix.test.ts).
- [ ] Chrome-ban és Edge-ben ellenőrizd az egyéni és társas kört, a dupla érintést, az oldalfrissítést, a lassú hálózatot és az újracsatlakozást. Használj asztali és mobilnézetet, normál és csökkentett mozgást.
- [ ] A fizikai Android/Chrome és iPhone/Safari próbát Wi-Fi-n és mobilinterneten külön naplózd. Az éles mérés eredményei is külön sorba kerüljenek.

### Elfogadási célok

| Mérőszám | Kiinduló érték | Cél |
|---|---:|---:|
| Tíz kliens, száz elkülönülő szavazat, mások által indított GET | 900 szimulálva | ≤ 90 |
| HTTP 429 a gyorsított helyi tízfős próbában | 4 a 66. szavazatnál | 0 a teljes körben |
| Elveszett vagy kétszer mentett szavazat | 0 a korábbi párhuzamos próbában | 0 |
| Többlethely linkes és kódos visszatéréskor | 1 | 0 |
| Előtöltési próbálkozások száma az első 9999 ms-ban tartós hiba esetén | 6-nál leállított mérés | 1 |
| SQL-művelet új szavazatonként | 11 | ≤ 8 |
| Teljes katalógusvizsgálat naponta, üresjáratban | 2880 lehetséges | ≤ 96 az induláson felül |
| Helyes arány a 30 filmes ellenpéldán | 6/100 | 100/100 |
| Következő film megjelenése áttűnéssel, helyi p95 | 187,6 ms | < 300 ms |
| Első film megjelenése, helyi p95 | 333,2 ms | < 2 s |

A felületi kiinduló értékek a [korábbi UI/UX mérésekből](../ui-ux/README.md#8-doherty-threshold--teljesítmény-és-végső-ellenőrzés) származnak. Az ott rögzített további időcélok is maradjanak érvényben. A kattintás első visszajelzését, a szerver válaszát és az animáció végét külön mérd.

## Tesztnapló

Az alábbi bejegyzések a felmérést és a javítások ellenőrzését rögzítik. Minden javítás és ismételt próba kapjon új, dátumozott sort a feladat sorszámával. Az elmaradt ellenőrzéseket a nyitott teendők között tüntesd fel.

| Dátum | Feladat | Változat és környezet | Próba és eredmény | Nyitott teendő |
|---|---|---|---|---|
| 2026. 12. 19. | Felmérés | Helyi munkapéldány, Node.js 24.21.0, Python, elkülönített PostgreSQL | 217/217 alkalmazásteszt, 6/6 Python-teszt, sikeres típusellenőrzés és memóriabeli Vite build | A célzott hibapróbák beépítése |
| 2026. 12. 19. | 1. | Helyi API, Socket.IO, 4991 film, 10 kliens | A 66. szavazatnál négy GET korlátozva | Teljes tízfős kör, 429 utáni várakozás |
| 2026. 12. 19. | 1. javítás | `6ff32b2` alapú munkapéldány, Node.js 24.21.0, elkülönített PostgreSQL, Socket.IO, 4991 film | A korábbi 66 mentésnél megszakadt próba után 100/100 mentés, 10 induló GET, 10 jelenlétjelzés, 90 extra GET, 0 korlátozás, 10 azonos eredmény. Szimulált 429 után 60 másodpercig 0 GET, majd 1 GET. | A fizikai eszközök és az éles környezet külön mérendők. |
| 2026. 12. 19. | 1. ellenőrzés | `6ff32b2` alapú munkapéldány, helyi katalógusmentések | A javítás előtt az új integrációs teszt már 11 szavazatnál 99 extra GET-et mért. A javítás után 224/224 TypeScript- és 6/6 Python-teszt sikerült, kihagyás nélkül. A típusellenőrzések és a production build is sikerültek. | Nincs nyitott helyi elfogadási próba. |
| 2026. 12. 19. | 2. | Helyi API, közös kliensoldali tároló | A linkkel, majd kóddal visszatérő vendég két helyet foglalt. | Mindkét belépési sorrend, egyetlen tagság |
| 2026. 12. 19. | 2. javítás | `6ff32b2` alapú munkapéldány, Node.js 24.21.0, helyi API, elkülönített PostgreSQL | Előtte 2 hely vagy megtelt szobánál `ROOM_FULL`. Utána mindkét sorrendben 1 hely, azonos játékos, név és token. Az elindult szobába is sikerült a visszatérés. | A fizikai böngészők és az éles környezet külön mérendők. |
| 2026. 12. 19. | 2. ellenőrzés | `6ff32b2` alapú munkapéldány, szimulált böngészőtároló, helyi katalógusmentések | 50/50 szobateszt, 62/62 biztonsági és klienspróba. A teljes csomagban 234/234 TypeScript- és 6/6 Python-teszt sikerült, kihagyás nélkül. A típusellenőrzések és a production build is sikerültek. | Nincs nyitott helyi elfogadási próba. |
| 2026. 12. 19. | 3. | Szimulált PostgreSQL-kapcsolati hiba | A kikért kliens hibáját nem fogta meg a kapcsolatkészlet hibakezelője. | Megszakítás és helyreállás |
| 2026. 12. 19. | 3. javítás | `6ff32b2` alapú munkapéldány, Node.js 24.21.0, szimulált hibák, elkülönített PostgreSQL | Előtte az első öt hibapróbából négy elbukott. Utána 15/15 célzott teszt és 2/2 valódi kapcsolatmegszakítási próba sikerült. A folyamat életben maradt, nem maradt foglalt kapcsolat vagy saját hibafigyelő. | Az éles Render és Supabase közötti kapcsolatot nem szakítottuk meg. |
| 2026. 12. 19. | 3. ellenőrzés | `6ff32b2` alapú munkapéldány, helyi katalógusmentések, 4991 film | 251/251 TypeScript- és 6/6 Python-teszt, 0 kihagyás, sikeres típusellenőrzés és build. A tízfős körben változatlanul 100 mentés, 90 extra GET, 1280 SQL-művelet és 0 korlátozás. | Nincs nyitott helyi elfogadási próba. |
| 2026. 12. 19. | 4. | Szimulált előtöltési hiba | Hat azonnali előtöltési kísérlet | Időzítés és leállítás |
| 2026. 12. 19. | 4. javítás | `6ff32b2` alapú munkapéldány, Node.js 24.21.0, szimulált óra és ReelDB, elkülönített PostgreSQL | A hat azonnali kísérlet helyett 9999 ms-ig egy, 10 000 ms-nál két próbálkozás. 6/6 célzott próba sikerült, beleértve a helyreállást és a leállítást. | Nincs nyitott helyi elfogadási próba. |
| 2026. 12. 19. | P1 záróellenőrzés | `6ff32b2` alapú munkapéldány, 26 tesztfájl, 4991 filmes helyi katalógus | 257/257 TypeScript- és 6/6 Python-teszt, 0 kihagyás. Sikeres típusellenőrzés és production build. A 2, 5 és 10 fős körben 2, 20 és 90 extra GET, nulla 429, elveszett vagy kétszer mentett szavazat nélkül. | A fizikai eszközök és az éles környezet külön mérendők. |
| 2026. 12. 18. | 5. | Korábbi soros API-mérés, 10 fő | 4950 köztes és 50 kört lezáró szavazat, egyenként 11 SQL-művelet | SQL-szám és zárolási idő visszamérése |
| 2026. 12. 19. | 5. javítás | `845650f` alapú munkapéldány, Node.js 24.21.0, elkülönített PostgreSQL, 4991 film | 8500 új szavazat változatonként, 11 → 8 SQL-művelet. A [részletes eredmények](#5-sql-műveletek-szavazatonként) forrása a helyi `outputs/catalog-5000` mappában a `benchmark-votes-before-20261219.json` és `benchmark-votes-after-20261219.json`. | Az éles adatbázis hálózati késleltetése külön mérendő. |
| 2026. 12. 19. | 5. ellenőrzés | `845650f` alapú munkapéldány, 26 tesztfájl, helyi Socket.IO | 259/259 TypeScript- és 6/6 Python-teszt, 0 kihagyás, sikeres típusellenőrzés és build. A 2, 5 és 10 fős élő próbában a mentések és extra GET-ek együtt 224 → 164, 590 → 440 és 1280 → 980 SQL-műveletet igényeltek. Nem volt 429-es válasz, elveszett vagy kétszer mentett voks. | Nincs nyitott helyi elfogadási próba. |
| 2026. 12. 19. | 6. | Két helyi tesztszoba, szimulált hiba az egyikben | Mindkét szoba módosításai visszagördültek. Ismétléskor mindkét szoba frissült. | Szobánkénti hibakezelés ellenőrzése |
| 2026. 12. 19. | 6. javítás | `845650f` alapú munkapéldány az 5. feladattal, Node.js 24.21.0, elkülönített PostgreSQL | A sorbaállítási hiba korábban két szobát érintett, utána csak a hibásat. A másik szoba zárolási próbája előtte `55P03` hibát adott, utána a másik kör az első tranzakció alatt újraindulhatott. 21/21 életciklusteszt sikerült. | Az éles adatbázis terhelése külön mérendő. |
| 2026. 12. 19. | 6. ellenőrzés | Helyi katalógusmentések, 4991 film, 26 tesztfájl | 263/263 TypeScript- és 6/6 Python-teszt, 0 kihagyás, sikeres típusellenőrzés és build. Szavazatonként továbbra is legfeljebb 8 SQL-művelet. A 2, 5 és 10 fős próbában a mentések és a kiváltott olvasások együtt 164, 440 és 980 SQL-műveletet igényeltek. Nem volt 429-es válasz, elveszett vagy kétszer mentett voks. | Nincs nyitott helyi elfogadási próba. |
| 2026. 12. 19. | 7. | Kódvizsgálat | A kliens azonos revíziónál is új névsort adhat át. | Tíz változatlan válasz mérése React Profilerrel |
| 2026. 12. 19. | 7. javítás | `845650f` alapú munkapéldány az 5–6. feladattal, React Profiler, Playwright, Chrome 159.0.8154.59 és Edge 159.0.4402.55 | Böngészőnként 10 azonos GET-válasznál a váróban 20 → 0, szavazáskor 10 → 0 névsorfrissítés. Az animációellenőrzések száma 10 → 0. | A fizikai telefonok és az éles kapcsolat külön mérendők. |
| 2026. 12. 19. | 7. ellenőrzés | Node.js 24.21.0, helyi PostgreSQL, 4991 film, 26 tesztfájl | 34/34 célzott klienspróba, összesen 268/268 TypeScript- és 6/6 Python-teszt, 0 kihagyás. Sikeres típusellenőrzés és build. A 2, 5 és 10 fős próbában 2, 20 és 90 extra GET, nulla 429-es válasz, elveszett vagy kétszer mentett voks nélkül. | Nincs nyitott helyi elfogadási próba. |
| 2026. 12. 19. | 8. | Időzítők vizsgálata | Előtöltéssel 30 másodperces üresjárati időköz | 24 órás szimuláció |
| 2026. 12. 19. | 8. javítás | `845650f` alapú munkapéldány az 5–7. feladattal, Node.js 24.21.0, szimulált 24 óra | Indulás után 2880 → 96 teljes katalógusvizsgálat, 2880 → 290 leírásellenőrzés. Az üres metaadat-feladatsor ellenőrzése 2880 maradt. | Az éles adatbázis tényleges terhelése külön mérendő. |
| 2026. 12. 19. | 8. ellenőrzés | Elkülönített PostgreSQL, szimulált szolgáltatók, 4991 filmes helyi katalógus | 58/58 célzott teszt, összesen 273/273 TypeScript- és 6/6 Python-teszt, 0 kihagyás. Sikeres típusellenőrzés és build. A 2, 5 és 10 fős próbában 164, 440 és 980 SQL-művelet, nulla 429-es válasz, elveszett vagy kétszer mentett szavazat nélkül. | Nincs nyitott helyi elfogadási próba. |
| 2026. 12. 19. | 8. háttérkvóta | `845650f` alapú munkapéldány, helyi PostgreSQL, 900 korábbi kérés | A [határidőpróbában](../../server/test/movie-metadata.test.ts#L633) a háttérkvóta kimerülése korábban késleltette az aktív kör filmjeit is. A javítás után a 300 ms múlva újrapróbálható és a 600 ms múlva felszabaduló film feldolgozása külön ébresztés nélkül elindult. A háttérfeladat tovább várt. | A kvótát minden kérés előtt ellenőrzi a szerver. |
| 2026. 12. 19. | 8. záróellenőrzés | Node.js 24.21.0, 26 tesztfájl, 4991 filmes helyi katalógus | 59/59 célzott teszt, összesen 274/274 TypeScript- és 6/6 Python-teszt, 0 kihagyás. Sikeres típusellenőrzés és build. A 24 órás szimuláció és a többklienses próba eredményei változatlanok. | Nincs nyitott helyi elfogadási próba. |
| 2026. 12. 19. | 9. | Helyi azonosítópróba | A `film_1` és a 65 betűs azonosító ellenőrzése eltért. | Határértékek minden rétegben |
| 2026. 12. 19. | 9. javítás | `845650f` alapú munkapéldány az 5–8. feladattal, Node.js 24.21.0, elkülönített PostgreSQL | 1/14 → 14/14 sikeres célzott próba. A kétfős körben mindkét különleges kulcsú film két szavazatot kapott. Mindkét előnézet elutasította a három vizsgált adathibát. | Az API és az adatbázisséma változatlan maradt. |
| 2026. 12. 19. | 9. böngészőpróba | Helyi production build, Playwright, Chrome 159.0.8154.59 és Edge 159.0.4402.55 | Mindkét böngészőben tíz egyéni szavazat, az első után oldalfrissítés. A kliens mindkét különleges kulcs hiányzó adatait lekérte, megőrizte a voksot, és a holtversenyt IMDb-értékelés szerint rendezte. | Szimulált metaadat-válaszokkal, csökkentett mozgással. |
| 2026. 12. 19. | 9. P2-zárás | 26 tesztfájl, 4991 film, 894 preferenciakombináció | 288/288 TypeScript- és 6/6 Python-teszt, 0 kihagyás. Sikeres típusellenőrzés és build. A 2, 5 és 10 fős próbában 2, 20 és 90 extra GET, 164, 440 és 980 SQL-művelet. | Nem volt 429-es válasz, elveszett vagy kétszer mentett szavazat. |
| 2026. 12. 19. | 10. | 100–100 helyi válogatás | Helyes arány 30 filmnél 6/100, 4991 filmnél 100/100 | Pontos kiosztás próbája |
| 2026. 12. 19. | 10. javítás | `845650f` alapú munkapéldány az 5–9. feladattal, Node.js 24.21.0 | 30 filmnél 6 → 100, 10 több műfajú filmnél 22 → 100 pontos kiosztás százból. Külön dinamikus programozásos ellenőrzés 3000 generált kínálaton, 2394 megoldható és 606 lehetetlen esetben egyező döntés. | A sorozatok kerülése továbbra is lehetőség szerinti. |
| 2026. 12. 19. | 10. időmérés | Katalógusonként három helyi futás mediánja, futásonként 1000 sorsolás | 1994 filmnél p50 0,33 → 0,33 ms, p95 0,51 → 0,52 ms. 4991 filmnél p50 0,81 → 0,81 ms, p95 1,04 → 1,09 ms. | A p95 értékek a módosítás előtti futások tartományán belül maradtak. |
| 2026. 12. 19. | 10. ellenőrzés | 26 tesztfájl, helyi PostgreSQL és mentett katalógusok | 12/12 válogatási próba, 294/294 TypeScript- és 6/6 Python-teszt, 0 kihagyás. Sikeres típusellenőrzés és build. | A 2, 5 és 10 fős próbában 2, 20 és 90 extra GET, nulla 429-es válasz, elveszett vagy kétszer mentett szavazat nélkül. |
| 2026. 12. 19. | 11. | Kódvizsgálat | Két helyen áll össze a szavazófelület. | Közös komponens ellenőrzése mindkét játékmódban |
| 2026. 12. 20. | 11. kiemelések | `07e36b9` alapú munkapéldány, Node.js 24.21.0, helyi PostgreSQL | Két külön szavazófelület helyett egy közös komponens. A `main.tsx` 1575 → 114 sor, a `rooms.ts` 883 → 562 sor. A `Rooms` metódusainak paraméterei és visszatérési típusai változatlanok. | A szavazás továbbra is legfeljebb 8 SQL-művelet. |
| 2026. 12. 20. | 11. böngészőpróba | Playwright, Chrome 159.0.8154.108, Edge 159.0.4402.55, helyi build | 10/10 teljes szavazási próba. Mindkét böngészőben 10 azonos állapotlekérésre 0 felesleges névsorfrissítés és 0 animációellenőrzés jutott. | Asztali és érintéses mobilnézet, normál és csökkentett mozgás. Fizikai telefonon és éles hálózaton külön mérendő. |
| 2026. 12. 20. | 11. záróellenőrzés | 26 tesztfájl, 4991 filmes helyi kiadás | 294/294 TypeScript- és 6/6 Python-teszt, 0 kihagyás. Sikeres típusellenőrzés és build. A 2, 5 és 10 fős próbában 2, 20 és 90 extra GET, 164, 440 és 980 SQL-művelet. | Nulla 429-es válasz, elveszett vagy kétszer mentett szavazat nélkül. |
| 2026. 12. 19. | 12. | Szkriptvizsgálat és a helyi katalógusmentések összevetése | 3000 új posztercím hiányzott a kiinduló kínálatból. | Kötegelt írás és kiadás előtti képaudit |
| 2026. 12. 20. | 12. kötegelt mentés | `07e36b9` alapú munkapéldány a 11. feladattal, Node.js 24.21.0, elkülönített PostgreSQL | 42 filmnél 42 → 1 SQL-írás. Az ismétlés 0 írás. A már meglévő értékelés megmaradt. Eltérő IMDb-azonosító, kihagyott sor vagy mentési hiba esetén sem maradt részleges módosítás. | Nincs. |
| 2026. 12. 20. | 12. posztervizsgálat | Ideiglenes könyvtárak, szimulált HTTP-válaszok és a decemberi kiadás másolata | A korábbi fájlhiány miatti leállás helyett 4991 függőben lévő kép. A korábbi kínálat igazolásaival 3000, teljes gyorsítótárral 0 maradt. Az újra előállított kiadás és előnézet egyezett a mentettel. A megszakított próbában 3 sikeres kép kimaradt, 1 hibás és 8 átmenetileg elérhetetlen kép újra sorra került. | A mentett 4991 igazolást használtuk, külső kérések és éles adatbázis-módosítás nélkül. |
| 2026. 12. 20. | 12. záróellenőrzés | 26 tesztfájl, helyi PostgreSQL és mentett katalógusok | 298/298 TypeScript- és 6/6 Python-teszt, 0 kihagyás. Sikeres típusellenőrzés és build. | Nincs. |
| 2026. 12. 19. | 13. | Importok, build és npm-parancsok ellenőrzése | A 25 TypeScript-tesztfájlból 20 szerepel a tesztcsoportokban. | Teljes tesztparancs és kódtisztítás ellenőrzése |
| 2026. 12. 20. | 13. kódtisztítás | `07e36b9` alapú munkapéldány a 11–12. feladattal, TypeScript-hivatkozásvizsgálat, Node.js 24.21.0 | 9 kizárólag helyben használt export megszűnt. A szinkron működést ellenőrző munkamenettesztek 6/10 → 10/10. Az IMDb-megjelenítés 5/5 próbája sikerült, a régi kód kapcsoló nélkül üresen hagyta a hiányzó értéket. | A TMDB-logó megmaradt. A forrásmegjelölés tisztázása kiadási teendő. |
| 2026. 12. 20. | 13. tesztfuttató | 26 TypeScript-fájl, 1 Python-fájl, helyi PostgreSQL | Az npm-csoportok 21 fájlja helyett 26 TypeScript-fájl. A mentett kiadással 298/298, külön munkapéldányban mentések nélkül 294 sikeres, 4 kihagyott, 0 hibás próba. Mindkétszer 6/6 Python-teszt. Hibás útvonal, sérült JSON, TypeScript- és Python-teszthiba esetén hibakód. | Nincs. |
| 2026. 12. 20. | 13. záróellenőrzés | Helyi build, Chrome 159 és Edge 159, szimulált API | Sikeres típusellenőrzés és build, 10/10 böngészős szavazási próba egyéni és társas körökkel. A Render beállításait és az útmutatót a helyi fájlokban egyeztettük. | Fizikai telefonon és éles környezetben külön ellenőrizendő. |
| 2026. 12. 21. | Utóellenőrzés 1. | Helyi PostgreSQL, külön kiszolgálópéldány a belépési próbákhoz | Elveszett válasz után kód → link és link → kód irányban is 2 helyett 1 vendég. A tízfős körben 100 szavazat, 90 további olvasás, 0 elveszett vagy duplán mentett szavazat, 0 korlátozás. | Külön kiadásnál először a szervert kell frissíteni. |
| 2026. 12. 21. | Utóellenőrzés 2. | Chrome 159 és Edge 159, helyi build, szimulált API | Mindkét böngészőben lejárt és hibás meghívó után is megmaradt a 2 szavazat és a 3/10 állás, frissítés után is. 10/10 további egyéni és társas szavazási próba sikerült. | Az érintéses nézet emulált. Fizikai telefont nem vizsgáltunk. |
| 2026. 12. 21. | Utóellenőrzés 3. | 35 és 4991 film, 100–100 kezdőérték | A kis kínálatban 98 helyett 0, a decemberi kiadásban továbbra is 0 ismétlő lista. A 894 preferenciakombináció próbája is sikerült. | Nincs. |
| 2026. 12. 21. | Utóellenőrzés 4. | Helyi kiadási lista, valódi képletöltés | 4991/4991 teljesen dekódolt poszter. A második futás üres hibalistát adott. A csonka minták ellenőrzése és a kiadást leállító próba sikerült. | Az éles adatbázis változatlan. |
| 2026. 12. 21. | Utóellenőrzés 5. | 26 TypeScript-tesztfájl, 1 Python-tesztfájl | Sikeres típusellenőrzés és build. Mentett katalógusokkal 304/304 TypeScript-teszt. Tiszta másolatban friss telepítéssel, mentések nélkül 300 sikeres és 4 kihagyott teszt. Mindkétszer 6/6 Python-teszt. | Nincs. |
| 2026. 12. 21. | Utóellenőrzés 6. | A decemberi kiadás és a mentett Letterboxd-lista | Mind a 42 korábbi film IMDb-azonosítója és éve egyezett. Az alsó évhatár és a kivétel feltétele bekerült a projektleírásba. | Nincs. |
