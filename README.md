# shinq Export

Programm für Windows und Linux, mit dem Mods Twitch-VODs zu YouTube exportieren und den Zielkanal wählen. Es läuft komplett auf dem PC und braucht keinen eigenen Server. Es spricht nur mit Twitch, Google und GitHub (Updates).

## Installieren
Unter „Releases“ herunterladen:

- **Windows:** `shinq-Export-Setup.exe` einmal starten. Es installiert sich ohne Administratorrechte und liegt danach im Startmenü. Es ist nicht signiert, deshalb warnt Windows beim ersten Mal: „Weitere Informationen“, dann „Trotzdem ausführen“.
- **Arch Linux** (auch Manjaro, EndeavourOS, CachyOS):
  ```bash
  sudo pacman -U shinq-Export-arch.pkg.tar.xz
  ```
- **Anderes Linux:** `shinq-Export.AppImage` ausführbar machen und starten.

## Einrichten (einmal, der Streamer)
1. „Selbst einrichten“ anklicken. Das Programm führt durch Twitch und Google.
2. Anmelden, YouTube-Kanäle verbinden.
3. „Mods einladen“ erzeugt eine Nachricht und ein Passwort. Die Nachricht enthält Download-Link, Einrichtung und die Zugänge zu den YouTube-Kanälen, verschlüsselt mit dem Passwort. Beides getrennt verschicken. Der Mod fügt die ganze Nachricht im Programm ein (wer schon eingerichtet ist: unter „Einrichtung“) und meldet sich bei Twitch an.

Wer Nachricht und Passwort hat, kann auf die Kanäle hochladen und auch private Videos sehen. Nur wer einen Kanal selbst verbunden hat, kann ihn weitergeben.

## Benutzen
Der Mod meldet sich mit Twitch an. Das Programm prüft beim Anmelden und vor jedem Export, ob er Mod ist. Die Kanäle kommen mit der Einladung oder werden auf dem PC selbst verbunden. Mehrere Kanäle von verschiedenen Google-Konten gehen auch. Der gewählte Zielkanal gilt nur für diesen PC.

**Haken:** Liegt ein VOD schon auf einem der verbundenen Kanäle, zeigt die Liste „✓ Auf YouTube“, egal wer es hochgeladen hat. Eigene Exporte erkennt das Programm an einem Tag im Video, andere an der Länge. Geprüft werden die letzten 200 Videos jedes Kanals. Uploads, die auf einem anderen PC gerade noch laufen, sieht es nicht.

Einem Mod den Zugang nehmen: im [Google-Konto](https://myaccount.google.com/connections) des Kanals den Zugriff entziehen. Das trennt alle PCs. Danach den Kanal neu verbinden und den übrigen Mods eine neue Einladung schicken.

- Der PC muss während des Exports an bleiben. Schlafen geht er so lange nicht von selbst.
- Pro Stunde VOD müssen etwa 8 GB auf der Festplatte frei sein. Danach wird die Datei gelöscht.
- Videos aus ungeprüften Google-Projekten sperrt YouTube auf „privat“. Für öffentliche Uploads die [API-Prüfung](https://support.google.com/youtube/contact/yt_api_form) beantragen.
- Kanäle ohne bestätigte Telefonnummer dürfen nur 15 Minuten lange Videos hochladen.

## Updates
Beim Start sieht das Programm auf GitHub nach einer neuen Version. „Jetzt aktualisieren“ lädt sie herunter, prüft die Prüfsumme, installiert sie und startet neu. Unter Arch fragt ein Fenster vorher nach dem Passwort, weil `pacman` Administratorrechte braucht (dafür muss ein Polkit-Agent laufen, sonst nennt das Programm den Befehl fürs Terminal). Von Hand geht es auch: neue Datei herunterladen und wieder installieren. Einrichtung, Anmeldungen, Kanäle und die Liste der Exporte bleiben erhalten, sie liegen getrennt vom Programm unter `%APPDATA%\shinq Export` oder `~/.config/shinq Export`.

Die Anmeldungen verschlüsselt das System für das eigene Konto. Unter Linux ohne Schlüsselbund (GNOME Keyring, KWallet) schützen sie nur die Dateirechte.

Zum Zurücksetzen: „Einrichtung“, dann „Alle Daten löschen“.

## Entwickeln
```bash
npm install
npm test
npm run build        # Windows-Installer
npm run build:linux  # Arch-Paket und AppImage, braucht bsdtar
```

## Neue Version veröffentlichen
`version` in `package.json` erhöhen und auf `main` pushen. GitHub baut dann für Windows und Linux, startet das Programm unter Windows und in Arch Linux und legt alles unter „Releases“ ab.

Das Programm enthält [yt-dlp](https://github.com/yt-dlp/yt-dlp) und [ffmpeg](https://ffmpeg.org) (GPL).
