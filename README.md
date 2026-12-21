# Ma nálam film

[UI/UX fejlesztési terv és haladás](docs/ui-ux/README.md) · [Optimalizálási terv és haladás](docs/optimalizalas/README.md)

Az egyéni és a társas játékhoz is szükség van a NestJS szerverre. A katalógust, a poszterek hivatkozásait és az IMDb-pontszámokat a PostgreSQL-adatbázisból szolgálja ki. Társas módban minden résztvevő ugyanarról a tíz filmről szavaz a saját eszközén. Az utolsó szavazat után legfeljebb három filmet ajánlunk a szavazatok alapján.

## Csatlakozás társas játékhoz

A **Társasággal filmezünk** kiválasztása után a házigazda a **Szoba létrehozása** gombbal nyit várószobát. A négybetűs szobakódot bemondhatja vagy a kódra koppintva kimásolhatja. A **Link másolása** továbbra is a teljes meghívólinket másolja.

Vendégként nyisd meg a meghívólinket, vagy írd be a négybetűs szobakódot a kezdőlapon, a **Csatlakozás kóddal** résznél. A kódot egyben is beillesztheted. Nyomd meg a **Tovább** gombot vagy az Entert, add meg a beceneved, majd válaszd a **Csatlakozás** gombot. Ha javítanád a kódot, a **Vissza** gombbal a beceneved is megmarad.

A várószobába legfeljebb kilenc vendég léphet be a házigazda mellé. A kód az új kör indításakor megmarad, a szoba törlésekor vagy lejáratakor érvényét veszti.

## Hogyan áll össze a tízes lista?

Mindenki egy szavazatot oszt el egyenlően az általa választott egy–három műfaj között. Ha hárman horrort, egyvalaki vígjátékot és egyvalaki akciót kér, a cél hat horror-, két vígjáték- és két akciófilm. Egy több műfajú film egy helyet foglal, az adatlapján minden címkéje megmarad. A kerekítés után fennmaradó helyeket a legnagyobb törtrészek kapják, döntetlennél sorsolunk.

Az ismertség arányát külön számoljuk. A „Jöhet mindkettő” fél szavazatot ad mindkét csoportnak. Ha mindkét csoportra érkezik igény, legalább egy-egy helyet kapnak, amennyiben van megfelelő film.

A válogatás az előző öt lista címeit kerüli, egyéni módban ugyanazon a böngészőlapon, társas módban ugyanabban a szobában. A régi szobakörök 24 óra után törlődnek. Egy listán belül a felismert filmsorozatokból lehetőleg csak egy rész kerül be. Ha kevés a megfelelő cím, a rendszer először a régebben ajánlott filmeket veszi újra figyelembe.

A várószobában a házigazda az **Eltávolítás** gombbal és megerősítéssel felszabadíthatja egy vendég helyét. A vendég később a meghívóval újra csatlakozhat. A már elindított játékban a **Kihagyás** csak az adott körre érvényes.

## Adatbázis beállítása

1. Hozz létre külön Supabase-projektet. A Dashboardon a **Data API** integrációban kapcsold ki az **Enable Data API** kapcsolót. A `film_app` séma maradjon ki az **Exposed schemas** listából. [Supabase Data API beállításai](https://supabase.com/docs/guides/api/securing-your-api)
2. A **Database → Settings → SSL Configuration** résznél kapcsold be az **Enforce SSL on incoming connections** beállítást. Így a pooler és a PostgreSQL közötti kapcsolat is titkosított. [Supabase PostgreSQL SSL-beállításai](https://supabase.com/docs/guides/platform/ssl-enforcement)
3. A **Connect → Session pooler** menüből másold ki az IPv4-en elérhető, `5432` portos PostgreSQL URL-t. Töltsd ki a jelszó helyét, és az URL speciális jelszókaraktereit százalékosan kódold, például `@` → `%40`. Az URL-t query paraméterek nélkül add meg. [Supabase kapcsolódási útmutató](https://supabase.com/docs/guides/database/connecting-to-postgres)
4. A projekt gyökerében telepítsd a függőségeket. A parancsok Node.js 24-gyel futtathatók. Windows PowerShellben az alábbi parancsok a meglévő `server/.env` fájlt megőrzik.

   ```powershell
   npm.cmd install
   if (-not (Test-Path server/.env)) { Copy-Item server/.env.example server/.env }
   ```

5. Írd be az admin URL-t a `server/.env` fájl `MIGRATION_DATABASE_URL` mezőjébe, és az első beállításkor hagyd üresen a `DATABASE_URL` mezőt. A PostgreSQL-kapcsolatok ellenőrzik a TLS-tanúsítványt. Ha a Node nem ismeri fel a hitelesítésszolgáltatót, töltsd le a Supabase Dashboard **SSL Configuration** részében elérhető CA-tanúsítványt, és add meg a fájl útvonalát a `DATABASE_SSL_CA` mezőben.
6. Futtasd az `npm.cmd run db:migrate` parancsot. A migráció létrehozza a sémát és a korlátozott jogosultságú `film_app_runtime` adatbázis-felhasználót, majd beírja a hozzá tartozó külön `DATABASE_URL` értéket a `server/.env` fájlba. A parancs később újrafuttatható. Az adatbázis-jelszavakat tartalmazó `server/.env` fájlt tartsd helyben.

## A magyar filmes katalógus betöltése

Az [általános katalóguscél](shared/movie-catalog-policy.ts) 5000 aktív film. A [decemberi kiadás](docs/katalogus-5000/README.md) 4991 aktív filmet tartalmaz. A bővítéshez az ott leírt folyamatot használd. Az alábbi teljes frissítés azonnal megváltoztathatja az aktív kínálatot.

1. Futtasd az `npm.cmd run db:migrate` parancsot a katalógustáblák létrehozásához.
2. Mentsd el a Wikidata-exportot egy ideiglenes fájlba. A próbaimport olvasási joggal összeveti az exportot a jelenlegi katalógussal. A mentett előnézetben láthatók az új és archiválandó címek, a meglévő mezők javításai és a műfaji lefedettség. [Wikidata adatexport](https://www.wikidata.org/wiki/Help:Data_access)

   ```powershell
   $catalogExport = Join-Path $env:TEMP "film-catalog-$(Get-Date -Format yyyyMMdd-HHmmss).json"
   npm.cmd run movies:catalog:import -- --dry-run --output $catalogExport
   ```

3. Töltsd be az elmentett exportot az `npm.cmd run movies:catalog:import -- --input $catalogExport` paranccsal. A teljes frissítés 5000 egyedi IMDb-azonosítót, műfajonként legalább 150 filmet és mindkét ismertségi csoportot ellenőrzi. A megtartott filmek aktuális leírásait megőrzi. A cserék egyetlen tranzakcióban kerülnek a katalógusba. A korábban elmentett próbaimporthoz készíts új előnézetet a `--dry-run --input $catalogExport --output` kapcsolókkal és új kimeneti fájllal.

A `--dry-run --add-count 42 --output <előnézet.json>` egy 42 új IMDb-azonosítós bővítést készít elő, nulla archiválással és visszaaktiválással. Az alkalmazáshoz add meg a mentett előnézetet `--input <előnézet.json>` kapcsolóval. A parancs abból olvassa a bővítés darabszámát és ellenőrzi az áttekintett változásokat. A régi formátumszűréssel készült v4 exportokhoz friss Wikidata-lekérés szükséges.

Az új körökbe legalább 60 perces, önálló filmek kerülhetnek. Az alsó évhatár 1990. A [Letterboxd Top 500](docs/katalogus-5000/README.md#41-letterboxd-top-500) korábbi filmjei csak akkor kapnak kivételt, ha az IMDb-azonosító és az év is egyezik a [mentett listával](shared/letterboxd-500.json). A 2026. decemberi 4991 filmes kiadásban 42 ilyen cím van, a legrégebbi 1939-es.

A teljesen animációs filmekhez válaszd ki az Animáció műfajt. Az igazolt élőszereplős–animációs hibridek más műfajuk alapján is bekerülhetnek. A hivatalos tiltás vagy besorolási elutasítás miatt kizárt címek a `shared/catalog-exclusions.ts` fájlban szerepelnek. Az ellenőrzött adatjavításokat és a formátum miatt félretett címeket a `shared/catalog-editorial.ts` tartalmazza.

Az ellenőrzött katalógusjavításokat az `npm.cmd run movies:catalog:repair -- --dry-run --output <előnézet.json>` paranccsal lehet előnézni. A 015-ös migráció után az `npm.cmd run movies:catalog:repair -- --input <előnézet.json> --backup <mentés.json>` alkalmazza a változásokat, és megőrzi az érintett mezők korábbi értékeit. A félretett filmek adatai tárolva maradnak.

A **Get API key** gombbal igényelt ReelDB-kulcsot a helyi `server/.env` fájlban add meg `REELDB_API_KEY` néven. A 007-es migráció alkalmazása után a szerver a katalógus hiányzó adatait háttérben tölti be. A szavazási körök címei elsőbbséget kapnak, a már eltárolt poszterlinkeket és IMDb-pontszámokat pedig a kör adataival együtt küldi el a szerver. [ReelDB](https://reeldb.io/)

A `npm.cmd run movies:metadata:fill -- --dry-run --imdb tt1673431 --output <előnézet.json>` pontos IMDb-azonosító alapján keresi a hiányzó adatokat, a közös ReelDB-kvótán belül. Több címhez ismételd meg a `--imdb` kapcsolót. Az `npm.cmd run movies:metadata:fill -- --input <előnézet.json> --backup <mentés.json>` az ellenőrzött értékeket az aktív filmek üres mezőibe menti.

Az `npm.cmd run movies:catalog:audit` a 010-es migráció után olvasási módban listázza a műfaj- és játékidőeltéréseket, valamint a hiányzó adatokat. A riport a korábban lekért, IMDb-azonosítóval egyeztetett ReelDB-adatokat használja. A javítási pontok állapota a [javítási tervben](docs/javitasi-terv.md) követhető.

## Filmleírások pótlása a Gemini ingyenes keretében

1. Ellenőrizd, hogy a `GEMINI_API_KEY` kulcshoz tartozó projekt **Free tier** besorolású, és a Cloud Billing ki van kapcsolva. Ezt a projektet a futás alatt csak a pótlás használja, mert a Gemini a kvótát projektenként méri. A `server/.env` fájlban állítsd a `GEMINI_SYNOPSIS_FREE_TIER` értékét `true`-ra. A `GEMINI_SYNOPSIS_RPM` és a `GEMINI_SYNOPSIS_RPD` mezőbe a modellhez kijelzett perces és napi kéréslimitet írd. A `GEMINI_SYNOPSIS_MODEL` alapértéke `gemini-3.5-flash-lite`. [Google AI Studio](https://aistudio.google.com/apikey) · [Gemini-kvóták](https://aistudio.google.com/rate-limit)
2. Alkalmazd a 011-es migrációt az `npm.cmd run db:migrate` paranccsal. A feldolgozó a megadott kvóták 80%-át használja lefelé kerekítve, percenként legalább egy kéréssel. Az így kapott napi keretnek legalább két kérést kell engednie. Az adatbázis a szerver újraindítása után is nyilvántartja a kéréseket.
3. Indítsd újra a szervert `GEMINI_SYNOPSIS_BACKFILL=pilot` beállítással. A `pilot` az alapértelmezés. A meglévő 20 próbacím állapotát az `npm.cmd run movies:synopsis:report` paranccsal követheted. Új katalógusnál az első próba listáját az `npm.cmd run movies:synopsis:recover -- --dry-run --limit 20` mutatja, a `--apply --limit 20` pedig sorba állítja a forráslekéréseket.
4. Ha a riportban mind a 20 próbacím `complete` állapotú, és öt elkészült leírást összevetettél a forrással, ellenőrizd a fennmaradó listát, majd állítsd sorba az érintett filmeket. Állítsd a `GEMINI_SYNOPSIS_BACKFILL` értékét `all`-ra, és indítsd újra a szervert.

   ```powershell
   npm.cmd run movies:synopsis:recover -- --dry-run --remaining
   npm.cmd run movies:synopsis:recover -- --apply --remaining
   ```

A Gemini legfeljebb öt filmhez kér írást és ellenőrzést két API-hívásban. Az IMDb-azonosítóval egyező, jóváhagyott szövegek az üres leírásmezőkbe kerülnek. A hibás válaszokat a feldolgozó címenként próbálja újra. A tartósan forrás nélkül maradt címek leírása hivatalos forrás alapján pótolható a `film_app.movie_catalog.synopsis` mezőben.

A `GEMINI_API_KEY` megadása esetén a generálás érvényes Gemini-beállításokkal indul. Külön OpenAI-konfigurációhoz az `OPENAI_API_KEY` és a `MOVIE_SYNOPSIS_MODEL` tartozik, utóbbi alapértéke `gpt-4.1-mini`. A szavazás, a mentett leírások, a poszterek és az IMDb-pontszámok kulcs nélkül is elérhetők.

## Két eszközös próba helyi hálózaton

1. Futtasd az `ipconfig` parancsot, és keresd meg a fejlesztőgép aktív hálózati adapterének IPv4-címét. Írd a `server/.env` fájlban a `PUBLIC_ORIGIN` mezőbe a címet porttal együtt, például `http://192.168.1.42:5173`.
2. Két külön terminálban, a projekt gyökeréből futtasd az `npm.cmd run dev:server` és az `npm.cmd run dev:lan` parancsot. A böngészők az `5173`-as porton érik el a Vite-ot, amely továbbítja az API- és Socket.IO-forgalmat a helyi szerverre. A fejlesztőgépnek internetkapcsolat kell a Supabase eléréséhez.
3. Ugyanazon a Wi-Fi-hálózaton nyisd meg a `PUBLIC_ORIGIN` címét mindkét eszközön. Az egyiken hozz létre szobát és mentsd a házigazda becenevét. A másikon lépj be a szobakóddal és a vendég becenevével. Ellenőrizd, hogy mindkét eszközön azonos a névsor.
4. Indítsd el a kört. Az utolsó preferencia után mindkét eszközön megjelenik az első film. Öt szavazat után frissítve a hatodik kártya jelenik meg. Amikor mindenki befejezte, mindkét eszköz ugyanazt a legfeljebb három ajánlott filmet és a szavazatok részleteit mutatja.
5. Ellenőrizd külön a **Kód másolása** és a **Link másolása** gombot. Ha a böngésző letiltja a másolást, a kijelölt szöveget kézzel is kimásolhatod.

## Automatikus ellenőrzés

A projekt gyökerében az `npm.cmd run test:all` először ellenőrzi a tesztek és a segédfájlok típusait, majd sorosan lefuttatja a TypeScript-teszteket, majd a Python-teszteket. Node.js 24 és Python 3 szükséges. Windows alatt a `python`, más rendszereken a `python3` parancsot használja. A [mentett katalógusokat](docs/optimalizalas/README.md#automatikus-ellenőrzés) a futtató automatikusan felismeri. Hiányukban a kiadáshoz kötött próbák száma a `skipped` sorban látható. A tesztek típusellenőrzése külön is indítható az `npm.cmd run typecheck:tests` paranccsal. Az alkalmazás típusellenőrzését és a buildet az `npm.cmd run build` indítja.

Az automatikus szobatesztek az `npm.cmd run test:rooms`, a biztonsági tesztek az `npm.cmd run test:security`, a rangsorolási tesztek az `npm.cmd run test:results`, a katalógusimport és a filmadatok tesztjei az `npm.cmd run test:catalog`, illetve `npm.cmd run test:metadata` paranccsal futnak.

## Éles kiszolgálás

A szobakódhoz a szerver frissítése előtt szükséges a `016_room_join_code.sql` migráció. A korábban létrehozott szobák a meglévő linkkel érhetők el. A frissítés után létrehozott szobák automatikusan kódot is kapnak.

A frissített backend indítása előtt futtasd a Supabase-migrációkat. A Render Free és a saját szerveren használható Caddy beállításait, a munkamenetkulcsot és a hibariasztást az [élesítési útmutató](deploy/README.md) tartalmazza.
