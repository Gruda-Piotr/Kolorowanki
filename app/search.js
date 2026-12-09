/* Wyszukiwarka kontekstowa: rozumie polskie słowa i ich odpowiedniki w innych językach
 * (tytuły części kolorowanek są po angielsku, niemiecku itd.), odmianę i drobne literówki.
 * Np. „piesek” znajdzie też „dog”, „Hund”, „puppy”; „dinozałr” – dinozaury.
 */
(() => {
  'use strict';

  const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l');

  // Każda grupa: [polskie hasło (pokazywane w podpowiedziach), kategoria albo null, ...słowa]
  // Słowa to początki wyrazów – „kot” pasuje do „kotek”, „kotki”, „kotów”.
  const GROUPS = [
    ['kotek', 'domowe', 'kot', 'kici', 'cat$', 'cats$', 'kitt', 'katze', 'katz', 'chat', 'gato', 'gatit', 'gatto', 'gattin'],
    ['piesek', 'domowe', 'pies', 'piesk', 'psy', 'psem', 'szczeni', 'dog', 'pupp', 'hund', 'welpe', 'chien', 'chiot', 'perro', 'cachorr', 'cane', 'cuccio'],
    ['królik', null, 'krolik', 'krolicz', 'zajac', 'zajacz', 'rabbit', 'bunn', 'hase', 'hasen', 'kaninchen', 'lapin', 'conejo', 'coniglio'],
    ['chomik', 'domowe', 'chomik', 'hamster', 'mysz', 'myszk', 'mouse', 'mice', 'maus', 'souris', 'raton', 'topo'],
    ['konik', 'farma', 'kon', 'konik', 'konie', 'kucyk', 'horse', 'pony', 'pferd', 'pony', 'cheval', 'poney', 'caballo', 'cavallo'],
    ['krowa', 'farma', 'krow', 'cow$', 'cows$', 'kuh', 'vache', 'vaca', 'mucca'],
    ['świnka', 'farma', 'swin', 'pig$', 'pigs$', 'piggy', 'schwein', 'cochon', 'cerdo', 'maiale', 'peppa'],
    ['owca', 'farma', 'owc', 'owiec', 'baran', 'sheep', 'lamb', 'schaf', 'mouton', 'oveja', 'pecora'],
    ['kura', 'farma', 'kura', 'kury', 'kurk', 'kurcz', 'kogut', 'chicken', 'hen$', 'rooster', 'huhn', 'poule', 'gallina', 'pollo'],
    ['kaczka', 'ptaki', 'kacz', 'duck', 'ente', 'canard', 'pato', 'anatra'],
    ['traktor', 'farma', 'traktor', 'ciagnik', 'tractor', 'tracteur', 'trattore'],
    ['lew', 'dzikie', 'lew', 'lwy', 'lwa', 'lion', 'lowe', 'leon', 'leone'],
    ['tygrys', 'dzikie', 'tygrys', 'tiger', 'tigre'],
    ['słoń', 'dzikie', 'slon', 'elephant', 'elefant', 'elefante'],
    ['żyrafa', 'dzikie', 'zyraf', 'giraf', 'jirafa'],
    ['małpa', 'dzikie', 'malp', 'monkey', 'affe', 'singe', 'mono', 'scimmia'],
    ['miś', 'dzikie', 'mis$', 'misi', 'misk', 'niedzwiedz', 'bear', 'teddy', 'teddybar', 'ours', 'oso', 'orso', 'panda'],
    ['lis', 'dzikie', 'lis$', 'lisek', 'liski', 'lisy$', 'fox', 'fuchs', 'renard', 'zorro', 'volpe'],
    ['zebra', 'dzikie', 'zebr'],
    ['wilk', 'dzikie', 'wilk', 'wolf', 'loup', 'lobo', 'lupo'],
    ['jeż', 'dzikie', 'jez', 'jezyk', 'hedgehog', 'igel', 'herisson', 'erizo', 'riccio'],
    ['wiewiórka', 'dzikie', 'wiewior', 'squirrel', 'eichhorn', 'ecureuil', 'ardilla', 'scoiattol'],
    ['sowa', 'ptaki', 'sow', 'owl', 'eule', 'hibou', 'chouette', 'buho', 'gufo'],
    ['ptaszek', 'ptaki', 'ptak', 'ptasz', 'bird', 'vogel', 'oiseau', 'pajaro', 'uccell', 'papug', 'parrot', 'pingwin', 'penguin'],
    ['rybka', 'morze', 'ryb', 'fish', 'fisch', 'poisson', 'pez$', 'pesce'],
    ['delfin', 'morze', 'delfin', 'dolphin', 'dauphin', 'delfino'],
    ['wieloryb', 'morze', 'wieloryb', 'whale', 'wal$', 'baleine', 'ballena', 'balena', 'rekin', 'shark', 'hai$'],
    ['żółw', 'morze', 'zolw', 'turtle', 'tortoise', 'schildkrot', 'tortue', 'tortuga', 'tartaruga'],
    ['ośmiornica', 'morze', 'osmiornic', 'octopus', 'krake', 'pieuvre', 'pulpo', 'polpo', 'krab', 'crab', 'meduz', 'jellyfish'],
    ['syrenka', 'fantazja', 'syren', 'mermaid', 'meerjungfrau', 'sirene', 'sirena'],
    ['motyl', 'owady', 'motyl', 'butterfl', 'schmetterling', 'papillon', 'mariposa', 'farfall'],
    ['biedronka', 'owady', 'biedron', 'ladybug', 'ladybird', 'marienkafer', 'coccinelle', 'mariquita', 'coccinella'],
    ['pszczółka', 'owady', 'pszcz', 'bee$', 'bees$', 'biene', 'abeille', 'abeja', 'trzmiel'],
    ['dinozaur', 'dinozaury', 'dino', 'dinozaur', 'tyranno', 'rex', 'trex', 'triceratop', 'stegozaur', 'stegosaur', 'pterodakt', 'pterodact', 'dinosaur', 'dinosaure', 'dinosaurio', 'dinosauro'],
    ['smok', 'fantazja', 'smok', 'dragon', 'drache', 'drago'],
    ['jednorożec', 'fantazja', 'jednoroz', 'unicorn', 'einhorn', 'licorne', 'unicornio', 'unicorno'],
    ['wróżka', 'fantazja', 'wrozk', 'fairy', 'fee$', 'feen$', 'hada', 'fata'],
    ['księżniczka', 'ksiezniczki', 'ksiezn', 'krolewn', 'princess', 'prinzessin', 'princesse', 'princesa', 'principessa', 'elsa', 'roszpunk'],
    ['zamek', 'ksiezniczki', 'zamek', 'zamk', 'castle', 'schloss', 'burg', 'chateau', 'castillo', 'castello'],
    ['rycerz', 'ksiezniczki', 'rycerz', 'knight', 'ritter', 'chevalier', 'caballero', 'cavaliere'],
    ['pirat', null, 'pirat', 'pirate', 'pirata', 'statek', 'ship', 'schiff', 'bateau', 'barco', 'nave', 'boat', 'boot'],
    ['auto', 'pojazdy', 'auto', 'samoch', 'car$', 'cars$', 'wagen', 'voiture', 'coche', 'macchina'],
    ['ciężarówka', 'pojazdy', 'ciezarow', 'truck', 'lkw', 'camion', 'koparka', 'excavator', 'bagger', 'dzwig'],
    ['straż pożarna', 'zawody', 'straz', 'strazak', 'fire', 'feuerwehr', 'pompier', 'bombero', 'pompier'],
    ['policja', 'zawody', 'polic', 'police', 'polizei', 'policier', 'policia', 'polizia'],
    ['pociąg', 'pojazdy', 'pociag', 'train', 'zug', 'tren', 'treno', 'lokomotyw', 'locomotive'],
    ['samolot', 'pojazdy', 'samolot', 'plane', 'airplane', 'flugzeug', 'avion', 'aereo', 'helikopter', 'helicopter', 'hubschrauber'],
    ['rakieta', 'kosmos', 'rakiet', 'rocket', 'rakete', 'fusee', 'cohete', 'razzo', 'kosmos', 'space', 'weltraum', 'espace', 'astronaut', 'planet', 'ufo'],
    ['robot', 'roboty', 'robot', 'robot', 'roboter', 'robo'],
    ['star wars', 'star-wars', 'star wars', 'gwiezdn', 'yoda', 'grogu', 'vader', 'darth', 'jedi', 'sith', 'skywalker', 'mandalorian', 'stormtrooper', 'r2d2', 'c3po', 'bb8', 'chewbacca'],
    ['psi patrol', 'bajki', 'psi patrol', 'paw patrol', 'chase', 'marshall', 'skye', 'rubble'],
    ['kraina lodu', 'bajki', 'kraina lodu', 'frozen', 'elsa', 'olaf', 'anna', 'eiskonigin', 'reine des neiges'],
    ['pokemon', 'bajki', 'pokemon', 'pikachu', 'eevee', 'charmander', 'bulbasaur'],
    ['minecraft', 'bajki', 'minecraft', 'creeper', 'steve'],
    ['myszka miki', 'bajki', 'miki', 'mickey', 'minnie', 'myszka miki', 'disney'],
    ['bajki', 'bajki', 'bajk', 'cartoon', 'disney', 'kreskow', 'zeichentrick', 'dessin anime', 'sonic', 'mario', 'bluey', 'peppa', 'stitch', 'hello kitty'],
    ['choinka', 'boze-narodzenie', 'choink', 'swieta', 'swiateczn', 'boze narodzenie', 'christmas', 'xmas', 'weihnacht', 'noel', 'navidad', 'natale', 'tannenbaum', 'sapin'],
    ['mikołaj', 'boze-narodzenie', 'mikolaj', 'santa', 'nikolaus', 'weihnachtsmann', 'pere noel', 'papa noel', 'babbo natale', 'renifer', 'reindeer', 'rentier', 'renne'],
    ['bałwan', 'pory-roku', 'balwan', 'snowman', 'schneemann', 'bonhomme de neige', 'zima', 'zimow', 'winter', 'snieg', 'snow', 'schnee'],
    ['wielkanoc', 'wielkanoc', 'wielkan', 'pisank', 'jajk', 'easter', 'egg', 'ostern', 'osterei', 'paques', 'pascua', 'pasqua'],
    ['halloween', 'halloween', 'halloween', 'dyni', 'pumpkin', 'kurbis', 'citrouille', 'calabaza', 'zucca', 'duch', 'ghost', 'gespenst', 'fantome', 'fantasma', 'czarownic', 'witch', 'hexe', 'sorciere', 'bruja', 'strega'],
    ['jesień', 'pory-roku', 'jesien', 'autumn', 'fall$', 'herbst', 'automne', 'otono', 'autunno', 'lisc', 'leaf', 'leaves', 'blatt', 'feuille'],
    ['wiosna', 'pory-roku', 'wiosn', 'spring', 'fruhling', 'printemps', 'primavera'],
    ['lato', 'pory-roku', 'lato', 'letni', 'summer', 'sommer', 'ete$', 'verano', 'estate', 'plaz', 'beach', 'strand', 'plage', 'playa', 'spiaggia'],
    ['kwiatek', 'przyroda', 'kwiat', 'kwiatk', 'flower', 'blume', 'blumen', 'fleur', 'flor', 'fiore', 'roz', 'rose', 'tulip', 'slonecznik', 'sunflower'],
    ['drzewo', 'przyroda', 'drzew', 'tree', 'baum', 'arbre', 'arbol', 'albero', 'las', 'forest', 'wald', 'foret', 'bosque'],
    ['owoce', 'jedzenie', 'owoc', 'fruit', 'obst', 'fruta', 'frutta', 'jablk', 'apple', 'apfel', 'pomme', 'manzana', 'mela', 'banan', 'truskaw', 'strawberr', 'gruszk', 'pear'],
    ['słodycze', 'jedzenie', 'slodycz', 'cukier', 'candy', 'sweet', 'lody', 'ice cream', 'eis$', 'glace', 'helado', 'gelato', 'tort', 'ciast', 'cake', 'kuchen', 'gateau', 'pastel', 'babeczk', 'cupcake', 'donut', 'paczek'],
    ['piłka', 'sport', 'pilk', 'ball$', 'balls$', 'football', 'soccer', 'fussball', 'ballon', 'futbol', 'pelota', 'calcio', 'sport'],
    ['zabawki', 'sport', 'zabawk', 'toy', 'spielzeug', 'jouet', 'juguete', 'giocattol', 'lalk', 'doll', 'puppe', 'poupee', 'muneca', 'bambola', 'klock'],
    ['lego', 'lego', 'lego', 'ninjago', 'duplo', 'minifig', 'klocki lego'],
    ['zawody', 'zawody', 'zawod', 'lekarz', 'doctor', 'arzt', 'medecin', 'medico', 'kucharz', 'chef', 'koch', 'cuisinier', 'nauczyc', 'teacher', 'lehrer'],
    ['mandala', 'mandale', 'mandal', 'wzor', 'pattern', 'muster', 'zentangle', 'ornament', 'doodle'],
    ['literki', 'litery', 'liter', 'alfabet', 'alphabet', 'letter', 'buchstabe', 'lettre', 'letra', 'lettera', 'abc'],
    ['cyferki', 'cyferki', 'cyfr', 'liczb', 'number', 'zahl', 'chiffre', 'nombre', 'numero', 'numer', 'matemat', 'math'],
    ['flaga', 'flagi', 'flag', 'flage', 'flagge', 'fahne', 'drapeau', 'bandera', 'bandiera', 'polska', 'poland'],
    ['serce', null, 'serc', 'serdusz', 'heart', 'herz', 'coeur', 'corazon', 'cuore', 'walentyn', 'valentine', 'milosc', 'love', 'liebe'],
    ['dom', 'rozne', 'dom', 'domek', 'house', 'haus', 'maison', 'casa'],
    ['dziewczynka', null, 'dziewcz', 'girl', 'madchen', 'fille', 'nina', 'ragazza'],
    ['chłopiec', null, 'chlop', 'boy$', 'junge', 'garcon', 'nino', 'ragazzo'],
    ['tęcza', null, 'tecz', 'rainbow', 'regenbogen', 'arc-en-ciel', 'arcoiris', 'arcobaleno', 'slonce', 'sun$', 'sonne', 'soleil'],
  ];

  // Słowo z „$” na końcu pasuje tylko w całości (np. „car$” nie trafi w „carrot”).
  const groups = GROUPS.map(([label, cat, ...words]) => ({
    label, cat,
    words: [...new Set([norm(label), ...words.map(norm)])].map((w) => ({ w: w.replace(/\$$/, ''), exact: w.endsWith('$') })),
  }));
  const inHay = (hay, { w, exact }) => hay.includes(exact ? ` ${w} ` : ` ${w}`);

  /** Odległość edycyjna (dla literówek), przerywana po przekroczeniu limitu. */
  function lev(a, b, max) {
    if (Math.abs(a.length - b.length) > max) return max + 1;
    let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
    for (let i = 1; i <= a.length; i++) {
      const cur = [i];
      let best = i;
      for (let j = 1; j <= b.length; j++) {
        cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
        best = Math.min(best, cur[j]);
      }
      if (best > max) return max + 1;
      prev = cur;
    }
    return prev[b.length];
  }

  /** Grupy pasujące do jednego słowa z zapytania: „pieska” → piesek, „kotow” → kotek, „dinozałr” → dinozaur. */
  function groupsFor(token) {
    if (token.length < 2) return [];
    // całe słowo ze słownika („auto”) – bierzemy tylko takie grupy, bez zgadywania („automne”)
    const exact = groups.filter((g) => g.words.some(({ w }) => w === token));
    if (exact.length) return exact;
    const hits = groups.filter((g) => g.words.some(({ w, exact }) =>
      w === token ||
      (!exact && w.length >= 3 && token.startsWith(w)) || // odmiana: „pieska” zaczyna się od „pies”
      (token.length >= 3 && w.startsWith(token))));       // początek słowa: „dino” → „dinozaur”
    return hits;
  }

  /** Literówki: „dinozałr” → dinozaur, „jednorozc” → jednorożec. */
  function fuzzyGroups(token) {
    if (token.length < 4) return [];
    const max = token.length >= 7 ? 2 : 1;
    return groups.filter((g) => g.words.some(({ w }) => w.length >= 4 &&
      (lev(token, w, max) <= max || (w.length > token.length && lev(token, w.slice(0, token.length), max) <= max))));
  }

  /** Tekst, w którym szukamy: tytuł + słowa z adresu pliku (np. „halloween-hexe-kuerbis.jpg”). */
  function haystack(it, catName) {
    let file = '';
    try { file = decodeURIComponent(new URL(it.full || it.thumb, location.href).pathname).replace(/[/_.\-+]+/g, ' '); } catch { /* */ }
    return ` ${norm(`${it.title} ${catName || ''} ${file}`).replace(/[^a-z0-9]+/g, ' ')} `;
  }

  // Kategorie, w których każdy obrazek pasuje do hasła (szukasz „dinozaur” – dostajesz wszystkie dinozaury).
  const WHOLE = new Set(['lego', 'dinozaury', 'star-wars', 'mandale', 'litery', 'cyferki', 'flagi', 'halloween', 'wielkanoc', 'boze-narodzenie', 'kosmos', 'roboty']);

  const wordStart = (hay, w) => hay.includes(` ${w}`);

  /**
   * Szuka obrazków. items – lista z polem cat; catName(id) – nazwa kategorii.
   * Zwraca { items, cats: [id kategorii], hints: [polskie hasła rozpoznane w zapytaniu] }.
   */
  function search(q, items, catName) {
    const tokens = norm(q).split(/[^a-z0-9]+/).filter((t) => t.length >= 2);
    if (!tokens.length) return { items: [], cats: [], hints: [] };
    for (const it of items) if (!it._hay) it._hay = haystack(it, catName(it.cat));
    const perToken = tokens.map((t) => {
      let gs = groupsFor(t);
      // poprawiamy literówkę tylko wtedy, gdy samo słowo nigdzie nie występuje
      if (!gs.length && !items.some((it) => wordStart(it._hay, t))) gs = fuzzyGroups(t);
      return { t, gs };
    });
    const scored = [];
    for (const it of items) {
      const hay = it._hay;
      let total = 0;
      let all = true;
      for (const { t, gs } of perToken) {
        let s = 0;
        if (wordStart(hay, t)) s = 3;                                               // dokładnie to słowo
        else if (gs.some((g) => g.words.some((x) => x.w.length >= 3 && inHay(hay, x)))) s = 2;   // synonim / inny język
        else if (gs.some((g) => g.cat === it.cat && WHOLE.has(g.cat))) s = 0.5;   // cała kategoria pasuje (np. dinozaury)
        if (!s) { all = false; break; }
        total += s;
      }
      if (all) scored.push([total, it]);
    }
    scored.sort((a, b) => b[0] - a[0]);
    const gs = perToken.flatMap((p) => p.gs);
    return {
      items: scored.map((x) => x[1]),
      cats: [...new Set(gs.map((g) => g.cat).filter((c) => c && c !== 'rozne'))],
      hints: [...new Set(gs.map((g) => g.label))].slice(0, 6),
    };
  }

  /** Propozycje do stuknięcia pod wyszukiwarką. */
  const SUGGESTIONS = ['kotek', 'piesek', 'dinozaur', 'jednorożec', 'auto', 'księżniczka', 'star wars', 'rybka', 'motyl', 'smok', 'rakieta', 'konik'];

  window.KSearch = { search, SUGGESTIONS };
})();
