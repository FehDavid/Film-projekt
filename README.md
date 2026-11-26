# Ma nálam film

Az egyéni módhoz a `npm run dev` parancs elég. A társas mód több eszköz között szinkronizálja a várószobát és a műfajválasztás indítását. Ehhez a helyi NestJS szerver és egy Supabase PostgreSQL-adatbázis szükséges.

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

## Két eszközös próba helyi hálózaton

1. Futtasd az `ipconfig` parancsot, és keresd meg a fejlesztőgép aktív hálózati adapterének IPv4-címét. Írd a `server/.env` fájlban a `PUBLIC_ORIGIN` mezőbe a címet porttal együtt, például `http://192.168.1.42:5173`.
2. Két külön terminálban, a projekt gyökeréből futtasd az `npm.cmd run dev:server` és az `npm.cmd run dev:lan` parancsot. A böngészők az `5173`-as porton érik el a Vite-ot, amely továbbítja az API- és Socket.IO-forgalmat a helyi szerverre. A fejlesztőgépnek internetkapcsolat kell a Supabase eléréséhez.
3. Ugyanazon a Wi-Fi-hálózaton nyisd meg a `PUBLIC_ORIGIN` címét az egyik eszközön. Indíts társas játékot, add meg a házigazda becenevét, majd nyisd meg a meghívót a másik eszközön. Add meg a vendég becenevét, és a házigazdánál indítsd el a műfajválasztást. A két böngészőnek ugyanarra a szakaszra kell váltania.
4. A helyi próbához használható a fenti HTTP-cím. Ha a böngésző HTTP-n nem tud a vágólapra írni, a meghívó mezőjéből kézzel is kimásolhatod a linket.

Az automatikus szobatesztek az `npm.cmd run test:rooms` paranccsal futnak, ideiglenes helyi PostgreSQL-adatbázissal.
