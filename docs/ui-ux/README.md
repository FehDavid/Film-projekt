# Filmest – UI/UX fejlesztési terv

[Vissza a projektleíráshoz](../../README.md) · [Korábbi katalógusmérések](../katalogus-5000/teszteles.md)

A cél a jelenlegi arculat megtartása mellett gyorsabbnak érződő, könnyebben kezelhető felület és mozis hangulatú eredményhirdetés. **Egyszerre egy feladaton dolgozunk.**

## Haladás

| Sorszám | Feladat | Állapot |
|---|---|---|
| 1. | Pulse to confirm | Kész |
| 2. | Expand the same element | Kész |
| 3. | Crossfade icons with blur | Kész |
| 4. | Reveal with masks | Kész |
| 5. | Stage the focus | Kész |
| 6. | Fitts's Law | Kész |
| 7. | A nyertes film mozis bemutatása | Kész |
| 8. | Doherty Threshold és teljes ellenőrzés | Folyamatban |
| 9. | Csatlakozás négybetűs szobakóddal | Kész |

### Mikor léphetünk tovább?

1. Mérd fel az aktuális működést. Az első kódmódosítás előtt rögzítsd a 8. pont szerinti kiinduló méréseket.
2. Csak a soron következő feladat állapotát állítsd „Folyamatban” értékre. A későbbi feladatokhoz még ne nyúlj.
3. Végezd el a változtatásokat, majd futtasd a kapcsolódó automatizált és böngészős próbákat. A hibákat javítsd és teszteld újra.
4. Csak az igazoltan teljesült pontokat pipáld ki. A sikertelen vagy elmaradt próba maradjon üres. A feladat alatt rögzítsd a dátumot, a változásokat, a tesztkörnyezetet és a tényleges eredményeket.
5. Ha minden feltétel teljesült, állítsd a feladatot „Kész” állapotúra. **Állj meg, és várd meg a felhasználó jóváhagyását a következő feladathoz.**

### Közös szabályok

- Marad a jelenlegi színvilág és tipográfia. Használd a meglévő React-komponenseket, natív CSS-t és Lucide ikonokat.
- A dekoratív mozgásokat csak a `prefers-reduced-motion: no-preference` beállítással engedélyezd. Mozgás nélkül is látszódjon minden állapotváltozás.
- A művelet azonnal induljon, az animáció ne blokkolja a navigációt. Minden érintett képernyőt próbálj ki érintéssel, egérrel és billentyűzettel.
- A filmválogatás, a pontozás és az adatbázis működése maradjon változatlan. Push és élesítés csak külön engedéllyel történhet.

## 1. Pulse to confirm – Kattintások visszajelzése

**Cél** – A felhasználó rögtön lássa, melyik választását fogadta el a felület.

### Megvalósítás

- [x] A játékmód, műfaj, ismertség és a négy szavazatgomb kiválasztásakor egyszeri, 150–200 ms-os CSS-animáció fusson. A `transform: scale()` legfeljebb 3–4%-kal növelje meg az elemet.
- [x] A Kezdés és a Tovább gomb finom lenyomással reagáljon. A meghívó másolásánál csak sikeres másolás után jelenjen meg a megerősítés.

### Elfogadási feltételek

- [x] Gyors választás és visszavonás után is a tényleges kijelölés látszik. Nincs beragadt mobilos kiemelés vagy elmozduló szomszédos gomb.
- [x] Egy kattintás egy műveletet indít. Dupla érintésre sem mentődik két szavazat, a továbblépés azonnal indul.
- [x] Letiltott vágólap és sikertelen másolás esetén a kézi másolás útmutatója jelenik meg sikerjelzés nélkül.

### Ellenőrzés – 2026. december 17.

A játékmód, a műfaj, az ismertség és a szavazat új kijelölésekor a gomb egyszer 103%-ra nő, majd visszaáll. A teljes CSS-animáció 180 ms. A visszavonás megszünteti a pulzust, visszalépéskor a korábbi kijelölés mozdulatlan. A Kezdés, a Tovább és a Szavazás befejezése 100 ms alatt 98%-ra zsugorodik. A kattintás azonnal végrehajtja a műveletet. Csökkentett mozgásnál a kijelölés és a másolás szöveges visszajelzése animáció nélkül is megmarad.

- A TypeScript-ellenőrzés és a production build sikerült. A munkamenet, a szobák, az állapotfrissítés, a szavazás és az eredmények 77 kapcsolódó tesztje sikeres, kihagyás nélkül.
- Chrome 159.0.8154.59 és Edge 159.0.4402.55 böngészőben egyaránt három egyéni és három kétfős, tízfilmes kör futott. Asztali nézetben (1366 × 768) egeret és billentyűzetet, emulált mobilon (360 × 800) érintést használtunk. Mindkét böngészőben volt csökkentett mozgású próba is.
- Ellenőriztük a gyors váltást, a műfaj visszavonását, a három műfajos korlátot, a visszalépést, mind a négy szavazatot és a szomszédos gombok helyét. Dupla érintés és dupla kattintás mellett is tíz különböző filmre jutott tíz mentés játékosonként. A két résztvevő azonos sorrendet látott.
- Két hibát javítottunk a próbák során. A gomb széle lenyomás közben is kattintható marad, mindkét böngészőben kilencből kilenc szélső kattintás sikerült. Érintéskor a visszajelzés már az ujj lehelyezésekor elindul. Megszakításkor a gomb visszaáll és a képernyő helyben marad.
- A vágólap API válaszait szimuláltuk. Függőben lévő másoláskor nincs ismételt írás és eltűnik a korábbi sikerjelzés. Csak sikeres írást követően jelent meg a „Link másolva.” szöveg és a pulzus.
- **Kiegészítés, 2026. december 18.** A Másolás gomb a `writeText` hiányakor vagy hibájakor a kijelölt link másolását is megpróbálja a böngésző `copy` parancsával. Chrome-ban és Edge-ben mindhárom esetben visszaolvastuk a teljes meghívót a vágólapról. Csak mindkét írási lehetőség sikertelenségekor marad kijelölve a link kézi másoláshoz.

A helyi böngészős próbát a projekt gyökeréből a `node_modules\.bin\tsx.cmd --tsconfig server/tsconfig.json outputs/catalog-5000/browser/pulse-lab.mjs checks` parancs indítja. A méréshez a `checks` helyén új mérésnevet kell megadni. Az `outputs/catalog-5000` könyvtár gitből kizárt helyi fájlokat tartalmaz, köztük a katalógus másolatát, a Playwrightot és a `pulse-checks.mjs` próbáit.

#### Az 1. feladat visszamérése

A 8. pontban rögzített helyi környezetben azonos eljárással ismételtük meg a mérést. A nyers adatok a `pulse-pulse-confirm.json` fájlban vannak. A 8. pont záró oszlopa a hetedik fejlesztés utáni mérésnek marad fenn.

| Művelet | Kiinduló p95 | 1. feladat után, p95 |
|---|---:|---:|
| Választások első látható visszajelzése, becslés | 15,4 ms | 17,5 ms |
| Műfaj kijelölése | 15,4 ms | 17,5 ms |
| Kattintástól a pulzus végéig | nem volt pulzus | 188,1 ms |
| Kezdéstől a műfajok megjelenéséig | 14,7 ms | 7,1 ms |
| Tovább gombtól az ismertségi lehetőségekig | 14,1 ms | 7,1 ms |
| Következő film megjelenése áttűnéssel együtt | 146,2 ms | 146,3 ms |

A leghosszabb mért pulzus a kattintástól 188,4 ms alatt fejeződött be. Hideg gyorsítótárral az első játékmódválasztás 4,3 ms után látszott, a pulzus 185 ms után ért véget. A JS mérete 288, a CSS mérete 691 bájttal nőtt tömörítés előtt. A körönkénti Chrome TaskDuration p95 értéke 25,83 ms, a használt JS-memóriáé 54,81 MiB volt. A mért körökben nem volt ismételt poszterkérés.

## 2. Expand the same element – Folyamatos kibontás

**Cél** – A néző a részletek megnyitásakor és bezárásakor is követni tudja, hol tartott.

### Megvalósítás

- [x] A filmleírás és a részletes szavazatok saját helyükön nyíljanak ki és csukódjanak össze. A 200–280 ms-os átmenet a tartalom tényleges magasságához igazodjon.
- [x] A „Hogyan működik?” és a megerősítő ablakok nyitásakor és bezárásakor használj finom áttűnést. Őrizd meg a natív fókuszkezelést.
- [x] A várószobában az új játékos sora nyíljon ki, a távozóé csukódjon össze. A távozó sor műveletei azonnal váljanak inaktívvá.

### Elfogadási feltételek

- [x] A hosszú leírás végig olvasható. Gyors nyitás és zárás közben sincs váratlan görgetés, levágott tartalom vagy láthatatlan kattintási akadály.
- [x] Több vendég egyidejű érkezése és távozása után minden böngésző a helyes névsort mutatja.
- [x] Billentyűzettel is működik a nyitás és a bezárás. A párbeszédablak bezárásakor a fókusz visszatér a megnyitó gombra, ha az még elérhető.

### Ellenőrzés – 2026. december 17.

A filmleírás és a szavazatok a natív `details` elemben maradnak. A tartalom magasságához igazodó CSS-átmenet nyitáskor 240 ms, csukáskor 220 ms. Az asztali filmkártya csak a saját görgethető területét igazítja a kibontás végén. A párbeszédablakok és hátterük 180 ms alatt tűnnek át. A bezárás azonnal visszaadja a fókuszt, a megerősített művelet nem vár az áttűnésre. Csökkentett mozgásnál nincs animáció. A szükséges CSS-funkciók hiányában a részletek a böngésző natív működését követik.

- Chrome 159.0.8154.59 és Edge 159.0.4402.55, helyi production build, elkülönített 4991 filmes adatbázis, helyi tesztképek. Asztali nézetben 1366 × 768, emulált érintéssel 360 × 800, átméretezéskor 844 × 390 képpont. Egér, érintés, Enter, Space, Escape és Tab használatával is ellenőriztük a felületet.
- A rövid és a több képernyőnyi tesztleírás végig olvasható volt. A 42 ms-onként ismételt nyitás és csukás után a lap helyzete változatlan maradt, a nyitósor kattintható volt. Átméretezéskor a nyitott állapot megmaradt. A filmváltás a kibontás közben is azonnal elindult.
- A súgó és a megerősítő ablakok bezárásakor a fókusz visszatért az elérhető megnyitó gombra. A távozó vendég eltávolítására nyitott ablak magától bezárult. Dupla megerősítésre egyetlen eltávolítási kérés indult.
- Négy vendég párhuzamos belépése és három kilépése után minden bent maradt böngészőben egyezett a névsor és a sorrend. A belépő sorok 240 ms alatt nyíltak ki. A távozó sorok a 220 ms-os összecsukás kezdetétől inaktívak voltak. Frissítés és új kör után ismét egyeztek a névsorok.
- A TypeScript-ellenőrzés, a production build, mind a 77 kapcsolódó teszt és az 1. feladat 12 böngészős próbája sikerült.

#### A 2. feladat visszamérése

A kattintástól a magasságváltozás végét jelző `transitionend` eseményig mértünk a helyi asztali nézetben. Öt bemelegítés után műveletenként 50 mintából a 48. rendezett érték adja a p95-öt. A 8. pontban rögzített 7,1 ms az eredeti, animáció nélküli megjelenést mérte.

| Böngésző | Tartalom | Nyitás p95 | Zárás p95 |
|---|---|---:|---:|
| Chrome | Filmleírás | 250,9 ms | 222,6 ms |
| Chrome | Tíz szavazat | 249,7 ms | 222,1 ms |
| Edge | Filmleírás | 250,3 ms | 222,8 ms |
| Edge | Tíz szavazat | 249,7 ms | 222,2 ms |

Az első gyorsított tízfős próbában az egy címről érkező lekérések elérték a helyi szerver korlátját (HTTP 429). A megismételt próbában tíz játékos filmenként hét másodpercet várt a mentés előtt. A két- és tízfős körök mindkét böngészőben végigmentek, a szerver beállításai változatlanok.

A helyi Playwright-próbákhoz és mérésekhez a gitből kizárt `outputs/catalog-5000/browser` könyvtárban található az `expand-lab.mjs`, az `expand-checks.mjs` és a négy `expand-*.json` mérési fájl. A mérés a projekt gyökeréből PowerShellben így ismételhető meg.

```powershell
$env:BENCH = '1'
node_modules\.bin\tsx.cmd --tsconfig server/tsconfig.json outputs/catalog-5000/browser/expand-lab.mjs checks
```

## 3. Crossfade icons with blur – Animált ikonváltások

**Cél** – Az ikon és a szöveg ugyanazt az állapotot jelezze.

### Megvalósítás

- [x] Sikeres másoláskor a másolás ikonja pipára váltson. A filmleírás és a szavazatrészletek nyila kövesse a nyitott vagy zárt állapotot.
- [x] A várakozó játékosnál a szerver visszaigazolása után jelenjen meg a kész állapot pipája. A betöltésjelző finoman jelenjen meg és tűnjön el.
- [x] Használj állandó méretű ikonterületet, 150–200 ms-os áttűnést és legfeljebb 2–3 px elmosást. Maradjanak meg a szöveges állapotjelzések.

### Elfogadási feltételek

- [x] Gyors váltás, sikertelen kérés és újracsatlakozás után is helyes az ikon és a szöveg.
- [x] Az ikoncsere nem mozdítja el a környező elemeket. Kis képernyőn, csökkentett mozgással is felismerhető mindkét állapot.

### Ellenőrzés – 2026. december 18.

A Lucide ikonok 180 ms alatt váltanak, legfeljebb 2 px elmosással. A másolás és a nyilak 18 × 18 px, a játékosjelzések 16 × 16 px helyet foglalnak. A szövegek és a natív vezérlők megmaradtak. A dekoratív ikonokat a képernyőolvasó kihagyja. Csökkentett mozgás mellett a váltás azonnali, elmosás és forgás nélkül.

- A meghívó másolásánál a pipa csak sikeres írás után jelent meg. Függőben lévő, elutasított és sikertelen írásnál a másolás ikonja látszott. A vágólap válaszait szimuláltuk.
- A filmleírás és a szavazatrészletek nyila a natív `open` állapotot követi. Enter, Space és 30 ms-onkénti gyors váltás után is egyezett az ikon a tartalommal. A nyitósor és a másolás gomb mérete az ikonváltáskor változatlan maradt.
- A késleltetett és a szimulált HTTP 503 hibával végződő beküldés alatt az óra maradt látható. A szerver által elfogadott választás és a szavazás befejezése után pipa, kihagyáskor körbe foglalt mínusz jelent meg.
- A tízfős szobában megszakítottuk a házigazda kapcsolatát. Mind a kilenc vendég beküldte a választását. Automatikus visszacsatlakozáskor oldalfrissítés nélkül kilenc pipa és egy óra jelent meg, az ikonok helye és mérete változatlan maradt. Külön ellenőriztük a szavazási állapot visszaállítását újratöltés után.
- Gyors válogatásnál a 250 ms-os küszöb előtt nem jelent meg jelző. Késleltetett válasznál a 32 × 32 px-es jelző megjelent, majd siker és hiba esetén is eltűnt. Az áttűnő réteg nem fogott el kattintást.

#### A 3. feladat visszamérése

Helyi production buildet, az elkülönített 4991 filmes katalógust és helyi tesztképeket használtunk. Asztali nézetben (1366 × 768) és 320, 360, 390, 430 px széles emulált mobilnézetekben teszteltünk, hosszú becenevekkel is. A filmleírás nyilánál a kattintástól az áttűnés `transitionend` eseményéig mértünk. Öt bemelegítés után irányonként 50 mintából számoltunk p95-öt.

| Böngésző | Nyíl váltása nyitáskor, p95 | Nyíl váltása záráskor, p95 |
|---|---:|---:|
| Chrome 159.0.8154.59 | 189,4 ms | 187,4 ms |
| Edge 159.0.4402.55 | 196,4 ms | 187,3 ms |

A CSS-átmenet minden mintában 180 ms volt. A TypeScript-ellenőrzés, a production build, mind a 77 kapcsolódó teszt és az 1–2. feladat böngészős próbái sikerültek. Az egyéni, két- és tízfős körök mindkét böngészőben végigmentek.

A helyi tesztprogramok és a nyers mérések a gitből kizárt `outputs/catalog-5000/browser` könyvtárban találhatók (`icon-lab.mjs`, `icon-checks.mjs`, `icons-*.json`). A `BENCH=1` környezeti változó a teljesítménymérést kapcsolja be, a `TEN=1` a külön tízfős visszacsatlakozási próbát indítja.

## 4. Reveal with masks – Mozis megjelenés

**Cél** – A főoldal és az első film kapjon látványos belépőt, a további szavazás maradjon gyors.

### Megvalósítás

- [x] A moziterem képét az első megjelenéskor 400–500 ms alatt fedd fel CSS `clip-path` és áttűnés segítségével.
- [x] Az első film belépője 250–350 ms legyen. A további kártyák tartsák meg a jelenlegi, körülbelül 140 ms-os váltást.
- [x] A poszter betöltése után finoman jelenjen meg. A felfedés legyen újrahasználható a 7. feladatban, az alapstílus animáció nélkül is mutassa a tartalmat.

### Elfogadási feltételek

- [x] A főoldal azonnal használható, a képek megtartják arányaikat. Lassú letöltéskor nincs villogás, hibás kép helyén megjelenik a helyettesítő grafika.
- [x] Egy teljes tízfilmes körben csak az első kártyán fut a hosszabb belépő. A további váltások megfelelnek a 8. pont időcéljának.

### Ellenőrzés – 2026. december 18.

A közös `cinema-reveal` CSS-animáció a kép közepétől nyílik felfelé és lefelé. Időtartamát, kezdeti kivágását és átlátszóságát a `--reveal-duration`, `--reveal-inset` és `--reveal-opacity` változók szabályozzák. A 7. feladat ugyanezt az animációt használhatja. A moziterem 450 ms-os belépője az első sikeres képbetöltéskor indul. Visszalépéskor a kép már azonnal látható.

- Az új válogatás első filmje 280 ms-os belépőt kapott, a többi kilenc kártya megtartotta a 140 ms-os áttűnést. Frissítéskor és automatikus újracsatlakozáskor a hosszú animáció nem ismétlődött. Új körben ismét lefutott. A folyamatjelző és a szavazógombok a maszkon kívül maradnak.
- A poszter 180 ms alatt jelenik meg a 2:3 arányú keretben. A mobilos kis kép hibájánál a nagy felbontású kép töltődött be. Két hibás méretnél a helyettesítő grafika maradt látható. A próba során talált ismételt képkérést javítottuk. Az előtöltéskor már sikertelen méreteket a szavazókártya ugyanabban a körben nem kérte le újra.
- A moziterem képének 1250 ms-os késleltetése mellett azonnal lehetett játékmódot választani. A poszter 2200 ms-os késleltetésével is használható volt az első kártya a 800 ms-os várakozási korlát után. Az előző film későn érkező képe nem került a következő filmre. Csökkentett mozgás mellett nem indult felfedés vagy poszteráttűnés.

A Chrome 159.0.8154.59 és az Edge 159.0.4402.55 helyi próbái a 320 × 568, 360 × 800, 390 × 844, 430 × 932, 844 × 390, 768 × 1024, 1366 × 768 és 1920 × 1080 px-es nézeteket fedték le. A mobilos érintés emulált volt. A főoldal és az első kártya felfedésének elején, közben és végén 24 képernyőkép készült a két böngészőben, asztali és mobilnézetben. A maszk változása közben a mért keretek mérete és helye állandó maradt.

A TypeScript-ellenőrzés, a production build, mind a 77 kapcsolódó automatizált teszt és az 1–3. feladat böngészős próbái sikerültek. Az egyéni, kétfős és tízfős körök Chrome-ban és Edge-ben is végigmentek.

#### A 4. feladat visszamérése

A 8. pont helyi Chrome-környezetében, az 4991 filmes tesztkatalógussal, a külső képek helyett helyi tesztképpel futott egy hideg, öt bemelegítő és 50 mért tízfilmes kör. A késleltetéseket és képhibákat külön szimuláltuk. A mérőprogram megvárta minden kártya és poszter animációjának végét. A méréssel párhuzamosan más böngészős próbák is futottak.

| Művelet | Mért p95 | Cél |
|---|---:|---:|
| Választás első látható reakciója, becslés | 14,9 ms | < 100 ms |
| Főoldal LCP | 120 ms | < 2500 ms |
| Első film a válogatás indításától, poszterrel együtt | 347,2 ms | < 2000 ms |
| Következő kártya a Tovább gombtól | 153 ms | < 300 ms |
| Következő kártya a poszter áttűnésének végéig | 187,7 ms | < 300 ms |

Az 50 első és 450 további kártyán a böngésző által jelzett animációs idő minden alkalommal 280, illetve 140 ms volt. A teljes továbblépés leglassabb mért értéke 188,1 ms. Hideg gyorsítótárral a főoldal LCP értéke 392 ms, az első film teljes megjelenése 382,1 ms volt. Körönként egy moziteremkép és tíz poszter érkezett, ismételt letöltés nélkül. A hideg körben hat 25 ms-nál hosszabb képkockaközt mértünk. Az 50 bemelegített körből 49-ben egy sem, egyben egy ilyen volt.

A részletes eredmények helyben a gitből kizárt `outputs/catalog-5000/browser` könyvtárban találhatók. A `reveal-perf.json` a nyers mintákat, a `reveal/` a képernyőképeket tartalmazza. A próbák a `reveal-lab.mjs` (külön `chrome` és `edge` futás), a `reveal-group-lab.mjs`, a `reveal-connection-lab.mjs` és a `reveal-perf.mjs` programmal ismételhetők meg.

## 5. Stage the focus – A figyelem irányítása

**Cél** – A választás és a következő teendő egy pillantással felismerhető legyen.

### Megvalósítás

- [x] Egységesen emeld ki a kiválasztott játékmódot, műfajt, ismertséget és szavazatot. A kijelölt műfajok mellé kerüljön pipa.
- [x] A Tovább és a Kör indítása gomb akkor kapjon hangsúlyt, amikor használhatóvá válik. A vizuális átmenetek 150–220 ms-ig tartsanak.
- [x] A megerősítő ablak mögötti hátteret enyhén sötétítsd és mosd el. Különüljön el a kijelölés, az egérmutató alatti állapot és a billentyűzetes fókusz.

### Elfogadási feltételek

- [x] Új kör kezdetén a Thriller és minden más műfaj azonos alapállapotú. Érintés, visszavonás és várószobából újraindítás után is helyes a kijelölés.
- [x] Szín nélkül is felismerhető a kiválasztott lehetőség, a három műfajos korlát és a gombok elérhetősége.
- [x] Nyitott párbeszédablak mögött sem kattintással, sem billentyűzettel nem aktiválható másik művelet.

### Ellenőrzés – 2026. december 18.

A négy választócsoportban 2 px-es belső keret jelzi a kijelölést, külső keret a billentyűzetes fókuszt, aláhúzás az egérrel történő rámutatást. A kijelölt műfajok pipát kapnak. Három választásnál a többi kilenc sor szaggatott vonallal jelenik meg, a számláló alatt pedig útmutató segíti a cserét. A Tovább, a Szavazás befejezése és a Kör indítása gomb letiltva szaggatott keretű, engedélyezve kitöltött. A színátmenet 180 ms, csökkentett mozgásnál az állapot azonnal megjelenik.

A TypeScript-ellenőrzés, a production build és mind a 77 kapcsolódó automatizált teszt sikerült. Az első négy feladat böngészős ellenőrzései, köztük a két- és tízfős körök és a visszacsatlakozás is sikerültek.

A helyi próbák Chrome 159.0.8154.59 és Edge 159.0.4402.55 böngészőben futottak. Böngészőnként hét egyéni próba fedte le az egeret, a billentyűzetet, a 320, 360, 390 és 430 px széles emulált érintőképernyőket, a csökkentett mozgást, a szürkeárnyalatos megjelenítést és az emulált kényszerszíneket.

- Mind a 12 műfaj, köztük a Thriller is, azonos alapállapotból indult. Visszavonáskor eltűnt a pipa, negyedik műfajt nem lehetett hozzáadni. Visszalépéskor megmaradtak a választások, a várószobából újraindított körben mindhárom játékos üres kijelölést kapott.
- Az első próbán a Dokumentumfilm felirat 320 és 360 px szélességnél rossz helyen tört meg. A pipa helyét megtartva a felirat felhasználhatja a jobb oldali szabad helyet. Az ismételt próbákon minden felirat egy sorba fért, a gombok helye és mérete kijelöléskor változatlan maradt.
- Az első vendég belépése engedélyezte a körindítást, az utolsó távozása letiltotta. Szavazatmentés közben a Tovább letiltva maradt. Szimulált HTTP 503 után megmaradt a szavazat, az ismételt mentés a következő filmre vitt.
- Mind a hat szobaművelet megerősítésénél 3 px-es elmosás és enyhe sötétítés jelent meg. A Mégse kapta a fókuszt. Tab és Shift+Tab használatával, közvetlen fókuszálással, kattintással és érintéssel sem lehetett háttérműveletet elérni. Escape vagy Mégse után a fókusz visszatért a nyitógombra.

#### Az 5. feladat visszamérése

Helyi Chrome-ban, 1366 × 768 px-es nézetben a Thriller kijelölését és visszavonását mértük. Az első műveletpár és öt bemelegítés után irányonként 50 mintát vettünk. Két egymást követő képkocka alapján becsültük az első kirajzolást. A teljes időbe a műfajgomb és a Tovább összes animációja beleszámított. Ezek a műveletek helyiek, szerverkérést nem indítanak.

| Művelet | Első reakció p95 | Teljes átmenet p95 |
|---|---:|---:|
| Kijelölés és a Tovább engedélyezése | 8,2 ms | 194,6 ms |
| Visszavonás és a Tovább letiltása | 7,7 ms | 194,4 ms |

A böngésző minden mért átmenetre 180 ms időtartamot jelzett. A korábbi pulzuspróba az új háttérátmenetet olvasta ki elsőként. Az animáció neve alapján megismételt ellenőrzés mind a 12 esetben sikerült. A két böngésző közös futásakor a 13. egyéni kör elérte a helyi API kéréskorlátját (HTTP 429). Az Edge teljes próbája külön tesztszerveren sikerült. A korlát változatlan.

A helyi mérőprogramok és eredmények a gitből kizárt `outputs/catalog-5000/browser` mappában találhatók. A `focus-lab.mjs` külön `chrome` és `edge` futással ismételhető meg. A `focus-perf.mjs chrome` mérés nyers mintáit a `focus-perf.json` tartalmazza.

## 6. Fitts's Law – Mobilos használhatóság

**Cél** – Egy kézzel is kényelmes és pontos legyen a kezelés.

### Megvalósítás

- [x] Mérd fel az érintési területeket. A cél legalább 44 × 44 px, a gyakori mobilos műveleteknél legalább 48 px gombmagasság.
- [x] Igazítsd a szavazógombok térközeit és a Tovább gomb helyét a képernyőmérethez. A teljes filmleírás-nyitósor legyen érinthető.
- [x] Legyen könnyen elérhető a meghívó másolása. Az Eltávolítás és a Szoba törlése különüljön el a gyakori műveletektől.

### Elfogadási feltételek

- [x] Ellenőrizd a 320 × 568, 360 × 800, 390 × 844, 430 × 932, 844 × 390, 768 × 1024, 1366 × 768 és 1920 × 1080 px-es nézetet. Rögzítsd az érintési területek mért méretét.
- [x] Nincs vízszintes túlcsordulás, takarás vagy átfedés hosszú filmcímekkel és becenevekkel sem.
- [x] Elforgatás után is látszik az aktuális film, elérhetők a műveletek és megmarad a választás.

### Ellenőrzés – 2026. december 18.

A szavazógombok álló telefonon két sorban, fekvő telefonon egy sorban jelennek meg. A Tovább és a Szavazás befejezése a gombok alatt, telefonon teljes szélességben marad. Kis magasságnál a poszter kevesebb helyet foglal. Hosszú cím vagy nyitott leírás esetén a telefonon az oldal együtt görgethető a vezérlőkkel. Keskeny nézetben a Másolás a link alá került. A résztvevők mellett nagyobb térköz, a Szoba törlése előtt külön elválasztó vonal van.

#### A 6. feladat visszamérése

Helyi production build, Chrome 159.0.8154.59 és Edge 159.0.4402.55, elkülönített 4991 filmes tesztkatalógus, helyi tesztképek. A mobilos és táblagépes nézeteket, az érintést és a forgatást emuláltuk. A két böngészőben azonos méreteket kaptunk. A táblázat a nyugalmi állapotú célterületek szélességét és magasságát mutatja CSS-pixelben.

| Nézet | Szavazógomb előtte | Szavazógomb utána | Térköz utána | Tovább utána | Miről szól? utána | Másolás utána |
|---|---|---|---|---|---|---|
| 320 × 568 | 142,5 × 48 | 140 × 48 | 8 | 288 × 48 | 264 × 48 | 288 × 48 |
| 360 × 800 | 162,5 × 48 | 159,5 × 48 | 9 | 328 × 48 | 304 × 48 | 328 × 48 |
| 390 × 844 | 177,5 × 48 | 174,1 × 48 | 9,75 | 358 × 48 | 334 × 48 | 358 × 48 |
| 430 × 932 | 197,5 × 48 | 193,6 × 48 | 10,75 | 398 × 48 | 374 × 48 | 398 × 48 |
| 844 × 390 | 199,8 × 52 | 192 × 52 | 12 | 804 × 48 | 639,6 × 48 | 118,5 × 48 |
| 768 × 1024 | 180,8 × 52 | 173 × 52 | 12 | 272 × 48 | 490,6 × 48 | 118,5 × 48 |
| 1366 × 768 | 218,8 × 52 | 211 × 52 | 12 | 272 × 48 | 577 × 48 | 118,5 × 48 |
| 1920 × 1080 | 218,8 × 52 | 211 × 52 | 12 | 272 × 48 | 577 × 48 | 118,5 × 48 |

Korábban a szavazatok között 1 px volt a térköz, a szavazás Tovább gombja 272 × 45,6 px, a Másolás 118,5 × 46 px, a leírás nyitósora 44 px magas volt. A fejléc kezdőlaplinkje 25,6–28,8 px-ről 44 px-re nőtt. A Kezdés 208 × 45,6 px-ről 208 × 48 px-re, az Eltávolítás 83,6 × 44 px-ről 91,6 × 48 px-re változott.

- Mindkét böngészőben nyolc nézet és nézetenként 12 állapot vizsgálata sikerült (192/192). A mért vezérlők legalább 44 × 44 px-esek, a gyakori műveletek legalább 48 px magasak. A 24 karakteres becenév korábban kilógott a megerősítés fejlécéből, a szóköz nélküli leírás vízszintes túlcsordulást okozott. A javítás után a 96 karakteres, szóköz nélküli filmcímmel is elérhető maradt a teljes nyitósor. A két szélétől 2 px-re koppintva is működött.
- Az érintőképernyőt emuláló böngésző a gombok közé eső érintést a szomszédos gombra irányította. Az eredeti érintési hely ellenőrzése után a köztes sávban megmaradt az előző választás, a gombszélek közelében mind a négy szavazat kiválasztható volt.
- Öt emulált eszközméreten, nyitott és csukott leírással, mindkét irányban összesen 40 egyéni forgatási próba sikerült. A táblagépen a belső görgetés miatt eltűnő filmcím is újra látható. A választás és a leírás állapota megmaradt, a kártya nem indult újra, új kérés nem érkezett. A háromfős szobában mindkét böngészőben sikerült a forgatás utáni szavazatmentés és továbblépés.
- A TypeScript-ellenőrzés, a production build, mind a 77 kapcsolódó teszt és az 1–5. feladat böngészős próbái sikerültek. Az egyéni, két- és tízfős körök, a dupla érintés, az egér, a billentyűzet, a csökkentett mozgás és a visszacsatlakozás ellenőrzése is megtörtént.

A helyi mérőprogramok a gitből kizárt `outputs/catalog-5000/browser` mappában találhatók. A `touch-lab.mjs checks` az elrendezéseket és a háromfős szobát, a `rotate-lab.mjs checks` az érintési pontokat és a forgatást ellenőrzi. A nyers méréseket a `touch-before-*.json` és a `touch-after-*.json` fájlok tartalmazzák.

## 7. A nyertes film mozis bemutatása

**Cél** – Az eredményhirdetés a szavazás tényleges eredményét emelje ki egyéni és társas módban is.

### Megvalósítás

- [x] Használd a 4. pont felfedését és a már betöltött posztereket. A rangsor a meglévő eredményszámításból származzon.
- [x] Az animáció csak az adott kör eredményének első megjelenésekor induljon. Frissítés és újracsatlakozás után a kész eredmény jelenjen meg.
- [x] Az alábbi időzítéssel, egymást részben átfedve jelenítsd meg a rendelkezésre álló elemeket.

| Idő a megjelenés kezdetétől | Esemény |
|---|---|
| 0–150 ms | A háttér finoman elsötétedik |
| 100–300 ms | Megjelenik az eredményhez illő felirat |
| 200–500 ms | Láthatóvá válik az első helyezett vagy helyezettek posztere |
| 350–600 ms | Megjelenik a cím, az értékelés és a szavazatok |
| 500–800 ms | Megjelennek a további helyezettek, ha vannak |

| Eredmény | Felirat és viselkedés |
|---|---|
| Közös győztes | „Ma este ezt nézitek” |
| Holtverseny | „Holtverseny az első helyen” és azonos kiemelés minden megjelenített első helyezettnek |
| Részleges egyezés | „Ezek állnak a legközelebb a közös választáshoz” |
| Nincs megfelelő film | Üres eredmény és új válogatási lehetőség, győztesanimáció nélkül |
| Egyéni ajánlás | „A te válogatásod” |

### Elfogadási feltételek

- [x] Mind az öt állapotot ellenőrizd, köztük az egy-, két- és háromfilmes listákat. Minden résztvevő azonos sorrendet lát, a holtverseny és a listára kerülés magyarázata megmarad.
- [x] A bemutató legfeljebb 800 ms. A hiányzó vagy lassú poszter nem késlelteti az eredmény elolvasását és a gombok használatát.
- [x] Frissítéskor és visszacsatlakozáskor nincs ismételt bemutató. Új körben ismét működik.

### Ellenőrzés – 2026. december 18.

A főcím a szavazás eredményét jelzi három találat esetén is. Az egyéni lista a meglévő eredményszámítást, a társas lista a szobától kapott sorrendet és helyezéseket használja. Minden első helyezett egyszerre és azonos méretű poszterrel jelenik meg. A cím, a filmadatok, az IMDb-értékelés és a szavazatok mellett megmaradt a lenyitható leírás vagy szavazatlista. Üres eredménynél rögtön elérhető az Új válogatás, illetve a házigazdának az Új kör.

A háttér 0–150 ms, a felirat 100–300 ms, az első helyezettek posztere 200–500 ms, az adatok 350–600 ms között jelennek meg. A további helyezettek 500–760 ms között érkeznek, így 40 ms marad a 800 ms-os határig. Ha minden megjelenített film első, a bemutató 600 ms-nál véget ér. A részletek megnyitása azonnal befejezi a bemutatót. Üres listánál és csökkentett mozgásnál a kész állapot látszik.

- Helyi Chrome 159.0.8154.59 és Edge 159.0.4402.55 böngészőben mind az öt állapotot, az egy-, két- és háromfilmes listákat, valamint a két és három első helyezettes holtversenyt is ellenőriztük. Négy azonos pontszámú filmnél az eredeti sorrend döntött a listára kerülésről. A két-, öt- és tízfős körökben minden játékos ugyanazt a sorrendet látta.
- **Kiegészítés, 2026. december 18.** Egyéni és társas módban az azonos helyezésű filmek közül a magasabb IMDb-értékelésű jelenik meg feljebb. Azonos értékelésnél megmarad az eredeti sorrend. A pontszám nélküli filmek a saját helyezésükön belül a többiek után következnek. A szavazatok, a közös helyezés és a három film kiválasztása változatlan. A kétfős próbában mindkét böngészőben egyezett a házigazda és a vendég sorrendje két és három holtversenyes első helyezettnél is.
- Új körben újra lefutott a bemutató. Újratöltéskor, már megjelent eredményhez visszacsatlakozva és a kapcsolat megszakadása alatt lezárult körbe visszatérve a kész lista jelent meg. Az automatizált teszt az újracsatlakozással egy időben zajló szobafrissítést is lefedi.
- A 6. pont nyolc nézetében egérrel, billentyűzettel és emulált érintéssel vizsgáltuk az elrendezést. A 390 × 844 és 1366 × 768 px-es felvételeken hat időpontban ellenőriztük az áttűnéseket. A kártyák és a poszterek számára fenntartott hely mérete végig állandó maradt.
- A 2,2 másodperccel késleltetett, hibás vagy hiányzó képnél megjelent a műfaj szerinti helyettesítő grafika. A későn érkező kép és IMDb-adat sem indította újra a bemutatót. Elforgatáskor a felület kezdetben három nagyobb képet kért, két hibás képméretnél újra próbálkozott az eredeti címmel. A körben használt képcímek és a sikertelen betöltések megőrzése után mindkét böngészőben **0 új poszterkérés** indult az eredménynél, normál használat, elforgatás és a képhibák esetén is.
- A gyorsított öt- és tízfős próbák egymás után elérték a helyi szerver kéréskorlátját (HTTP 429). Külön tesztfutásokban, tíz résztvevőnél filmenként tíz másodperces szavazási idővel mindkét böngészőben sikerültek. A szerver korlátai változatlanok.
- A TypeScript-ellenőrzés, a production build, mind a 78 kapcsolódó automatizált teszt és az 1–6. feladat böngészős próbái sikerültek.

#### A 7. feladat visszamérése

Chrome-ban, 1366 × 768 px-en, normál mozgással, az 4991 filmes helyi tesztkatalógusból rögzített tíz filmmel és külső képek helyett helyi tesztképpel mértünk. Egy hideg kör és öt bemelegítés után 50 egyéni kört vizsgáltunk. Minden körben egy első és két további helyezett volt. Az utolsó kattintástól két képkockával becsültük az első kirajzolást, a bemutató végéhez megvártuk az összes animáció befejezését.

| Mért idő | Eredmény |
|---|---:|
| Első kirajzolás becsült p95 értéke | 14,2 ms |
| Teljes eredményhirdetés p95 értéke | 771,7 ms |
| Leglassabb mért bemutató az 50 körben | 776,7 ms |
| Hideg első kör teljes bemutatója | 778 ms |

A helyi programok és a nyers mérések a gitből kizárt `outputs/catalog-5000/browser` mappában vannak. A `winner-solo-lab.mjs`, `winner-group-lab.mjs`, `winner-sizes-lab.mjs`, `winner-five-lab.mjs`, `winner-large-lab.mjs` és `winner-network-lab.mjs` futtatta a böngészős próbákat. Az öt- és tízfős próbákhoz `GROUP=1`, az ötfős futáshoz ezen felül `FIVE=1` volt beállítva. A `winner-perf-lab.mjs chrome` eredményeit a `winner-perf.json` tartalmazza.

## 8. Doherty Threshold – Teljesítmény és végső ellenőrzés

**Cél** – A hét fejlesztés együttes hatásának mérése, a késések feltárása, javítása és visszamérése.

### Kiinduló és záró mérés

Az első módosítás előtt, majd a 7. feladat lezárása után azonos gépen, böngészővel, képernyőmérettel, katalógussal és hálózati beállításokkal mérj. A korábbi katalógusmérés összehasonlítási alapként használható, de a kiinduló felületet külön mérd meg. Az első műveletet hideg gyorsítótárral is rögzítsd.

A gyakori műveleteknél öt bemelegítés után legalább 50 mintából számolj p95-öt. Ez az az idő, amelyen belül a mérések legalább 95%-a befejeződött. Külön mérd a kattintástól az első látható visszajelzésig, a szerver válaszáig és a kész felületig eltelt időt. Az animációk időtartamánál a teljes lefutást ellenőrizd.

| Művelet | Cél | Kiinduló p95 | Záró p95 | Eltérés | Változás |
|---|---:|---:|---:|---:|---:|
| Kattintás első vizuális visszajelzése | < 100 ms | 15,4 ms | 14,3 ms | −1,1 ms | −7,1% |
| Műfaj kijelölése láthatóvá válik | < 100 ms | 15,4 ms | 14,1 ms | −1,3 ms | −8,4% |
| Gombanimáció a kattintástól a végéig | ≤ 200 ms | nincs pulzus | 197,2 ms | — | — |
| Részletek kibontása | < 300 ms | 7,1 ms | 250,4 ms | +243,3 ms | +3426,8% |
| Következő film megjelenése | < 300 ms | 146,2 ms | 187,6 ms | +41,4 ms | +28,3% |
| Általános művelet érzékelhető reakciója | < 400 ms | 15,6 ms | 14,5 ms | −1,1 ms | −7,1% |
| Helyi filmválogatás API-válaszideje | < 500 ms | 31,7 ms | 36,5 ms | +4,8 ms | +15,1% |
| Teljes eredményhirdetés, három holtversenyes első | ≤ 800 ms | 229,1 ms | 611,5 ms | +382,4 ms | +166,9% |
| Első film megjelenése | < 2 s | 187,5 ms | 333,2 ms | +145,7 ms | +77,7% |
| Főoldal fő tartalmának betöltése | < 2,5 s | 52 ms | 80 ms | +28 ms | +53,8% |

**Kiinduló mérés · 2026. december 17.** A `d27fe6a` alkalmazáskódot Windows 10.0.26300 rendszeren, i5-11400H processzorral, Node 24.21.0 és Chrome 159.0.8154.59 (headless, 1366 × 768, normál mozgás) használatával mértük. Vite production build és preview, helyi API, elkülönített PostgreSQL 4991 filmmel, hálózati lassítás nélkül, a külső képek helyén helyi `cinema.jpg`. Egy hideg, öt bemelegítő és 50 mért tízfilmes egyéni kör, körönként üres sessionStorage, közös böngészőgyorsítótár. A helyi tesztszerver 11 körönként újraindult. A p95 a 48. rendezett érték.

A kattintást a böngészőben `click()` indította. Két egymást követő requestAnimationFrame alapján becsültük az első kirajzolást. A választásoknál a négy gombcsoport, az általános reakciónál az összes vizsgált művelet körönkénti leglassabb reakcióját vettük. A kész állapothoz megvártuk az animációk végét. A régi Kezdés gomb színátmenete 160 ms, a választásokon nem volt pulzus.

#### A 8. feladat helyi visszamérése

**2026. december 18.** A 7. feladat utáni felülettel változatlan körülmények között futott le az 1 + 5 + 50 kör. A mérések alatt más tesztet nem futtattunk. A tíz összehasonlítható p95 érték mindegyike célon belül maradt. A hideg indulást külön mutatja a táblázat. A két kirajzolási idő közül az első a becsült megjelenés, a második az összes véges animáció befejezése.

| Mérés | Kiinduló hideg | Kiinduló p95 | Záró hideg | Záró p95 |
|---|---:|---:|---:|---:|
| Főoldal LCP | 312 ms | 52 ms | 364 ms | 80 ms |
| Első játékmódválasztás | 6,2 ms | 9 ms | 30,4 ms | 13,4 ms |
| Műfaj kijelölése | 13,7 ms | 15,4 ms | 22,1 ms | 14,1 ms |
| Indítástól az API-válasz végéig | 68,6 ms | 32,2 ms | 63,8 ms | 37,7 ms |
| Ebből az API-kérés | 66,6 ms | 31,7 ms | 60,7 ms | 36,5 ms |
| Első film kirajzolása / áttűnés vége | 90,6 / 229,7 ms | 55,5 / 187,5 ms | 102,7 / 380,3 ms | 62,6 / 333,2 ms |
| Részletek megnyitása | 6,3 ms | 7,1 ms | 187,2 ms | 250,4 ms |
| Következő film kirajzolása / áttűnés vége | 13,9 / 152,5 ms | 14 / 146,2 ms | 7,4 / 187,3 ms | 8,5 / 187,6 ms |
| Eredmény kirajzolása / áttűnés vége | 14 / 229 ms | 14,1 / 229,1 ms | 20,8 / 618,1 ms | 14,2 / 611,5 ms |

A részletek korábban azonnal megnyíltak. Most a magasság 240 ms alatt változik. Az első film 280 ms-os felfedést kapott, a következő filmnél a poszter 180 ms-os áttűnése tart tovább a kártya 140 ms-os animációjánál. A filmválogatás helyi válaszidejének ingadozásából egyetlen futáspár alapján nem következik szerveroldali lassulás.

| Erőforrás, körönkénti p95 vagy teljes fájlméret | Kiinduló | Záró | Eltérés |
|---|---:|---:|---:|
| JavaScript, tömörítetlen | 322 137 bájt | 329 128 bájt | +6991 bájt (+2,2%) |
| CSS, tömörítetlen | 16 341 bájt | 23 446 bájt | +7105 bájt (+43,5%) |
| Chrome főszál, TaskDuration változása | 21,04 ms | 41,76 ms | +20,72 ms (+98,5%) |
| Használt JS-memória | 59,67 MiB | 52,01 MiB | −7,66 MiB (−12,8%) |
| 25 ms feletti képkockaközök | 0 | 0 | 0 |
| Erőforráskérések / poszterek / ismételt poszterek | 18 / 10 / 0 | 18 / 10 / 0 | 0 / 0 / 0 |

A főszál összesített munkaideje nőtt. A hosszabb animációk mellett a megfigyelt képkockaközök száma is változott. Az 50 mért körben kezdetben 0/5327, végül 0/16 112 köz volt 25 ms felett. A hideg körben egy, illetve négy ilyen köz volt. A mérés a játékmód kiválasztásától az eredményig tartott.

**Kiegészítő ellenőrzés.** A főoldali képet az első művelet előtt 720 ms-ig figyelve is 80 ms volt az LCP p95 értéke. Tíz egymást követő, oldalfrissítés nélküli körben kényszerített szemétgyűjtés után a használt JS-memória 3,17-ről 3,63 MiB-ra nőtt. Mind a tíz eredményképernyőn 261 DOM-csomópont és 177 eseményfigyelő maradt. A bemutató végét követő 300 ms-ban a React egyszer sem frissítette újra a kész felületet. A rövid próba tartós memóriaszivárgás kizárására nem elegendő. A részleteket a `final-diagnostic.json` tartalmazza.

**Hideg gombnyomás.** Az első játékmódválasztásnál a 180 ms-os pulzus a kattintástól számítva 217,7 ms után fejeződött be. Az első kirajzolás becslése ekkor 30,4 ms volt. A hideg minta így túllépte a 200 ms-ot. Tíz új, üres gyorsítótárú böngészőkörnyezetben ugyanazon a Chrome-folyamaton belül 187,4–198,4 ms volt a teljes idő. A CSS-időtartam végig 180 ms maradt, a többlet az indítás és a képkockák ütemezése során jelentkezett. Az 50 bemelegített kör maximuma 198,9 ms volt.

**Leghosszabb eredményhirdetés.** Az összehasonlító körben minden film azonos szavazatot kapott, ezért a három nyertes egyszerre jelent meg 600 ms-os bemutatóval. Külön, egy első és két második helyezettel a lépcsőzetes animáció 760 ms. Azonos mintaszámmal az első kirajzolás p95 értéke 14,4 ms, a befejezésé 777,8 ms, a mért maximum 777,9 ms, a hideg első kör 784,2 ms volt. Ismételt poszterletöltés nem történt.

#### Az 4991 filmes katalógus helyi API-mérése

Az elkülönített PostgreSQL-adatbázisban létszámonként öt bemelegítő és 50 mért tízfilmes kört futtattunk. A helyi HTTP-kérések egymást követték. A normál kéréskorlátok érvényben maradtak. Az alkalmazás öt körönként, tíz játékosnál két körönként újraindult. Társas módban az utolsó játékos preferenciáinak beküldése indítja a válogatást. A mérés a válasz feldolgozásáig tartott, a böngésző kirajzolása és az értesítések kézbesítése külön vizsgálat.

| Játékos | Filmválogatás p95 | Leglassabb válogatás | Köztes szavazat p95 | Utolsó szavazat p95 | Eredmény lekérése p95 |
|---:|---:|---:|---:|---:|---:|
| 1 | 32,3 ms | 33,7 ms | — | — | — |
| 2 | 46,4 ms | 54,9 ms | 12,8 ms | 12,9 ms | 8,1 ms |
| 5 | 62,8 ms | 67,0 ms | 13,1 ms | 14,6 ms | 9,0 ms |
| 10 | 95,3 ms | 98,7 ms | 14,3 ms | 14,7 ms | 10,0 ms |

A projekt gyökeréből a `node_modules\.bin\tsx.cmd --tsconfig server/tsconfig.json server/test/catalog-benchmark.ts --ui-ux` parancs ismétli meg a mérést a [helyi katalógusmentésekkel](../katalogus-5000/teszteles.md#újrafuttatás). Az eredmény az `outputs/catalog-5000/benchmark-ui-ux.json` fájlba kerül. A böngészős mérőprogramok és a `pulse-baseline.json`, `pulse-final.json`, `final-longest.json` fájlok a Gitből kizárt `outputs/catalog-5000/browser` könyvtárban vannak.

### Automatikus ellenőrzések

- [x] Futtasd az összes alkalmazástesztet, a TypeScript-ellenőrzést és a production buildet. Ismételd meg az 1–7. feladat elfogadási próbáit.
- [x] Hasonlítsd össze az animációk akadozását, a processzor- és memóriahasználatot, a JavaScript- és CSS-méreteket, a hálózati kéréseket és az ismételt képletöltéseket.
- [x] Mérd újra az 4991 filmes katalógust egyéni módban, valamint két-, öt- és tízfős szobákban.
- [x] Teszteld a lassú hálózatot, a kapcsolatvesztést, az újracsatlakozást, a gyors kattintásokat és az ismételt érintéseket.

**Helyi eredmények, 2026. december 18.** A 25 TypeScript-tesztfájl mind a 211 próbája sikerült, kihagyás nélkül. A hat Python-teszt, az alkalmazás és a mérőprogram TypeScript-ellenőrzése és a production build is sikerült. A filmválogatás, a pontozás és az adatbázis működése változatlan maradt.

| Korábbi feladatok | Chrome 159.0.8154.59 és Edge 159.0.4402.55 |
|---|---|
| 1–3. Választás, kibontás, ikonok | Egérrel, billentyűzettel és emulált érintéssel is sikerült a választás, visszavonás, kibontás és megerősítés. Működött a másolás hibakezelése, a névsor frissítése és a kilenc késleltetett állapotváltás. |
| 4–5. Felfedés és fókusz | Csökkentett mozgással, késő vagy hibás képekkel, frissítés és kapcsolatvesztés után is működött a továbblépés. Az új kör, a párbeszédablakok és a szimulált HTTP 503 utáni mentési újrapróbálkozás sikerült. |
| 6. Mobilos elrendezés | A nyolc nézetben összesen 192 elrendezés-ellenőrzés, 40 egyéni forgatási próba és mindkét böngészőben a háromfős forgatás is sikerült. |
| 7. Eredmény | Az egyéni, két-, öt- és tízfős körök végigmentek. A győztes, a holtversenyek, a részleges és üres eredmény, valamint a kapcsolat helyreállítása után megjelenő lista is helyes volt. |

**Javított böngészős próba.** A tízfős ikonpróba először hibát jelzett. A korábbi ellenőrzés csak egymás mellett fogadta el a nevet és a műveleteket. A 6. feladattól keskeny nézetben külön sorba is törhetnek. Az `icon-checks.mjs` most mindkét irányban vizsgálja az átfedést és a soron belüli elhelyezkedést. Az újrafuttatáskor 320, 360, 390 és 430 px szélességen mindkét böngészőben mind a kilenc hosszú név alatt 8 px térköz maradt, túlcsordulás nélkül.

**Emulált lassú hálózat.** A `final-slow-lab.mjs checks` 390 × 844 px-es érintős nézetben 350 ms késleltetést, 1,6 Mbit/s letöltést és 0,75 Mbit/s feltöltést állított be, a helyi tesztképeket külön 400 ms-mal késleltette. Mindkét böngészőben megjelent a várakozás jelzése. Dupla érintésekkel az egyéni válogatás egyszer indult, a kétfős szobában fejenként egy preferenciakérés és tíz különböző filmre tíz szavazat érkezett. A két eredmény sorrendje egyezett.

### Kézi és éles próbák

2026. december 18-án a Windows nem jelzett csatlakoztatott teszttelefont. A böngészőben emulált érintés, képernyőforgatás és hálózat eredményei csak a helyi ellenőrzéshez tartoznak. A fizikai próbáknál rögzítsd a készüléket, a rendszer és a böngésző verzióját, a hálózatot, valamint az első film és az eredmény megjelenésének idejét.

- [ ] Android, Chrome, Wi-Fi
- [ ] Android, Chrome, mobilinternet
- [ ] iPhone, Safari, Wi-Fi
- [ ] iPhone, Safari, mobilinternet
- [ ] Játssz végig közös kört több fizikai eszközön. Ellenőrizd a szinkront és az eredményhirdetést.
- [ ] Külön engedélyezett élesítés után mérd meg a nyilvános változat válaszidejét is.

### Elfogadási feltételek

- [x] A táblázatban szerepelnek az összehasonlítható eredmények. A helyi, emulált, fizikai készülékes és éles eredmények elkülönülnek.
- [ ] Minden időcélt ellenőriztünk. Az eltérések okát rögzítettük, a javítások után megismételtük az érintett méréseket. Nyitott hiba vagy elmaradt vizsgálat esetén a feladat még folyamatban marad.

## 9. Szobakód

**2026. december 21.** A kezdőlapon a két játékmódkártya alatt mindig elérhető a **Csatlakozás kóddal** mező és mellette a **Tovább** gomb. Egyéni mód választásakor a **Kezdés**, társas módnál a **Szoba létrehozása** gomb jelenik meg a kártyák és a kódmező között.

A négy betűhely egyetlen beviteli mező. A vendég a teljes kódot beillesztheti, a kisbetűk nagybetűkké alakulnak, a szóközök kimaradnak. Négy érvényes betű után a **Tovább** gomb vagy az Enter megnyitja a becenév megadását. Itt látható a kód, a kurzor pedig a becenévmezőbe kerül. A **Vissza** gomb visszavisz a kódmezőhöz. A kód, a becenév és az esetleg kiválasztott játékmód megmarad.

A szerver csak a **Csatlakozás** gombbal vagy a becenévmezőben nyomott Enterrel kap belépési kérést. Ehhez 1–24 karakteres becenév szükséges. Sikertelen belépés után mindkét érték megmarad.

A házigazda a várószobában a kódra koppintva vagy a **Kód másolása** gombbal oszthatja meg a négy betűt. A **Link másolása** a teljes meghívót másolja. Mindkét művelet külön visszajelzést kap.

### Működés

Az új szobákhoz a szerver négy véletlen A–Z betűt rendel. A `016_room_join_code.sql` migráció egyedi `join_code` mezővel egészíti ki a szobákat. Ütközéskor a szerver új kódot generál. A korábbi szobák meghívólinkje változatlanul használható.

A `POST /api/rooms/join-by-code` kérés a `joinCode` és a `nickname` mezőt, valamint a meglévő `Idempotency-Key` fejlécet használja. A rövid kód csak a házigazda szobaadataiban jelenik meg. A sikeres csatlakozás után az eredeti szobaazonosítóval működik a frissítés, az élő kapcsolat és a mentés. A kód új körben megmarad, törléskor vagy lejáratkor érvénytelenné válik. Új vendég csak a várószobába léphet be. Egy forráscímről percenként legfeljebb 20 kódos belépési kérés érkezhet.

### A kezdőlapi belépés ellenőrzése, 2026. december 21.

- [x] Chrome 159 és Edge 159 alatt nyolc képernyőméreten ellenőriztük az alapállapotot, a társas módot és a becenév megadását. Mind a 48 elrendezésben legalább 48 px magasak a vezérlők. A kódmező és a **Tovább** gomb már 320 × 568 és 844 × 390 px-en is görgetés nélkül látható.
- [x] A helyi PostgreSQL-próbában a **Tovább** után még nem indult belépési kérés. A beillesztés, az Enter, a fókuszváltás, a kód javítása, a becenév megőrzése, a dupla beküldés, a frissítés és a visszatérés is sikerült. A két böngészőben az egyéni játék és a szobalétrehozás is elindult.
- [x] Hibás kóddal a helyi szerver válaszát ellenőriztük. A lejárt, megtelt és elindult szoba, a kéréskorlát és a hálózati hiba megjelenítését szimulált válaszokkal próbáltuk ki.

A helyi próba a build után a `node_modules/.bin/tsx.cmd --tsconfig server/tsconfig.json outputs/catalog-5000/browser/home-code.mjs` paranccsal ismételhető meg. A mérőprogram, a Playwright és a mentett katalógusok a Gitből kizárt helyi fájlok között vannak.

### Az eredeti szobakódos belépés ellenőrzése, 2026. december 18.

- [x] Az elkülönített PostgreSQL-adatbázisban a kódütközés, az egyidejű belépés, a megtelt szoba, az elindult játék, a törlés, a lejárat és az új kör próbái sikerültek. A 21. kérés korlátozást kapott, a következő percben ismét engedélyezett volt a belépés.
- [x] A két-, öt- és tízfős játék végigment Chrome 159.0.8154.59 és Edge 159.0.4402.55 böngészőkben. Az öt- és tízfős szobákban a linkkel és a kóddal érkező résztvevők ugyanazt a névsort és végeredményt látták.
- [x] A 6. feladat nyolc nézetében ellenőriztük a főoldalt, a várószobát és a csatlakozást. A 844 × 390 px-es nézetben a térközök igazítása után mindkét művelet görgetés nélkül elérhető. A vezérlők legalább 48 px magasak.
- [x] Egérrel, billentyűzettel, emulált érintéssel és csökkentett mozgással ellenőriztük a belépést. A két másolt értéket visszaolvastuk a vágólapról. A beillesztés, hibajavítás, dupla beküldés, oldalfrissítés és visszatérés sikerült.
- [x] 217/217 alkalmazásteszt, 6/6 Excel-teszt, sikeres TypeScript-ellenőrzés és production build. A biztonsági tesztek külön futtatva is sikerültek (50/50).

A böngészős próbák helyi programjai és képernyőképei a Gitből kizárt `outputs/catalog-5000/browser` mappában vannak (`code-round.mjs`, `code-ui.mjs`, `code-*.png`). A 8. feladat fizikai eszközös és éles ellenőrzései továbbra is nyitottak.

## Tesztnapló

Minden feladat lezárásakor adj hozzá egy sort. A mérési eredményt vagy a részletes jegyzőkönyv hivatkozását is rögzítsd.

| Dátum | Feladat | Változás | Környezet és próba | Eredmény | Nyitott kérdés |
|---|---|---|---|---|---|
| 2026. december 17. | 1. Pulse to confirm | Kijelölés, lenyomás, másolás | Chrome és Edge, asztali és emulált mobilnézet, egyéni és kétfős körök | 77/77 teszt, 12/12 böngészős próba, sikeres build. [A pulzus végéig mért p95 188,1 ms](#az-1-feladat-visszamérése) | Nincs |
| 2026. december 17. | 2. Expand the same element | Filmleírás, szavazatok, párbeszédablakok, várószobai sorok | Chrome és Edge, asztali és emulált mobilnézet, egyéni, két- és tízfős körök | 77/77 teszt, 12/12 korábbi böngészős próba, sikeres build. [A nyitás p95 értéke legfeljebb 250,9 ms](#a-2-feladat-visszamérése) | A gyorsított tízfős próba HTTP 429 után hét másodperces szavazási idővel sikerült. |
| 2026. december 18. | 3. Crossfade icons with blur | Másolás, nyilak, játékosállapotok és betöltés | Chrome és Edge, asztali és emulált mobilnézet, kapcsolatvesztés és visszacsatlakozás | 77/77 teszt, sikeres build és böngészős próbák. [Az ikonváltás p95 értéke legfeljebb 196,4 ms](#a-3-feladat-visszamérése) | Nincs |
| 2026. december 18. | 4. Reveal with masks | Moziterem, első kártya, poszterek | Chrome és Edge, nyolc nézet, egyéni, két- és tízfős körök, lassú és hibás képek | 77/77 teszt, sikeres build és böngészős próbák. [A 450 továbblépés p95 értéke 187,7 ms](#a-4-feladat-visszamérése) | Nincs |
| 2026. december 18. | 5. Stage the focus | Kijelölés, fókusz, gombállapotok és megerősítő ablakok | Chrome és Edge, egér, billentyűzet, emulált érintés és kényszerszínek, háromfős újraindítás | 77/77 teszt, sikeres build, 14/14 egyéni próba és mind a hat megerősítés mindkét böngészőben. [Kijelölés p95 értéke 8,2 ms, teljes átmenet 194,6 ms](#az-5-feladat-visszamérése) | A közös futás HTTP 429 hibája után az Edge külön futása sikerült. |
| 2026. december 18. | 6. Fitts's Law | Érintési felületek, szavazógombok, meghívó és szobakezelés | Chrome és Edge, nyolc nézet, emulált érintés és forgatás | 77/77 teszt, sikeres build, 192/192 elrendezés, 40/40 egyéni forgatás és háromfős szobapróba. [Mért érintési területek](#a-6-feladat-visszamérése) | A fizikai készülékes vizsgálat a 8. feladat része. |
| 2026. december 18. | 7. A nyertes film mozis bemutatása | Eredményfüggő főcím, egyszeri felfedés, holtverseny, poszterek | Chrome és Edge, nyolc nézet, egyéni, két-, öt- és tízfős körök | 78/78 teszt, sikeres build, öt eredményállapot. [Teljes bemutató p95 értéke 771,7 ms](#a-7-feladat-visszamérése) | A HTTP 429 után a külön futtatott társas próbák sikerültek. |
| 2026. december 18. | 8. Doherty Threshold, folyamatban | Összehasonlító mérés és az 1–7. feladat ismételt próbái | Helyi Chrome és Edge, emulált mobil és lassú hálózat, 4991 film | 211/211 alkalmazásteszt, 6/6 Excel-teszt, sikeres build. [Mind a tíz helyi p95 cél teljesült](#a-8-feladat-helyi-visszamérése) | Az első hideg pulzus 217,7 ms volt. A fizikai mobilpróbák, a többeszközös kör és a külön engedélyhez kötött éles mérés hátravan. |
| 2026. december 18. | 9. Szobakód | Négybetűs kód, kétféle meghívás és közös várószoba | Chrome és Edge, nyolc nézet, két-, öt- és tízfős körök | [217/217 alkalmazásteszt, 6/6 Excel-teszt és sikeres build](#9-szobakód) | Élesítés előtt a 016-os migráció szükséges. |
| 2026. december 21. | 9. Szobakód a kezdőlapon | Közvetlen kódbevitel és külön becenévképernyő | Chrome és Edge, emulált érintés, helyi PostgreSQL | [48/48 elrendezés](#9-szobakód), 304/304 TypeScript-teszt, 6/6 Python-teszt és sikeres build. | Fizikai telefonon és éles környezetben külön ellenőrizendő. |
