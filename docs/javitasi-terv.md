# Ma nálam film – javítási terv

A lista fontossági sorrendben követi a jóváhagyott javításokat. Állapotok **Hátra van**, **Folyamatban**, **Ellenőrizve** és **Blokkolva**. Egy pont akkor kap pipát, ha az elfogadási feltétele teljesült. Az éles feldolgozás állapota külön szerepel az automatizált ellenőrzéstől.

| Pont | Fontosság | Állapot | Elfogadási feltétel |
| --- | --- | --- | --- |
| 1. Filmleírások beolvasása | Kritikus | Ellenőrizve | A ReelDB `description` és `plot` válasza is működik. Az érvényes forrás hibás poszter vagy értékelés mellett is menthető. A tesztben másik IMDb-azonosító válasza elutasításra került. |
| 2. Félbehagyott társas kör | Kritikus | Ellenőrizve | A szobatesztek lefedik a félbehagyó vendég kihagyását, az új kört ugyanazzal a meghívóval és a késve beérkező régi szavazat elutasítását. |
| 3. Katalógusimport és háttérfeldolgozás | Magas | Ellenőrizve | A párhuzamos írás és import helyi PostgreSQL-en lefutott. A közben elkészült vagy kézzel törölt leírás állapota megmaradt. Szerkezeti változás új próbaimportot igényelt. |
| 4. Szobakapcsolat és hálózati várakozás | Magas | Ellenőrizve | Két elkülönített Chrome-munkamenet követte a szobát Socket.IO nélkül. Az elveszett válasz után helyreállt a felület, és egyetlen szavazat íródott. A várakozó filmadatok lekérése fokozatosan ritkult. |
| 5. Leírásgenerálás és adatpótlás | Magas | Folyamatban | A 20 címes próbakör kész, a tömeges pótlás fut. A december 1-jei 16:18-as visszaellenőrzéskor 763/2000 leírás szerepelt a Supabase-ben. |
| 6. Újraválogatás és mobil filmkártya | Közepes | Ellenőrizve | Chrome-ban, 360 × 640 képpontos nézetben a következő kártya címe látható és fókuszba kerül. A szerver nélküli új lista legalább egy új filmet adott. |
| 7. Kódtakarítás | Alacsony | Ellenőrizve | A tesztek az aktív feldolgozót és a válaszbeolvasót fedik. A rejtett pipa és a fölösleges stílusok kikerültek. A buildbe egyetlen 3,3 KB-os böngészőfül-ikon kerül. |
| 8. Katalógus-minőségriport | Megelőzés | Ellenőrizve | A riportteszt jelzi az IMDb-azonosító alapján talált hiányzó Animáció címkét, a hiányzó játékidőt és a kézi ellenőrzést. Az éles riport elérhető, a forrásadatok a következő ReelDB-lekérésekkel érkeznek. |

## Ellenőrzés és éles állapot

- 2026. november 30-án az ötfilmes Gemini-feldolgozóval a build és mind a 89 automatizált teszt sikeresen lefutott.
- A böngészőpróba elkülönített helyi PostgreSQL-lel fedte a mobil kártyaváltást, a szerver nélküli újraválogatást, a HTTP-frissítést és az elveszett szavazási válasz utáni helyreállást.
- A 008–011-es Supabase-migrációk alkalmazva vannak. A 011-es migráció kvótanaplója a szerver alkalmazásszerepkörével olvasható. A helyi szerver a korábbi próbában válaszolt az egészségpróbára.
- Mind a 20 próbacím leírása elkészült. Öt generált mintát összevetettünk a ReelDB-forrással. A *Cyrano de Bergerac* és a *Mint a villám* leírását pontosítottuk. Az *Arachnophobia – Pókiszony*, az *Ollókezű Edward* és az *Egyenesen át* leírását a meglévő forrásszöveg alapján kézzel pótoltuk.
- Az éles próba a `gemini-3.5-flash-lite` modellel sikerült. A *Kate és Leopold* (`tt0035423`) leírása megjelent a Supabase-ben. A kész leírások száma 57-ről 58-ra nőtt.
- Az öt korábban sikertelen ReelDB-cím kézi leírást kapott. A Supabase-ből mind az öt szöveg ékezethelyesen visszaolvasható, a kész leírások száma 63-ra nőtt.
- A gyorsított pótlás a megerősített Gemini **Free tier** projekten fut. Az AI Studio 15 percenkénti és 500 napi kérést mutat, a feldolgozó ebből 12, illetve 400 kérést használhat. A próba lezárása után 1 752 ReelDB-forráslekérés került sorba. A szerver `all` módban fut. A lezáráshoz 2000 mentett leírás és egy új szavazási körben ellenőrzött filmkártya kell. [Beállítási útmutató](../README.md#filmleírások-pótlása-a-gemini-ingyenes-keretében)
- Egy friss egyéni kör API-válaszában megjelent a *Mad Max – A harag útja* mentett leírása.
- 2026. december 1-jén újraindult a szerver és hat kézi pótlás került a Supabase-be. A visszaellenőrzéskor 693 leírás kész, 1 049 cím ReelDB-forrásra, 254 egyedi Gemini-újrapróbálkozásra és 4 kézi ellenőrzésre várt. A következő ReelDB-hely 19:51 körül szabadul fel budapesti idő szerint.
- A 16:18-as riportban 763 leírás kész. 1 049 cím ReelDB-forrásra, 132 egyedi Gemini-újrapróbálkozásra, 56 kézi ellenőrzésre várt. A szerver futott, a Gemini-naplóban 260 mai kérés és 12-es percenkénti csúcs szerepelt.

### A kézzel pótolt leírások forrásai

- *A Mann család – Egy évszázad regénye* (`tt0250573`). [Bavaria Film](https://www.bavaria-film.de/content/tv-fiction-und-dokumentation/die-manns-ein-jahrhundertroman)
- *FLCL* (`tt0279077`). [Production I.G](https://productionig.com/contents/works/04_/000088.html) · [Adult Swim](https://www.adultswim.com/videos/flcl/fooly-cooly)
- *George Harrison: Living in the Material World* (`tt1113829`). [George Harrison hivatalos oldala](https://www.georgeharrison.com/george-harrison-documentary-and-book-announced/)
- *A berlini Farkasok* (`tt1210018`). [Ziegler Film](https://www.ziegler-film.com/produktionen/tv/die-woelfe)
- *Neverland elhagyása* (`tt9573980`). [Channel 4](https://www.channel4.com/press/news/channel-4-and-hbo-air-leaving-neverland-wt)
- *Nővér – feleség* (`tt0317731`). [Israel Film Archive](https://jfc.org.il/en/movie/81858-2/) · [New Fund for Cinema and Television](https://nfct.org.il/en/movies/sister-wife/)

## A biztonsági audit javításai

| Sorrend | Javítás | Állapot | Ellenőrzés |
| --- | --- | --- | --- |
| 1 | HTTPS és WSS egy domainen | Helyben ellenőrizve | A Caddy érvényesíti a konfigurációt. A HTTPS, a WSS és a polling helyi proxytesztje sikeres. Az éles domain és DNS beállítása hátravan. |
| 2 | Forgalomkorlátozás | Ellenőrizve | A létrehozás, a csatlakozás és az új Socket.IO-kapcsolatok korlátozottak. Túllépéskor `429` és `Retry-After` érkezik. |
| 3 | Lejárat és adatkezelés | Adatbázison ellenőrizve | A Supabase-en a 012-es migráció alkalmazva van. Az adatkezelési szöveg a súgóban olvasható. |
| 4 | Kilépés és újracsatlakozás | Ellenőrizve | A folyamatban lévő körben az utolsó jelenlétjelzéstől indul az 5 perc. A tesztekben a lezárt eredmény és a leadott szavazat megmaradt. |
| 5 | Kérések, válaszok és hibák kezelése | Ellenőrizve | A REST-bemenet és a Socket.IO-kapcsolat hitelesítési adatai ellenőrzöttek. A kliens hibás válasznál újrapróbálást kínál. |
| 6 | Szerveroldali munkamenet | Ellenőrizve | A szerver adja ki a tokent. Azonos idempotenciakulccsal megismételt létrehozás vagy csatlakozás ugyanazt a munkamenetet adja vissza. |
| 7 | A kör lezárása és a szoba törlése | Ellenőrizve | A tesztek szerint csak a házigazda jogosult rájuk. Törléskor az aktív Socket.IO-kapcsolatok lezárulnak. |
| 8 | Hibanaplózás és riasztás | Helyben ellenőrizve | A szűrt napló és a riasztási küszöb tesztje sikeres. A külső webhook címének beállítása és kézbesítési próbája hátravan. |

Az éles beállítások az [élesítési útmutatóban](../deploy/README.md) szerepelnek.

## Élesítés előtti átvizsgálás

| Javítás | Állapot | Ellenőrzés |
| --- | --- | --- |
| WebSocket-függőség | Ellenőrizve | Tiszta npm-telepítéssel is a javított `ws` verziók kerülnek be. Az `npm audit` 0 ismert sérülékenységet jelzett. |
| Szavazat és jelenlétjelzés | Ellenőrizve | A vendég teljes szavazata kilépés után is beleszámít. Az első jelenlétjelzésig is jár az öt perc. A tesztek párhuzamos jelenlétjelzést és takarítást is lefednek. |
| Migráció és leírásfeldolgozás | Ellenőrizve | Hibás alkalmazásjelszóval a séma érintetlen marad. Átmeneti kvótatárolási hibánál megmarad a film próbálkozási kerete. |
| Felület és betöltés | Helyben ellenőrizve | Az IMDb-pontszám, a szobából a kezdőlapra lépés, az ékezetes becenév és a mentett kör ellenőrzése javítva. A nyitó gzipelt JavaScript 107,9 kB-ról 87,8 kB-ra csökkent. A mobil Chrome-próbán az öt mérés középső LCP-értéke 2,18 másodpercről 1,55 másodpercre javult. |
| Szobafrissítés és katalógus | Helyben ellenőrizve | A kétböngészős próbában 56-ról 28-ra csökkent a szobaállapot-lekérések száma. A válogatás a kiválasztott filmek leírását olvassa, és a Wikidata-import jelzi, ha a megtartott teljes katalógus miatt nincs hely új találatoknak. |
| Render Free kiadás | Helyben ellenőrizve | Helyi HTTPS-en, két külön Chrome-munkamenetben a teljes szavazás, az újracsatlakozás és a közös Top 3 eredmény működik. A Supabase-en a 014-es migráció alkalmazva van. A Render-telepítés hátravan. |

A build és a 147 automatikus teszt sikeres. Az adatbázistesztek elkülönített helyi PostgreSQL-en futottak.

## Forgalomvédelem és adatmegőrzés

| Javítás | Állapot | Ellenőrzés |
| --- | --- | --- |
| REST-terhelés | Ellenőrizve | Az egyéni válogatás forrásonként és összesítve korlátozott, egyszerre legfeljebb négy futhat. A szobaállapot, a filmadatok és a módosítások külön keretet kapnak. A közös meghívókeret csak új résztvevő felvételekor fogy. |
| Socket.IO-hitelesítés | Ellenőrizve | Egy kapcsolaton egy hitelesítés indulhat. A szerver egyszerre legfeljebb tizenkét adatbázis-ellenőrzést végez, és a kliens három másodpercig vár rájuk. A tízfős szobatesztben pollinggal és WebSocketen is működött a szavazás és az újracsatlakozás. |
| Lejárat és riasztás | Helyben ellenőrizve | A takarítás percenként több adagot töröl. A 014-es migrációval a korábbi körök az archiválás után 24 órával járnak le. Három egymást követő, tartós elmaradást jelző ellenőrzés után riasztás érkezik. |
| Render állapotjelzés | Helyben ellenőrizve | A `/readyz` adatbázis-hibára `503` választ ad. Az éles Render környezet ellenőrzése hátravan. |
