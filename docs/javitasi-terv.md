# Ma nálam film – javítási terv

A lista fontossági sorrendben követi a jóváhagyott javításokat. Állapotok **Hátra van**, **Folyamatban**, **Ellenőrizve** és **Blokkolva**. Egy pont akkor kap pipát, ha az elfogadási feltétele teljesült. Az éles feldolgozás állapota külön szerepel az automatizált ellenőrzéstől.

| Pont | Fontosság | Állapot | Elfogadási feltétel |
| --- | --- | --- | --- |
| 1. Filmleírások beolvasása | Kritikus | Ellenőrizve | A ReelDB `description` és `plot` válasza is működik. Az érvényes forrás hibás poszter vagy értékelés mellett is menthető. A tesztben másik IMDb-azonosító válasza elutasításra került. |
| 2. Félbehagyott társas kör | Kritikus | Ellenőrizve | A szobatesztek lefedik a félbehagyó vendég kihagyását, az új kört ugyanazzal a meghívóval és a késve beérkező régi szavazat elutasítását. |
| 3. Katalógusimport és háttérfeldolgozás | Magas | Ellenőrizve | A párhuzamos írás és import helyi PostgreSQL-en lefutott. A közben elkészült vagy kézzel törölt leírás állapota megmaradt. Szerkezeti változás új próbaimportot igényelt. |
| 4. Szobakapcsolat és hálózati várakozás | Magas | Ellenőrizve | Két elkülönített Chrome-munkamenet követte a szobát Socket.IO nélkül. Az elveszett válasz után helyreállt a felület, és egyetlen szavazat íródott. A várakozó filmadatok lekérése fokozatosan ritkult. |
| 5. Leírásgenerálás és adatpótlás | Magas | Folyamatban | A 20 címes próbakör kész, a tömeges pótlás fut. Az utolsó visszaellenőrzéskor 169/2000 leírás szerepelt a Supabase-ben. |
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
- Az utolsó visszaellenőrzéskor 169 leírás kész, 1 522 cím ReelDB-forrásra, 246 generálásra és 63 egyedi újrapróbálkozásra várt. Egy friss egyéni kör API-válaszában megjelent a *Mad Max – A harag útja* mentett leírása.

### A kézzel pótolt leírások forrásai

- *A Mann család – Egy évszázad regénye* (`tt0250573`). [Bavaria Film](https://www.bavaria-film.de/content/tv-fiction-und-dokumentation/die-manns-ein-jahrhundertroman)
- *FLCL* (`tt0279077`). [Production I.G](https://productionig.com/contents/works/04_/000088.html) · [Adult Swim](https://www.adultswim.com/videos/flcl/fooly-cooly)
- *George Harrison: Living in the Material World* (`tt1113829`). [George Harrison hivatalos oldala](https://www.georgeharrison.com/george-harrison-documentary-and-book-announced/)
- *A berlini Farkasok* (`tt1210018`). [Ziegler Film](https://www.ziegler-film.com/produktionen/tv/die-woelfe)
- *Neverland elhagyása* (`tt9573980`). [Channel 4](https://www.channel4.com/press/news/channel-4-and-hbo-air-leaving-neverland-wt)
