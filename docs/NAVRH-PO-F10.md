# Návrh práce po F10

Zadání po M24 chce před další prací návrh pořadí a rozsahu (`faze/F10` „Po M24“, ZADANI.md §14). **Nic z toho se nezačne bez souhlasu zadavatele.** Ke každé schválené fázi nejdřív doplním zadání (soubor `faze/F…`, milníky a akceptační kritéria).

## Stav k 2026-12-23

M16 je uzavřená, Windows ověřený (Q-042), projekty pro VS Code hotové. Z dosavadního zadání zbývá **balení aplikace** a **CI** (ZADANI.md §3.1): `electron-builder` není nastavený, workflow nikdy neběžel (repozitář není na GitHubu). Repozitář nemá **licenci**.

**Zjištění 2026-12-23:** sestavený web nápovědy (`apps/docs`, statické soubory, asi 4 MB) už dnes v prohlížeči spustí **vlastní ELF** uživatele (tlačítko *Open ELF…*, vyzkoušeno na `getting-started`). Vlastní desku na webu otevřít nejde (*Open board…* je jen v aplikaci). Podporu CH32V003 uvádějí i jiné nástroje (prohlížečové simulátory TIF Sandbox a mokxi, upravené QEMU); jejich kvalitu jsem neověřoval. Odlišuje nás model změřený na čipu, víc čipů na desce, ladění pozpátku a F5 z VS Code.

## Položky

Velikost: S (malá), M (jako běžná dosavadní fáze), L (větší). „Nové“ = nebylo v původním návrhu.

| ID | Co | Velikost | Podmínky |
|---|---|---|---|
| A | **GitHub, licence, CI** na Ubuntu a Windows | S | rozhodnutí zadavatele: účet, veřejně / soukromě, licence |
| B | **Zveřejnit web s emulátorem** (nové) | S | A (nebo jiný hosting) |
| C | **Balení aplikace** (AppImage, instalátor Windows); projekty pro VS Code spustí nainstalovanou aplikaci | M | A; bez podpisu Windows při instalaci varuje, podpis je placený nebo přes program pro open source (neověřeno) |
| D | **Vlastní deska na webu a sdílení odkazem** (nové): otevřít `board.json`, odkaz s deskou a programem | S–M | B |
| E | **Úprava desky v okně** (čipy, součástky, sítě, bez schématu) | M–L | nic; na webu funguje taky |
| F | **Další součástky a most UARTu do PC**: WS2812, RS-485; nové: sedmisegment, bzučák, enkodér, čidlo teploty | M | nic; po částech |
| G | **Test firmwaru v CI uživatele** (nové): `emu run` jako balíček npm nebo akce GitHubu | S | A |
| H | **Programy z Arduino IDE** (nové): ověřit, co běží, a napsat návod | S | nic; stav neznámý |
| I | **Rozšíření pro VS Code** (nové): instalace jedním klikem, založení projektu, spuštění emulátoru | M | C |
| J | **Import z KiCadu** | M | E, F |
| K | **Další změřené čipy** (CH32V002/006, později CH32X035, CH32V203) | L | nový hardware |
| L | **DiffTest** proti skutečnému čipu | M | desky jsou; uživatel to přímo nepozná |
| M | **Součástky jako moduly WebAssembly** | M–L | až o ně někdo požádá |
| N | **Zrychlení horké smyčky** | M | nejdřív změřit, jestli rychlost někomu vadí |

## Pořadí podle přínosu pro uživatelskou základnu

A → B → C → E → D → F → I → H → G → J → K → M → N → L

## Pořadí podle pracnosti (od nejmenší)

A, B, H, G (S) → D (S–M) → C, F, I, J, L, N (M) → E, M (M–L) → K (L)

## Doporučení

1. **První fáze: A + B + C.** Bez nich se k emulátoru nikdo nový nedostane. B je z nich největší přínos za nejmenší práci.
2. **Druhá: E + D.** Vlastní zapojení bez ruční úpravy JSON, a to i v prohlížeči.
3. **Třetí: F + I**, G a H přidat kdykoli mezi tím.

## Rozhodnutí zadavatele (2026-12-23)

- **GitHub:** účet si založí zadavatel, projekt bude **veřejný**.
- **Licence:** **MIT**.
- **Podpis pro Windows:** neřeší se (instalátor bude nepodepsaný, návod varování popíše).

## Před zveřejněním

- Všechny commity kromě prvního nesou **soukromý e-mail zadavatele**. Do zveřejnění rozhodnout: (a) zveřejnit kopii historie s adresou `noreply` GitHubu (změní hashe; 33 hashů zmíněných v dokumentech a 25 tagů se převede podle mapy, původní repozitář zůstane beze změny), (b) začít na GitHubu jedním commitem bez historie, (c) nechat adresu viditelnou. Doporučení: (a).
- Tajné údaje (tokeny, klíče) hledání podle běžných vzorů v historii nenašlo. Cizí kód v repozitáři je ch32fun (MIT, `LICENSE` přiložená). Cesty `/home/otik` a sériová čísla programátorů v protokolech jsou neškodné.
- Přístup agenta: přes účet zadavatele (`gh auth login` v Ubuntu, oprávnění `workflow` kvůli `.github/workflows`). `push` dál jen na pokyn (ZADANI.md §0).

## Rozhodnuto dodatečně (2026-12-23)

E-mail: varianta (a), adresa `noreply` GitHubu. Jméno v licenci `ch32emulator`, projekt `ch32emulator/ch32v003-emulator`. Repozitář i web musí říkat, že je emulátor neoficiální a vytvořený pomocí AI Claude. Zadání první fáze: [../faze/F11-zverejneni.md](../faze/F11-zverejneni.md) (čeká na schválení).

## Rozhodnutí zadavatele (2026-12-25)

- **D (odkaz s deskou) se teď nedělá**, možná později. Desky se sdílejí jako soubory.
- **E (úprava desky v okně) je další fáze**, jako vlastní editor v samostatném okně: [../faze/F12-editor-desky.md](../faze/F12-editor-desky.md) (schváleno 2026-12-25). KiCad nejde vložit do aplikace, zůstává jako možný import (J).
- Projekt je oznámený.

## Další součástky (2026-12-30)

Z položky F zadavatel vybral součástky. Zadání: [../faze/F15-soucastky.md](../faze/F15-soucastky.md) (schváleno 2026-12-30). RS-485 a most UARTu do počítače v něm nejsou.

## Programy z Arduino IDE (2026-12-31)

Položku H zadavatel vybral jako další práci. Zadání: [../faze/F16-arduino.md](../faze/F16-arduino.md) (návrh, čeká na schválení). Proti původnímu odhadu S je větší: k ověření a návodu přibyl sériový monitor a práce na I2C.
