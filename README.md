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
| Start | Powitanie, wyszukiwarka, baner „Losuj”, kafelki 26 kategorii |
| Kategoria | Siatka dużych kart z miniaturami – stuknij, żeby zobaczyć |
| Podgląd | **‹** wróć, **♥** ulubione, duży przycisk **🖨️ Drukuj**; po losowaniu także **🎲 Kolejna** |
| Dolny pasek | **Start** · **🎲** losowa kolorowanka · **Ulubione** |

Drukowanie otwiera systemowe okno druku z samą kolorowanką – zawsze na **jednej** kartce
(A4 i Letter), dopasowaną do pionowej strony; poziome obrazki są obracane, żeby wypełniły kartkę.
Obrazek do druku ładuje się już przy otwarciu podglądu, więc Safari nie pyta o zgodę na drukowanie.
Safari pozwala jednej karcie wydrukować tylko raz (następne próby kończą się komunikatem
„This website has been blocked from automatically printing”), dlatego w Safari drugi i kolejne
wydruki otwierają stronę druku `druk.html` w nowej karcie – z dużym przyciskiem **Drukuj**.

**Wyszukiwarka** (`app/search.js`) rozumie odmianę („pieska”), drobne literówki („dinozałr”)
i odpowiedniki w innych językach – „piesek” znajdzie też „dog”, „Hund”, „chien”.
Po wylosowaniu kolorowanki przycisk **🎲 Kolejna** losuje następną.
Obejrzane kolorowanki są zapamiętywane – można je wydrukować także bez internetu.

## Bot

```bash
node bot/crawl.mjs              # pełny przebieg, zapisuje app/catalog.json
node bot/crawl.mjs --dry        # tylko pokaż, co by znalazł
node bot/crawl.mjs --only=flagi,zwierzeta
```

Wymaga Node.js 18+ i `npm install` (biblioteka `sharp` do analizy obrazków).

**Skąd bot bierze kolorowanki:**

1. **Wikimedia Commons** – drzewo kategorii „Coloring pages” i wyszukiwanie po słowach kluczowych.
   Tylko wolne licencje (domena publiczna, CC0, CC BY, CC BY‑SA); autor i licencja są zapisywane w katalogu.
2. **Openverse** (openverse.org) – wyszukiwarka ponad 800 mln obrazków na licencjach Creative Commons
   z wielu serwisów (Flickr, muzea, galerie). Bez klucza: limit 1000 zapytań dziennie.
3. **Strony z kolorowankami** (sekcja `web` w `sources.json`) – bot przegląda stronę startową i podstrony,
   zbiera obrazki, przypisuje je do kategorii po słowach kluczowych (`keywords` – po polsku, angielsku, niemiecku, francusku, hiszpańsku i włosku)
   i zapisuje **link** do obrazka na stronie źródłowej (plików nie kopiuje). Respektuje `robots.txt`.
   Obrazki z tych stron są chronione prawem autorskim – aplikacja jest do użytku domowego.
   Pinterest jest pominięty: jego regulamin i `robots.txt` zabraniają automatycznego pobierania.
   psipark.pl i colorconfetti.com blokują roboty w `robots.txt`, więc bot je omija.
   Źródła zagraniczne: coloring.ws, coloringhome.com, bestcoloringpagesforkids.com, supercoloring.com,
   hellokids.com, easydrawingguides.com, coloringpages101.com (EN), malvorlagen-bilder.de, ausmalbilder.info (DE),
   yodibujo.es (ES), disegnidacolorare.it (IT). Crayola, Mimi Panda i Hugo l'escargot
   blokują roboty w `robots.txt`.
   **PDF-y:** jeśli przy PDF jest obrazek (w linku albo jako główny obrazek strony), aplikacja pokazuje
   i drukuje obrazek, a link do PDF zapisuje obok. PDF bez obrazka bot otwiera, rysuje podgląd
   pierwszej strony (`pdftoppm` z pakietu poppler-utils), sprawdza filtrem czarno‑białym i zapisuje
   mały podgląd w `app/previews/`; „Drukuj” otwiera wtedy oryginalny PDF.
4. **Własne kolorowanki** z `app/pages` (lista w `bot/seed.json`).

**Wyszukiwarki Google / Bing:** automatyczne pobieranie wyników Google jest zabronione regulaminem
i blokowane, a oficjalne API wyszukiwania (Google Custom Search, Bing Search) nie są już dostępne
dla nowych użytkowników. Openverse spełnia tę rolę dla obrazków na wolnych licencjach.

**Tylko czarno‑białe:** każdy obrazek przechodzi przez filtr pikseli (`bot/lineart.mjs`).
Odrzucane są zdjęcia, kolorowe rysunki, cieniowane szkice i czarne sylwetki – zostają kontury
na białym tle. Progi są na początku pliku (`LIMITS`). Wyniki filtra trafiają do `bot/cache.json`,
więc kolejne uruchomienia sprawdzają tylko nowe obrazki.

Bot jest „grzeczny”: przerwy między zapytaniami do jednej domeny, ponawianie po błędzie 429/5xx,
opisowy User‑Agent. Jeśli źródło chwilowo nie działa, bot **zachowuje poprzednią zawartość kategorii**.

Opcje: `--only=dinozaury,ptaki`, `--no-web`, `--no-openverse`, `--web-only`, `--sites=swiat,really`,
`--max-pages=5`, `--out=plik.json`, `--dry`.
Na GitHubie: Actions → „Bot – aktualizacja katalogu” → Run workflow (pole z opcjami).

### Nowa kategoria

Dopisz w `bot/sources.json`:

```json
{
  "id": "konie", "name": "Konie", "emoji": "🐴", "priority": 3,
  "keywords": ["kon", "konie", "konik", "horse", "pony", "kucyk"],
  "openverse": ["horse coloring page"],
  "commons": {
    "search": [ { "q": "horse", "pl": "Konik" }, { "q": "pony", "pl": "Kucyk" } ],
    "categories": [ { "name": "Nazwa kategorii na Commons", "pl": "Konik", "depth": 1 } ]
  }
}
```

`q` – słowo do wyszukania (po angielsku, bo tak opisane są pliki na Commons), `pl` – podpis w aplikacji,
`keywords` – słowa (bez polskich znaków), po których bot rozpoznaje obrazki ze stron WWW,
`priority` – kolejność dopasowania (1 = najpierw; święta mają 1, żeby „świąteczny renifer” trafił do Świąt, a nie do zwierząt).

### Nowa strona z kolorowankami

```json
{ "name": "Nazwa", "start": ["https://example.pl/kolorowanki/"], "include": ["/kolorowanki"], "maxPages": 40 }
```

`include` – bot odwiedza tylko podstrony zaczynające się od tych ścieżek, `maxPages` – ile stron najwyżej.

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

Workflow `bot.yml` uruchamia się ręcznie (cotygodniowe uruchamianie jest na razie wyłączone – w pliku jest zakomentowane) i commituje nowy `catalog.json`,
a potem `pages.yml` publikuje go automatycznie. Ręcznie: Actions → „Bot – aktualizacja katalogu” → Run workflow.

### Instalacja na telefonie / tablecie

- **iPhone / iPad (Safari):** Udostępnij → **Do ekranu początkowego**.
- **Android (Chrome):** menu ⋮ → **Zainstaluj aplikację**.
- **Komputer (Chrome / Edge):** ikona instalacji w pasku adresu.

## Licencje

Kod aplikacji i własne kolorowanki z `app/pages` – do dowolnego użytku.
Kolorowanki z Wikimedia Commons należą do ich autorów i są udostępniane na licencjach
podanych w katalogu (pole `license`, `author`, link `page`).
