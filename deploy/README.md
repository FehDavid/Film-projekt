# Filmest éles kiszolgálása

A Caddy szolgálja ki a `dist` mappát, és ugyanazon a HTTPS-originen továbbítja az API- és Socket.IO-forgalmat a `127.0.0.1:3001` címen futó egyetlen NestJS-példánynak. A konfiguráció a Socket.IO polling kéréseit is továbbítja.

1. Állítsd a választott nyilvános domain DNS-rekordját a Caddy gépére, és tedd elérhetővé a 80-as és 443-as portot a tanúsítványkiadáshoz és a böngészőkhöz.
2. Futtasd a projekt gyökerében az `npm ci`, `npm run build` és `npm run db:migrate` parancsokat. A backend indításához állítsd be a `NODE_ENV=production`, `PUBLIC_ORIGIN=https://<domain>` és `PORT=3001` szerveroldali értékeket. Generálj 64 hexadecimális karaktert a `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"` paranccsal, és tárold szerveroldalon `ROOM_SESSION_SECRET` néven. Tartsd meg ugyanazt az értéket újraindításkor, hogy egy megszakadt regisztráció nélküli csatlakozás biztonságosan újrapróbálható legyen. Ezután futtasd az `npm run start:server` parancsot.
3. A Caddy folyamat környezetében a `FILM_HOST` értéke ugyanaz a domainnév legyen protokoll nélkül, a `FILM_DIST_ROOT` pedig a `dist` mappa abszolút útvonala. Futtasd a `caddy validate --config deploy/Caddyfile --adapter caddyfile` parancsot, majd indítsd a Caddyt ezzel a konfigurációval.
4. Ellenőrizd a HTTP–HTTPS átirányítást és a HTTPS-oldal betöltését. Hozz létre egy próbaszobát két böngészőből, és ellenőrizd a frissítéseket WebSocketen, valamint WebSocket tiltása mellett pollinggal. A hálózati panelen a WebSocket kapcsolódás `101` státuszú. Egy eltérő originről indított hitelesített kérés `403` státuszt kap.

A Caddy közvetlenül fogadja a klienseket, így az Express a loopback proxytól érkező továbbított IP-címet használhatja. Ha más proxy is kerül elé, a proxy IP-tartományait és a továbbított fejlécek kezelését külön ellenőrizd. [Caddy reverse proxy](https://caddyserver.com/docs/caddyfile/directives/reverse_proxy)

Több backendpéldány előtt közös Socket.IO-adapter és a lokális szobaszűrés átállítása szükséges. Polling használatakor az azonos munkamenet kéréseit érdemes ugyanahhoz a példányhoz irányítani. [Socket.IO több példány](https://socket.io/docs/v4/using-multiple-nodes/)

## Hibajelzés és megőrzés

A szerver naplózza a váratlan hibák kategóriáját és időpontját. HTTP-kérésnél saját kérésazonosítót is ad. A bejegyzésekből kimarad a becenév, az IP-cím, a munkamenet-token és a nyers hiba. Ha egy kategóriában egy percen belül három hiba történik, a szerver riasztást küld, kategóriánként legfeljebb ötpercenként. Az `ALERT_WEBHOOK_URL` mezőbe állítható be a JSON POST-ot fogadó HTTPS-végpont. Üres értéknél a riasztás a szervernaplóba kerül. A Caddy hozzáférési naplója ki van kapcsolva, a proxy futási naplóiból a kérés mezője kimarad. [Caddy naplószűrés](https://caddyserver.com/docs/caddyfile/directives/log#filter)

A 012-es migráció a meglévő szobákhoz és egyéni körökhez is lejáratot rendel. A szobákban az elfogadott játékműveletek 24 órával kitolják a lejáratot. A backend percenként takarítja a lejárt rekordokat. Az éles migráció előtt készíts adatbázismentést.
