# Filmest éles kiszolgálása

## Render Free

A gyökérkönyvtárban lévő `render.yaml` egyetlen frankfurti Free webszolgáltatást állít be. A React-oldal, a REST API és a Socket.IO ugyanazon az `onrender.com` címen érhető el. A Render biztosítja a HTTPS-t és a WebSocket továbbítását. [Render Blueprint](https://render.com/docs/blueprint-spec) · [WebSocket a Renderen](https://render.com/docs/websocket)

1. Ellenőrizd, hogy a Supabase adatbázison legalább a 014-es migráció alkalmazva van. Új adatbázisnál vagy függő migrációnál készíts mentést, majd futtasd a projekt gyökerében az `npm.cmd run db:migrate` parancsot. A migrációs adatbázis-kapcsolat a helyi környezetben marad.
2. A nyilvános kiadás előtt ellenőrizd a ReelDB-kulcs feltételeit a mentett poszterhivatkozások, pontszámok és a forrásszöveg felhasználásával készült leírások közzétételére. A kulcs elhagyásával a szerver továbbra is megjeleníti a korábban mentett adatokat. [ReelDB dokumentáció](https://reeldb.io/)
3. Töltsd fel a kiadandó verziót a GitHub `main` ágára. A Render felületén hozz létre **Blueprint** telepítést ebből a repóból. Ellenőrizd, hogy a webszolgáltatás csomagja **Free**.
4. `DATABASE_URL` értékként add meg a Supabase Session pooler korlátozott `film_app_runtime` kapcsolatát. `ROOM_SESSION_SECRET` értékhez generálj 64 hexadecimális karaktert a `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` paranccsal. Újraindításkor tartsd meg ezt az értéket. A `PUBLIC_ORIGIN` alapból a Render nyilvános URL-jét veszi fel. A kulcsokat a Render környezeti változói között tárold.
5. Add meg a `VITE_PRIVACY_OPERATOR_NAME` és a `VITE_PRIVACY_CONTACT_EMAIL` változókat a közzétehető névvel és kapcsolattartási címmel. Az értékek a frontend build során a súgó adatkezelési tájékoztatójába kerülnek. Első Blueprint telepítéskor add meg őket a telepítési űrlapon. Meglévő szolgáltatásnál az **Environment** oldalon válaszd a **Save, rebuild, and deploy** lehetőséget. Ellenőrizd a megjelenésüket az éles buildben. [Render környezeti változók](https://render.com/docs/configure-environment-variables#in-the-render-dashboard)
6. Ellenőrizd, hogy a `/readyz` válasza `200`. Asztali böngészőből hozz létre szobát, mobilnetes iPhone-on Safariban nyisd meg a meghívót. Válasszatok műfajt és szavazzatok. Szavazás közben frissítsd az egyik oldalt és ellenőrizd, hogy a már leadott szavazat megmaradt. Hasonlítsd össze a két eszközön a Top 3-at. A hálózati eszközökben ellenőrizd a WSS-kapcsolatot, és külön próbáld ki a csak pollinggal működő kapcsolatot. [Render WebSocket](https://render.com/docs/websocket)
7. A link megosztása előtt zárd be a teszteléshez használt lapokat, állítsd le az esetleges külső állapotpróbákat, és hagyd tétlenül a szolgáltatást legalább 15 percig. Nyiss újra egy meghívót, és ellenőrizd, hogy a felébredés után a `/readyz` ismét `200`, és lehet csatlakozni. [Render Free korlátai](https://render.com/docs/free#spinning-down-on-idle)

A `REELDB_API_KEY` opcionális. A Render-változat vele a kiválasztott filmeket frissíti, és betölti a Supabase-ben már mentett adatokat. A teljes katalógus előtöltése és az AI-leírások tömeges feldolgozása a helyi szerveren futtatható. A Free szolgáltatás tétlenség után leállhat, a következő látogatás indítja újra. [Render Free korlátai](https://render.com/docs/free)

## Saját szerver Caddyval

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
