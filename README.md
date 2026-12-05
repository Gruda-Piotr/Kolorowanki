# 🖍️ Kolorowanki – PWA dla dzieci

Prosta aplikacja (PWA) z kolorowankami, którą obsłuży 8‑latek:
**kategoria → obrazek → wielki zielony przycisk 🖨️ DRUKUJ**.

Do tego **bot**, który co tydzień przeszukuje internet i uzupełnia katalog kolorowanek.

```
app/                 ← aplikacja (to publikujesz)
  index.html, app.js, style.css, sw.js, manifest.webmanifest
  catalog.json       ← katalog generowany przez bota
  pages/             ← własne kolorowanki (SVG) – działają zawsze, także offline
  icons/
bot/
  crawl.mjs          ← bot
  sources.json       ← kategorie i źródła (tu dopisujesz nowe)
  seed.json          ← lista własnych kolorowanek z app/pages
.github/workflows/
  bot.yml            ← bot uruchamiany co poniedziałek (lub ręcznie)
  pages.yml          ← publikacja aplikacji na GitHub Pages
```

## Wygląd

Styl wzorowany na popularnych darmowych zestawach UI dla dzieci (Figma Community):
pastelowe karty kategorii, zaokrąglona czcionka **Baloo 2** (nagłówki) i **Nunito** (tekst) –
obie na licencji SIL OFL, dołączone do aplikacji (działają offline, mają pełne polskie znaki),
obrysowane ikony, gradientowy przycisk **Drukuj** i pływający dolny pasek nawigacji.
Kolory i zaokrąglenia są zdefiniowane jako zmienne na początku `app/style.css`.

## Jak dziecko z tego korzysta

| Ekran | Co robi |
|---|---|
| Start | Powitanie, wyszukiwarka, baner „Losuj”, kafelki kategorii, pasek „✨ Na dziś” (codziennie inne) |
| Kategoria | Siatka dużych kart z miniaturami – stuknij, żeby zobaczyć |
| Podgląd | **‹** wróć, **♥** ulubione, duży przycisk **🖨️ Drukuj** |
| Dolny pasek | **Start** · **🎲** losowa kolorowanka · **Ulubione** |

Drukowanie otwiera systemowe okno druku z samą kolorowanką dopasowaną do kartki A4.
Obejrzane kolorowanki są zapamiętywane – można je wydrukować także bez internetu.

## Bot

```bash
node bot/crawl.mjs              # pełny przebieg, zapisuje app/catalog.json
node bot/crawl.mjs --dry        # tylko pokaż, co by znalazł
node bot/crawl.mjs --only=flagi,zwierzeta
```

Wymaga tylko Node.js 18+ (bez instalowania paczek).

**Skąd bot bierze kolorowanki:**

1. **Wikimedia Commons** – wyszukuje w drzewie kategorii „Coloring pages” i po słowach kluczowych.
   Bierze **wyłącznie pliki na wolnych licencjach** (domena publiczna, CC0, CC BY, CC BY‑SA) i zapisuje
   w katalogu autora i licencję (aplikacja wyświetla je pod obrazkiem). Odrzuca pliki zbyt małe,
   o dziwnych proporcjach i ze słowami z listy `blockedWords`.
2. **Wybrane strony WWW** (sekcja `web` w `sources.json`, domyślnie wyłączona) – bot pobiera
   podane strony, sprawdza `robots.txt` i zbiera odnośniki do obrazków. Dopisuj tylko strony,
   których regulamin pozwala na takie użycie – większość serwisów z kolorowankami zastrzega prawa autorskie.
3. **Własne kolorowanki** z `app/pages` (lista w `bot/seed.json`).

Bot jest „grzeczny”: jedno zapytanie naraz, przerwa między zapytaniami (`BOT_DELAY_MS`, domyślnie 1,5 s),
ponawianie po błędzie 429/5xx, opisowy User‑Agent. Jeśli źródło chwilowo nie działa, bot **zachowuje
poprzednią zawartość kategorii**, więc katalog nie znika.

### Nowa kategoria

Dopisz w `bot/sources.json`:

```json
{
  "id": "konie", "name": "Konie", "emoji": "🐴", "color": "#a0522d",
  "commons": {
    "search": [ { "q": "horse", "pl": "Konik" }, { "q": "pony", "pl": "Kucyk" } ],
    "categories": [ { "name": "Nazwa kategorii na Commons", "pl": "Konik", "depth": 1 } ]
  }
}
```

`q` – słowo do wyszukania (po angielsku, bo tak opisane są pliki na Commons), `pl` – podpis w aplikacji.

## Uruchomienie lokalnie

```bash
npx serve app        # albo: python3 -m http.server -d app 8080
```

Service worker wymaga `localhost` albo HTTPS.

## Publikacja

Workflow `pages.yml` publikuje katalog `app/` na **GitHub Pages**
(Settings → Pages → Source: **GitHub Actions**). Uwaga: Pages dla repozytorium **prywatnego**
wymaga płatnego planu GitHub – w darmowym trzeba repozytorium upublicznić albo wrzucić `app/`
na Netlify / Cloudflare Pages (to zwykłe pliki statyczne).

Workflow `bot.yml` uruchamia bota w każdy poniedziałek i commituje nowy `catalog.json`,
a potem `pages.yml` publikuje go automatycznie. Ręcznie: Actions → „Bot – aktualizacja katalogu” → Run workflow.

### Instalacja na telefonie / tablecie

- **iPhone / iPad (Safari):** Udostępnij → **Do ekranu początkowego**.
- **Android (Chrome):** menu ⋮ → **Zainstaluj aplikację**.
- **Komputer (Chrome / Edge):** ikona instalacji w pasku adresu.

## Licencje

Kod aplikacji i własne kolorowanki z `app/pages` – do dowolnego użytku.
Kolorowanki z Wikimedia Commons należą do ich autorów i są udostępniane na licencjach
podanych w katalogu (pole `license`, `author`, link `page`).
