# Filmest – az 4991 filmes katalógus tesztje

2026. december 17. · [Katalógusbővítés](README.md) · [Kézi próba a végén](#kézi-próba)

## Várószoba és arányos filmválogatás

A helyi PostgreSQL-adatbázisban 4991 teljes adatlap szerepelt. Mind a **210 alkalmazásteszt és 6 Excel-teszt** sikerült, kihagyás nélkül. A módosított tesztek külön TypeScript-ellenőrzése és a production build is sikerült. Az éles szolgáltatás változatlan.

| Próba | Eredmény |
|---|---|
| Várószoba három külön Chrome-profillal | A vendég bezárta a lapot a kör közben. A házigazda a váróba visszatérve eltávolította a lekapcsolódott vendéget. Jelen lévő vendéggel, megszakítással, újracsatlakozással és újraindítással is sikerült a próba. |
| 100 független ötfős válogatás | Minden listát fel lehetett osztani hat horror-, két vígjáték- és két akcióhelyre, minden filmet egyszer számolva. A három ismert és két kevésbé ismert szavazat körönként hat és négy filmet eredményezett. Az 1000 helyen 795 különböző cím szerepelt. |
| Két játékos, fejenként három eltérő műfaj | Mind a 100 listában négy műfaj két-két helyet, kettő egy-egy helyet kapott. Chrome-ban és Edge-ben is azonos sorrendben érkeztek a filmek a két résztvevőhöz. A megszakított kapcsolat után is egyezett a végeredmény. |
| Előzmények | 12 műfaj × 3 ismertségi mód × 5 kör. Mind a 36 sorozatban 50 egyedi cím szerepelt. Egyéni módban a kezdőlapra visszatérés és a frissítés után is megmaradtak az előzmények. A hétkörös közös próbában a 60 címes tesztkínálatból a hetedik körre az első tíz film vált újra elérhetővé. |
| Filmsorozatok | A felismerés 329 többfilmes csoportba 1140 címet sorolt. Az ismertségi módonként és műfajonként 50 körös külön ellenőrzés 1800 listáján belül nem ismétlődött felismert sorozat. Az előző öt lista egyetlen címe sem tért vissza. Új, eltérő című folytatásokhoz szükség lehet a kivételek bővítésére. |
| Thriller | Az érintés után megmaradó rámutatási állapotot reprodukáltuk. A javítással 360, 390 és 430 px-en a kijelölés visszavonásakor a szín is visszaállt. A kör indításakor hat emulált mobilnézetben egyik műfaj sem volt kijelölve. Az eredetileg jelzett, már belépéskor látható kiemelést nem sikerült előidézni. |

A házigazda a `DELETE /api/rooms/:code/participants/:participantId` végpontnak az aktuális `revision` értéket küldi. Elavult állapot, elindított kör és jogosulatlan kérés esetén a szerver elutasította az eltávolítást. A vendég régi hozzáférési kulcsa érvényét vesztette. Az egyéni válogatásnál a szerver az 50 azonosítót tartalmazó `excludeMovieIds` listát elfogadta, az 51 eleműt elutasította. Adatbázis-migrációra nincs szükség.

### December 17-i sebességmérés

Öt bemelegítő kör után 50 egyéni és 50 kétfős játék futott a helyi szerveren. A p95 azt az időt jelöli, amelyen belül a kérések legalább 95%-a befejeződött.

| Művelet | Átlag | p95 |
|---|---:|---:|
| Egyéni lista | 23,1 ms | 32,2 ms |
| Közös lista az utolsó választástól | 33,7 ms | 43,5 ms |
| Szavazat mentése | 7,6 ms | 12,1 ms |
| Utolsó szavazat és eredmény | 8,4 ms | 12,8 ms |

Négy egyidejű egyéni kérésből a leglassabb 85,4 ms alatt készült el. A mérés az API válaszáig tartott. A böngészős próba külön futott helyi tesztképekkel. A december 17-i mérés részletes eredménye helyben az `outputs/catalog-5000/benchmark-selection.json` fájlban található.

## December 16-i katalógusmérés

Az új kínálattal az egyéni válogatások helyi p95 válaszideje **46 ms** volt. A műfaji előszűrés egyéni körönként átlagosan **424 kB** adatot takarított meg az adatbázis és a szerver között. A böngésző továbbra is tíz filmet kap.

### Mit mértünk a műfaji előszűrésnél?

A szerver először a résztvevők által kért műfajokhoz tartozó filmeket olvassa be. Ha a többi szűrés után tíznél kevesebb marad, ugyanazzal a véletlen kezdőértékkel újraválogat a teljes kínálatból. Az előszűrés az API-t és az adatbázissémát is változatlanul hagyta.

- A 12 műfajból választható összes egy-, két- és háromelemű kombinációt mindhárom ismertségi beállítással ellenőriztük. Mind a 894 esetben egyezett a tíz film, a sorrend és a bővítés jelzése. Az előző lista kizárásával is azonos eredmény született.
- Mindkét katalógussal 1000 egyéni és társas válogatás futott. A társas próbák a résztvevők összes kért műfajára előszűrt és a teljes listából kapott eredményt is összevetették. A régi mentés 1994 aktív címe közül az API 1991 hiánytalan adatlapot használhatott. Az újban mind a 4991-et.
- A filmek azonosítója, a normalizált cím és év párosa, a leírás és a poszterhivatkozás egyedi volt. A 68 azonos című csoporton belül az évszámok különböztek. A 49 archivált film kimaradt. Az ellenőrzés az adatlapok szerkezetére és egyezésére terjedt ki. A szövegek tartalmi pontosságát korábban mintavétellel vizsgáltuk.

## Sebesség

A két mentést elkülönített helyi PostgreSQL-példányokban használtuk. Mérésenként öt bemelegítő kör után 50 egyéni indítás, 50 azonos azonosítójú ismétlés és 50 teljes kétfős játék következett. A p95 azt az időt jelöli, amelyen belül a kérések legalább 95%-a befejeződött.

| Mért idő | 1994 film, eredeti | 4991 film, eredeti | 1994 film, előszűrt | 4991 film, előszűrt |
|---|---:|---:|---:|---:|
| Egyéni válogatás, átlag | 41 ms | 151 ms | 19 ms | 30 ms |
| Egyéni válogatás, p95 | 68 ms | 331 ms | 33 ms | 46 ms |
| Közös lista az utolsó beállítás után, p95 | 77 ms | 331 ms | 41 ms | 82 ms |
| Szavazat mentése, p95 | 21 ms | 36 ms | 18 ms | 16 ms |
| Utolsó szavazat és eredmény, p95 | 23 ms | 47 ms | 19 ms | 16 ms |
| Négy egyidejű egyéni indítás, maximum | 157 ms | 491 ms | 147 ms | 201 ms |

Az előszűrt új katalógussal az első egyéni kérés 74 ms alatt teljesült. A bemelegített mérésekben nyolc SQL-műveletből állt az indítás, az adatbázis-műveletek együtt átlagosan 23 ms-ot igényeltek. Átlagosan 1141 film alapadatait olvasta be a szerver. Azonos kérés ismétlésekor a mentett lista érkezett vissza új válogatás nélkül. A párhuzamosan indított két-, három- és ötfős szobák összesen 1,23 másodperc alatt végeztek az automatizált játékkal.

Az 4991 filmes mérésben a tesztklienst is futtató Node-folyamat CPU-ideje 14,95-ről 8,53 másodpercre, a mintavételezett legnagyobb memóriahasználat 381-ről 256 MB-ra változott. A PostgreSQL külön folyamatban futott. A két mérés között a gép terhelése és a véletlenszerűen kiválasztott filmek is változtak. Az eredmények helyi mérések, a Render és a Supabase közötti hálózatot nem mértük.

## Adatforgalom

Az 4991 filmes adatbázisból egyéni körönként 561,2-ről 136,8 kB-ra (−75,6%), kétfős körönként 738,3-ról 410,5 kB-ra (−44,4%) csökkent a szerverhez érkező adatmennyiség. Az alábbi becslések az előszűrt változat átlagait használják. 1 MB egymillió bájt.

| Adatút | 100 kör | 1000 kör | 10 000 kör |
|---|---:|---:|---:|
| Adatbázis → szerver, egyéni | 13,68 MB | 136,84 MB | 1368,40 MB |
| Adatbázis → szerver, kétfős | 41,05 MB | 410,51 MB | 4105,09 MB |
| API → böngésző, egyéni | 0,48 MB | 4,81 MB | 48,12 MB |
| API → két böngésző együtt | 13,87 MB | 138,66 MB | 1386,62 MB |
| Képszerver → egy mobil, 10 kis poszter | 49,30 MB | 493,05 MB | 4930,46 MB |
| Képszerver → egy asztali gép, 10 nagy poszter | 84,47 MB | 844,73 MB | 8447,32 MB |

A kétfős alapmérés 28 HTTP-kérést tartalmazott, köztük 20 szavazatot és két állapotlekérést. Az API sorai a tömörítetlen JSON-válaszok méretét mutatják, fejlécek, ismétlések és háttérfrissítések nélkül. A poszterbecslés 30 kép mindkét méretén alapul, üres gyorsítótárral. A képek közvetlenül a képszerverről érkeznek. A táblázat különböző adatútjait nem lehet egyetlen szolgáltató számlázott forgalmaként összeadni.

## Végső ellenőrzés

Az `e790ce4` változaton mind a **193 alkalmazásteszt és 6 Excel-teszt** sikerült, kihagyás nélkül. A TypeScript-ellenőrzés és a production build is átment. A nyitó JavaScript tömörítve 87,60 kB. A tesztekhez helyi adatbázist használtunk, élesítés és külső API-kulcs nélkül.

| Ellenőrzés | Eredmény |
|---|---|
| Helyi algoritmus, katalógusonként 1000 kör | Az 1994 és 4991 aktív filmes listán a p95 rendre 2,05 és 6,09 ms. Ez csak a memóriában végzett válogatás ideje. |
| Ritka műfaj | Két egyező film került előre, majd a teljes kínálatból nyolc további, egyedi cím. |
| Top 3 | Két néző négy versenyben lévő filmre adott mind a 65 536 szavazatkombinációja egyezett a függetlenül számolt sorrenddel. A holtverseny, a hiányos szavazólap és a 0–3 ajánlás is rendben volt. |
| Tíz játékos | Két külön körben összesen 200 párhuzamosan beküldött szavazat, nulla elveszett szavazat. A tizenegyedik jelentkezőt mindkétszer elutasította a szerver. |
| Újracsatlakozás | A WebSocketet és a HTTP-alapú frissítést használó játékos is a hatodik filmnél folytatta öt szavazat után. Mindenki azonos tíz címet és azonos részletes eredményt kapott. |

A tízfős próbában filmenként egyszerre tíz szavazat érkezett. Két korábbi futásban a HTTP-válaszidő p95 értéke 487 és 522 ms volt. A többi teszt leállítása után az ismétlésben **109 és 158 ms** lett. A maximum 186 ms volt, egyik kérés sem érte el a 300 ms-ot. A korábbi kiugrás oka nem bizonyított. Ez a mérés a szerver válaszáig tart, a tíz valódi eszköz képernyőfrissítése külön ellenőrzést igényel.

### Böngésző és mobil

A helyi kiszolgáló az összeállított felületet szolgálta ki. A Chrome és az Edge külön felhasználói profiljaival futott az egyéni játék, a kétszemélyes szavazás és az új kör indítása. Az időket a kattintástól a felület frissítése utáni második képkockáig becsültük.

| Cél | Az új katalógussal mért eredmény |
|---|---|
| A nyitóoldal fő tartalma 2,5 másodpercen belül jelenjen meg | Mobil Chrome-ban öt próbából a medián üres gyorsítótárral 128 ms, ismételt betöltéskor 44 ms. |
| Az első filmkártya 2 másodpercen belül jelenjen meg | Valódi poszterekkel Chrome-ban 390 px szélességnél 310 ms, 1366 px-nél 249 ms. Egy-egy próba. |
| A kártyaváltás p95 értéke maradjon 300 ms alatt | Helyi tesztképpel 36 egyéni váltásnál 11 ms, 36 kétfős váltásnál 79 ms. |
| Eredmény mindkét résztvevőnél | Az utolsó szavazat után legfeljebb 67 ms alatt megjelent a közös Top 3 a két böngészőben. |

Mindkét böngészőben 12 képernyőméreten és 7 képernyőállapotban ellenőriztük az elrendezést, 320×568-tól 1920×1080-ig. Mind a 168 vizsgálat sikerült. A fekvő telefon szimulált nézetében (844×390) a javítás óta a hosszú cím a kártyaváltáskor is látható. Oldalfrissítés után a megfelelő filmnél folytatódott a játék. Egy gyors dupla kattintás után a következő film címe látható maradt, de a fókusz elkerült róla. A szavazat csak egyszer került be.

Az eredményoldal korábban mobilon három nagyobb posztert újra letöltött. A javítás óta a már megjelenített kis képeket használja. Valódi képekkel a régi és az új katalógus mobilos és asztali próbáiban is pontosan tíz letöltés történt a teljes kör és az eredménylista alatt. Az új katalógus két mintakörében 289 és 652 kB volt a képforgalom. A hosszú távú becsléshez a nagyobb, 30 képes mintát használtuk.

A 409, 429, 502 és 504 válaszkód, az időtúllépés és a kapcsolat megszakítása után is folytatható volt a játék. Szimulált lassú hálózaton a 2,5 másodperces időkorlát után ugyanazzal az azonosítóval ismétlődött a kérés. Ha a kisebb poszter nem töltődött le, a böngésző a nagyobbat próbálta meg. Kép nélkül is lehetett szavazni. A két másodperccel késleltetett képnél 878 ms-on belül megjelent az első kártya. A szándékosan kiváltott hálózati hibák mellett nem jelentkezett kezeletlen JavaScript-kivétel.

A külön hálózati hibapróbában a vendég elvesztette egy már mentett szavazat válaszát, átmenetileg offline állapotba került, majd Socket.IO nélkül is visszatért. A két Chrome-profilban együtt 60 API-kérésre 256 676 bájt érkezett, a kapcsolódás HTTP-forgalma 2442 bájt volt. A WebSocket-üzenetek tartalma összesen 1736 bájt bejövő és 21 bájt kimenő adat volt. Ez a forgatókönyv újrakezdést és szobazárást is tartalmazott, így eltér a táblázat kétfős alapmérésétől.

### Újrafuttatás

A projekt gyökeréből, a meglévő helyi mentésekkel, Node 24 és Python használatával. Az első két környezeti változó biztosítja, hogy a tesztek a mentett katalógusokkal fussanak.

```powershell
$env:FILMEST_ROUND_BASELINE = 'outputs/catalog-5000/source.json'
$env:FILMEST_ROUND_RELEASE = 'outputs/catalog-5000/release.json'
$tests = Get-ChildItem server/test -Filter '*.test.ts' | ForEach-Object { $_.FullName }
node_modules/.bin/tsx.cmd --tsconfig server/tsconfig.json --test --test-concurrency=1 $tests
python -X utf8 -B server/test/expansion-workbooks.test.py
npm.cmd run build
node_modules/.bin/tsx.cmd --tsconfig server/tsconfig.json server/test/catalog-benchmark.ts
node_modules/.bin/tsx.cmd --tsconfig server/tsconfig.json server/test/catalog-preview.ts
```

Az utolsó parancs a helyi előnézetet indítja el. Az új katalógus a 4183-as, a régi a 4184-es porton érhető el, az Enter mindkettőt leállítja. A mentések, részletes mérési adatok, böngészős próbák és képernyőképek az `outputs/catalog-5000/` könyvtárban maradnak, a Git nem tartalmazza őket.

## Kézi próba

Az alábbi lista a tényleges készülékeken végzendő ellenőrzéshez készült. Az új fejlesztések megítéléséhez először ellenőrizd, hogy a kipróbált oldal már ezt a változatot futtatja.

### Saját telefonon

- [ ] Új kör indításakor nézd meg a Thriller gombot. Kijelölés előtt és visszavonás után is egyezzen a színe a többi üres műfajéval.
- [ ] Ugyanazon a böngészőlapon kérj öt válogatást azonos műfajjal és ismertséggel. Figyeld meg, visszatér-e cím, illetve bekerül-e két rész egyazon tízesbe.
- [ ] Indíts egyéni játékot. Ellenőrizd, hogy az első film gyorsan megjelenik, a poszter és a szöveg összetartozik.
- [ ] Fordítsd el a telefont egy hosszú címnél. Nyisd ki a leírást, majd szavazz. Az új cím legyen olvasható.
- [ ] Öt szavazat után zárd le a képernyőt. Feloldás után ugyanabban a böngészőlapon frissíts. A hatodik film következzen.
- [ ] Fejezd be a tízfilmes kört, ellenőrizd az ajánlásokat, majd kérj új válogatást. Próbáld ki mobilinternettel is.

### Két külön készüléken

- [ ] Zárd be a vendég böngészőlapját játék közben. Házigazdaként térj vissza a váróba és távolítsd el a vendéget. A meghívóval utána újra be lehessen lépni.
- [ ] Küldd el a meghívót a másik játékosnak. Eltérő műfajokkal is ugyanazt a tíz filmet kell látnotok azonos sorrendben.
- [ ] Az egyik készüléken válts Wi-Fi és mobilinternet között. Visszacsatlakozás után ne vesszen el és ne ismétlődjön szavazat. Ehhez mindkét hálózatról elérhető cím kell.
- [ ] Ellenőrizzétek, hogy az utolsó szavazat után ugyanaz a legfeljebb három ajánlás és a helyes szavazatrészletek jelennek meg. Indítsatok új kört ugyanazzal a meghívóval.
- [ ] Jegyezzétek fel, ha lassúnak érződik egy lépés, kényelmetlen egy gomb vagy egy leírás másik filmre illik. Hiba esetén segít a készülék, böngésző, hálózat, filmcím és az utolsó lépés megadása.
