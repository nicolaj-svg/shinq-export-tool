# shinq Export

Windows-Programm für Mods: Zielkanal wählen und Twitch-VODs zu YouTube exportieren. Es läuft komplett auf dem PC und braucht keinen eigenen Server. Es spricht nur mit Twitch und Google, und yt-dlp holt seine Updates von GitHub.

## Einrichten (einmal, der Streamer)
1. `shinq-Export.exe` unter „Releases“ herunterladen, in einen eigenen Ordner legen und starten.
2. Das Programm führt durch die Einrichtung bei Twitch und Google. Am Ende die heruntergeladene Datei von Google auswählen. Daneben entsteht `shinq-Export.json`.
3. Den Mods beide Dateien zusammen schicken, nicht öffentlich ins Netz stellen.

## Benutzen
Der Mod meldet sich mit Twitch an. Das Programm prüft beim Anmelden und vor jedem Export, ob er Mod ist. Zum Verbinden eines YouTube-Kanals meldet sich dessen Besitzer auf dem PC einmal bei Google an. Mehrere Kanäle von verschiedenen Google-Konten gehen auch. Zielkanal und Verbindungen gelten nur für diesen PC.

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
