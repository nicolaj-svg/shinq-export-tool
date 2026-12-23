# shinq Export

Windows-Programm für Mods: Zielkanal wählen und Twitch-VODs zu YouTube exportieren. Es läuft komplett auf dem PC und braucht keinen eigenen Server. Es spricht nur mit Twitch und Google, und yt-dlp holt seine Updates von GitHub.

## Einrichten (einmal, der Streamer)
1. **Twitch:** In der [Twitch-Konsole](https://dev.twitch.tv/console/apps) eine App anlegen, Client-Typ „Öffentlich“, OAuth Redirect URL `http://localhost`. Die Client-ID kopieren.
2. **Google:** In der [Google Cloud Console](https://console.cloud.google.com) ein Projekt anlegen, „YouTube Data API v3“ aktivieren und einen OAuth-Client vom Typ „Desktop-App“ anlegen. Client-ID und Client-Secret kopieren. Die App auf „In Produktion“ stellen, im Status „Test“ läuft jede Verbindung nach 7 Tagen ab.
3. `shinq-Export.exe` unter „Releases“ herunterladen, in einen eigenen Ordner legen, starten und die Angaben eintragen. Daneben entsteht `shinq-Export.json`.
4. Den Mods beide Dateien zusammen schicken, nicht öffentlich ins Netz stellen.

## Benutzen
Der Mod meldet sich mit Twitch an. Das Programm prüft beim Anmelden und vor jedem Export, ob er Mod ist. Zum Verbinden eines YouTube-Kanals meldet sich dessen Besitzer auf dem PC einmal bei Google an. Zielkanal und Verbindungen gelten nur für diesen PC.

Einem Mod den Zugang nehmen: im [Google-Konto](https://myaccount.google.com/connections) des Kanals den Zugriff entziehen. Das trennt alle PCs, die mit diesem Konto verbunden sind.

- Der PC muss während des Exports an bleiben. Schlafen geht er so lange nicht von selbst.
- Pro Stunde VOD müssen etwa 8 GB auf Laufwerk C frei sein. Danach wird die Datei gelöscht.
- Videos aus ungeprüften Google-Projekten sperrt YouTube auf „privat“. Für öffentliche Uploads die [API-Prüfung](https://support.google.com/youtube/contact/yt_api_form) beantragen.
- Kanäle ohne bestätigte Telefonnummer dürfen nur 15 Minuten lange Videos hochladen.
- Die `.exe` ist nicht signiert. Windows warnt beim ersten Start: „Weitere Informationen“, dann „Trotzdem ausführen“.

Anmeldungen liegen verschlüsselt unter `%APPDATA%\shinq Export`, lesbar nur für das eigene Windows-Konto.

## Entwickeln
```bash
npm install
npm test
npm run build  # dist/shinq-Export.exe
```

## Neue Version veröffentlichen
`version` in `package.json` erhöhen und auf `main` pushen. GitHub testet und baut dann unter Windows, startet die `.exe` einmal und legt sie unter „Releases“ ab.

Die `.exe` enthält [yt-dlp](https://github.com/yt-dlp/yt-dlp) und [ffmpeg](https://ffmpeg.org) (GPL).
