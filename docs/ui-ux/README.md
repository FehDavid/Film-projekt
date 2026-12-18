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
| 6. | Fitts's Law | Várakozik |
| 7. | A nyertes film mozis bemutatása | Várakozik |
| 8. | Doherty Threshold és teljes ellenőrzés | Várakozik |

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
- A vágólap API válaszait szimuláltuk. Függőben lévő másoláskor nincs ismételt írás és eltűnik a korábbi sikerjelzés. Csak sikeres írást követően jelent meg a „Link másolva.” szöveg és a pulzus. Elutasítás, írási hiba és hiányzó API esetén a teljes link kijelölve maradt, kézi másolási útmutatóval. A korábbi `execCommand` próbálkozás megszűnt.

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

- [ ] Mérd fel az érintési területeket. A cél legalább 44 × 44 px, a gyakori mobilos műveleteknél legalább 48 px gombmagasság.
- [ ] Igazítsd a szavazógombok térközeit és a Tovább gomb helyét a képernyőmérethez. A teljes filmleírás-nyitósor legyen érinthető.
- [ ] Legyen könnyen elérhető a meghívó másolása. Az Eltávolítás és a Szoba törlése különüljön el a gyakori műveletektől.

### Elfogadási feltételek

- [ ] Ellenőrizd a 320 × 568, 360 × 800, 390 × 844, 430 × 932, 844 × 390, 768 × 1024, 1366 × 768 és 1920 × 1080 px-es nézetet. Rögzítsd az érintési területek mért méretét.
- [ ] Nincs vízszintes túlcsordulás, takarás vagy átfedés hosszú filmcímekkel és becenevekkel sem.
- [ ] Elforgatás után is látszik az aktuális film, elérhetők a műveletek és megmarad a választás.

## 7. A nyertes film mozis bemutatása

**Cél** – Az eredményhirdetés a szavazás tényleges eredményét emelje ki egyéni és társas módban is.

### Megvalósítás

- [ ] Használd a 4. pont felfedését és a már betöltött posztereket. A rangsor a meglévő eredményszámításból származzon.
- [ ] Az animáció csak az adott kör eredményének első megjelenésekor induljon. Frissítés és újracsatlakozás után a kész eredmény jelenjen meg.
- [ ] Az alábbi időzítéssel, egymást részben átfedve jelenítsd meg a rendelkezésre álló elemeket.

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

- [ ] Mind az öt állapotot ellenőrizd, köztük az egy-, két- és háromfilmes listákat. Minden résztvevő azonos sorrendet lát, a holtverseny és a listára kerülés magyarázata megmarad.
- [ ] A bemutató legfeljebb 800 ms. A hiányzó vagy lassú poszter nem késlelteti az eredmény elolvasását és a gombok használatát.
- [ ] Frissítéskor és visszacsatlakozáskor nincs ismételt bemutató. Új körben ismét működik.

## 8. Doherty Threshold – Teljesítmény és végső ellenőrzés

**Cél** – A hét fejlesztés együttes hatásának mérése, a késések feltárása, javítása és visszamérése.

### Kiinduló és záró mérés

Az első módosítás előtt, majd a 7. feladat lezárása után azonos gépen, böngészővel, képernyőmérettel, katalógussal és hálózati beállításokkal mérj. A korábbi katalógusmérés összehasonlítási alapként használható, de a kiinduló felületet külön mérd meg. Az első műveletet hideg gyorsítótárral is rögzítsd.

A gyakori műveleteknél öt bemelegítés után legalább 50 mintából számolj p95-öt. Ez az az idő, amelyen belül a mérések legalább 95%-a befejeződött. Külön mérd a kattintástól az első látható visszajelzésig, a szerver válaszáig és a kész felületig eltelt időt. Az animációk időtartamánál a teljes lefutást ellenőrizd.

| Művelet | Cél | Kiinduló érték | Záró érték |
|---|---:|---:|---:|
| Kattintás első vizuális visszajelzése | < 100 ms | 15,4 ms | — |
| Műfaj kijelölése láthatóvá válik | < 100 ms | 15,4 ms | — |
| Gombanimáció | ≤ 200 ms | nincs pulzus | — |
| Részletek kibontása | < 300 ms | 7,1 ms | — |
| Következő film megjelenése | < 300 ms | 146,2 ms | — |
| Általános művelet érzékelhető reakciója | < 400 ms | 15,6 ms | — |
| Helyi filmválogatás API-válaszideje | < 500 ms | 31,7 ms | — |
| Teljes eredményhirdetés | ≤ 800 ms | 229,1 ms | — |
| Első film megjelenése | < 2 s | 187,5 ms | — |
| Főoldal fő tartalmának betöltése | < 2,5 s | 52 ms | — |

**Kiinduló mérés · 2026. december 17.** A `d27fe6a` alkalmazáskódot Windows 10.0.26300 rendszeren, i5-11400H processzorral, Node 24.21.0 és Chrome 159.0.8154.59 (headless, 1366 × 768, normál mozgás) használatával mértük. Vite production build és preview, helyi API, elkülönített PostgreSQL 4991 filmmel, hálózati lassítás nélkül, a külső képek helyén helyi `cinema.jpg`. Egy hideg, öt bemelegítő és 50 mért tízfilmes egyéni kör, körönként üres sessionStorage, közös böngészőgyorsítótár. A helyi tesztszerver 11 körönként újraindult. A p95 a 48. rendezett érték.

A kattintást a böngészőben `click()` indította. Két egymást követő requestAnimationFrame alapján becsültük az első kirajzolást. A választásoknál a négy gombcsoport, az általános reakciónál az összes vizsgált művelet körönkénti leglassabb reakcióját vettük. A kész állapothoz megvártuk az animációk végét. A régi Kezdés gomb színátmenete 160 ms, a választásokon nem volt pulzus.

| Mérés | Hideg első kör | Bemelegített p95 |
|---|---:|---:|
| Főoldal LCP | 312 ms | 52 ms |
| Első játékmódválasztás | 6,2 ms | 9 ms |
| Műfaj kijelölése | 13,7 ms | 15,4 ms |
| Indítástól az API-válasz végéig | 68,6 ms | 32,2 ms |
| Ebből az API-kérés | 66,6 ms | 31,7 ms |
| Első film kirajzolása / áttűnés vége | 90,6 / 229,7 ms | 55,5 / 187,5 ms |
| Részletek megnyitása | 6,3 ms | 7,1 ms |
| Következő film kirajzolása / áttűnés vége | 13,9 / 152,5 ms | 14 / 146,2 ms |
| Eredmény kirajzolása / áttűnés vége | 14 / 229 ms | 14,1 / 229,1 ms |

A két JS-fájl együtt 322 137 bájt, a CSS 16 341 bájt tömörítés előtt. Körönkénti p95 a Chrome TaskDuration változására 21,04 ms, a használt JS-memóriára 59,67 MiB, a 25 ms feletti képkockaközökre 0, az erőforráskérésekre 18, ebből 10 poszter, ismétlés nélkül. A mérőprogram és a nyers adatok helyben az `outputs/catalog-5000/browser/pulse-lab.mjs` és `pulse-baseline.json` fájlokban találhatók.

### Automatikus ellenőrzések

- [ ] Futtasd az összes alkalmazástesztet, a TypeScript-ellenőrzést és a production buildet. Ismételd meg az 1–7. feladat elfogadási próbáit.
- [ ] Hasonlítsd össze az animációk akadozását, a processzor- és memóriahasználatot, a JavaScript- és CSS-méreteket, a hálózati kéréseket és az ismételt képletöltéseket.
- [ ] Mérd újra az 4991 filmes katalógust egyéni módban, valamint két-, öt- és tízfős szobákban.
- [ ] Teszteld a lassú hálózatot, a kapcsolatvesztést, az újracsatlakozást, a gyors kattintásokat és az ismételt érintéseket.

### Kézi és éles próbák

- [ ] Ellenőrizd valódi Android-telefonon és iPhone-on Safariban, Wi-Fi-n és mobilinterneten.
- [ ] Játssz végig közös kört több fizikai eszközön. Ellenőrizd a szinkront és az eredményhirdetést.
- [ ] Külön engedélyezett élesítés után mérd meg a nyilvános változat válaszidejét is.

### Elfogadási feltételek

- [ ] A táblázatban szerepelnek az összehasonlítható eredmények. A helyi, emulált, fizikai készülékes és éles eredmények elkülönülnek.
- [ ] Minden időcélt ellenőriztünk. Az eltérések okát rögzítettük, a javítások után megismételtük az érintett méréseket. Nyitott hiba vagy elmaradt vizsgálat esetén a feladat még folyamatban marad.

## Tesztnapló

Minden feladat lezárásakor adj hozzá egy sort. A mérési eredményt vagy a részletes jegyzőkönyv hivatkozását is rögzítsd.

| Dátum | Feladat | Változás | Környezet és próba | Eredmény | Nyitott kérdés |
|---|---|---|---|---|---|
| 2026. december 17. | 1. Pulse to confirm | Kijelölés, lenyomás, másolás | Chrome és Edge, asztali és emulált mobilnézet, egyéni és kétfős körök | 77/77 teszt, 12/12 böngészős próba, sikeres build. [A pulzus végéig mért p95 188,1 ms](#az-1-feladat-visszamérése) | Nincs |
| 2026. december 17. | 2. Expand the same element | Filmleírás, szavazatok, párbeszédablakok, várószobai sorok | Chrome és Edge, asztali és emulált mobilnézet, egyéni, két- és tízfős körök | 77/77 teszt, 12/12 korábbi böngészős próba, sikeres build. [A nyitás p95 értéke legfeljebb 250,9 ms](#a-2-feladat-visszamérése) | A gyorsított tízfős próba HTTP 429 után hét másodperces szavazási idővel sikerült. |
| 2026. december 18. | 3. Crossfade icons with blur | Másolás, nyilak, játékosállapotok és betöltés | Chrome és Edge, asztali és emulált mobilnézet, kapcsolatvesztés és visszacsatlakozás | 77/77 teszt, sikeres build és böngészős próbák. [Az ikonváltás p95 értéke legfeljebb 196,4 ms](#a-3-feladat-visszamérése) | Nincs |
| 2026. december 18. | 4. Reveal with masks | Moziterem, első kártya, poszterek | Chrome és Edge, nyolc nézet, egyéni, két- és tízfős körök, lassú és hibás képek | 77/77 teszt, sikeres build és böngészős próbák. [A 450 továbblépés p95 értéke 187,7 ms](#a-4-feladat-visszamérése) | Nincs |
| 2026. december 18. | 5. Stage the focus | Kijelölés, fókusz, gombállapotok és megerősítő ablakok | Chrome és Edge, egér, billentyűzet, emulált érintés és kényszerszínek, háromfős újraindítás | 77/77 teszt, sikeres build, 14/14 egyéni próba és mind a hat megerősítés mindkét böngészőben. [Kijelölés p95 értéke 8,2 ms, teljes átmenet 194,6 ms](#az-5-feladat-visszamérése) | A közös futás HTTP 429 hibája után az Edge külön futása sikerült. |
