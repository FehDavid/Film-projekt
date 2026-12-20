# Filmest éles kiszolgálása

## Render Free

A Render a GitHubról tölti le a Filmest kódját, az alkalmazás pedig a meglévő Supabase-adatbázist használja. A [render.yaml](../render.yaml) egy frankfurti **Free Web Service**-t állít be. A weboldal, az API és a társas játék ugyanazon a Render által kiosztott nyilvános HTTPS-címen működik. [Render webszolgáltatások](https://render.com/docs/web-services)

### 1. Készítsd elő a Supabase-adatbázist

1. Nyisd meg azt a Supabase-projektet, amelyben a Filmest katalógusa van. Ha **Resume project** gombot látsz, kattints rá. Új adatbázishoz kövesd a projekt adatbázis- és katalógusbeállítási útmutatóját. [Supabase-projektlista](https://supabase.com/dashboard/projects) · [Adatbázis beállítása](../README.md#adatbázis-beállítása) · [Katalógus betöltése](../README.md#a-magyar-filmes-katalógus-betöltése)
2. A Filmestnek fenntartott projekten az **Integrations → Data API** oldalon kapcsold ki az **Enable Data API** kapcsolót. A `film_app` séma maradjon ki az **Exposed schemas** listából. A **Database → Settings → SSL Configuration** alatt legyen bekapcsolva az **Enforce SSL on incoming connections**. [Data API beállítások](https://supabase.com/dashboard/project/_/integrations/data_api/overview) · [Adatbázis-beállítások](https://supabase.com/dashboard/project/_/database/settings)
3. Nyisd meg a **SQL Editor → New query** felületet, illeszd be a lekérdezést, majd kattints a **Run** gombra. [Supabase SQL Editor](https://supabase.com/dashboard/project/_/sql/new)

   ```sql
   SELECT filename
   FROM film_app.schema_migrations
   ORDER BY filename;
   ```

   A kiadandó verzió `server/migrations` mappájában lévő összes migráció szerepeljen a listában. Ebben a verzióban a legutóbbi a `016_room_join_code.sql`. Ha függő migráció van, készíts mentést, ellenőrizd, hogy a helyi `server/.env` adatbázis-URL-jei ehhez a projekthez tartoznak, majd a kiadandó kódból futtasd a `npm.cmd run db:migrate` parancsot a projekt gyökerében. Várd meg az `Az adatbázis migrációja kész.` üzenetet. Már működő Render-szolgáltatásnál ezt a GitHubra feltöltés előtt végezd el, mert a `main` frissítése automatikus telepítést indít. [Supabase-mentés](https://supabase.com/docs/guides/platform/backups) · [Migrációs fájlok](../server/migrations)

A nyilvános kiadás előtt ellenőrizd a ReelDB-kulcsodhoz tartozó feltételeket a mentett poszterhivatkozások, pontszámok és a forrásszöveg alapján készült leírások közzétételére. A Filmest a már mentett adatokat kulcs nélkül is megjeleníti. A `REELDB_API_KEY` opcionális a Renderen. A teljes katalógus előtöltése és az AI-leírások tömeges feldolgozása a helyi szerveren futtatható. [ReelDB dokumentáció](https://reeldb.io/)

A decemberi kiadás 4991 poszterének címe az `image.tmdb.org` kiszolgálóra mutat. A [TMDB forrásmegjelölési útmutatója](https://developer.themoviedb.org/docs/faq) az API használatához logót és nyilatkozatot ír elő. A ReelDB-n keresztül kapott képcímekre vonatkozó feltételeket a közzététel előtt külön tisztázd. A projektben megvan a [TMDB-logó](../public/tmdb-logo.svg), a felület jelenleg nem jeleníti meg.

### 2. Csatlakoztasd a GitHub-repót a Renderhez

1. A GitHubon nyisd meg a Filmest `main` ágát. Ellenőrizd, hogy a kiadandó commit és a gyökérben lévő `render.yaml` is látható. Ha a kiadandó módosítások még csak helyben vannak, VS Code-ban a **Source Control** panelen a fájlok melletti **+** gombbal jelöld ki őket, majd kattints a **Commit**, utána a **Sync Changes** gombra. A repó maradhat privát. [Filmest a GitHubon](https://github.com/FehDavid/Film-projekt/tree/main)
2. Jelentkezz be a Renderbe. Válassz **Hobby** munkaterületet, majd a jobb felső sarokban kattints a **+ New → Blueprint** menüre. A `FehDavid/Film-projekt` repó mellett kattints a **Connect** gombra. Ha ehhez a repóhoz már létrehoztad a Filmest szolgáltatást, nyisd meg a meglévő `filmest` szolgáltatást, és folytasd a következő szakasszal az **Environment** oldalon. [Render Dashboard](https://dashboard.render.com/) · [Render-regisztráció](https://dashboard.render.com/register) · [Filmest Blueprint közvetlenül](https://dashboard.render.com/blueprint/new?repo=https%3A%2F%2Fgithub.com%2FFehDavid%2FFilm-projekt)
3. Ha a repó hiányzik a listából, nyisd meg a Render GitHub-alkalmazásának beállítását. A `FehDavid` fiókban a **Repository access → Only select repositories** alatt add hozzá a `Film-projekt` repót. Kattints az **Install** vagy a **Save** gombra, majd térj vissza a Render űrlapjára. Ha a GitHub-fiókot még nem csatlakoztattad a Renderhez, a **Git Deployment Credentials → Add credential → GitHub** útvonalon megteheted. [Render GitHub-hozzáférés](https://github.com/apps/render/installations/new) · [Render Account Settings](https://dashboard.render.com/u/settings)
4. Az új Blueprint űrlapon a **Blueprint Name** mezőbe írd be, hogy `Filmest`, a **Branch** legyen `main`, a **Blueprint Path** pedig `render.yaml`. Az előnézetben egy `filmest` nevű **Web Service** szerepeljen **Free** csomaggal, **Frankfurt** régióban. [Render Blueprint útmutató](https://render.com/docs/infrastructure-as-code#connect-and-deploy-your-blueprint)

A **Hobby** a munkaterület, a **Free** a `filmest` szolgáltatás csomagja. A **Billing → Monthly Included Usage** résznél követheted a kereteket. Fizetési mód nélküli munkaterületen a forgalmi keret túllépése szünetelteti a szolgáltatást, a buildkereté pedig az új buildeket. [Render Billing](https://dashboard.render.com/billing) · [Render számlázási GYIK](https://render.com/docs/faq#all-of-my-services-run-on-free-instances-can-i-still-be-billed)

### 3. Töltsd ki a két mezőt és indítsd el a kiadást

A VS Code-ban nyisd meg a **Terminal → New Terminal** menüpontot, és PowerShellben generálj egy munkamenetkulcsot:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"
```

Az első Blueprint-telepítés űrlapján add meg a következő változókat:

| Render-mező | Beírandó érték |
| --- | --- |
| `DATABASE_URL` | A helyi `server/.env` fájl `DATABASE_URL=` sorában az `=` utáni teljes érték, a külső idézőjelek nélkül. A Supabase Session pooler címe a `5432` portot, a felhasználónév a `film_app_runtime.<projektazonosító>` alakot használja. |
| `ROOM_SESSION_SECRET` | A terminálban generált 64 hexadecimális karakter. Ugyanezt az értéket használd a következő telepítéseknél is. |

A jelenlegi felület nem olvassa a `VITE_PRIVACY_OPERATOR_NAME` és a `VITE_PRIVACY_CONTACT_EMAIL` változókat. Ezek beállításával az üzemeltető adatai nem jelennek meg az oldalon. A Blueprint egyik értéket sem kéri.

A `server/.env` fájl és az adminisztrátori `MIGRATION_DATABASE_URL` maradjon a gépeden. A Blueprint beállítja a build- és indítási parancsot, valamint a CA-tanúsítvány útvonalát. A `PUBLIC_ORIGIN` alapértelmezésben a Render által kiosztott HTTPS-cím. [A Blueprint változói](https://render.com/docs/blueprint-spec#prompting-for-secret-values)

Új szolgáltatásnál kattints a **Deploy Blueprint** gombra. Egyes felületeken a gomb neve **Apply**. Meglévő szolgáltatásnál a **filmest → Environment** oldalon állítsd be a mezőket, majd kattints a **Save, rebuild, and deploy** gombra. [Első Blueprint-telepítés](https://render.com/tutorials/firstdeploy/deploy-once-dashboard-or-mcp) · [Render Environment beállítások](https://render.com/docs/configure-environment-variables#in-the-render-dashboard)

A megosztási előnézethez a Renderen futó szerver a `PUBLIC_ORIGIN`, ennek hiányában a `RENDER_EXTERNAL_URL` alapján állítja be a kép teljes HTTPS-címét. A szobameghívó megőrzi a szobakódot. A kép címe minden szobában ugyanaz.

### 4. Keresd meg a nyilvános linket és próbáld ki

1. A telepítés folyamatjelzőjén nyisd meg a `filmest` szolgáltatást. A **Deploys** fülön várd meg, amíg a legfrissebb telepítés állapota **Live**. A megosztható `https://…onrender.com` címet a szolgáltatás fejlécéből másold ki. [A kiadás és a nyilvános cím helye](https://render.com/tutorials/firstdeploy/deploy-once-dashboard-or-mcp#where-to-check-the-deploy)
2. Nyisd meg a címet, majd írd a végére a `/readyz` útvonalat. A várt válasz `200`, a törzs `{"status":"ok"}`.
3. Számítógépen a **Társasággal filmezünk** módban hozz létre próbaszobát. A **Másolás** gombbal kimásolt meghívót nyisd meg mobilnetes telefonon, iPhone-on Safariban. Válasszatok műfajt, szavazzatok, majd szavazás közben frissítsd az egyik oldalt. A korábbi szavazat maradjon meg, és a végén mindkét eszközön ugyanazok az ajánlott filmek jelenjenek meg.
4. A böngésző fejlesztői eszközeiben a **Network → WS** alatt keresd a `/socket.io/` kapcsolatot. A sikeres WebSocket-kérés státusza `101`. A HTTP polling kézfogásához nyisd meg a saját cím végén a `/socket.io/?EIO=4&transport=polling` útvonalat. A válasz `0{` karakterekkel kezdődik. A teljes szobafrissítést külön próbáld ki WebSocket nélküli tesztklienssel is. [WebSocket a Renderen](https://render.com/docs/websocket)
5. Zárd be a tesztlapokat, állítsd le az esetleges külső állapotpróbákat, és hagyd az oldalt forgalom nélkül legalább 15 percig. Ezután nyisd meg újra a meghívót. A Free szolgáltatás ébredése nagyjából egy percig tarthat. Ellenőrizd, hogy ismét lehet csatlakozni, és a `/readyz` `200` választ ad. Az általános megosztáshoz a főoldal HTTPS-címét használd. [Render Free és az ébredés](https://render.com/docs/free#spinning-down-on-idle)

### Ha elakad a telepítés

| Amit látsz | Hol ellenőrizd |
| --- | --- |
| **Build failed** | **filmest → Deploys → a sikertelen kiadás sora**. Itt találod a buildnaplót és a kiadott commitot. |
| Az alkalmazás induláskor leáll, vagy a `/readyz` tartósan `503` | **filmest → Logs**. Ellenőrizd a **filmest → Environment** oldalon a `DATABASE_URL`-t, a Supabase-projekt aktív állapotát és az alkalmazott migrációkat. |

## Saját szerver Caddyval

A build előtt állítsd be a `PUBLIC_ORIGIN=https://<domain>` értéket. A Vite ebből állítja össze a megosztott linkek előnézeti képének teljes címét. Domainváltáskor futtasd újra a buildet.

A Caddy szolgálja ki a `dist` mappát, és ugyanazon a HTTPS-originen továbbítja az API- és Socket.IO-forgalmat a `127.0.0.1:3001` címen futó egyetlen NestJS-példánynak. A konfiguráció a Socket.IO polling kéréseit is továbbítja.

1. Állítsd a választott nyilvános domain DNS-rekordját a Caddy gépére, és tedd elérhetővé a 80-as és 443-as portot a tanúsítványkiadáshoz és a böngészőkhöz.
2. Futtasd a projekt gyökerében az `npm ci`, `npm run build` és `npm run db:migrate` parancsokat. A backend indításához állítsd be a `NODE_ENV=production`, `PUBLIC_ORIGIN=https://<domain>` és `PORT=3001` szerveroldali értékeket. Generálj 64 hexadecimális karaktert a `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` paranccsal, és tárold szerveroldalon `ROOM_SESSION_SECRET` néven. Tartsd meg ugyanazt az értéket újraindításkor, hogy egy megszakadt regisztráció nélküli csatlakozás biztonságosan újrapróbálható legyen. Ezután futtasd az `npm run start:server` parancsot.
3. A Caddy folyamat környezetében a `FILM_HOST` értéke ugyanaz a domainnév legyen protokoll nélkül, a `FILM_DIST_ROOT` pedig a `dist` mappa abszolút útvonala. Futtasd a `caddy validate --config deploy/Caddyfile --adapter caddyfile` parancsot, majd indítsd a Caddyt ezzel a konfigurációval.
4. Ellenőrizd a HTTP–HTTPS átirányítást és a HTTPS-oldal betöltését. Hozz létre egy próbaszobát két böngészőből, és ellenőrizd a frissítéseket WebSocketen, valamint WebSocket tiltása mellett pollinggal. A hálózati panelen a WebSocket kapcsolódás `101` státuszú. Egy eltérő originről indított hitelesített kérés `403` státuszt kap.

A Caddy közvetlenül fogadja a klienseket, így az Express a loopback proxytól érkező továbbított IP-címet használhatja. Ha más proxy is kerül elé, a proxy IP-tartományait és a továbbított fejlécek kezelését külön ellenőrizd. [Caddy reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)

Több backendpéldány előtt közös Socket.IO-adapter és a lokális szobaszűrés átállítása szükséges. Polling használatakor az azonos munkamenet kéréseit érdemes ugyanahhoz a példányhoz irányítani. [Socket.IO több példány](https://socket.io/docs/v4/using-multiple-nodes/)

## Hibajelzés és megőrzés

A szerver naplózza a váratlan hibák kategóriáját és időpontját. HTTP-kérésnél saját kérésazonosítót is ad. A bejegyzésekből kimarad a becenév, az IP-cím, a munkamenet-token és a nyers hiba. Ha egy kategóriában egy percen belül három hiba történik, a szerver riasztást küld, kategóriánként legfeljebb ötpercenként. Az `ALERT_WEBHOOK_URL` mezőbe állítható be a JSON POST-ot fogadó HTTPS-végpont. Üres értéknél a riasztás a szervernaplóba kerül. A Caddy hozzáférési naplója ki van kapcsolva, a proxy futási naplóiból a kérés mezője kimarad. [Caddy naplószűrés](https://caddyserver.com/docs/caddyfile/directives/log#filter)

A Render a `/readyz` végponton egyszerű adatbázis-lekérdezéssel ellenőrzi, hogy a szolgáltatás fogadhat-e játékforgalmat. A végpont 1,5 másodperces határidőt használ, és megosztja az ellenőrzést az egyidejű kérések között. A `/healthz` a szerver válaszkészségét jelzi. [Render állapotellenőrzés](https://render.com/docs/health-checks)

A szobákban az elfogadott játékműveletek 24 órával kitolják a lejáratot. Az archivált körök az archiválástól számítva 24 óra után járnak le. A backend percenként, kis adagokban törli a lejárt rekordokat. Ha három egymást követő takarítás után is marad legalább öt perce lejárt adat, `retention` jelzés kerül a naplóba vagy a riasztási végpontra. Az éles migráció előtt készíts adatbázismentést.
