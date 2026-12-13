# Schul-Coach

Lern-Dashboard für die Kinder (Stundenplan, Prüfungen, Lernstoff, Vokabeln, Arbeiten auswerten, Lernprofil).

- `index.html`: die komplette App (eine Datei). Wird über GitHub Pages ausgeliefert.
- `worker.js`: API als Cloudflare Worker (Login, Speicher in KV, KI-Aufrufe). Wird **nicht** automatisch eingespielt, sondern in Cloudflare unter „Edit code“ ersetzt. Ändert sich selten.

Keine Zugangsdaten im Repo: Schlüssel und Login-Codes liegen als Secrets in Cloudflare, die Daten der Kinder im KV-Speicher.
