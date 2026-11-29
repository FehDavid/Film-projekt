# Ma nálam film – javítási terv

A lista fontossági sorrendben követi a jóváhagyott javításokat. Állapotok **Hátra van**, **Folyamatban**, **Ellenőrizve** és **Blokkolva**. Egy pont akkor kap pipát, ha az elfogadási feltétele teljesült. Az éles feldolgozás állapota külön szerepel az automatizált ellenőrzéstől.

| Pont | Fontosság | Állapot | Elfogadási feltétel |
| --- | --- | --- | --- |
| 1. Filmleírások beolvasása | Kritikus | Ellenőrizve | A ReelDB `description` és `plot` válasza is működik. Az érvényes forrás hibás poszter vagy értékelés mellett is menthető. A tesztben másik IMDb-azonosító válasza elutasításra került. |
| 2. Félbehagyott társas kör | Kritikus | Folyamatban | A házigazda legalább két bent maradó játékosnál kihagyhatja a félbehagyó vendéget. Ugyanazzal a meghívóval új kör indítható. A késve érkező régi szavazat nem kerül az új körbe. |
| 3. Katalógusimport és háttérfeldolgozás | Magas | Ellenőrizve | A párhuzamos írás és import helyi PostgreSQL-en lefutott. A közben elkészült vagy kézzel törölt leírás állapota megmaradt. Szerkezeti változás új próbaimportot igényelt. |
| 4. Szobakapcsolat és hálózati várakozás | Magas | Folyamatban | Időtúllépés után újra használható a felület. A szobát Socket.IO nélkül is lehet követni. A várakozó filmadatok lekérése fokozatosan ritkul. |
| 5. Leírásgenerálás és adatpótlás | Magas | Folyamatban | Egy hibás cím mellett továbbhalad a sor. A generálás legfeljebb három címszintű próbát kap. A helyreállítás 20 címes próbával indul, a riport jelzi az eredményt és a fennmaradó eseteket. |
| 6. Újraválogatás és mobil filmkártya | Közepes | Folyamatban | Ha van megfelelő alternatíva, az új lista másik filmet is tartalmaz. A következő kártya rövid nézetben a címétől nyílik meg. |
| 7. Kódtakarítás | Alacsony | Hátra van | Az aktív háttérfeldolgozót fedik a tesztek. Az eltakart pipa és a használaton kívüli stílusok kikerülnek. A buildbe egyetlen kisebb böngészőfül-ikon kerül. |
| 8. Katalógus-minőségriport | Megelőzés | Folyamatban | IMDb-azonosító alapján látszik a hiányzó játékidő, a műfajeltérés és a kézi ellenőrzésre váró cím. |

Kiinduláskor a build és mind a 71 meglévő teszt sikeresen lefutott. A nyilvántartás az egyes javítások friss ellenőrzésével bővül.
