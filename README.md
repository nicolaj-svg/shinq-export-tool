# shinq Export

Programm für Windows und Linux, mit dem Mods Twitch-VODs zu YouTube exportieren und den Zielkanal wählen. Es läuft komplett auf dem PC und braucht keinen eigenen Server. Es spricht nur mit Twitch, Google und GitHub (Updates).

## Installieren
Unter „Releases“ herunterladen:

- **Windows:** `shinq-Export.exe`, läuft ohne Installation. Sie ist nicht signiert, deshalb warnt Windows beim ersten Start: „Weitere Informationen“, dann „Trotzdem ausführen“.
- **Arch Linux** (auch Manjaro, EndeavourOS, CachyOS):
  ```bash
  sudo pacman -U shinq-Export-arch.pkg.tar.xz
  ```
- **Anderes Linux:** `shinq-Export.AppImage` ausführbar machen und starten.

## Einrichten (einmal, der Streamer)
1. „Selbst einrichten“ anklicken. Das Programm führt durch Twitch und Google.
2. Anmelden, YouTube-Kanäle verbinden.
3. „Mods einladen“ kopiert eine Nachricht mit Download-Link und Code. Den Mods schicken, sie fügen die ganze Nachricht im Programm ein. Der Code enthält das Google-Client-Secret, also nicht öffentlich posten.

## Benutzen
Der Mod meldet sich mit Twitch an. Das Programm prüft beim Anmelden und vor jedem Export, ob er Mod ist. Zum Verbinden eines YouTube-Kanals meldet sich dessen Besitzer auf dem PC einmal bei Google an. Mehrere Kanäle von verschiedenen Google-Konten gehen auch. Zielkanal und Verbindungen gelten nur für diesen PC.

**Haken:** Liegt ein VOD schon auf einem der verbundenen Kanäle, zeigt die Liste „✓ Auf YouTube“, egal wer es hochgeladen hat. Eigene Exporte erkennt das Programm an einem Tag im Video, andere an der Länge. Geprüft werden die letzten 200 Videos jedes Kanals. Uploads, die auf einem anderen PC gerade noch laufen, sieht es nicht.

Einem Mod den Zugang nehmen: im [Google-Konto](https://myaccount.google.com/connections) des Kanals den Zugriff entziehen. Das trennt alle PCs, die mit diesem Konto verbunden sind.

- Der PC muss während des Exports an bleiben. Schlafen geht er so lange nicht von selbst.
- Pro Stunde VOD müssen etwa 8 GB auf der Festplatte frei sein. Danach wird die Datei gelöscht.
- Videos aus ungeprüften Google-Projekten sperrt YouTube auf „privat“. Für öffentliche Uploads die [API-Prüfung](https://support.google.com/youtube/contact/yt_api_form) beantragen.
- Kanäle ohne bestätigte Telefonnummer dürfen nur 15 Minuten lange Videos hochladen.

## Updates
Neue Datei herunterladen und die alte ersetzen, unter Arch wieder `pacman -U`. Einrichtung, Anmeldungen, Kanäle und die Liste der Exporte bleiben erhalten, sie liegen getrennt vom Programm unter `%APPDATA%\shinq Export` oder `~/.config/shinq Export`. Ist das Repository öffentlich, meldet das Programm neue Versionen selbst.

Die Anmeldungen verschlüsselt das System für das eigene Konto. Unter Linux ohne Schlüsselbund (GNOME Keyring, KWallet) schützen sie nur die Dateirechte.

## Entwickeln
```bash
npm install
npm test
npm run build        # Windows
npm run build:linux  # Arch-Paket und AppImage, braucht bsdtar
```

## Neue Version veröffentlichen
`version` in `package.json` erhöhen und auf `main` pushen. GitHub baut dann für Windows und Linux, startet das Programm unter Windows und in Arch Linux und legt alles unter „Releases“ ab.

Das Programm enthält [yt-dlp](https://github.com/yt-dlp/yt-dlp) und [ffmpeg](https://ffmpeg.org) (GPL).
