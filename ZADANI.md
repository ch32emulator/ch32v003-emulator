# Zadání: Emulátor CH32V003 se simulací desky (TypeScript + Electron + Vue 3 + Pinia)

> Tento dokument je **jediný zdroj pravdy** pro implementaci. Shrnuje architekturu, rozhodnutí odsouhlasená se zadavatelem a fakta ověřená v originálních zdrojích (odkazy na soubory a řádky).
>
> **Struktura dokumentace:**
> - `ZADANI.md` (tento soubor): co a proč. Architektura, pravidla, rozhodnutí.
> - `faze/F1-zaklad.md` … `faze/F10-ch32v00x.md`: jak a v jakém pořadí. Úkoly a akceptační kritéria milníků. Pořadí fází je v sekci 14 (F8–F10 se dělají před F7).
> - `CLAUDE.md` (v kořeni repozitáře): krátký vstupní bod pro agenta.
> - `ZMENY.md`: přehled změn mezi verzemi zadání (jen pro informaci, není zdroj pravdy). Aktuální verze: **3.0**.
> - `docs/NAVRH-M17.md`: rešerše a zdůvodnění, ze kterých vychází verze 3.0 (podklad, ne zdroj pravdy).
>
> Při rozporu mezi souborem fáze a tímto dokumentem platí tento dokument. Rozpor nahlas (sekce 0).
>
> **Než začneš programovat, přečti celé zadání a soubor aktuální fáze.** U všeho, co tu není jednoznačně dané, **se zeptej a nehádej**.

---

## 0. Pravidla práce pro agenta

1. **Nejdřív studuj, pak programuj.** Před každým milníkem si projdi příslušné zdroje (sekce 2) a ověř fakta, na kterých milník stojí. Pokud zdroj tvrdí něco jiného než toto zadání, **zastav se a nahlas rozpor**.
2. **Žádné hypotézy bez důkazu.** Každé chování hardwaru v kódu musí mít v komentáři odkaz na zdroj (soubor:řádek v ch32fun, kapitolu manuálu). Nezdokumentované chování patří do `ASSUMPTIONS.md` (sekce 11).
3. **Postupuj po milnících (sekce 14)** a každý uzavři splněním akceptačních kritérií a zelenými testy. Nepředbíhej. Architektonické přípravy, které zadání výslovně požaduje dřív (např. serializovatelný stav v M1/M2, rozhraní modelu časování v M1), ale nejsou předbíhání.
4. **Při nejasnostech se ptej.** Neodhaduj, jak věci fungují.
   - **Autonomní režim (bez obsluhy):** otázku zapiš do `docs/QUESTIONS.md` (ID `Q-001`…, kontext, možnosti, tvé doporučení). Práci na části, která na odpovědi závisí, zastav. Pokračuj jen na částech, které na ní nezávisí a nepředbíhají milník. Nerozhoduj za zadavatele.
5. **Git: agent smí commitovat.** Pravidla:
   - Commituj průběžně, po každém uceleném kroku, který prochází lintem, typecheckem a testy oblastí, kterých se změna týká (před sloučením do `main` všemi, `pnpm test`). Nikdy necommituj rozbitý stav.
   - Commity malé a popisné, zprávy v angličtině ve formátu Conventional Commits (`feat(core): …`, `fix(gdb): …`, `test(cpu): …`, `docs: …`, `chore: …`).
   - Uzavření milníku označ tagem `m0`, `m1`, … na commitu, kterým milník splnil akceptační kritéria.
   - Necommituj build výstupy, `node_modules` ani lokální konfiguraci (`.gitignore` založ v M0). Výjimka: předpřeložené testovací `.elf` ve `firmware/` (sekce 13).
   - **Nepřepisuj historii** (`push --force`, `rebase` publikovaných commitů, `reset --hard` přes cizí změny) a **nedělej `push`** ani nezakládej pull requesty, pokud k tomu zadavatel nedá pokyn.
6. **Ruční ověření, které agent neumí provést** (např. klikání ve VS Code, PlatformIO GUI): připrav skript nebo přesný kontrolní seznam v `docs/`, automatizuj vše, co jde (gdb v batch režimu), a ruční část zapiš do `docs/QUESTIONS.md` jako „čeká na ruční ověření zadavatelem“. Milník se uzavře, až zadavatel ruční část potvrdí.

---

## 1. Cíl projektu

Multiplatformní desktopová aplikace (Electron): **emulátor mikrokontroléru WCH CH32V003 se simulací desky**. CH32V003 má jádro QingKe V2A, RV32EC + rozšíření XW, 48 MHz, 16 KB flash a 2 KB SRAM. Emulace CPU a periferií spouští nezměněný firmware (ELF), deska (sítě mezi piny, součástky, víc čipů) se simuluje.

Primární použití je **vývoj a automatické testování firmwaru bez fyzické desky a bez senzorů**, včetně systémů z mnoha spolupracujících čipů:

- Načte `.elf` přeložený přes **ch32fun** (primárně) nebo přes PlatformIO (`platform-ch32v`, včetně instrukcí XW) a spustí ho.
- Zobrazí `printf` výstup (debug schránka ch32fun, později i UART).
- Umožní ladění na úrovni zdrojového kódu ve **VS Code přes GDB** (Cortex-Debug, Native Debug, PlatformIO). Emulátor poskytuje GDB Remote Serial Protocol.
- Vizualizuje stav hardwaru: registry, paměť, piny, periferie, zdrojový kód, časový průběh signálů (logický analyzátor).
- Pomáhá odhalit chyby, které se projeví až na čipu: kalibrované časování (5.11), náhodný obsah RAM po zapnutí, řízený rozptyl se semínkem a profil „jako bez programátoru“ (6.8).
- **Automatizované testy a průzkum kombinací** (6.9): headless série běhů desky s desítkami čipů, se semínky a parametry konfigurace, paralelně na všech jádrech hostitele. To je hlavní přínos emulátoru: CH32V003 je levný, takže zajímavé jsou hlavně systémy z mnoha spolupracujících čipů a jejich ověřování dřív, než se postaví.
- Emuluje **všechny číslicové periferie CH32V003** (RCC, FLASH, PFIC, SysTick, GPIO, AFIO, EXTI, USART1, TIM1, TIM2, DMA, ADC, I2C, SPI, IWDG, WWDG, PWR) a nabízí **modely součástek** (tlačítko, LED, pull-up, generátor průběhu, analogový zdroj, zařízení na I2C/SPI), aby šlo vyvíjet bez senzorů.
- **Deska s více čipy CH32V003** propojenými dráty na **jedné společné časové ose**:
  - Breakpoint na libovolném čipu **zastaví čas celé desky**. Všechny čipy stojí ve stejném okamžiku a uživatel vidí stav a kód každého z nich.
  - Simulace je deterministická. **Výsledek nezávisí na plánování** (lockstep i kauzální plánovač dají bit po bitu totéž, sekce 6.4 a 6.7).
- **Ladění pozpátku** (reverse step/continue) po celé desce a **soubor relace** (snímek + deník vstupů), který jde přenést a přesně přehrát.

**Pojmy přesnosti (závazné):**
- **Přesnost vůči modelu:** výsledek se přesně řídí modelem časování (5.11) a pravidly pořadí (6.2), bez ohledu na plánování a dávkování. Tohle zadání vyžaduje.
- **Přesnost vůči HW:** jak moc model časování odpovídá skutečnému čipu. Emulátor má dva modely (5.11): **instrukční** (1 takt na instrukci, nejrychlejší) a **kalibrovaný** (cyklově přibližný, řízený **tabulkou parametrů časování**). Model je záměrně jednoduchý. Tabulka se plní z měření na čipu zadavatele co nejdřív (první malá měřicí sada po M1, 5.11.3), do té doby ze zveřejněných měření a odhadů. Struktura modelu se rozšiřuje jen tam, kde to ukáže měření (5.11.4). Cyklově *přesný* model (každá zvláštnost pipeline, softwarové USB) je mimo rozsah.

**Mimo rozsah (zatím):** cyklově přesné časování jádra nad rámec kalibrovaného modelu, analogová simulace obvodů (ADC čte zadané napětí, nic se nepočítá; OPA a komparátor od M22 jen jako ideální prvky, 8.8), oficiální podpora firmwaru z MounRiver Studia (může fungovat, netestuje se), paralelní běh jedné desky na více jádrech CPU hostitele (nezávislé běhy série běží paralelně, 6.9), čipy jiných architektur než RISC-V od WCH (AVR, ARM, ESP32; rozhodnutí zadavatele 2026-12-06).

### 1.1 Cílový stav (kam projekt směřuje)

Tahle sekce popisuje, jak má produkt vypadat **po všech plánovaných fázích**, včetně směru za nimi. Slouží k tomu, aby každá fáze stavěla na správných základech a nic se nemuselo přepisovat. **Závazné jsou jen úkoly a kritéria v souborech fází**; to, co je tu označené jako „směr“, se neimplementuje bez nového rozhodnutí zadavatele.

- **Emulátor rodiny čipů WCH s jádrem QingKe, ne jednoho čipu.** CH32V003 zůstává referenční a nejlépe ověřený čip. Od F10 přibývá rodina **CH32V00x** (CH32V002, V004, V005, V006, V007; jádro V2C = V2A + násobení Zmmul). **Směr:** CH641 (jádro V2A, USB PD), čipy s jádrem V4 (CH32X035, CH32L103, CH32V203; RV32IMAC, PFIC V4, USB), u CH32V30x i FPU. Čipy s rádiem (CH57x/58x/59x) a dvoujádrový CH32H417 se neplánují. **Neměřené čipy se uživateli nenabízejí jako rovnocenné (rozhodnutí zadavatele 2026-12-22, P30 až P34 a):** v aplikaci a lekcích je jen změřený CH32V003 (všechna pouzdra); CH32V00x zůstává v kódu, testech, `board.json` a příkazové řádce, v aplikaci až po zapnutí nastavení „neměřené čipy“ a vždy s upozorněním, v nápovědě na jedné stránce „experimentální“, na příkazové řádce s varováním. Čip se odkryje, až bude změřený (`docs/METODIKA-MERENI.md`).
- **Čip je popsaný daty** (5.13): paměť, instrukční sada, instance periferií, čísla přerušení, pouzdra a vývody, tabulka časování. Nový čip je hlavně nový popis a nové typy periferií, ne změna jádra emulátoru.
- **Deska může obsahovat různé čipy** (různé typy i pouzdra) na jedné časové ose se všemi dosavadními zárukami (determinismus, kauzální plánovač = lockstep, zastavení v řezu, ladění pozpátku, soubor relace).
- **Pouzdro je součást konfigurace čipu.** Nevyvedené piny a vývody, na které je spojeno víc GPIO (např. CH32V003J4M6), se chovají jako na skutečném čipu (5.13.3).
- **Kontrola elektrických pravidel desky (ERC, 6.10)** hlásí chyby zapojení, které by se jinak našly až na DPS: pin mimo pouzdro, konflikt na sdruženém vývodu, přepětí na vstupu, open-drain síť bez pull-upu, EXTI na plovoucím vstupu.
- **Časová osa je rychlá:** kontrolní body jsou kompaktní a samostatné (7.1), skok v čase stojí jednotky milisekund, dosah záznamu jsou minuty.
- **Kalibrace je otevřená uživatelům** (5.11.6): kdo má čip a WCH-LinkE, změří tabulku časování sám (`emu calibrate`), ověří ji a může ji sdílet. Emulátor vybírá tabulku podle dílu.
- **Nový uživatel se naučí emulátor sám:** průvodce v aplikaci nad připravenými příklady a dokumentace s živým emulátorem v prohlížeči (12.1, 12.2). Každá lekce je zároveň automatický test.
- **Směr po F10** (bez závazku; před zahájením předlož zadavateli návrh): položky ze sekce 14 „Po F10“ (RS-485, WS2812, most UARTu do počítače, editace desky v UI), **import zapojení z KiCadu** (netlist → `board.json`, pouzdro ze symbolu), **DiffTest** (porovnání emulátoru se skutečným čipem krok po kroku přes WCH-LinkE), uživatelské součástky jako **moduly WebAssembly** (snímek = kopie lineární paměti), zrychlení horké smyčky (rozpoznání čekacích smyček, překlad bloků).

### 1.2 Invarianty platné od verze 3.0

Platí pro **každý nový nebo upravovaný kód**, i když funkce, kvůli které existují, přijde až v pozdější fázi:

1. **Žádné nové konstanty konkrétního čipu** (velikost flash/RAM, báze periferií, počty pinů, čísla přerušení) mimo popis čipu (5.13) a mimo místa, která M20 převádí. Do M20 se nové konstanty přidávají jen do `bus/memmap.ts` nebo do kódu periferie s odkazem na zdroj, aby je M20 našel na jednom místě.
2. **Žádný kód nepředpokládá jediný typ čipu na desce.** Co se liší podle čipu (instrukční sada, periferie, piny, tabulka časování), se bere z čipu, ne z desky ani z globální konstanty.
3. **Stav je kompaktní.** Nový stav periferií a součástek (od M19 závazně) se ukládá do typovaných polí s pevným rozložením, ne do objektů s mnoha klíči. Kontrolní bod se nikdy neskládá z řetězu rozdílů (7.1).
4. **Prvky UI, na které odkazuje nápověda, mají stálou kotvu** `data-tour="…"` (12.1). Kotva se nepřejmenovává bez úpravy lekcí; test to hlídá.
5. **Texty pro uživatele (UI, nápověda, lekce, dokumentace webu) jsou anglicky** a připravené na překlad (řetězce v jednom místě, ne rozeseté v kódu). Dokumenty pro zadavatele a vývoj v `docs/` zůstávají česky.
6. **Formáty souborů se verzují** (`formatVersion`). Změna stavu, snímku nebo relace zvýší verzi; starší soubory relací se odmítnou srozumitelnou chybou. `board.json` starší verze se **přijímá** (zpětná kompatibilita konfigurace).

---

## 2. Zdroje

### 2.1 Autoritativní zdroje chování

| Zdroj | Kde | Použití |
|---|---|---|
| **ch32fun** (dříve ch32v003fun) | https://github.com/cnlohr/ch32fun, ověřeno na commitu `6fb28a82eaa47915455ba239a20692c90d2bb26d` (2026-11-12) | startup, linker, debug printf, registry periferií (`ch32fun/ch32v003hw.h`), příklady |
| **minichlink** (součást ch32fun, stejný commit) | `minichlink/minichlink.c` | chování hostitele debug schránky (`DefaultPollTerminal`, ř. 3167–3209; vstup z klávesnice ř. 571–593) |
| **QingKe V2 Processor Manual V1.1** | https://code.nolog.cz/Kizarm/RISC-V/raw/branch/main/V003/doc/QingKeV2_Processor_Manual.PDF | CSR, výjimky, PFIC, HPE, VTF, SysTick |
| **QingKe V2 Debug Manual** | https://github.com/openwch/ch32v003 (soubor `RISC-V QingKeV2 Microprocessor Debug Manual.pdf`) | debug modul (DMDATA schránka: `hartinfo.dataaddr = 0x0f4`, báze `0xe0000000`) |
| **CH32V003 Reference Manual (TRM)** | http://www.wch-ic.com/downloads/CH32V003RM_PDF.html | periferie: RCC, GPIO, AFIO, FLASH, TIM, USART, ADC, DMA, I2C, SPI, EXTI, IWDG, WWDG, PWR |
| **CH32V003 Datasheet** | wch-ic.com | mapování pinů, elektrické vlastnosti (pro ADC, časování) |
| **RISC-V Unprivileged + Privileged ISA spec** | https://github.com/riscv/riscv-isa-manual | sémantika instrukcí, CSR instrukcí, HINT kódování |
| **LLVM: rozšíření Xwchc (XW)** | llvm-project commit `3c5f929ad093` (PR #97925), soubor `llvm/lib/Target/RISCV/RISCVInstrInfoXwch.td` + testy `llvm/test/MC/RISCV/xwchc-*` | kódování 8 komprimovaných instrukcí XW (výrobce kódování potvrdil, viz diskuse u PR) |
| **GDB Remote Serial Protocol** | https://sourceware.org/gdb/onlinedocs/gdb/Remote-Protocol.html | pakety, stop reply, `qSupported`, `qRcmd`, reverzní pakety `bs`/`bc` |
| **DWARF Debugging Information Format** (verze 4 a 5) | https://dwarfstd.org | `.debug_line` (M7) |
| **PlatformIO platforma CH32V** | https://github.com/Community-PIO-CH32V/platform-ch32v, ověřeno na commitu `f26b06a375c5a8b4dd58af5265538e88aa2a68c7` (2026-10-30) | `boards/genericCH32V003F4P6.json` (`march: rv32ecxw`), `platform.py` (výchozí GDB init příkazy), `builder/frameworks/_bare.py` |
| **Cortex-Debug** | https://github.com/Marus/cortex-debug/wiki (stránky „External gdb server configuration“, „Cortex-Debug Under the hood“) | výchozí spouštěcí příkazy (`monitor reset halt`, `load`) |

Při rozporu mezi manuálem WCH a chováním ch32fun má přednost to, **co firmware z ch32fun skutečně potřebuje**. Rozpor ale zapiš do `ASSUMPTIONS.md`.

### 2.2 Sekundární zdroje (měření a reverzní inženýrství; použij, ale označ jako nejisté)

| Téma | Kde |
|---|---|
| Měření časování instrukcí a kódy XW na reálném čipu | https://github.com/CaiB/CH32V003-Architecture-Exploration (commit `e293b2a12e5c0fe896e13993137c69190da00fba`), `Analysis/InstructionTimingProcess.md`, `Analysis/NewInstructionNotes.md` |
| Latence přerušení (s HPE / bez HPE) | `examples/exti_pin_change_isr/README.md` v ch32fun |

### 2.3 Studijní materiály k synchronizaci a ladění (inspirace, ne ke kopírování)

| Téma | Kde |
|---|---|
| Renode: časový rámec (kvanta, synchronizační fáze) | https://renode.readthedocs.io/en/latest/advanced/time_framework.html |
| Renode: GDB, virtuální čas stojí při zastavení CPU | https://renode.readthedocs.io/en/latest/debugging/gdb.html |
| SystemC TLM: temporal decoupling, quantum keeper | https://www.cl.cam.ac.uk/teaching/0910/P35/obj2.2/page29.html |
| PDES: konzervativní (Chandy–Misra–Bryant) vs. optimistické (Time Warp) metody | https://sigsim.acm.org/conf/mskr/Courseware/Fujimoto/Slides/FujimotoSlides-11-TimeWarpLocalControl.pdf |
| Debug Adapter Protocol (`stepBack`, `reverseContinue`) | https://microsoft.github.io/debug-adapter-protocol/specification.html |
| PlatformIO: vlastní GDB server (`debug_tool = custom`) | https://docs.platformio.org/en/latest/plus/debug-tools/custom.html |

---

## 3. Technologie a konvence

- **Jazyk:** TypeScript, `strict: true`. Identifikátory a komentáře v kódu anglicky.
- **Monorepo:** pnpm workspaces.
- **Build:** `electron-vite` pro desktop, `tsc`/`vite` pro knihovní balíčky.
- **UI:** **Vue 3 + Pinia** (povinné). Komponenty v Composition API se `<script setup lang="ts">`. Veškerý sdílený stav UI (stav desky a čipů, registry, piny, konzole, log varování, nastavení) žije v **Pinia storech** (setup syntax `defineStore('id', () => { … })`), ne v globálních proměnných ani v `provide/inject`. Komunikaci s utility procesem (MessagePort) zapouzdři do jednoho modulu/storu, komponenty nevolají MessagePort přímo. Velká data ve storech drž přes `shallowRef` / `markRaw` (sekce 4).
- **Testy:** Vitest.
- **Verze závislostí:** aktuální stabilní v době založení projektu, zamčené v `pnpm-lock.yaml`. Nevymýšlej verze z paměti; ověř je přes registr.
- **Platformy:** primární vývojové prostředí je **Ubuntu**. Cílové platformy jsou **Linux (Ubuntu) a Windows**; macOS se neblokuje, ale netestuje se. Podrobnosti v sekci 3.1.

### 3.1 Multiplatformní vývoj (Ubuntu primárně)

**Vývojové prostředí na Ubuntu:**
- Node.js (aktuální LTS) + pnpm.
- RISC-V překladač pro přeložení testovacích firmwarů: xPack `riscv-none-elf-gcc` (doporučeno, stejný i na Windows), případně `gcc-riscv64-unknown-elf` z apt. ch32fun podporuje Linux nativně.
- GDB pro ověření M5: `gdb-multiarch` z apt nebo `riscv-none-elf-gdb` z xPacku. VS Code + Cortex-Debug (nebo Native Debug), PlatformIO.
- Volitelně `llvm-objdump` (LLVM ≥ 19) jako referenční disassembler instrukcí XW v testech.
- Pro měření na skutečném čipu (5.11.3, etapy od M1, závěrečné M16): `minichlink` z ch32fun (na Ubuntu potřebuje `libusb-1.0-0-dev` a udev pravidlo pro WCH-LinkE; postup v `docs/CALIBRATION.md`).
- Pro spuštění Electronu v headless CI na Linuxu použij `xvfb-run`. Testy `core` a `gdb` Electron nepotřebují.

**Pravidla, která musí kód dodržet:**
1. **Cesty k souborům:** v `apps/desktop` a `packages/gdb` vždy `node:path` (`path.join`, `path.resolve`), nikdy ručně skládané řetězce s `/` nebo `\`. `packages/core` se souborovým systémem nepracuje vůbec: ELF, konfiguraci desky, zdrojové soubory a ostatní vstupy dostává jako `ArrayBuffer` / `Uint8Array` / prostá data.
2. **Konce řádků:** v kořeni repa `.gitattributes` s `* text=auto eol=lf`; binární soubory (`*.elf`, `*.bin`, `*.hex`, obrázky, soubory relací) označ jako `binary`. Editor podle `.editorconfig` (LF, UTF-8).
3. **Žádné nativní Node moduly** (`.node`, node-gyp) bez předchozího souhlasu zadavatele. Celý projekt musí jít nainstalovat a sestavit bez kompilátoru C/C++.
4. **Skripty v `package.json`** musí fungovat na Linuxu i ve Windows: žádné bashové konstrukce (`rm -rf`, `&&` s proměnnými prostředí, `export`). Použij multiplatformní nástroje (`rimraf`, `cross-env`) nebo Node skripty (`scripts/*.mjs`). Pomocné bash skripty jsou povolené jen pro překlad firmwaru (`firmware/build.sh`) a musí mít ekvivalent pro Windows, nebo být jasně označené jako „jen Linux/WSL“.
5. **Velikost písmen v názvech souborů:** Linux je case-sensitive, Windows ne. Importy musí přesně odpovídat názvu souboru (ESLint/TS `forceConsistentCasingInFileNames: true`).
6. **Síť (GDB stub):** naslouchat na `127.0.0.1`, ne na `0.0.0.0` (bez firewallových dotazů na Windows, bezpečnější). Obsazený port hlásit srozumitelnou chybou v UI.
7. **Ukončení procesů:** utility proces a všechny TCP servery se musí korektně ukončit při zavření hlavního okna na obou systémech (žádné viset zůstávající procesy).

**CI a balení:**
- GitHub Actions s maticí `ubuntu-latest` + `windows-latest`: lint, typecheck, testy (`core`, `gdb`, integrační testy firmwaru). Testy s `gdb-multiarch` jen na Ubuntu.
- Balíčky přes `electron-builder`: na Linuxu AppImage (+ volitelně `.deb`), na Windows NSIS instalátor. **Každá platforma se balí na vlastním runneru**, ne křížově přes Wine.
- Lokálně na Ubuntu stačí `pnpm dev` / `pnpm test`; balíček pro Windows vzniká v CI.

### 3.2 Struktura repozitáře

```
/
├─ CLAUDE.md
├─ ZADANI.md
├─ ZMENY.md
├─ faze/           # F1–F16: postup po fázích (pořadí v §14)
├─ packages/
│  ├─ core/        # čistý TS emulátor + simulace desky – ŽÁDNÉ závislosti na Node.js, Electronu ani DOM
│  └─ gdb/         # GDB Remote Serial Protocol nad debug API (Node `net`), jeden server na čip
├─ apps/
│  ├─ desktop/     # Electron (main, preload, utility process vč. řidiče desky) + Vue 3 renderer (víc oken)
│  ├─ cli/         # headless spouštěč desky pro testy, CI a průzkum kombinací: profily, semínka, paralelní série (6.8, 6.9, M8)
│  └─ docs/        # (M18) web dokumentace s živým emulátorem, VitePress (12.2)
├─ firmware/       # testovací firmwary (zdroje + předpřeložené .elf), vč. variant příkladů a párů pro víc čipů
│  └─ calibration/ # kalibrační a ověřovací firmware pro skutečný čip i emulátor (5.11)
├─ examples/vscode/ # hotové projekty VS Code pro uživatele (F5 = překlad, spuštění emulátoru, ladění; 10.5)
├─ calibration/    # naměřené protokoly z HW (*.log) a jejich import (*.json), verzované
├─ docs/
│  ├─ ASSUMPTIONS.md
│  ├─ QUESTIONS.md
│  ├─ BENCHMARKS.md
│  ├─ CALIBRATION.md  # postup měření na HW pro zadavatele
│  ├─ TIMING.md       # popis modelu časování a odvození parametrů z měření
│  └─ …            # návody (VS Code, PlatformIO), formát board.json, formát relace, modely součástek
└─ pnpm-workspace.yaml
```

**Tvrdé pravidlo:** `packages/core` nesmí importovat nic z `node:*` (ani bez prefixu, např. `fs`), `electron` ani používat DOM/Node globály (`setImmediate`, `setTimeout`, `performance`, `process`, `window`, `document`). Pohlídej to přes ESLint (`no-restricted-imports` + `no-restricted-globals`) a `tsconfig` bez typů Node a bez `lib: dom`.

---

## 4. Architektura procesů (Electron)

```
Hlavní okno (deska) ─┐
Odtržený panel čipu ─┼─ MessagePort ─→ Utility process (Node) ←— TCP (port na čip) —— GDB / VS Code / PlatformIO
Odtržený panel čipu ─┘                  ├─ řidič desky (smyčka, setImmediate, reálný čas)
        ↑                               ├─ core: Board (N × Machine, sítě, součástky, plánovač desky)
        └──── Main process ─────────────┘  └─ gdb: server pro každý čip
             (okna, dialogy, soubory; spouští utility process, předává MessagePorty)
```

- **Celá deska (všechny čipy) běží v jednom `utilityProcess`**, v jednom vlákně, na jedné časové ose. Nikdy v rendereru ani v main procesu. Pomalejší běh při víc čipech je přijatá cena za determinismus a jednoduchost (odsouhlaseno).
- **Řidič desky** (`apps/desktop/src/utility/boardDriver.ts`) volá `Board.runBatch()` z `core`, mezi dávkami vrací řízení event loopu (`setImmediate`) a v režimu reálného času brzdí podle `performance.now()`. `core` sám žádnou smyčku ani hodiny nemá (6.6).
- **Okna:** jedno hlavní okno s pohledem na desku (čipy a dráty mezi nimi) a panely jednotlivých čipů. Panel jde **odtrhnout** do samostatného `BrowserWindow`. Každé okno má vlastní `MessagePort` do utility procesu a vlastní instanci Pinia. Jediným zdrojem pravdy je utility proces; okna se mezi sebou nesynchronizují, každé jen odebírá stav (deska nebo konkrétní `chipId`).
- **Data do UI** jdou po dávkách (snapshot stavu 30–60× za sekundu), ne po každé instrukci. **Další dávku dostane okno, až tu minulou potvrdí** (F13, M32): pomalé okno se jen méně často překresluje a nic se před ním nehromadí. Velká data (RAM, historie sítí) posílej jako `ArrayBuffer` (transfer). `SharedArrayBuffer` až když bude potřeba.
- **Ve Vue nesmí být velká pole reaktivní:** použij `shallowRef` / `markRaw`.
- **Protokol zpráv** je typovaný (sdílený TS typ `EmuCommand` / `EmuEvent`, discriminated union) a definovaný v `core` (jen typy, bez runtime závislostí). Zprávy týkající se čipu nesou `chipId`. Zprávy týkající se desky (běh, pauza, čas, sítě) jsou bez `chipId`.

---

## 5. Emulační jádro čipu (`packages/core`)

### 5.1 Moduly

```
core/src/
  cpu/          # dekodér (RV32EC + XW), vykonávání, CSR, trapy, mret, HPE, sleep
  timing/       # TimingModel: instrukční a kalibrovaný model, tabulka parametrů časování (data), validace tabulky (5.11)
  bus/          # paměťová mapa, rychlá cesta pro flash/RAM, dispatch periferií
  scheduler/    # lokální čítač taktů čipu + fronta událostí (události jsou DATA, ne closures)
  interrupts/   # PFIC (+ VTF)
  peripherals/  # RCC, FLASH, SysTick, GPIO, AFIO, EXTI, USART1, TIM1, TIM2, DMA, ADC, I2C, SPI, IWDG, WWDG, PWR
  debugmod/     # model debug modulu: DMDATA0/1, SENTINEL (printf schránka) + emulovaný hostitel
  debug/        # debug API čipu: breakpointy, krok, halt, čtení/zápis reg/mem
  loader/       # ELF, symboly, DWARF .debug_line (M7), Intel HEX/BIN (M14)
  machine.ts    # sestavení jednoho čipu; runUntil(); save/loadState()
  board/        # deska: N × Machine, součástky, lockstep a kauzální plánovač, zarovnání při zastavení (sekce 6)
  components/   # modely součástek (tlačítko, LED, rezistor, generátor, analogový zdroj, I2C/SPI zařízení)
  time/         # časová základna desky v ns, přesný převod takty ↔ čas (sekce 6.2)
  nets/         # sítě, budiče, historie změn (sekce 6.3)
  snapshot/     # snímky, deník vstupů, přehrávání (sekce 7)
  random/       # bezstavové deterministické losování se semínkem (sekce 6.8)
  assumptions.ts# registr předpokladů + tolerantní/přísný režim + deduplikace varování
  chips/        # popisy čipů jako data (5.13, od M20)
```

### 5.2 Zásady

1. **Čas:** uvnitř čipu je jediným zdrojem času **lokální čítač taktů** (`cycles: number`). Mezi čipy se čas porovnává jen přes **časovou základnu desky** (sekce 6.2). `core` nikdy nepoužívá hodiny počítače; brzdění na reálný čas dělá řidič desky mimo `core` (4, 6.6).
2. **Determinismus:** stejný firmware + stejná konfigurace desky + stejné vstupy (deník) = stejný průběh, bit po bitu. Žádné `Math.random()` ani `Date.now()` v `core`. Náhodnost je povolená jen přes **deterministické bezstavové losování se semínkem** (6.8). Při stejném čase rozhoduje pevné pořadí (klíč události, 6.2).
3. **Plánovač událostí** místo „tikání“ periferií: periferie si naplánuje událost na konkrétní takt (např. přetečení SysTicku). Plánovač je min-halda podle čísla taktu. **Události jsou prostá data** (`{ cycle, kind, targetId, payload }`) s obslužnými funkcemi vybíranými podle `kind`. Žádné closures ve frontě, jinak by nešla serializovat (sekce 7). Čítače periferií (SysTick, TIM) se **neinkrementují po taktech**, odvozují se při čtení z čítače taktů.
4. **Sběrnice je jediný přístup k paměti.** CPU nikdy nesahá přímo do polí, kromě rychlé cesty ve sběrnici (5.4).
5. **Jedno debug API** používá UI i GDB stub.
6. **Víc instancí:** `Machine` musí jít vytvořit libovolněkrát v jednom procesu. **Žádný stav na úrovni modulu** (cache, tabulky, handlery): vše patří instanci. Neměnné konstantní tabulky (např. dekódovací tabulky vytvořené jednou a zmrazené `Object.freeze`) jsou povolené. Ověřuje se testem se dvěma instancemi s různým firmwarem (M2).
7. **Serializovatelný stav:** celý stav `Machine` (CPU, CSR, RAM, flash, periferie, fronta plánovače, debug modul) jde uložit a obnovit přes `saveState()` / `loadState()` do prostých dat a typovaných polí. Obnova a pokračování musí dát přesně stejný průběh jako nepřerušený běh (M2). Cache dekódovaných instrukcí se neukládá, při obnově se zneplatní. Totéž platí pro součástky (`components/`).
8. **Řízení zvenku:** čip neobsahuje vlastní nekonečnou smyčku. Běh řídí deska přes `runUntil(...)` (5.12).

### 5.3 Paměťová mapa (CH32V003)

> Tabulka platí pro CH32V003. Od M20 jsou tyto hodnoty v popisu čipu (5.13) a ostatní čipy mají vlastní popis. Rodina CH32V00x má stejné rozložení s jinými velikostmi a dalšími periferiemi (8.8).

| Oblast | Adresy | Poznámka / zdroj |
|---|---|---|
| Alias flash (boot) | `0x0000_0000`–`0x0000_3FFF` | ch32fun linkuje kód sem: `ch32fun/ch32fun.ld:6` (šablona; skutečný skript `generated_ch32v003.ld` vzniká preprocesorem, `ch32fun.mk:72`). Zrcadlí uživatelskou flash (nebo systémovou flash podle režimu bootu, M14). |
| Uživatelská flash | `0x0800_0000`–`0x0800_3FFF` | `FLASH_BASE` „alias region“: `ch32v003hw.h:522` |
| Systémová flash (bootloader 1920 B), ESIG, option bytes | `0x1FFF_F000`…, `ESIG_BASE 0x1FFFF7E0`, `OB_BASE 0x1FFFF800`, `VENDOR_CFG0_BASE 0x1FFFF7D4` | `ch32v003hw.h:562–563, 568`. Do M14 jen čtení konstant (ESIG: velikost flash, UID; hodnoty ověř v TRM). UID každého čipu na desce musí jít nastavit (výchozí: odlišné, deterministicky odvozené z indexu čipu). Option bytes a systémová flash: M14. |
| SRAM | `0x2000_0000`–`0x2000_07FF` | `ch32fun.ld:7`. Obsah po zapnutí podle vzoru RAM (6.8); reset čipu (SYSRESET, watchdog, probuzení ze standby podle TRM) obsah zachová → A-027. |
| APB1 | od `0x4000_0000` (TIM2 `+0x0000`, WWDG `+0x2C00`, IWDG `+0x3000`, I2C1 `+0x5400`, PWR `+0x7000`) | `ch32v003hw.h:529, 533–537` |
| APB2 | od `0x4001_0000` (AFIO `+0x0000`, EXTI `+0x0400`, GPIOA `+0x0800`, GPIOC `+0x1000`, GPIOD `+0x1400`, ADC1 `+0x2400`, TIM1 `+0x2C00`, SPI1 `+0x3000`, USART1 `+0x3800`) | `ch32v003hw.h:530, 539–547` |
| AHB | od `0x4002_0000` (DMA1 `+0x0000`, RCC `+0x1000`, FLASH reg. `+0x2000`, EXTEN `+0x3800`) | `ch32v003hw.h:531, 549–559, 566` |
| Debug schránka | `DMDATA0 0xE00000F4`, `DMDATA1 0xE00000F8`, `DMSTATUS_SENTINEL 0xE00000FC` | `ch32v003hw.h:4332–4334`; debug manuál: `hartinfo.dataaddr = 0x0f4`, báze `0xe0000000` |
| PFIC | `0xE000_E000`… (`PFIC_SCTLR` `0xE000_ED10`) | manuál QingKe V2, kap. PFIC; struktura `ch32v003hw.h:3675–3699` |
| SysTick | `0xE000_F000` (CTLR `+0`, SR `+4`, CNT `+8`, CMP `+0x10`) | `ch32v003hw.h:572`, struktura `ch32v003hw.h:94–102` |

- **Reset:** PC = `0x0000_0000`. První slovo je `j handle_reset` (`ch32v003hw.h:51`).
- **Nenamapovaná adresa:** v tolerantním režimu čtení vrátí 0, zápis se ignoruje a do logu jde varování. V přísném režimu nastane access fault (výjimka 5/7). Manuál uvádí access fault u load/store jako nepřesnou asynchronní výjimku; emulátor ji dělá přesnou → `ASSUMPTIONS.md` (A-006).

### 5.4 Sběrnice (`bus`)

- Rozhraní periferie: `{ name, base, size, read8/16/32(offset), write8/16/32(offset, value), peek8/16/32(offset), reset(), saveState(), loadState() }`. `peek*` je čtení pro debugger bez vedlejších efektů (10.1). **8/16bitové přístupy musí fungovat** i u periferií: `PFIC->VTFIDR` a `PFIC->IPRIOR` jsou pole bajtů (`ch32v003hw.h:3682, 3696`). Výchozí implementace 8/16bitového přístupu může skládat z 32bitového čtení a zápisu (read-modify-write) tam, kde to registr snese. U registrů s vedlejšími efekty (zápis 1 maže, čtení maže) to musí periferie řešit sama.
- **Rychlá cesta:** flash a SRAM se čtou přímo z `Uint8Array` (případně přes `DataView` / ruční skládání; rozhodni benchmarkem). Dispatch periferií jen pro adresy mimo flash a RAM.
- **Zápis do SRAM** volá zneplatnění cache dekódovaných instrukcí (5.6).
- **Watch háček** (pro budoucí watchpointy) musí jít zapnout bez zpomalení, když je vypnutý.
- **Přerušitelné čtení (pro synchronizaci desky, sekce 6.4):** čtení periferie (pomalá cesta) může oznámit „potřebuji synchronizaci“. Instrukce se pak nedokončí (bez zápisu do `rd`, bez posunu PC, bez vedlejších efektů čtení, bez připočtení taktů) a čip vrátí řízení desce. Periferie proto musí umět zjistit potřebu synchronizace **před** provedením vedlejších efektů. **Rychlá cesta flash/RAM tím nesmí být zpomalená.** Mechanismus navrhni a ověř benchmarkem.

### 5.5 CPU: stav

| Část | Reprezentace |
|---|---|
| x0–x15 | `Int32Array(16)`; x0 je vždy 0. Instrukce s `rd = x0` **se normálně vykoná** (load provede čtení včetně vedlejších efektů a výjimek, `jal`/`jalr` skočí, CSR instrukce provede zápis), jen se výsledek nezapíše. Dekodér to smí řešit zápisem do „odpadního“ registru, ne převodem na NOP. |
| PC | `number`, vždy normalizovaný `>>> 0` |
| CSR | samostatná pole (`mie`, `mpie`, `mepc`, `mcause`, `mtval`, `mscratch`, `mtvec`, `intsyscr`, `mpop`, `mppop`, `dbgmcuCr`, …); `mstatus` se při čtení skládá z bitů |
| čítač taktů | `number` (lokální takty čipu) |
| stav | `RUNNING` / `SLEEP` / `HALTED` + důvod zastavení |

Celý stav musí jít serializovat (5.2.7).

### 5.6 CPU: načítání, dekódování, cache

- Načítá se po 16bitových částech. Dolní 2 bity `11` = 32bitová instrukce. 32bitová instrukce může ležet na adrese dělitelné 2.
- **Komprimované instrukce se při dekódování rozbalí** na 32bitový ekvivalent (RVC spec), takže vykonávací část zná jen základní operace.
- **Rozšíření XW** (QingKe, v LLVM pojmenované `Xwchc`): 8 komprimovaných forem existujících load/store operací (bajtové a půlslovní `lbu`/`lhu`/`sb`/`sh` relativně k registru i k `sp`). Kódování ber z LLVM (`RISCVInstrInfoXwch.td`, 2.1), ověř proti `CaiB/…/NewInstructionNotes.md` (2.2) a zapiš A-023. Rozbalují se na standardní `lbu`/`lhu`/`sb`/`sh`. Kódy XW leží v prostoru, který v RV32EC (bez F/D a bez Zcb) nemá standardní význam (sloty `c.fld`/`c.fsd`/`c.fldsp`/`c.fsdsp` a rezervovaný funct3 = 100 v kvadrantu 0; přesně podle LLVM); **dekodér CH32V003 je proto vždy dekóduje jako XW** (přepínač „XW vypnuto → illegal“ jen pro testy).
- **Zmmul (jen jádro V2C, rodina CH32V00x, M21):** RM CH32V00x (Overview): „RV32EmC … The "m" extension … implements the multiplication subset of the M extension“, tj. `mul`, `mulh`, `mulhsu`, `mulhu` (bez dělení; `div*`/`rem*` → výjimka 2). ch32fun překládá V00x s `-march=rv32ec_zmmul` (`ch32fun.mk:76–81`). `mul` = `Math.imul`, horní polovina přesně rozkladem na 16bitové části (bez `BigInt`, 5.7). Na jádru V2A (CH32V003) zůstávají všechny instrukce M nelegální. Která rozšíření jádro má, určuje popis čipu (5.13), dekodér a horká smyčka se generují pro každou variantu instrukční sady zvlášť, aby CH32V003 nic nezpomalilo.
- **Nelegální instrukce → výjimka 2**, mimo jiné: registr ≥ 16 (RV32E, včetně 5bitových polí v RVC), M rozšíření na V2A (jádro ho nemá: `ch32fun.mk:76–77` překládá `-march=rv32ec`), rezervovaná RVC kódování (např. `c.addi4spn` s nulovým imm, `c.lui`/`c.addi16sp` s nulou, `c.lwsp` s `rd = 0`, `c.jr` s `rs1 = 0`, instrukce ze samých nul), F/D/A rozšíření, ostatní `funct3` skupiny MISC-MEM (`fence.i` sama na čipu projde jako prázdná instrukce: změřeno 2026-12-12, A-003). **RVC HINT kódování** (např. `c.nop` s nenulovým imm, `c.addi` s `rd ≠ 0` a imm = 0, `c.li`/`c.lui`/`c.mv`/`c.add`/`c.slli` s `rd = 0`) jsou **legální a chovají se jako NOP**; neplést s rezervovanými kódy. `c.slli`/`c.srli`/`c.srai` se `shamt[5] = 1` jsou na RV32 vyhrazené (RVC spec) → výjimka 2 (A-003, ověří `hwcheck`).
- **Cache dekódovaných instrukcí:** pole indexované `(adresa − base) >> 1` zvlášť pro flash (8192 položek, alias 0x0 i 0x0800_0000 sdílí jednu cache) a SRAM (1024 položek). Záznam obsahuje druh operace, rd, rs1, rs2, imm, délku (2/4), základní takty a příznak breakpointu. Cache patří instanci `Machine`.
- **Zneplatnění:** zápis šířky `w` na adresu `A` zneplatní všechny položky, jejichž instrukce může zápis překrýt, tj. položky s adresou v intervalu `[A − 2, A + w)` zarovnané na 2 (32bitová instrukce začínající na `A − 2` zasahuje do `A`). Programování flash přes FLASH periferii (M14) a zápis do flash z debuggeru (10.1) zneplatní dotčený rozsah. Obnova snímku smaže RAM cache vždy a flash cache, pokud se flash od snímku změnila (čítač generací flash). Zápis do SRAM se tedy projeví hned u další instrukce, nezávisle na `fence` (reálné jádro může mít předvýběr; `examples/self_modify_code` proto používá `fence`, `self_modify_code.c`) → A-005.
- Integrační testy samomodifikujícího kódu: `examples/function_in_ram` (M4, potřebuje GPIO) a `examples/self_modify_code` (M3, potřebuje printf). V M1 testuj zneplatnění jednotkovými testy nad sběrnicí s RAM.

### 5.7 CPU: vykonávání (dispatch)

- Implementuj **dvě varianty** a změř je mikrobenchmarkem (M1):
  - **A:** jedna horká funkce `step()` se `switch (op)` přes husté číselné kódy 0…N.
  - **B:** v záznamu cache je uložená handler funkce (vybraná jednou při dekódování), smyčka ji jen volá.
- **Nepoužívej `Map` ani objektové slovníky v horké cestě.** Pro celočíselné klíče je pole vždy rychlejší.
- Benchmark: smyčka z `addi`, `add`, `bne`, `lw`, `sw` (a jejich C variant), stovky milionů instrukcí, výsledek v MIPS. Vyhraje rychlejší varianta; výsledek zapiš do `docs/BENCHMARKS.md`.
- 32bitová aritmetika: `| 0` pro znaménkové a `>>> 0` pro neznaménkové hodnoty. Žádné `BigInt` v horké cestě. `sltu`/`bltu` porovnávají `>>> 0` hodnoty.

### 5.8 CPU: CSR

Implementuj (adresy dle manuálu QingKe V2, kap. 7):

| CSR | Adr. | Poznámka |
|---|---|---|
| `mstatus` | 0x300 | bity MIE(3), MPIE(7), MPP(12:11, pevně 0b11), MPOP(23), MPPOP(24) |
| `misa` | 0x301 | manuál: MRW s hodnotou `0x40800014` (RV32 + C + E + X). Zápis je legální a **ignoruje se** (WARL), bez výjimky a bez varování. |
| `mtvec` | 0x305 | MODE0 = bit 0, MODE1 = bit 1, báze bity 31:2. Manuál požaduje zarovnání báze na 1 KB a v kap. 2.2 a 3.2 popisuje MODE nekonzistentně → A-021. Platí výklad v 5.9 bod 6 (odpovídá použití v ch32fun). |
| `mscratch` | 0x340 | |
| `mepc` | 0x341 | bit 0 vždy 0 |
| `mcause` | 0x342 | |
| `mtval` | 0x343 | manuál nepopisuje; na čipu se čte vždy 0 a zápis nemá účinek (změřeno 2026-12-12, A-002). Používá ho crash handler ch32fun: `ch32fun.c:843` |
| `dcsr`, `dpc`, `dscratch0/1` | 0x7B0–0x7B3 | manuál: DRW (jen debug režim). Z M-módu: tolerantně úložiště + varování, přísně výjimka 2 → A-022. |
| `DBGMCU_CR` | 0x7C0 | ch32fun ho čte i zapisuje (`ch32fun.h:819–827`); zatím jen úložiště (viz A-011) |
| `intsyscr` | 0x804 | bit 0 HWSTKEN (HPE), bit 1 INESTEN (vnořování), bit 2 EABIEN; bity 31:3 manuál označuje jako rezervované. ch32fun při `FUNCONF_ENABLE_HPE` zapisuje `0x0b` (`ch32fun.c:1149–1150`), tedy i rezervovaný bit 3 → A-004 (čte se 0: změřeno 2026-12-12). |
| `marchid` | 0xF12 | jen čtení: `0xDC68D841` (manuál) |
| `mimpid` | 0xF13 | jen čtení; 0xDC688001 (tab. 7-4 manuálu, změřeno 2026-12-12, A-007) |
| `mvendorid`, `mhartid` | 0xF11, 0xF14 | jen čtení; nezdokumentované → 0 + A-007 |

**Pravidla přístupu (RISC-V Privileged spec, Zicsr):**
- `csrrs`/`csrrc` s `rs1 = x0` a `csrrsi`/`csrrci` s `uimm = 0` CSR **nezapisují**. Čtení read-only CSR takovou instrukcí (`csrr`) je vždy legální.
- `csrrw`/`csrrwi` s `rd = x0` CSR **nečtou** (žádné vedlejší efekty čtení).
- **Neznámé CSR:** v tolerantním režimu čtení vrátí 0 a zápis se ignoruje (s varováním). V přísném režimu nastane výjimka 2. (A-003)
- **Skutečný zápis do read-only CSR** (`marchid`, `mimpid`, …): tolerantně se ignoruje (s varováním), přísně výjimka 2.
- Varování se deduplikují (11).

### 5.9 CPU: výjimky, přerušení, `mret`

Jedna funkce `trap(cause, isInterrupt, tval)`:

1. `mepc` = u výjimky PC instrukce, u přerušení PC další nevykonané instrukce.
2. `mcause` = kód, u přerušení navíc bit 31 = 1.
3. `mtval` = podle 5.8.
4. MPIE ← MIE. Bez vnořování (INESTEN = 0) MIE ← 0. S vnořováním podle manuálu (bit 7 IPRIOR je bit preempce, max. 2 úrovně).
5. MPPOP ← MPOP, MPOP ← „stack-out“ příznak aktuálního přerušení (HPE).
6. **Cílová adresa:**
   - MODE0 = 0 → báze.
   - MODE0 = 1 → položka vektorové tabulky `báze + 4 × n`; při MODE1 = 1 je položka **absolutní adresa** (CPU přečte slovo a skočí), při MODE1 = 0 je položka instrukce (skočí se na ni).
   - **Synchronní výjimky (illegal, ecall, ebreak, misaligned, access fault) používají položku `n = 3` (EXC/HardFault).** Zdroj: tabulka v `ch32v003hw.h:53–54` má HardFault na indexu 3, manuál čísluje 3 = EXC.
   - VTF: pokud číslo přerušení odpovídá `PFIC_VTFIDR` (bajt 0 = kanál 0, bajt 1 = kanál 1) a kanál je povolený (`VTFADDRRx` bit 0), skočí se rovnou na `VTFADDRRx & ~1`.
   - Báze `mtvec`, která není zarovnaná na 1 KB: použij bity 31:2 tak, jak jsou, a varuj (A-021).
7. ch32fun nastavuje `mtvec = InterruptVector | 3` (`ch32fun.c:1157–1158`), tedy tabulku absolutních adres. S `FUNCONF_TINYVECTOR` se `mtvec` ve startu nenastavuje (`ch32fun.c:1155`) a firmware ho zapisuje sám (`examples/vector_free_table_irq`: `__set_MTVEC(&EXTI7_0_IRQHandler)`, tj. MODE = 00).

**`mret`:** PC ← mepc, MIE ← MPIE, MPOP ← MPPOP, při HPE obnova registrů, oznámení PFIC „konec obsluhy“ (IACTR, úroveň vnoření). Když je nastavený `PFIC_SCTLR.SLEEPONEXIT` a jde o návrat z poslední úrovně, CPU po `mret` přejde do spánku (5.10). **`mret` je potřeba už ve startu:** `handle_reset` skáče do `main` přes `csrw mepc` + `mret` (`ch32fun.c:1202–1203`), po `mstatus = 0x1880` (`ch32fun.c:1152–1153`; s HPE `csrs mstatus, 0x1888`, `ch32fun.c:1147–1148`), takže `main` startuje s MIE = 1.

**Kontrola přerušení:** PFIC při změně stavu přepočítá příznak „je co obsloužit“ (pending ∧ enabled ∧ priorita vs. práh a aktuální úroveň). CPU mezi instrukcemi testuje jen tento boolean, ne celý PFIC.

**`ecall`** → výjimka 11. **`ebreak`** (i `c.ebreak`) → pokud je k tomuto čipu připojený debugger (GDB nebo UI) a ladění je aktivní, halt (důvod „ebreak“); jinak výjimka 3. Kódy výjimek: 0 instr. misaligned, 1 instr. access, 2 illegal, 3 breakpoint, 4 load misaligned, 5 load access, 6 store misaligned, 7 store access, 11 ecall-M (manuál).

**Nezarovnaný load/store:** výjimka 4/6. Chování reálného HW je nezdokumentované → `ASSUMPTIONS.md` (A-001).

**HPE (milník M6, ne dřív):** při INTSYSCR.HWSTKEN a vstupu do přerušení uložit x1, x5, x6, x7, x10, x11, x12, x13, x14, x15 na aktuální zásobník (adresy N−4 … N−40), SP −= 48. `mret` je obnoví. Podrobnosti v manuálu, kap. HPE. ch32fun má HPE ve výchozím stavu vypnuté (`ch32fun.h:143–144`).
- **Pozor na překladač:** ch32fun s HPE používá atribut `interrupt("WCH-Interrupt-fast")` (`ch32fun.h:151–152`), který zná jen překladač WCH (MounRiver; manuál QingKe V2 kap. HPE). Upstream GCC (xPack) zná jen `user`/`supervisor`/`machine`. Test HPE proto stojí na **vlastním firmwaru** `firmware/hpe_test` (naked handlery v asembleru zakončené `mret`, viz 13), ne na příkladech ch32fun s `FUNCONF_ENABLE_HPE = 1`.

### 5.10 CPU: spánek (WFI/WFE)

- `wfi` → stav `SLEEP`. Čítač taktů čipu **přeskočí na nejbližší naplánovanou událost** čipu, nebo na čas, kdy může přijít vnější podnět (sekce 6.4).
- Probuzení (změřeno 2026-12-12, Q-025, A-037): WFI probudí jen povolené čekající přerušení při MIE = 1; **s MIE = 0 ho neprobudí nic**. WFE navíc událost; s `PFIC_SCTLR.SEVONPEND` = 1 je událostí každá nová žádost o přerušení, i nepovolená.
- Okamžik probuzení (kalibrovaný model): jádro se po podmínce dívá jen `wake.first + k·wake.period` taktů HSI po usnutí a běží o `wake.start` taktů HSI a `irq.wake` taktů HCLK později.
- Zaseknutí (změřeno na dvou kusech, Q-026, A-037, kalibrovaný model): žádost do `wake.hang` taktů HCLK po usnutí, nebo přerušení čekající při `mret` se `SLEEPONEXIT`, jádro zastaví až do resetu; emulátor ohlásí `W-SLEEP-HANG`.
- WFE: řídí se `PFIC_SCTLR` bity WFITOWFE(3), SEVONPEND(4), SETEVENT(5). ch32fun `__WFE` viz `ch32fun.h:574–582` (nastaví bity a provede 2× `wfi`).
- `PFIC_SCTLR.SLEEPONEXIT(1)`: spánek po návratu z poslední úrovně přerušení (5.9). `PFIC_SCTLR.SLEEPDEEP(2)`: hluboký spánek / standby podle PWR (M14); do M14 se chová jako běžný spánek + varování.
- Spánek nelze uplatnit, když je čip zastavený debuggerem (manuál); při `step` přes `wfi` viz 10.4.

### 5.11 Model časování (`timing/`)

Manuál uvádí jen dvoustupňovou pipeline a statickou predikci skoků, žádné počty taktů (A-005). Časování se proto řeší **jednoduchým modelem řízeným daty**: struktura modelu je v kódu, všechna čísla v tabulce. Postup je **nejdřív měřit, pak modelovat**: malá měřicí sada poběží na čipu zadavatele už po M1 (5.11.3) a struktura modelu se upraví podle toho, co měření ukáže. Model je záměrně malý; každé rozšíření musí mít oporu v měření.

**Co model ovlivňuje a co ne:** periferie (SysTick, TIM, USART, …) počítají čas nezávisle na modelu CPU (5.11.5), takže běžný firmware časovaný přes SysTick nebo časovače se v obou modelech chová stejně (test v §13). Model CPU mění chování jen u kódu, který závisí na rychlosti CPU: smyčky čekání počítané instrukcemi, softwarově časované protokoly, souběhy přerušení a hlavní smyčky, latence obsluhy. Cílem je u takového kódu přiblížit se čipu na jednotky procent. Přesnost na takt (např. pro softwarové USB) je mimo rozsah (§1).

#### 5.11.1 Rozhraní a dva modely

- **Rozhraní `TimingModel`** (M1): vrací takty instrukce z dekódovaného záznamu a kontextu (oblast a zarovnání fetch, provedený skok a jeho cíl, oblast datového přístupu, `FLASH->ACTLR`). Je čistou funkcí stavu čipu (determinismus). Vlastní stav modelu (např. obsah předvýběrového bufferu) je součástí stavu čipu a snímku. Volba modelu a **otisk (hash) tabulky** patří do konfigurace čipu a do souboru relace (7.4).
- **Instrukční model** (`instruction`): 1 takt na instrukci. Nejrychlejší, pro rychlé série a jako jednoduchá reference.
- **Kalibrovaný model** (`calibrated`): přibližný model, struktura v kódu, čísla v tabulce (5.11.2). **Výchozí model** od M2.
- Horká smyčka: maximum předpočítej do záznamu cache dekódovaných instrukcí (takty podle třídy operace a formy). Za běhu dopočítávej jen to, co závisí na dynamickém kontextu (skok, stav fetch, oblast dat). Rychlost obou modelů zapiš do `BENCHMARKS.md`.

**Struktura kalibrovaného modelu** (výchozí návrh; po prvním měření ji uprav podle dat a odchylky zapiš do `docs/TIMING.md`):
1. **Vykonání:** základní takty podle třídy operace (ALU, posuny, `lui`/`auipc`, větvení neprovedené, větvení provedené, `jal`, `jalr`, load, store, CSR, `mret`, `ecall`/`ebreak`, `fence`, `wfi`), zvlášť pro 16bitovou a 32bitovou formu, pokud se liší.
2. **Fetch:** šířka čtení instrukční sběrnice (předpoklad 32 bit), čekací takty podle oblasti (flash podle `FLASH->ACTLR`, SRAM) a hloubka předvýběrového bufferu, tedy jednoduchý model propustnosti fetch. Zveřejněná měření (5.11.2) naznačují, že rozdíl mezi 16bitovými a 32bitovými instrukcemi může být právě omezení propustností fetch; je to hypotéza, kterou rozhodne měření.
3. **Skoky:** penalizace provedeného skoku (vyprázdnění pipeline) + nový fetch od cíle podle bodu 2 (zarovnání cíle).
4. **Datové přístupy:** čekací takty podle oblasti (SRAM, flash, APB, AHB, PFIC/SysTick, debug modul).
5. **Přerušení (M6):** latence od nastavení pending do první instrukce obsluhy podle způsobu vstupu (tabulka adres MODE1 = 1, tabulka instrukcí MODE1 = 0, přímý `mtvec`, VTF), takty uložení a obnovy HPE, takty `mret`, probuzení z `wfi` (§5.10; parametry `wake.*` a `irq.wake`).
6. **Vstupy (M4, M6):** synchronizační zpoždění GPIO → `INDR` a GPIO → EXTI (A-010).
7. **DMA (M12):** takty přenosu a zdržení CPU při souběhu na sběrnici (A-026).

Podmínky parametrů jsou **pevné rozměry v kódu** (oblast, `ACTLR`, forma 16/32 bit, způsob vstupu do přerušení). Obecný vyhodnocovač podmínek ani „rozměry do zásoby“ se nestaví; nový rozměr přidává až měření (5.11.4).

#### 5.11.2 Tabulka parametrů časování

- Soubor `packages/core/src/timing/tables/ch32v003.timing.json` (data; `core` ho importuje staticky, desktop a `apps/cli` mohou předat jinou tabulku jako data). Formát se verzuje (`formatVersion`) a validuje schématem při načtení; chybějící nebo neznámý parametr = chyba.
- Každý parametr má `id` (např. `exec.alu.c16`, `fetch.flash.ws1`, `irq.entry.mode1`), `value` (takty), `source` (`measured` / `published` / `estimate`), `ref` (ID měření a protokol; nebo URL + commit + soubor:řádek; nebo zdůvodnění odhadu), volitelně `tolerance` (rozptyl pozorovaný i na čipu; použije validační test a režim variací 6.8) a `note`.
- Hlavička: verze, datum, původ (protokol měření, UID čipu z ESIG, verze kalibračního firmwaru).
- **Čísla časování CPU jsou jen v tabulce:** kód v `timing/` neobsahuje číselné konstanty taktů (hlídá test). Konstanty periferií z TRM (dělička SysTicku, převzorkování USART, doby vzorkování ADC, násobička PLL, …) zůstávají v kódu periferií s odkazem na kapitolu TRM. Doby náběhu PLL a HSE jsou v hodinové konfiguraci čipu (6.1, 8.1).
- **Test „jen data“:** upravená kopie tabulky změní výsledné takty bez změny kódu.
- **Podklady, dokud není měření na čipu zadavatele** (ověř a u každého čísla uveď zdroj):

| Jev | Zveřejněná hodnota | Zdroj |
|---|---|---|
| Komprimované ALU instrukce v sérii | 1 takt/instrukci, zarovnání bez vlivu | CaiB, `Analysis/InstructionTimingProcess.md` (2.2) |
| Nekomprimované ALU instrukce v sérii | 5 instrukcí = 8 taktů, 9 instrukcí = 16 taktů; autor odhaduje 1 takt pro první dvě a pak 2 takty, ale označuje to za nepotvrzené. První série v běhu je odchylka (7 taktů při zarovnaném, 9 při posunutém začátku), příčina neznámá. Měřeno logickým analyzátorem, konfigurace hodin a `ACTLR` v dokumentu ověř. | tamtéž |
| Zápis do GPIO (`c.sw` na `BSHR`) | ≈ 2 takty | `examples/function_in_ram/function_in_ram.c:47` (komentář) |
| Latence EXTI → přepnutí pinu v obsluze, 48 MHz | **15–29 taktů:** běžná obsluha ve flash 28 (bez HPE) / 29 (s HPE), v RAM 23 / 28, `naked` ve flash 21 / 23, `naked` v RAM 16 / 15; rozptyl 27–30 u běžné obsluhy podle kódu hlavní smyčky. Metoda měření v README neuvedena. | `examples/exti_pin_change_isr/README.md` |
| Penalizace skoku, čekací takty periferií, `mret`, DMA | neznámé | → `estimate`, hodnoty zdůvodni |

  Měření pin-pin (latence EXTI) zahrnují synchronizaci vstupu i tělo obsluhy; odvození parametrů zapiš do `docs/TIMING.md`.

#### 5.11.3 Měření na čipu a kalibrační firmware

- **`firmware/calibration`** (vlastní, nad ch32fun, přeložený xPack GCC; měřené sekvence v asembleru, aby je překladač neměnil) běží **stejně na skutečném čipu i v emulátoru**. Roste po etapách; každá etapa zvýší verzi firmwaru:
  - **Etapa 1 (píše se v M1, zadavatel ji měří ideálně před M2):** ALU 16/32 bit v sérii, 32bitové instrukce na adrese 4k i 4k + 2, studený a teplý fetch (se skokem na začátek sekvence i bez), větvení provedené/neprovedené, `jal`, `jalr`, load/store do SRAM, flash, GPIO a SysTick v šířkách 8/16/32 bit. Konfigurace: HCLK 48 MHz s `ACTLR` = 1, 24 MHz s `ACTLR` = 0 a 1; kód z flash i z RAM. Plus část `hwcheck` (níže).
  - **Etapa 2 (M6):** latence přerušení (SysTick s CMP na známé hodnotě, první instrukce obsluhy čte CNT; SW přerušení) pro MODE1 0/1, přímý `mtvec`, VTF, HPE zapnuté/vypnuté, obsluhu ve flash/RAM, `mret` a probuzení z `wfi`; latence podle rozpracované instrukce (okamžik přerušení posouvaný po 1 taktu přes smyčku s ALU, load, store, skokem); zpoždění vlastního výstupu do `INDR` a do EXTI (bez externího zapojení, jako `examples/vector_free_table_irq`), s posouváním okamžiku zápisu po 1 taktu (fáze synchronizátoru).
  - **Etapa 3 (M12):** doba přenosu DMA paměť → paměť a zpomalení souběžné smyčky CPU.
- **Metoda:** SysTick na HCLK (`STCLK = 1`), čtení `SysTick->CNT` před a po sekvenci; režie se odečte měřením prázdné sekvence. Každý případ se měří pro N = 1, 8, 64 opakování (oddělí fixní režii od taktů na instrukci) a opakuje se (min, medián, max). Výsledky se ukládají do RAM a **vypisují se až po dokončení měření**, aby `printf` neovlivnil časování.
- **Ověřovací část `hwcheck`** (vlastní obsluha výjimek, která vypíše `mcause`/`mtval`) ověří předpoklady na HW: A-001, A-002, A-003 (neznámé CSR, `fence.i`), A-004, A-007, A-020, A-021, A-022, A-023 (XW), výpis všech nenulových CSR (jako `examples/self_modify_code`) a `HWCHECK.RESET_STATE`: registry x1–x15 na první instrukci po resetu (vlastní startovací kód přes `FUNCONF_OVERRIDE_STARTUP`, `ch32fun.h:92`) a otisk a vzorek SRAM po zapnutí a po SYSRESET (A-027). Každý záznam v `ASSUMPTIONS.md` uvádí ID případu, kterým se ověřuje.
- **Výstupní formát** (strojově čitelný, verzovaný): hlavička `CAL v1 uid=<ESIG UID> flash=<velikost> fw=<verze> ch32fun=<commit>` a řádky `CAL <idPřípadu> <konfigurace> n=<N> min=<takty> med=<takty> max=<takty>`, resp. `HWCHECK <id> <výsledek>`. Případy mají stálá ID (např. `FETCH.C_ALU.FLASH.WS1`).
- **Postup zadavatele** (`docs/CALIBRATION.md`, Ubuntu, jen WCH-LinkE: SWIO, GND, 3V3): vzít předpřeložený `calibration.elf`, nahrát přes `minichlink`, zachytit výstup terminálu do `calibration/<datum>-<uid>.log`. Odhad: do 15 minut na etapu.
- **Kdy se měří:** etapa 1 mezi M1 a M2, etapa 2 po M6, etapa 3 po M12, vždy jako položka „čeká na měření zadavatelem“ v `docs/QUESTIONS.md`. Měření **neblokuje milníky**: bez něj model jede na zveřejněných hodnotách a odhadech. Závěrečné měření všech etap (ideálně dvakrát a na dvou kusech čipu) a ověření předpokladů je M16.
- **Import** (`scripts/calibration-import.mjs <log>`): ověří formát a verzi, uloží `calibration/<datum>-<uid>.json`, odvodí parametry podle vzorců v `docs/TIMING.md` (každý parametr má uvedené ID měření, ze kterých se počítá) a vygeneruje **návrh tabulky** se `source: measured`. Když stejný parametr z různých případů vychází různě nebo měření model nevysvětlí, skript to hlásí jako nesoulad struktury (5.11.4).
- **Validační test:** emulátor s kalibrovaným modelem spustí `calibration.elf` a výstup musí odpovídat naměřenému protokolu (deterministické sekvence přesně podle mediánu, ostatní v `tolerance`). Dokud protokol neexistuje, porovnává se s předpovědí tabulky (jen regresní test modelu).

#### 5.11.4 Když měření model nevysvětlí

- **Jen data:** jiné číslo, nebo další parametr v rozměru, který model už umí (např. čekací takty jiné pro GPIO a jiné pro SysTick). Postup: import, validační test, výměna tabulky po souhlasu zadavatele.
- **Změna kódu:** jev, který struktura nevyjádří (např. závislost na adrese v rámci řádku flash, na předchozí instrukci, na počtu zápisů za sebou, na rozpracované instrukci při přerušení). Postup: zastav se a předlož zadavateli analýzu (měření, které jev ukazuje, návrh rozšíření, dopad na rychlost a na verzi formátu snímků a relací); bez souhlasu model nerozšiřuj (§0 bod 4). Proto se měří brzy: dokud je model malý, je rozšíření nejlevnější.
- Rozptyl, který nemá zjistitelnou příčinu ani na čipu, se nemodeluje: uloží se jako `tolerance` parametru.
- Každé rozšíření se zapíše do `docs/TIMING.md` (jev, měření, nové parametry) a do A-005. Rozšíření stavu modelu zvýší verzi formátu snímků a relací; starší soubory se odmítnou srozumitelnou chybou.

#### 5.11.5 Čas periferií

- Vše, co měří čas (SysTick, TIM, UART baud, I2C/SPI, ADC, watchdogy), počítá z lokálního čítače taktů a **frekvence HCLK (PCLK) z modelu RCC**, nezávisle na zvoleném modelu časování CPU. Změna HCLK přepočítá naplánované události a začne nový úsek převodu takty ↔ čas desky (6.2).
- Testy chování firmwaru, které závisí na rychlosti CPU (např. smyčky čekání), uvádějí model časování výslovně a očekávané hodnoty odvozují z tabulky, ne z napevno zapsaných čísel.

#### 5.11.6 Kalibrace uživateli a výběr tabulky podle dílu (M24)

Emulátor bude používat mnoho lidí s různými čipy rodiny. Kdo má čip a WCH-LinkE, může tabulku časování změřit sám.

- **Tabulka patří k jádru a dílu:** každý popis čipu (5.13) určuje výchozí tabulku (`ch32v003.timing.json`, od M21 `ch32v00x.timing.json`). Tabulku jde přepsat v `board.json` (`timing.table`: cesta nebo ID) a v `apps/cli`. Otisk použité tabulky je v souboru relace (7.4) jako dosud.
- **Hlavička tabulky** navíc nese díl (`part`), jádro, počet protokolů a kusů, ze kterých vznikla, a volitelně anonymizované UID (otisk místo UID; UID je sériové číslo čipu, ne osobní údaj, ale uživatel ho nemusí chtít sdílet).
- **`emu calibrate --part <díl> [--port …] [--runs N] [--anonymize-uid]`** (`apps/cli`): vybere předpřeložený kalibrační firmware pro rodinu dílu, nahraje ho přes `minichlink` (externí program, cesta z `PATH` nebo z volby; žádný nativní modul), zachytí výstup terminálu do logu, spustí import (`scripts/calibration-import.mjs`), **validační test** (emulátor s novou tabulkou spustí stejný firmware a výstup musí odpovídat protokolu, 5.11.3) a vypíše zprávu: parametry, rozdíly proti výchozí tabulce, nesoulady struktury, výsledky `hwcheck`.
- **`emu calibrate --merge <log…>`**: z protokolů více kusů a běhů spočítá medián a rozptyl (`tolerance`). Víc kusů od víc lidí je lepší podklad než dva kusy u zadavatele.
- **Mez automatiky:** import mění jen data (5.11.4 „jen data“). Nesoulad struktury nahlásí, tabulku označí jako neplatnou pro validační test a **model nerozšiřuje**. Rozšíření struktury i nadále schvaluje zadavatel.
- **Sdílení:** tabulka a protokol jsou soubory; návod pro uživatele je v dokumentaci (12.2). Veřejný repozitář tabulek nebo jiný kanál určí zadavatel později (nic se nepublikuje bez pokynu, §0 bod 5).

### 5.12 Řízení běhu čipu

- `Machine.runUntil(limitCycle)` vykonává instrukce, **dokud `cycles < limitCycle`** (vykoná každou instrukci, jejíž začátek je před limitem), a skončí, když:
  - dosáhne limitu (limit odvozuje deska z času desky přesnou inverzí převodu, 6.2),
  - nastane halt (breakpoint, ebreak, krok, chyba v přísném režimu),
  - potřebuje synchronizaci s deskou (6.4).
- Návratová hodnota říká, proč skončil (`limit` / `halted` / `needSync { netId, timeNs }` / `sleepingUntil`).
- Mezi instrukcemi: kontrola breakpointu (příznak v cache), kontrola přerušení (jeden boolean), kontrola plánovače (`cycles >= nextEventCycle`).
- Dávkování a brzdění na reálný čas dělá deska a řidič desky (6.6), ne čip.

### 5.13 Popis čipu a pouzdra (M20)

#### 5.13.1 Popis čipu jako data

- Každý podporovaný díl má **popis čipu** (data, ne kód): `packages/core/src/chips/<rodina>.chip.json`, importovaný staticky jako tabulka časování. Formát se verzuje a validuje schématem; chybějící nebo neznámé pole = chyba.
- Popis obsahuje:
  - identitu: rodina, díly (`CH32V003F4P6`, …), jádro (`V2A`, `V2C`), varianty pouzder,
  - **instrukční sadu:** `rv32e`, rozšíření (`c`, `zmmul`, `xw`, …), podle níž se vybere vygenerovaná varianta dekodéru a horké smyčky (5.6),
  - **paměť:** flash (velikost, alias 0x0), SRAM, systémová flash, ESIG, option bytes, velikost stránky flash,
  - **periferie:** seznam instancí `{ typ, název, báze, přerušení, varianta, parametry }` (např. `{ "type": "usart", "name": "USART2", "base": "0x40004400", "irq": …, "variant": "v00x" }`); typ určuje třídu v `peripherals/`, varianta a parametry její rozdíly (ADC 10/12 bit, počet kanálů DMA, …),
  - **piny a porty:** které porty a piny čip má, tabulky AFIO remapování,
  - **pouzdra:** vývod → seznam GPIO (5.13.3), 5V tolerantní piny, rozsah napájení,
  - odkaz na **výchozí tabulku časování** (5.11.6) a hodinovou konfiguraci (HSI, PLL, doby náběhu).
- **Každá hodnota má zdroj** (soubor:řádek hlavičky ch32fun, kapitola RM nebo tabulka datasheetu), stejně jako v kódu (§0 bod 2). Popis má u každé sekce pole `ref`.
- **Generátor** `scripts/gen-chip.mjs` přečte z ch32fun (`ch32fun/*hw.h`, `ch32fun.ld`, `ch32fun.mk`) to, co tam je (báze, čísla přerušení, velikosti paměti, `-march`), a vytvoří kostru popisu. Ručně se doplní jen to, co v hlavičkách není (pouzdra, varianty periferií, 5V tolerance). Test hlídá, že popis souhlasí s hlavičkami ch32fun ověřeného commitu.
- `Machine` se sestaví z popisu. Velikosti cache dekódovaných instrukcí, rychlá cesta sběrnice, ESIG, FLASH, DMA i panely periferií v UI (`regmap`) berou hodnoty z popisu.

#### 5.13.2 Díl v konfiguraci

- `board.json` (verze 2, 6.1) má u čipu pole **`part`** (např. `"CH32V003J4M6"`). Bez něj platí `CH32V003F4P6`, takže stávající desky fungují beze změny. Verze 1 se dál načítá.
- Soubor relace a kontrolní body nesou díl každého čipu. Přehrání se stejným ELF na jiném dílu je srozumitelná chyba.
- ELF se kontroluje proti dílu: `Tag_RISCV_arch` (9) s rozšířením, které jádro nemá (např. `zmmul` na V2A), je varování při načtení a výjimka 2 při vykonání.

#### 5.13.3 Pouzdra

Datasheet CH32V003 V1.1, tab. 2-1 (pinout podle pouzder), ověřeno 2026-12-06:

| Pouzdro | Díl | GPIO | Nevyvedené (proti TSSOP20) | Sdružené vývody |
|---|---|---|---|---|
| TSSOP20 / QFN20 | F4P6 / F4U6 | 18 | — | — |
| SOP16 | A4M6 | 14 | PD0, PC5, PD2, PD3 | — |
| SOP8 | J4M6 | 6 vývodů GPIO | PD0, PD2, PD3, PD7, PC0, PC3, PC5, PC6, PC7 | **vývod 1 = PD6 + PA1**, **vývod 8 = PD1 (SWIO) + PD4 + PD5** |

(Hodnoty před implementací znovu ověř v datasheetu, včetně QFN20 a pinu PD7/NRST.)

- **Nevyvedený pin** existuje na čipu (registry fungují), ale není připojený k žádné síti desky: výstup nic nebudí, vstup je plovoucí (A-015). Síť v `board.json`, která ho uvádí, je chyba načtení. Firmware, který ho nastaví jako výstup nebo povolí jeho EXTI, dostane varování ERC (6.10).
- **Sdružený vývod:** všechny GPIO na jednom vývodu jsou **jedna síť** (vnitřní, nebo síť desky, ke které vývod patří). Dva GPIO nastavené jako výstupy s různou hodnotou jsou zkrat (6.3, A-016), vstupy čtou společnou hodnotu. Zvláštní případ je **SWIO na vývodu 8 J4M6**: chování debug rozhraní při použití vývodu jako GPIO ověř v datasheetu a RM a zapiš jako předpoklad (ERC na to upozorní).
- Sítě se v `board.json` dál zapisují jmény GPIO (`chip0.PD5`). U sdruženého vývodu stačí uvést jedno z GPIO; UI ukazuje i číslo vývodu.
- Pouzdra rodiny CH32V00x se doplní v M21 a M22 z datasheetů CH32V002DS0, CH32V006DS0 a CH32V007DS0.

---

## 6. Deska, čas a synchronizace (`board/`, `time/`, `nets/`, `components/`)

### 6.1 Deska (`Board`)

- Drží N instancí `Machine` (N ≥ 1, i aplikace s jedním čipem běží přes `Board`), sítě, součástky a plánovač desky (lockstep, od M9 i kauzální).
- **Konfigurace desky** (`board.json`, formát zdokumentuj v `docs/` a verzuj polem `formatVersion`):
  - čipy (`id`, **díl `part`** (5.13.2, od M20; výchozí `CH32V003F4P6`), název, ELF/HEX/BIN, hodinová konfigurace včetně skutečné frekvence HSI/HSE v celých Hz pro simulaci odchylek a dob náběhu PLL/HSE (výchozí z datasheetu), UID, port GDB, model časování, `debuggerAttached`),
  - sítě (seznam pinů `chipId.PXn` a vývodů součástek),
  - součástky (M4: pull-up/pull-down rezistor, tlačítko, LED, generátor průběhu; M12: analogový zdroj; M13: zařízení na I2C/SPI; M28: symboly napájení a země, rezistor, LED a tlačítko se dvěma vývody podle pravidel Q-044; seznam a parametry jsou data v `core/src/components/catalog.ts`),
  - nepovinná kresba `layout` (M28), na emulaci nemá vliv.
  - Pro jeden čip bez souboru se použije implicitní konfigurace. Testy jednoho čipu smí používat `board.json` s jedním čipem a součástkami.
- Core dostává konfiguraci jako data; soubory čte desktop nebo `apps/cli` (ten umí konfiguraci i vygenerovat skriptem, 6.9).
- **Součástky s chováním** (generátor, zařízení I2C/SPI) jsou budiči a čtenáři sítí stejně jako piny, mají vlastní plánované události (data, ne closures), serializovatelný stav a deklarovaný lookahead (6.4). Rozhraní součástky navrhni v M4 tak, aby M12 a M13 nevyžadovaly přepis.

### 6.2 Časová základna desky

- **Čas desky** je celé číslo v **nanosekundách** uložené v `number`. Rozsah 2⁵³ ns ≈ 104 dní emulovaného času stačí na každý běh; při překročení se deska zastaví se srozumitelným důvodem. Posun epochy proto není potřeba. Rozlišení 1 ns je asi 1/20 taktu při 48 MHz. Jemnější rozlišení nemá u nezávislých hodin čipů fyzikální význam: pořadí událostí ve stejné nanosekundě určuje klíč (níže) → A-013.
- **Převod takty ↔ čas je po částech lineární** pro každý čip: úsek `{ startCycle, startTimeNs, freqHz }`, `freqHz` je **celé číslo**. Nový úsek začne při každé změně frekvence HCLK (přepnutí HSI → PLL v `SystemInit`, HPRE, dolaďování HSI přes HSITRIM, které TRM umožňuje). Po resetu je HCLK = HSI / 3 = 8 MHz (TRM: `RCC_CFGR0` reset `0x00000020`, HPRE = 0010 = /3); ch32fun přepne na 24 MHz a pak na 48 MHz.
- **Přesná aritmetika převodu (závazné):**
  - `timeOf(c) = startTimeNs + floor((c − startCycle) × 10⁹ / freqHz)`. Součin přesahuje 2⁵³ po ≈ 9 · 10⁶ taktech (≈ 0,2 s při 48 MHz), proto se počítá přesně: v `BigInt`, nebo v `number` rozkladem na podíl a zbytek s ověřením mezí (rychlejší; lockstep převádí často, rozhodni benchmarkem). **Nikdy v horké smyčce.** Výsledek je `number`.
  - Inverze `firstCycleAtOrAfter(t)` = nejmenší `c` s `timeOf(c) ≥ t`, definovaná výhradně přes `timeOf` (po výpočtu ověř `timeOf(c) ≥ t` a `timeOf(c − 1) < t`).
  - `timeOf` je monotónní. Testuj vlastnostním testem proti referenci v `BigInt` (jen v testu) na náhodných frekvencích a časech, včetně úseků po změně frekvence a blízko horní meze rozsahu.
- **Klíč události a pořadí (závazné pro všechny plánovače):**
  - Každý přístup na síť a každá změna budiče má klíč `(čas_ns, index_čipu, pořadí)`. `pořadí` je pořadí v rámci čipu: rostoucí počitadlo přístupů, nebo číslo vložení u událostí plánovače. Součástky mají vlastní indexy za čipy (index = N + pořadí součástky).
  - **Instrukce přistupuje ke sběrnici v čase svého začátku** (lokální takt před připočtením taktů instrukce, převedený na čas desky). Klíč další instrukce čipu = `(timeOf(cycles), index, …)` = **klíč čipu**.
  - **Čtení s klíčem `k` vidí právě všechny změny s klíčem `< k`** (lexikograficky). Zápis jiného čipu ve stejné nanosekundě je tedy vidět, jen když má tento čip nižší index.
  - **Řez v okamžiku (cut):** stav desky „v klíči `k`“ znamená, že každý čip vykonal právě všechny instrukce a události s klíčem `< k` a žádnou s klíčem `≥ k`. Jeho lokální čas je pak `≥ t` a nejvýš o jednu instrukci za `t`. Řez se používá pro hranice dávek (`k = (T, −∞)`), zastavení (7.2) a lockstep. → A-012, A-013.
  - **Posun klíče o dobu:** `k − L` pro `k = (t, i, p)` a dobu `L ≥ 0` znamená `(t − L, i, p)` (používá pravidlo 1 v 6.4).
  - Lockstep (6.7) i kauzální plánovač (6.4) musí používat totéž pravidlo, jinak test jejich shody nedává smysl. Pravidlo implementuj jednou, ve sdíleném kódu.
- **Horká smyčka CPU s časem desky nepracuje.** Převody se dělají jen v synchronizačních bodech (limity `runUntil`, události na sítích, zarovnání).
- Frekvence se zadávají per čip, takže lze simulovat např. HSI 24 300 000 Hz. UART přijímač dekóduje vlastními hodinami, takže odchylka přenosové rychlosti mezi čipy se projeví přirozeně.

### 6.3 Sítě (`nets/`)

- **Síť** = ideální drát spojující piny (jednoho nebo více čipů) a vývody součástek. Bez zpoždění, bez délky. Vlastnosti vedení (RS-485, převodníky) jsou později volitelné součástky.
- **Budiče sítě:** výstup push-pull (0/1), výstup open-drain (0 nebo nic), pull-up/pull-down (slabý), součástka. Konfigurace pinu se odvozuje z GPIO registrů podle TRM (CFGLR: MODE 00 = vstup, CNF 00 analog / 01 plovoucí / 10 pull; výstup CNF 00 PP / 01 OD / 10 AF PP / 11 AF OD; v režimu pull volí OUTDR směr: 1 = pull-up, 0 = pull-down). U alternativní funkce budí pin periferie.
- **Analogová hodnota sítě (M12):** síť může mít navíc napětí (číslo ve voltech) ze součástky „analogový zdroj“. ADC čte jen tuto hodnotu (A-024); číslicová hodnota sítě se z napětí neodvozuje, pokud ji nebudí číslicový budič (pak ADC čte 0 V nebo VDD podle logické hodnoty).
- **Vyhodnocení hodnoty:** silný budič > slabý. Konflikt dvou silných budičů s různou hodnotou = **zkrat**: v tolerantním režimu varování a hodnota podle předpokladu (A-016), v přísném režimu halt. Síť bez budiče (plovoucí vstup) → deterministická hodnota + varování (A-015).
- **Historie po budičích:** každý budič má vlastní historii změn `{ key, value }`, uspořádanou podle klíče. Hodnota sítě pro čtení s klíčem `k` se počítá z historií všech budičů a je **platná jen tehdy, když každý budič už vykonal vše s klíčem `< k`** (jeho klíč čipu/součástky je `≥ k`). Jedna společná historie sítě by byla chybná, protože budiči zapisují v různých okamžicích skutečného běhu.
- Piny jediného čipu jsou také sítě (vnitřní). GPIO tedy od M4 pracuje přes sítě a logický analyzátor čte z historií. Vstupní cesta pinu (INDR, EXTI, vstupy periferií) čte síť i tehdy, když je pin výstup: `examples/vector_free_table_irq` vyvolává EXTI vlastním výstupem PD3.
- **Čištění historie:** záznamy starší než nejstarší ještě potřebný čas (nejstarší snímek pro zarovnání nebo přehrávání, okno logického analyzátoru) se zahazují. Paměťový limit je konfigurovatelný.

### 6.4 Kauzální plánovač (synchronizace čipů, M9)

Cíl: **výsledek shodný s lockstepem** (6.7) bit po bitu, ale s rychlostí blízkou volnému běhu, když čipy nekomunikují. Nepoužívá pevná kvanta. Vychází z konzervativní PDES (lookahead) a je doplněný o líné čtení z historie. Do M9 běží deska s více čipy v lockstepu (M8).

**Pravidlo 0: postup je zaručený.** Čip s globálně nejmenším klíčem smí vždy vykonat svou další instrukci (nic ji nemůže ovlivnit menším klíčem). V nejhorším případě se tak plánovač zúží na lockstep, nikdy neuvízne.

**Pravidlo 1: čtení sítě čeká na budiče.** Když čip čte síť s klíčem `k` (CPU čte `INDR`, periferie vzorkuje vstup nebo CPU čte registr, jehož hodnota závisí na vstupu), musí každý budič té sítě **mít klíč `≥ k − L`** (posun klíče o dobu viz 6.2), kde `L` je sémantický lookahead čteného stavu (pro `INDR` a přímé vzorkování `L = 0`). Pozor na rovnost: budič s nižším indexem, který stojí přesně v čase `t` a svou instrukci ještě nevykonal, má klíč `< k` a čtení na něj musí počkat.
- Pokud podmínka platí, hodnota se vezme z historie.
- Pokud neplatí:
  - čtení CPU se přeruší (5.4) a instrukce se po synchronizaci vykoná znovu,
  - zpracování události periferie se odloží.
  - Čip vrátí `needSync` a deska nechá zaostávající budiče doběhnout (s jejich vlastními pravidly).

**Pravidlo 2: citlivé vstupy omezují předbíhání.** Citlivý vstup je síť, na kterou čip reaguje asynchronně (bez čtení CPU):
- hrana s povoleným EXTI,
- RX povoleného USART,
- vstupy I2C/SPI (slave i master: clock stretching, MISO),
- záchyt, enkodér a ETR na časovači,
- požadavky DMA a spouštěče ADC odvozené ze vstupů,
- vstupy součástek s chováním.

Čip smí vykonávat jen instrukce s klíčem menším než jeho **horizont**:
`H(X) = min přes citlivé vstupy s čipu X ( E(budič s) + lookahead(s) )`

- **Nejdřívější možná změna výstupu `E`** pinu čipu Y je minimum ze dvou mezí. Výstup periferie se totiž může změnit i mimo svou naplánovanou událost, protože CPU ji může kdykoli přenastavit (vypnout USART, přepnout pin z alternativní funkce na GPIO):
  - **mez daná CPU čipu Y:**
    - CPU běží: **klíč čipu Y** (jeho další instrukce přistupuje ke sběrnici v čase svého začátku, tedy už v aktuálním čase Y),
    - CPU spí: čas probuzení Y = min(nejbližší vlastní událost Y, nejdřívější možný vnější podnět Y = `H(Y)` přes jeho citlivé vstupy),
    - CPU zastavené: ∞,
  - **mez daná periferií:** nejbližší naplánovaná událost periferie, která pin budí (u pinu řízeného jen GPIO: ∞).
  - Součástky bez vlastního chování (pull-up, LED) nemění výstup nikdy. Tlačítko a jiné vstupy z UI se mění jen na hranicích dávky (6.6), takže jejich `E` = nejbližší hranice dávky. Generátor a zařízení I2C/SPI: nejbližší vlastní naplánovaná událost, případně vlastní horizont podle jejich vstupů.
- **Výpočet horizontů přes celou desku:** `H` a `E` na sebe navzájem odkazují (dva spící čipy čekající jeden na druhého přes EXTI). Proto se nepočítají po jednom čipu, ale **najednou** jako nejkratší cesty v grafu „kdo může koho ovlivnit a s jakým zpožděním“. Uzly jsou čipy a součástky s chováním, hrany vedou od budiče k uzlu s citlivým vstupem a jejich váha je lookahead. V literatuře o PDES se tomu říká LBTS (lower bound on time stamp). Pro desítky uzlů stačí jednoduchý algoritmus (Dijkstra nebo Bellman–Ford). Výpočet se opakuje vždy, když se změní stav, který do něj vstupuje (běh/spánek/zastavení čipu, povolení citlivého vstupu, nová naplánovaná událost periferie budící pin, změna stavu, na kterém závisí lookahead). Horizonty ovlivňují jen rychlost, nikdy výsledek (test v §13).
- **Sémantický lookahead je funkce stavu periferie**, ne konstanta: nejkratší doba, za kterou změna vstupu *nebo její nepřítomnost* může ovlivnit cokoli viditelného pro CPU, DMA nebo jiný výstup. Odvoď a zdokumentuj z TRM pro každou periferii a **ověř všechny příznaky**, které by mohly reagovat dřív (detekce start bitu, šum, IDLE, LBD, přetečení, chyby rámce). Když si nejsi jistý, použij 0 (správné, jen pomalejší). Orientačně:

| Vstup | Lookahead (orientačně, ověř v TRM) |
|---|---|
| EXTI na pinu | ≈ 0 (synchronizační zpoždění vstupu → A-010) |
| USART RX, linka uprostřed rámce nebo v klidu bez sledování IDLE | ≈ do konce rámce, resp. ≈ 1 rámec od možného start bitu |
| USART RX s povoleným IDLE (`IDLEIE` nebo DMA s IDLE) a otevřeným oknem IDLE | ≈ 0: IDLE reaguje na *nepřítomnost* hrany (`examples/usart_dma_rx_circular`) |
| I2C slave | do konce adresního bajtu, pokud žádný příznak nereaguje dřív |
| SPI slave | do konce bajtu (příznak RXNE), pokud není NSS hrana sledovaná dřív |
| Záchyt / enkodér TIM | ≈ 0 (záchyt hrany) |
| GPIO čtené jen dotazováním | neomezuje horizont (řeší ho pravidlo 1) |

**Pravidlo 3: pořadí.** Deska vždy spustí čip s nejmenším klíčem, a to do `min(horizont, konec dávky)`.

**Pravidlo 4: čipy se ovlivňují jen přes historii budičů.**
- Čip **nikdy nezapisuje do fronty plánovače jiného čipu**. Jediný kanál mezi čipy jsou historie budičů (6.3).
- **Odvozené události:** na začátku každého úseku běhu si čip sám odvodí z historií svých citlivých vstupů vnitřní události v rozsahu, který historie už pokrývají. Jde o hranu pro EXTI, začátek rámce pro USART RX a podobně. Pravidlo 2 zaručuje, že žádná hrana, která má ovlivnit úsek, nevznikne až po jeho začátku mimo pokrytý rozsah.
- Odvozené události jsou vnitřní stav cílového čipu. Rollback (7.2) proto stačí řešit obnovou snímků a oříznutím historií a nevzniknou zdvojené ani osiřelé události v cizích frontách.

**Přijímače dekódují z historie:** USART RX, I2C, SPI a záchyt TIM vyhodnocují průběh na síti z historie budičů ve svých vlastních vzorkovacích okamžicích. Komunikace je tak přesná na úrovni pinů (bit-bang vysílač, odchylka přenosové rychlosti, clock stretching) a přitom má velký lookahead. Dekodér smí vzorkovat jen v rozsahu, kde je historie platná (6.3); co je dál, dopočítá líně při dalším úseku.

**Nejhorší případ:** dva běžící čipy, které si navzájem hlídají piny přes EXTI, přejdou přirozeně do těsného střídání. Výsledek zůstane přesný, jen se zpomalí.

### 6.5 Potvrzený čas a výstupy

- **Potvrzený čas** = minimum klíčů všech čipů a součástek (převedené na čas). Za ním už se nic nemůže změnit.
- Výstupy do UI (printf, konzole, panely pinů, logický analyzátor, varování) se zobrazují jen do potvrzeného času. UI proto nikdy neukáže nic, co by zarovnání při zastavení (7.2) vzalo zpět.

### 6.6 Hlavní smyčka desky a řidič desky

- **`core`** poskytuje `Board.runBatch(): BatchResult`, který posune desku o jednu dávku (výchozí 1 ms času desky), nebo skončí dřív zastavením (`halted`). Nemá smyčku, časovače ani hodiny.
- **Řidič desky** (utility proces, 4) volá `runBatch()` v cyklu, mezi dávkami vrací řízení event loopu (`setImmediate`), aby se zpracovaly zprávy z UI a GDB, a v režimu reálného času brzdí podle `performance.now()`. Headless testy volají `runBatch()` přímo.
- **Hranice dávky je synchronizační bod celé desky:** dávka končí řezem `k = (T, −∞)` (6.2): každý nezastavený čip vykonal všechny instrukce se začátkem `< T`. Na hranici dávky:
  - se dělají snímky (7.1), které tak tvoří konzistentní snímek celé desky,
  - dostanou časové razítko vstupy z UI (tlačítka, text do konzole, změny konfigurace, změny analogových zdrojů), které přišly během dávky. Vstup tak nikdy nedostane čas, který už nějaký čip přeběhl, a je deterministický,
  - se aktualizuje potvrzený čas pro UI.
- **Nečinná deska:** když všechny čipy spí a žádný nemá událost ani podnět před koncem dávky, čas desky skočí rovnou na konec dávky (v režimu reálného času až podle hodin).
- Režimy: **reálný čas** (brzdí podle `performance.now()` vůči času desky) a **maximální rychlost**. Volitelně násobek rychlosti. UI zobrazuje poměr emulovaného a reálného času.
- Spící čipy (`wfi`) nestojí výkon: jejich čas skáče na nejbližší událost nebo horizont.
- **Pauza z UI nebo Ctrl-C z GDB** zastaví desku na **nejbližší hranici dávky** (řez `(T, −∞)`, bez rollbacku). Důvod zastavení `pause`, stop reply se signálem SIGINT.

### 6.7 Lockstep (funkční základ M8 a testovací orákulum)

- Plánovač má režim `lockstep`: vždy se vykoná **instrukce nebo událost s globálně nejmenším klíčem**. Implementačně: čip s nejmenším klíčem běží přes `runUntil(firstCycleAtOrAfter(…))` do okamžiku, kdy by jeho klíč přestal být nejmenší (u stejné frekvence je to typicky 1 instrukce). Je pomalý, ale zjevně správný.
- **Od M8 je lockstep výchozí plánovač desky s více čipy** (funkční celek bez kauzálního plánovače). Zastavení v lockstepu nepotřebuje rollback: v okamžiku zastavení je deska přirozeně v řezu (6.2).
- Od M9 integrační testy více čipů ověřují, že **kauzální plánovač a lockstep dají identické historie všech sítí, identický výstup a identický konečný stav** všech čipů a součástek.

### 6.8 Věrnost vůči HW: vzor RAM, režim variací a profily

**Účel:** předcházet situacím, kdy firmware v emulátoru funguje a na čipu ne. Deterministický emulátor má výhodu opakovatelnosti, ale skrývá chyby, které na čipu způsobuje náhodný obsah paměti a rozptyl časování. Proto se rozptyl **simuluje řízeně**: každá odchylka je určená semínkem, takže každý běh, i ten, který selže, jde přesně zopakovat.

**Deterministické losování (`core`):**
- Každá losovaná hodnota je **bezstavová funkce** `draw(seedDesky, zdroj, účel, klíčJevu)`:
  - `zdroj` = index čipu nebo součástky,
  - `účel` = pevný identifikátor (`hsi`, `hse`, `pllStartup`, `irqLatency`, `inputSync`, `debugHost`, `ram`, `reg`, …),
  - `klíčJevu` jednoznačně určuje jev nezávisle na plánování: u jevu v běhu čipu jeho klíč podle 6.2 (vstup do přerušení = klíč instrukce, před kterou se přerušení vezme; potvrzení debug hostitele = klíč zápisu do `DMDATA0`; náběh PLL = klíč zápisu `PLLON`), u zpoždění vstupu klíč hrany v historii budiče spolu s identifikací pinu, u vzoru RAM adresa, u jednorázových hodnot 0.
- Algoritmus: hash nad 32bitovými slovy implementovaný v `core` bez závislostí (např. SplitMix32 nebo finalizér Murmur3; zvol, zdokumentuj, verzuj).
- **Proč bezstavově:** čip odvozuje události ze vstupů po úsecích, jejichž délka závisí na plánovači (6.4, pravidlo 4). Sekvenční generátor se stavem by v lockstepu a v kauzálním plánovači losoval v různém pořadí a dal různé hodnoty. Bezstavové losování dá stejnou hodnotu bez ohledu na to, kdy a v jakém pořadí se čip na ni zeptá (lockstep, kauzální plánovač, různé délky úseků a dávek, přehrání po rollbacku). Losování proto nemá stav, který by se ukládal do snímku.
- Semínko desky je součástí konfigurace, souboru relace (7.4) a zobrazuje se v UI i ve výstupu `apps/cli`.

**Vzor RAM a registrů po zapnutí** (`ramInit` per čip):
- `zero` (vše 0), `fill` (zadaný bajt), `random` (`draw(…, ram, adresa)`). Totéž pro x1–x15 po zapnutí (RISC-V jejich hodnotu nedefinuje).
- Zapnutí = vytvoření desky, `reset()` celé desky z UI s volbou „studený start“, začátek přehrávání relace. Reset čipu (SYSRESET, watchdog) a reset desky bez studeného startu RAM zachovají (A-027).
- Výchozí hodnota viz profily. Skutečný obsah po zapnutí a po resetu na čipu změří `hwcheck` (5.11.3, případ `HWCHECK.RESET_STATE`).

**Režim variací** (`variations`, per deska, s možností vypnout jednotlivé položky). Každá položka má jmenovitou hodnotu a rozsah se zdrojem (datasheet, tabulka časování, měření); zdroj se uvádí v A-028:

| Položka | Kdy se losuje | Rozsah ze zdroje |
|---|---|---|
| Skutečná frekvence HSI každého čipu | jednou při zapnutí | přesnost HSI z datasheetu (ověř hodnoty pro 25 °C a pro celý teplotní rozsah; volba rozsahu v konfiguraci) |
| Frekvence HSE (od M14) | jednou při zapnutí | tolerance krystalu z konfigurace desky |
| Doba náběhu PLL a HSE | při každém zapnutí zdroje | datasheet |
| Latence přerušení | při každém vstupu do přerušení | `tolerance` parametru v tabulce časování (5.11.2) |
| Synchronizační zpoždění vstupu GPIO/EXTI | pro každou hranu | `tolerance` parametru (5.11.1 bod 6) |
| Zpoždění emulovaného debug hostitele | při každém potvrzení | rozsah z A-018 (od desítek taktů po jednotky ms jako u minichlinku) |
| Vzor RAM a registrů | při zapnutí | `ramInit = random` |

- Variace mění jen to, co model jinak počítá jmenovitě; nikdy nevytváří chování mimo zdokumentovaný rozsah. Nová položka = nový řádek v tabulce výše + zdroj rozsahu.
- Losované hodnoty se při startu vypíšou do logu (UI i `apps/cli`), aby šlo selhání vysvětlit („HSI čipu A = 23,82 MHz“).
- Lookahead (6.4) se počítá z dolní meze rozsahu, takže variace výsledek kauzálního plánovače nemění.

**Profily** (pojmenované sady nastavení, volba v UI, `board.json` a `apps/cli`; jednotlivá nastavení jde přepsat):

| Nastavení | `dev` (výchozí) | `standalone` („jako bez programátoru“) |
|---|---|---|
| `debuggerAttached` (8.1) | ano | ne (`DMDATA0/1` drží náhodné slovo a zápis se zahodí jako na čipu; zda `printf` čeká, rozhoduje semínko, A-019) |
| Režim | tolerantní | přísný |
| `ramInit` | `random` se semínkem 0 (stále stejný obsah, chyby z neinicializované paměti se ale projeví) | `random` se semínkem desky |
| Variace | vypnuté | zapnuté |
| Model časování | kalibrovaný | kalibrovaný |

- V profilu `standalone` jde připojit GDB; UI pak upozorní, že připojení debuggeru mění chování (`DMSTATUS_SENTINEL`, printf).
- UI ukazuje aktivní profil a semínko v hlavním okně trvale viditelně.

### 6.9 Automatizované série a průzkum kombinací (`apps/cli`, M8)

**Účel:** CH32V003 je levný a používá se hlavně v jednoduchých aplikacích. Hlavní přínos emulátoru je v **automatickém testování** a v **průzkumu, jak spolu mohou spolupracovat desítky čipů** na jedné desce (zapojení, role, firmware, odchylky hodin), dřív než se postaví. Headless běh je proto rovnocenný UI a dostupný hned s deskou s více čipy (M8).

- **Spuštění:** `emu run --board <board.json | gen.mjs> [--param jméno=hodnota …] --profile standalone --seeds 1..100 --until <čas> --expect <pravidla> [--measure <metriky>] [--jobs N] [--report výsledky.csv]`.
- **Paralelní série:** nezávislé běhy (semínka, kombinace parametrů) běží paralelně ve `worker_threads` (`--jobs`, výchozí počet jader). Každý běh je jedna deska v jednom vlákně (4, 6.1). Výsledek nezávisí na `--jobs` ani na pořadí dokončení (test). Paralelizace jedné desky zůstává mimo rozsah (§1).
- **Průzkum kombinací** (`emu sweep`): konfiguraci desky může generovat skript `gen.mjs` (Node ESM, export funkce `(params) => board`), např. N čipů v kruhu na UART, firmware podle role čipu, odchylky hodin, varianty zapojení. `--param n=2,5,10,20 --param fw=a.elf,b.elf` dá kartézský součin; `--sample K` z něj vybere K kombinací deterministicky podle semínka. `core` dostává jen výslednou konfiguraci jako data; desktop otevírá jen `board.json`.
- **Pravidla (`--expect`):** očekávaný text v konzoli nebo na UART daného čipu (do zadaného času), hodnota proměnné ze symbolu, žádný HardFault, žádný halt v přísném režimu, žádný reset watchdogem, podmínka na síť (úroveň v čase, počet hran).
- **Metriky (`--measure`):** čas prvního splnění podmínky, hodnota proměnné na konci, počet hran na síti, emulovaný čas a reálná doba běhu.
- **Výstup:** souhrn; CSV nebo JSON s řádkem na běh (parametry, semínko, výsledek, metriky); pro každé selhání vygenerovaný `board.json` a přesný příkaz k zopakování v CLI, v UI a v GDB. Návratový kód pro CI.
- **Výkon** je u desek s desítkami čipů hlavní omezení: benchmarky 1, 2, 10 a 20 čipů (lockstep i kauzální plánovač, spící i běžící, s komunikací i bez) v `BENCHMARKS.md` (§13).

### 6.10 Kontrola elektrických pravidel desky (ERC, M20 a M23)

**Účel:** najít chyby zapojení a konfigurace pinů, které se na ideálních drátech emulátoru neprojeví, ale na DPS ano. ERC nemodeluje elektřinu (to zůstává mimo rozsah, §1); vyhodnocuje pravidla nad sítěmi, popisem čipu (5.13) a skutečnou konfigurací pinů za běhu.

- **Statická pravidla** (při načtení desky): síť uvádí pin, který ve zvoleném pouzdře není vyvedený (chyba načtení); I2C síť (podle součástek a pinů s funkcí SDA/SCL) bez pull-upu; síť spojující čipy s různým napájením (`vdd`) bez úrovňového převodníku (součástka později).
- **Dynamická pravidla** (při změně konfigurace pinu nebo hodnoty sítě, z historie budičů):
  - výstup nebo povolené EXTI na nevyvedeném pinu,
  - konflikt na sdruženém vývodu (zkrat už hlásí 6.3; ERC přidá vysvětlení „vývod 8 = PD1 + PD4 + PD5“),
  - **přepětí na vstupu:** úroveň 1 sítě buzená z čipu nebo součástky s napětím vyšším, než snese vstup čteného čipu (limity z datasheetu: absolutní maxima, 5V tolerantní piny „FT“; CH32V003 má FT jen PC1, PC2, PC5, PC6, datasheet tab. 2-1),
  - open-drain výstup (včetně AF OD) na síti bez pull-upu,
  - povolené EXTI nebo vstup periferie na plovoucí síti.
- Výsledek jde do logu varování s ID `ERC-xxx` (11, deduplikace), u desky i v `apps/cli` (`--expect noerc`). V přísném režimu **přepětí** zastaví desku (poškození čipu); ostatní pravidla jsou varování i v přísném režimu.
- Každé pravidlo má zdroj (kapitola datasheetu nebo RM) a test. Pravidla jsou jedna implementace pro UI i CLI (`board/erc.ts`), výsledek nezávisí na plánovači (vyhodnocuje se v klíčích událostí jako ostatní výstupy, 6.5).
- M20 zavádí rámec a pravidla pouzder; M23 pravidla napětí, open-drain a plovoucích vstupů; M28 pravidla zapojení součástek (dělič napětí, tlačítko a LED, které nic nedělají, napájecí vývody; `board/wiring.ts`, Q-044). Zkrat napájení a přepólovaný čip jsou od M28 chyba: deska se nepostaví. M31 přidává kontrolu kresby v editoru (`board/check.ts`): statická pravidla nad popisem desky a jen pro kresbu nezapojený vývod, stejnou adresu I2C a LED bez rezistoru.

---

## 7. Snímky, deník vstupů a přehrávání (`snapshot/`)

### 7.1 Snímky

- Snímek čipu = `Machine.saveState()` (≈ 2 KB SRAM + registry + stav periferií + fronta plánovače; flash jen pokud se změnila, s čítačem generací). Snímek desky = snímky čipů + stav součástek.
- Od M9 dělá deska snímek na hranici dávky (6.6). Všechny čipy jsou tam v řezu, takže soubor snímků tvoří **konzistentní snímek desky**. Pro zarovnání stačí uchovávat snímek na začátku aktuální dávky (a pro jistotu předchozí). Pro ladění pozpátku (M15) navíc řídké kontrolní body s konfigurovatelným rozestupem a paměťovým rozpočtem.
- **Kompaktní kontrolní body se sdílenými stránkami (od M19, závazné):**
  - Stav periferií a součástek je v **typovaných polích s pevným rozložením** (popsaným schématem s verzí, kvůli ladění a souboru relace), ne v objektech s klíči. M15 naměřil ≈ 21 KiB na čip, z toho ≈ 20 KiB registry periferií jako objekty (`docs/NAVRH-M17.md` 3.2).
  - RAM a flash jsou rozdělené na **stránky** (velikost rozhodni benchmarkem, výchozí návrh 256 B). Každý zápis do RAM nebo flash, ať jde odkudkoli (CPU, DMA, debugger, programování flash, obnova, deník), nastaví „špinavý“ bit stránky. Bit se nastavuje na stejném místě jako zneplatnění cache dekódovaných instrukcí (`bus/bus.ts`), takže rychlá cesta nic nového nepočítá.
  - **Každý kontrolní bod je samostatný a úplný:** drží úplnou tabulku odkazů na neměnné bloky stránek. Nezměněná stránka se nekopíruje, bod odkazuje na stejný blok jako předchozí bod. **Obnova = zkopírování stránek z tabulky, nikdy neskládá řetěz rozdílů**; její cena nezávisí na počtu ani stáří bodů (test). Odstranění bodu uvolní jen bloky, na které nic jiného neodkazuje.
  - Menší body dovolí **hustší rozestup** v blízké minulosti (cílově jednotky ms) a řidší dál (stávající ředění starší poloviny). Pohyb na časové ose je tím rychlejší, protože jeho cenu určuje hlavně přehrání od nejbližšího bodu (M15: 27–47 ms při rozestupu 10 ms). Cíle a měření jsou v kritériích M19.
- **Deník vstupů:** všechny vnější vstupy do desky s časem desky:
  - přepnutí tlačítka/pinu z UI, text do konzole, změna analogového zdroje a změny konfigurace za běhu: čas = **nejbližší hranice dávky** po příchodu vstupu (6.6),
  - zápisy do paměti (včetně flash přes `load`), registrů a resety z debuggeru a jakékoli změny za zastavení: klíč = **řez zastavení**.
- Ze snímku + historie sítí + deníku jde libovolný čip deterministicky přehrát do libovolného času.

### 7.2 Zarovnání při zastavení desky

Zastavení čipu A s klíčem `kA = (tA, A, …)` (breakpoint, ebreak, krok, chyba v přísném režimu) znamená řez v `kA` (6.2): instrukce A s klíčem `kA` se nevykoná.

- **Lockstep (M8):** zastavení nastane přesně ve chvíli, kdy je instrukce s klíčem `kA` globálně nejmenší. Deska je tím v řezu, nic se nezarovnává.
- **Kauzální plánovač (od M9):**
  1. Čipy, které jsou **pozadu** (klíč `< kA`), doběhnou do řezu `kA` (s aktivními breakpointy).
  2. Čipy, které jsou **napřed** (vykonaly něco s klíčem `≥ kA`), se obnoví ze snímku na poslední hranici dávky a přehrají do řezu `kA`. Před přehráním se jejich vlastní historie budičů ořízne na čas snímku. Přehrání je vytvoří znovu identicky (determinismus). Víc čipů napřed se přehrává společně přes plánovač desky, ne každý zvlášť. Díky pravidlu 4 (6.4) není potřeba čistit fronty jiných čipů.
  3. **Vyhrává nejdřívější zastavení:** pokud čip B při doběhu nebo přehrání zastaví s klíčem `kB < kA`, deska se zastaví v `kB` a ostatní (včetně A) se zarovnají do řezu `kB`.
  4. **Stop reply** se GDB relacím posílá až po dokončení zarovnání, jen relaci čipu, jehož zastavení vyhrálo (a v režimu „Zastavit všechny relace“ ostatním podle 10.4).
- Výsledek: všechny čipy stojí v řezu stejného okamžiku. Každý čip má vykonané vše před okamžikem zastavení a nic po něm (A-012). Uživatel vidí stav, kód a zdrojový řádek každého z nich.

### 7.3 Změna stavu za zastavení

Když uživatel za zastavení v řezu `k` změní paměť, registr, pin, analogový zdroj nebo konfiguraci, zahodí se historie, snímky a výstupy po `k` a změna se zapíše do deníku. Budoucnost se spočítá znovu.

### 7.4 Ladění pozpátku a soubor relace (M15)

- **Ladění pozpátku:**
  - `reverse-stepi` = obnova nejbližšího předchozího kontrolního bodu a přehrání desky do řezu těsně před poslední vykonanou instrukcí laděného čipu.
  - `reverse-continue` = hledání posledního zásahu breakpointu (libovolného čipu) před aktuálním řezem (přehráváním po kontrolních bodech).
  - Ostatní čipy jsou vždy v řezu stejného okamžiku (7.2).
- **Soubor relace:** konfigurace desky (včetně profilu, semínka desky a nastavení variací, 6.8) + otisky (hash) ELF + model časování a otisk tabulky časování (přehrání s jinou tabulkou = srozumitelná chyba) + počáteční snímek + deník vstupů. Přehrání na jiném počítači dá bit po bitu stejný průběh. Formát zdokumentuj a verzuj.

---

## 8. Periferie

Každá periferie musí mít:
- implementaci podle TRM s odkazy na kapitoly,
- testy registrového chování (reset hodnoty, zápis/čtení, vedlejší efekty, `peek` bez vedlejších efektů),
- aspoň jeden příklad z `ch32fun/examples` nebo vlastní firmware, který na ní projde,
- serializovatelný stav (`saveState`/`loadState`),
- u vstupů z vnějšku zdokumentovaný sémantický lookahead (6.4) a test kauzální plánovač = lockstep na desce, kde vstup budí jiný čip nebo součástka (pro periferie F5),
- čítače odvozené z čítače taktů (5.2.3), ne tikání,
- respektování hodinových bran RCC (tolerantně varování při přístupu k periferii bez zapnutých hodin, 8.1).

### 8.1 Minimální sada pro první spuštění ch32fun firmwaru (M2–M4)

**RCC** (`0x40021000`, struktura `RCC_TypeDef` v `ch32v003hw.h:407–419`):
- Reset hodnoty dle TRM: `CTLR` `0x0000xx83` (HSION, HSIRDY, HSITRIM = 16; HSICAL tovární), `CFGR0` `0x00000020` (HPRE = /3 → HCLK 8 MHz po resetu).
- `SystemInit` čeká na `RCC_PLLRDY` (bit 25) v `RCC->CTLR` (`ch32fun.c:2239`) a na `SWS == 0x08` v `RCC->CFGR0` (`ch32fun.c:2245`).
- Model: při zápisu `PLLON` (bit 24) nastav `PLLRDY` po **době náběhu PLL** přes plánovač. Při zápisu `SW` zkopíruj hodnotu do `SWS` (bity 3:2). Totéž pro HSION → HSIRDY a HSEON → HSERDY (doba náběhu HSE; HSE, který podle konfigurace desky nekmitá, nenaběhne nikdy). Doby náběhu jsou v hodinové konfiguraci čipu (6.1) s jmenovitou hodnotou z datasheetu a rozsahem pro režim variací (6.8, A-028); nejsou v tabulce časování CPU.
- Z RCC se počítá **HCLK** (HSI 24 MHz + HSITRIM, PLL ×2 = 48 MHz, prescaler HPRE podle tabulky TRM). Změna HCLK přepočítá časování periferií a začne nový časový úsek (6.2). Základní frekvence HSI/HSE bere RCC z konfigurace desky (výchozí jmenovité).
- Hodinové brány periferií (`APB2PCENR`, `APB1PCENR`, `AHBPCENR`) ulož a v tolerantním režimu varuj, když firmware používá periferii bez zapnutých hodin.
- Úplné RCC (HSE včetně bypass, CSS, MCO, reset příznaky `RSTSCKR`, reset periferií `APBxPRSTR`) v M14.

**FLASH registry** (`0x40022000`): `ACTLR` (latence; zapisuje `ch32fun.c:2001`) uložit a předat `TimingModel`. Programování flash v M14.

**SysTick** (`0xE000F000`):
- CTLR: STE(0) běh, STIE(1) přerušení, STCLK(2) zdroj (1 = HCLK, 0 = HCLK/8), STRE(3) auto-reload, SWIE(31) softwarové přerušení.
- SR: CNTIF(0) nastaví se při dosažení CMP, maže se zápisem 0.
- CNT 32bit, počítá nahoru. CMP 32bit. STRE = 1: po dosažení CMP pokračuje od 0.
- `handle_reset` zapisuje `CTLR = 1` (`ch32fun.c:1197`) ještě **před** `SystemInit`, tedy při HCLK 8 MHz; po `SystemInit` je to HCLK/8 = 6 MHz. `Delay_Ms`/`Delay_Us` na tom stojí (`ch32fun.h:887–895`, `DelaySysTick` `ch32fun.c:1886–1890`).
- **CNT se nepočítá po taktech**, ale odvozuje se při čtení z čítače taktů: `cnt = base + floor((cycles − cyclesAtBase) / dělič)`. Událost „CNT == CMP“ se plánuje přes plánovač. Při zápisu CNT, CMP, CTLR a při změně HCLK se přeplánuje.
- Přerušení SysTick = číslo 12 v PFIC, SWIE = číslo 14.

**PFIC** (`0xE000E000`): registry ISR, IPR, ITHRESDR, CFGR, GISR, VTFIDR (bajtové), VTFADDRR0/1, IENR, IRER, IPSR, IPRR, IACTR, IPRIOR (bajtové), SCTLR, adresy dle manuálu a `ch32v003hw.h:3675–3699`. Pevná čísla: 2 NMI, 3 EXC, 12 SysTick, 14 SW, 16+ periferie (pořadí dle vektorové tabulky `ch32v003hw.h:67–89`). Reset čipu (ostatní čipy na desce běží dál):
- `PFIC_CFGR` = klíč `0xBEEF0000` | SYSRESET (bit 7) (`NVIC_SystemReset`, `ch32fun.h:610–612`, `ch32v003hw.h:4418`),
- `PFIC_SCTLR` bit 31 SYSRESET (manuál, bez klíče).
- Registry debug modulu (DMDATA0/1) resetem čipu nemizí (A-020); GDB relace dostane stop reply jen tehdy, když je nastavené „zastavit po resetu“ (10.3, `monitor reset halt`).

**Debug schránka** (`debugmod`, `0xE00000F4–FC`); firmware `ch32fun.c:1704–1826`, hostitel `minichlink/minichlink.c:3167–3209`:
- Emulátor hraje roli **hostitele od taktu 0** (simuluje připojený programátor), pro každý čip zvlášť. Hostitel je část modelu čipu (události plánovače), ne UI.
- **Potvrzení (závazné, podle `minichlink.c:3184–3202`):** kdykoli má `DMDATA0` nastavený **bit 7**, hostitel po zpoždění:
  1. přečte `n = (DMDATA0 & 0x0F) − 4`; když je `1 ≤ n ≤ 7`, vyzvedne znaky 0–2 z bajtů 1–3 `DMDATA0` a znaky 3–6 z `DMDATA1`,
  2. když čeká vstup z UI (viz níže), zapíše nejdřív `DMDATA1` a pak `DMDATA0` se vstupem, jinak zapíše `DMDATA0 = 0`.
  - Potvrzuje se tedy **i `0x80`** (výchozí stav po `SetupDebugPrintf`, `ch32fun.c:1821–1826`, voláno z `SystemInit`, `ch32fun.c:2251–2252`), **`0x84`** (`poll_input`, `ch32fun.c:1725`) i **`0xC0`/`0xCx`** (timeout). Bez potvrzení `0x80` by `examples/debugprintfdemo` navždy čekal ve `while( !DebugPrintfBufferFree() );`.
- Vyzvednutí se plánuje s malým zpožděním (konfigurovatelné, výchozí ~ desítky taktů). Firmware na potvrzení aktivně čeká (`ch32fun.c:1761–1767`); při timeoutu (`FUNCONF_DEBUGPRINTF_TIMEOUT = 0x100000` iterací, `ch32fun.h:111`) zapíše `|= 0xC0` a další `printf` vrací hned (`ch32fun.c:1744`), dokud hostitel stav nepotvrdí. Timeout se měří v emulovaných taktech, takže rychlost emulace na něj nemá vliv; nastane jen bez hostitele.
- Zpoždění hostitele je mnohem kratší než u skutečného programátoru (minichlink se dotazuje řádově po milisekundách) → A-018. Časování firmwaru s `printf` se proto liší od HW.
- `DMSTATUS_SENTINEL` čte 0 = debugger připojen (`ch32fun.h:1104`, `ch32v003hw.h:4334`; v debug manuálu není) → A-019. Výchozí stav: připojen (konfigurovatelné per čip, `board.json` `debuggerAttached`). Odpojený hostitel nepotvrzuje nic; registry `DMDATA0/1` pak nejdou zapsat a čtou náhodné nenulové slovo (změřeno, A-019).
- **Vstup z UI do firmwaru** (`internal_handle_input`, `ch32fun.c:1708–1716`): text z UI jde přes deník vstupů (7.1) do fronty hostitele. Při dalším potvrzení hostitel zapíše do `DMDATA0` až 3 bajty (bajty 1–3), dolní bity = počet + 4, bit 7 = 0 (stejně jako minichlink, `minichlink.c:571–593`). Implementuj v M3.

**GPIO** (M4): porty A, C, D (`0x40010800`, `0x40011000`, `0x40011400`), registry CFGLR, INDR, OUTDR, BSHR, BCR, LCKR (TRM, `GPIO_TypeDef` `ch32v003hw.h:343–352`; CFGHR na CH32V003 nemá piny). Reset `CFGLR = 0x44444444` (plovoucí vstupy). Piny jsou budiči a čtenáři sítí (6.3). Čtení `INDR` podléhá pravidlu 1 (6.4). Port A má jen PA1, PA2 (ověř v datasheetu podle pouzdra).

### 8.2 USART1 (M7)

- `0x40013800`, registry a chování podle TRM (kapitola USART) s odkazy na kapitoly. Mapování pinů: `AFIO_PCFR1` USART1_RM1 (bit 21) + USART1_RM (bit 2): 00 TX PD5 / RX PD6, 01 TX PD0 / RX PD1, 10 TX PD6 / RX PD5, 11 TX PC0 / RX PC1 (TRM; ověř i CK/CTS/RTS).
- **TX** budí síť po bitech přes plánované události (start, data, parita, stop) podle nastavené rychlosti a PCLK.
- **RX** dekóduje průběh sítě z historie budičů ve vlastních vzorkovacích okamžicích (6.4). Zjednodušení vzorkování oproti TRM zapiš do `ASSUMPTIONS.md` (A-017).
- Příznaky RXNE, TC, TXE, IDLE, ORE, NE, FE, PE, LBD a jejich lookahead podle 6.4 (lookahead je funkce stavu).
- Příklad z ch32fun: `examples/uartdemo` (UART printf 115200 Bd, `uartdemo/funconfig.h`). Zrcadlení výstupu USART do konzole UI je volitelné (doporučené).
- DMA a IDLE (`examples/usart_dma_rx_circular`, `uart_tx_dma`) až s DMA v M12.

### 8.3 Časovače TIM1 a TIM2 (M11)

- TIM1 (`0x40012C00`, pokročilý: PWM, komplementární výstupy, mrtvá doba, break, opakovací čítač) a TIM2 (`0x40000000`, obecný). Režimy podle TRM: čítání nahoru/dolů/středové, předdělička, auto-reload s preload, výstupní komparace (PWM 1/2, toggle, force), záchyt vstupu (filtr, předdělička, PWM input), enkodér, ETR, master/slave (TRGO, kaskáda TIM1 → TIM2), události pro DMA a ADC.
- Čítač se odvozuje z čítače taktů, události (update, compare, změny výstupů) se plánují přes plánovač. Výstupy budí sítě (AFIO remap podle TRM).
- Záchyt a enkodér čtou vstup z historie sítě (pravidla 1 a 2, lookahead ≈ 0).
- Příklady: `tim1_pwm`, `tim2_pwm`, `tim2_pwm_remap`, `tim1_pwm_complementary_outputs`, `tim1_phase_shifted_pwm`, `input_capture`, `tim2_encoder`, `tim1_tim2_cascade`.

### 8.4 DMA a ADC (M12)

- **DMA1** (7 kanálů): paměť ↔ periferie, paměť → paměť, kruhový režim, priority, příznaky HT/TC/TE, požadavky periferií podle tabulky TRM. Přenos zabírá sběrnici podle `TimingModel` (instrukční model: přenos bez zdržení CPU → A-026).
- **ADC1** (10 bit): regulární a injektované kanály, jednorázový/spojitý/skenovací režim, spouštěče z TIM a EXTI, analogový watchdog, kalibrace, DMA. Čte napětí sítě z analogového zdroje (6.3) a interní kanály (Vrefint; hodnoty z datasheetu). Doba převodu podle nastaveného vzorkování a ADCPRE (TRM). Výsledek = `round(V / VDD × 1023)` s VDD z konfigurace čipu (výchozí 3,3 V) → A-024.
- Příklady: `adc_polled`, `adc_fixed_fs`, `adc_injection`, `dma_gpio`, `dma_gpio_mem2mem`, `uart_tx_dma`, `usart_dma_rx_circular`, `tim1_capture_dma`. (`adc_dma_opamp` potřebuje OPA → mimo rozsah, ověř a případně nahraď.)

### 8.5 I2C, SPI a modely zařízení (M13)

- **I2C1**: master i slave, 7/10bitové adresy, standard/fast mode, ACK/NACK, clock stretching, příznaky a chyby (BERR, ARLO, AF, OVR) podle TRM. Linky SDA/SCL jsou open-drain na sítích s pull-upem; komunikace je přesná na úrovni pinů (6.4).
- **SPI1**: master i slave, CPOL/CPHA, 8/16 bit, NSS hardwarový/softwarový, CRC, DMA.
- **Modely zařízení** (`components/`, rozhraní z M4): deterministické, serializovatelné, popsané v `board.json`:
  - **generické I2C zařízení s mapou registrů** (adresa, registry s počáteční hodnotou, autoinkrement, registry čtené z „hodnotového zdroje“ = konstanta nebo hodnota z UI přes deník) – náhrada senzorů,
  - **generické SPI zařízení s mapou registrů** (stejný princip, příkazový bajt + data),
  - **EEPROM 24C02** (I2C),
  - **OLED SSD1306** (I2C a SPI) s vizualizací displeje v UI.
- Příklady: `i2c_oled`, `spi_oled`, `i2c_slave` (protistrana = model zařízení nebo druhý čip; deska s více čipy existuje od M8), `spi_slave` (dtto), vlastní `firmware/i2c_sensor_read`.

### 8.6 Watchdogy, napájení, flash a ostatní (M14)

- **IWDG** (LSI 128 kHz, klíče, předdělička, reset čipu) a **WWDG** (okno, early wakeup přerušení). Při zastavení desky debuggerem stojí s deskou (A-011).
- **PWR**: sleep, standby (SLEEPDEEP), probuzení z AWU (LSI, `AWUCSR`/`AWUWR`/`AWUPSC`) a z EXTI, PVD (úroveň napájení z konfigurace čipu, výchozí bez poklesu).
- **FLASH**: odemknutí klíči, mazání (rychlé po stránkách 64 B, standardní podle TRM; velikosti ověř) a celé flash, standardní a rychlé programování, option bytes (`OB_BASE`), zámky, režim bootu (systémová flash na aliasu 0x0: bootloader se neemuluje, jen se namapuje obsah 0xFF nebo poskytnutý obraz → A-058). Programování zneplatňuje cache (5.6) a zvyšuje generaci flash.
- **RCC úplně** (8.1): HSE, CSS, MCO na pin, reset příznaky.
- **Loader:** Intel HEX a raw BIN (adresa z konfigurace).
- Příklady: `iwdg`, `standby_autowake`, `standby_btn`, `flashtest`, `optionbytes`, `optiondata`, `external_crystal`, `mco_clock_output`, `hsitrim`, `sysclk_config`.

### 8.7 Pokrytí příkladů ch32fun

Do `docs/EXAMPLES.md` veď tabulku všech příkladů z `ch32fun/examples` (pro CH32V003) se stavem: projde automatický test / projde ručně / nepodporováno (důvod: OPA, chybějící model externího zařízení, časování závislé na cyklech…). Tabulku aktualizuj při každém milníku F5. Cílem po M14 je, aby každý příklad buď prošel, nebo měl zdůvodnění.

### 8.8 Rodina CH32V00x (M21, M22)

Zdroje: **CH32V00X Reference Manual** (V1.6, https://ch32-riscv-ug.github.io/CH32V006/datasheet_en/CH32V00XRM.PDF, originál na wch-ic.com), datasheety CH32V002DS0, CH32V006DS0, CH32V007DS0, `ch32fun/ch32x00xhw.h` a `examples_x00x/` (ověřený commit, 2.1). Rešerše: `docs/NAVRH-M17.md` sekce 2.

| Díl | Flash / SRAM (`ch32fun.ld`) | Navíc proti CH32V003 (RM, srovnávací tabulka WCH) |
|---|---|---|
| CH32V002 | 16 K / 4 K | jádro V2C (Zmmul), ADC 12 bit |
| CH32V004 | 32 K / 6 K | dtto |
| CH32V005 | 32 K / 6 K | USART2, OPA |
| CH32V006 | 62 K / 8 K (i 16 K / 4 K) | GPIOB, USART2, TIM3 („streamlined timer“, RM kap. 13), TKEY (kap. 10), OPA |
| CH32V007 | 62 K / 8 K | jako V006 + 2 komparátory (kap. 17) |
| CH32M007 | 62 K / 8 K | jako V007 + budiče motorů; **budiče a vysokonapěťová část mimo rozsah** |

- Báze sdílených periferií jsou shodné s CH32V003 (`ch32x00xhw.h:655–697`); nové: `TIM3_BASE` APB1 + 0x0800, `USART2_BASE` APB1 + 0x4400, `GPIOB_BASE` APB2 + 0x0C00, `OPA_BASE` AHB + 0x4000.
- **Před kódem** (M21) sepiš `docs/V00X.md`: rozdíl `ch32v003hw.h` ↔ `ch32x00xhw.h` (registry, bity, čísla přerušení) a kapitol RM CH32V00x ↔ TRM CH32V003 pro každou sdílenou periferii (RCC, FLASH vč. velikosti stránky, PFIC, AFIO a remapování, ADC 12 bit / 3 Msps, DMA, TIM1/TIM2, USART, I2C, SPI, PWR, option bytes, systémová flash, ESIG). Sdílená periferie se liší **variantou** v popisu čipu (5.13.1), ne kopií třídy.
- **OPA a CMP (M22)** jako ideální prvky nad analogovou hodnotou sítě (6.3): komparátor bez hystereze a zpoždění (nebo se zpožděním z datasheetu, je-li uvedeno), výstup do pinu nebo do časovače podle RM; OPA jako ideální zesilovač v konfiguraci podle RM s omezením na napájení. Platí i pro OPA CH32V003 (`examples/adc_dma_opamp`). Zjednodušení → předpoklad.
- **TKEY:** hodnota převodu z nové součástky „dotyková plocha“ (stav dotyku z UI přes deník, hodnoty z RM/datasheetu, jinak předpoklad).
- Každá nová periferie splňuje požadavky sekce 8 (TRM/RM odkazy, testy registrů, příklad, stav, lookahead, test kauzální = lockstep, hodinové brány).

---

## 9. ELF loader a DWARF (`core/loader`)

- Parsování ELF32 little-endian, `e_machine = EM_RISCV (243)`. Kontrola, že `e_flags` odpovídá RVE / ilp32e; jinak varování. Atribut `.riscv.attributes` (`Tag_RISCV_arch`) přečti a ulož (ukáže, zda firmware používá XW); neznámá rozšíření → varování.
- Do paměti se nahrávají **segmenty PT_LOAD podle fyzické adresy (`p_paddr`)**: `.data` má LMA ve flash a VMA v RAM (`ch32fun.ld`, sekce `.data … >RAM AT>FLASH`). Do RAM se nic nenahrává, protože `.data` kopíruje startup (`ch32fun.c:1174–1182`). Segment s `p_paddr` v aliasu 0x0 zapiš do flash.
- Ze `.symtab` načti symboly (funkce, objekty) pro UI: disassembly s názvy, „kde jsem“.
- **DWARF `.debug_line` (M7):**
  - Parsuj tabulku řádků pro mapování adresa ↔ soubor:řádek.
  - Zjisti, kterou verzi DWARF emituje toolchain použitý pro ch32fun (ověř na přeložených ELF), a podporuj ji. Podporu druhé z verzí 4/5 doplň, pokud to není neúměrně pracné; jinak zapiš do `ASSUMPTIONS.md`. PlatformIO (GCC od WCH) může emitovat jinou verzi: ověř.
  - ch32fun překládá s `-flto` (`ch32fun.mk:61`): jednotky z LTO (`ltrans`) mohou mít jiný `comp_dir` a umělé názvy souborů (`<artificial>`). Cesty ke zdrojům se skládají z `comp_dir` a tabulky souborů; neplatné cesty ignoruj s varováním. Zdrojové soubory čte desktop (node:path) a UI umožní mapovat kořen zdrojů, když se cesty liší.
  - Proměnné (`.debug_info`) se zatím neparsují, ty zobrazuje GDB/VS Code.

---

## 10. Debug API a GDB stub

### 10.1 Debug API čipu (`core/debug`)

- `readRegisters()` / `writeRegister(i, v)` (x0–x15, pc, vybrané CSR)
- `readMemory(addr, len)` / `writeMemory(addr, bytes)`. Čtení jde přes `peek` (5.4), bez vedlejších efektů u periferií. **Zápis do flash** (uživatelská i alias 0x0) je z debuggeru povolený jen za zastavení: zapíše přímo do pole flash (bez FLASH periferie, jako programátor), zneplatní cache, zvýší generaci flash a jde do deníku (7.1) → A-058. Ostatní zápisy také do deníku.
- `addBreakpoint(addr)` / `removeBreakpoint(addr)` (příznak v cache dekódovaných instrukcí). Počet breakpointů není omezen. Na skutečném čipu se breakpointy emulují přepisem flash (trigger modul QingKe V2 „temporarily not supported“, debug manuál), v emulátoru je to jen příznak.
- `resetChip({ halt })`: reset čipu (jako SYSRESET), volitelně zastavení před první instrukcí (pro `monitor reset halt`).
- Watchpointy později (háček na sběrnici).

### 10.2 Debug API desky (`core/board`)

- `halt(reason)`, `resume()`, `step(chipId)` (jedna instrukce daného čipu, včetně případného vstupu do přerušení), `reset()` (celá deska), `resetChip(chipId, { halt })`.
- **Držení (hold):** čip je držený, pokud je jeho relace GDB ve stavu „zastaveno“ nebo je zastavený z UI. **Deska běží, jen když není držený žádný čip.** UI zobrazuje, na koho se čeká („čeká na relaci GDB čipu B“).
- Události: `halted { reason, chipId, timeNs }`, `resumed`, `waitingFor { holds[] }`.
- Zastavení vždy uvede desku do řezu (7.2).

### 10.3 GDB stub (`packages/gdb`)

- **Jeden TCP server na čip** (výchozí port 3333 + index čipu, konfigurovatelné v `board.json`) v utility procesu.
- **GDB Remote Serial Protocol**, minimálně:
  - `qSupported` (s `PacketSize`, `qXfer:features:read+`, `QStartNoAckMode+`), `?`, `g`, `G`, `p`, `P`, `m`, `M`, `X`, `c`, `s`, `vCont?`/`vCont;c;s`, `Z0`/`z0` (SW breakpoint), `Z1`/`z1` (HW, stejné chování), `k`, `D`, `qAttached`, `qXfer:features:read` (target description), `qC`, `qfThreadInfo`/`qsThreadInfo` (jedno vlákno), `vMustReplyEmpty` a prázdná odpověď na neznámé pakety, přerušení `0x03` (Ctrl-C), checksumy a `+`/`-` potvrzování (podpora `QStartNoAckMode`).
  - **`target extended-remote`** (PlatformIO ho používá): `!` → `OK`; `k` v extended režimu uvolní držení a spojení nechá otevřené; `vRun`/`R` nemusí být podporované (prázdná odpověď), pokud to ověření s PlatformIO a Cortex-Debug nevyžaduje.
  - **`qRcmd` (příkazy `monitor`)** s textovým výstupem přes `O` pakety: `reset halt` (`reset init` jako alias), `reset` / `reset run`, `halt`, `resume`, `help`; od verze 3.0 i **`elf <absolutní cesta>`**: načte soubor jako Open ELF… v aplikaci (flash, symboly a řádky pro UI, studený start) a nechá čip zastavený před první instrukcí, aby F5 ve VS Code (překlad + ladění) ukázal nové sestavení i v UI emulátoru (`docs/GDB.md`). Neznámý příkaz → srozumitelná chybová hláška. Cortex-Debug i PlatformIO je posílají ve výchozím spuštění (`monitor reset halt`, `load`, `monitor reset halt`).
  - **`load`** z GDB zapisuje do flash přes `M`/`X` (bez `qXfer:memory-map`, GDB pak bere paměť jako RAM) → 10.1. Po `load` UI upozorní, pokud se obsah flash liší od načteného ELF (symboly a DWARF mohou nesouhlasit).
  - Od M15 navíc `bs`/`bc` a `ReverseStep+;ReverseContinue+` v `qSupported`.
- **Target description pro RV32E:** pošli `target.xml` s feature `org.gnu.gdb.riscv.cpu` a registry x0–x15 + pc (32 bit). GDB podporuje RV32E target description s 16 registry (commit „gdb/riscv: rewrite target description validation, add rv32e support“, `gdb/features/riscv/rv32e-xregs.xml`). **Ověř** s aktuálním `gdb-multiarch` (Ubuntu) i `riscv-none-elf-gdb` (xPack, Ubuntu i Windows) včetně číslování registrů v `p`/`P`. Pokud ne, posílej 32 registrů (x16–x31 = 0, zápis ignorovat) a zapiš to do `ASSUMPTIONS.md` (A-009).
- Pozastavení přes GDB musí UI ukázat (a naopak).

### 10.4 Chování relací při zastavení desky (odsouhlaseno)

| Situace | Chování |
|---|---|
| Čip A zastaví (breakpoint, krok) | Deska zmrzne v řezu `kA`, všechny čipy jsou zarovnané (7.2). Relace A dostane stop reply (po dokončení zarovnání). |
| **Výchozí režim:** ostatní relace | Zůstanou ve stavu „běží“ (nedostanou stop reply). Stav všech čipů v okamžiku zastavení ukazuje naše aplikace (registry, disassembly, zdrojový řádek z DWARF). Kdo chce čip B ve VS Code, dá tam Pause (`0x03`) a dostane stav v řezu `kA` (Pause za zastavení desky nezpůsobí další běh). |
| **Volitelný režim „Zastavit všechny relace“** | Všem relacím čekajícím na `c`/`s` se pošle stop reply (signál pro nezpůsobující čipy navrhni, např. SIGINT, a ověř chování gdb a VS Code → A-014). Každá relace je pak držená a deska pokračuje až po Continue ve všech. |
| Continue v A, zatímco B je držený | A čeká, deska stojí, UI ukazuje „čeká na čip B“. |
| Krok v A | Vykoná se instrukce A s klíčem `kA`. Deska pak běží do řezu klíče další instrukce A (ostatní čipy vykonají vše s menším klíčem). Pokud jiný čip B v tom intervalu narazí na breakpoint s klíčem `kB`, deska zastaví v řezu `kB`: instrukce A (klíč `kA < kB`) je vykonaná, krok A je hotový, A stojí za ní; relace A dostane stop reply pro krok (SIGTRAP) a relace B pro breakpoint. |
| `next`/`finish` v A a mezitím zastaví B | GDB je skládá z kroků a breakpointů. Zastavení B vyhrává (je dřív); relace A zůstane „běží“ a její příkaz se dokončí po pokračování desky. |
| Krok spícího čipu | Čas skočí na jeho probuzení, ostatní čipy proběhnou s ním a jejich breakpointy můžou krok zastavit. Když se čip neprobudí do konce dávky, krok skončí na hranici dávky se stop reply SIGTRAP a PC na `wfi` (+ varování). |
| Pauza z UI / Ctrl-C | Zastavení na nejbližší hranici dávky (6.6). |
| Odpojení relace (`D`, `k` v remote režimu, pád spojení) | Držení se uvolní, čip pokračuje s deskou. |
| Watchdog, časovače | Stojí s celou deskou (neběží čas), bez ohledu na `DBGMCU_CR` → A-011. |

### 10.5 Ověřovací scénáře

- **Ladicí firmware:** `firmware/debug_target` (vlastní, nad ch32fun, přeložený s `-Og -g` **bez** `-flto`): globální a lokální proměnné, struktura, pole, vnořená volání funkcí, smyčka s `Delay_Ms`. Na něm stojí kritéria čtení proměnných a krokování (M5, M10). `examples/blink` (ch32fun `-Os -flto`) slouží jen pro breakpoint do C kódu a krok po řádcích (blink nemá proměnné).
- **VS Code + Cortex-Debug (nebo Native Debug)** s `servertype: external`. Ukázková `launch.json` v `docs/`, včetně `compounds` pro víc čipů (M10). Ověř výchozí spouštěcí příkazy (`monitor reset halt`, `load`), případně ukaž `overrideLaunchCommands`.
- **Ukázkové projekty pro uživatele (rozhodnutí zadavatele 2026-12-22):** `examples/vscode` má celé projekty včetně `.vscode`. V jednom `launch.json` jsou na výběr všechny podporované způsoby připojení (Cortex-Debug, Native Debug, C/C++); projekt `develop` je typický vývojový: F5 přeloží program, spustí emulátor s deskou projektu a připojí se. Shodu nastavení, desky a portů hlídá test.
- **PlatformIO:** platforma `platform-ch32v` (2.1) pro CH32V003 ve výchozím stavu překládá s `-march=rv32ecxw` překladačem WCH (`boards/genericCH32V003F4P6.json`) a ve výchozím GDB init volá `set disassembler-options xw` (funguje jen s GDB od WCH, `platform.py`) a `target extended-remote`. Ukázkový `platformio.ini` s `debug_tool = custom`, `debug_port = localhost:3333` a vlastními `debug_init_cmds` (bez `set disassembler-options xw`, s `gdb-multiarch` nebo `riscv-none-elf-gdb`); přesné klíče ověř v dokumentaci PlatformIO. Firmware s XW emulátor spouští (5.6); disassembly XW v upstream GDB může být nečitelná (zapiš do návodu). Postup v `docs/`.
- **Ladění pozpátku ve VS Code (M15):** DAP má `stepBack`/`reverseContinue`. Zjisti, zda je zpřístupní Cortex-Debug nebo Native Debug. Pokud ne, zdokumentuj ovládání přes konzoli GDB (`reverse-stepi`, `reverse-continue`) a návrh dalšího postupu předlož zadavateli.

---

## 11. Tolerantní / přísný režim a `ASSUMPTIONS.md`

- **Výchozí je tolerantní režim** (odsouhlaseno). Nezdokumentované nebo nejisté situace emulátor vyřeší nejrozumnějším způsobem a pošle varování (`EmuEvent: warning { id, chipId?, pc?, timeNs, message, count }`), které UI zobrazí v logu.
- **Deduplikace varování:** stejné varování (`id`, `chipId`, `pc`) se posílá jednou a dál se jen zvyšuje `count` (UI ukazuje počet). Varování jsou výstup, platí pro ně potvrzený čas (6.5). Bez deduplikace by např. `examples/self_modify_code` (čte všech 4096 CSR) zahltil log.
- **Přísný režim** stejnou situaci hlásí jako chybu / zastaví (halt s důvodem).
- Každý předpoklad má ID (např. `A-001`) v `core/src/assumptions.ts` a záznam v `docs/ASSUMPTIONS.md`: popis, zvolené chování, zdroj nejistoty, jak to ověřit na HW (ID případu `hwcheck` nebo `CAL`, 5.11.3) a výsledek ověření (po M16).
- Počáteční seznam předpokladů:
  1. A-001 nezarovnaný load/store → výjimka 4/6,
  2. A-002 obsah `mtval`,
  3. A-003 neznámé CSR → čtení 0 / výjimka 2; `fence.i` → nic (změřeno); `c.slli`/`c.srli`/`c.srai` se `shamt[5] = 1` → illegal,
  4. A-004 INTSYSCR bit 3 (rezervovaný, ch32fun ho zapisuje),
  5. A-005 struktura a hodnoty modelu časování (5.11), okamžitá viditelnost zápisu do RAM pro fetch,
  6. A-006 access fault přesný místo nepřesného,
  7. A-007 hodnoty `mimpid`/`mvendorid`/`mhartid`,
  8. A-008 čtení nenamapované adresy,
  9. A-009 GDB target description pro RV32E (pokud se uplatní varianta s 32 registry),
  10. A-010 synchronizační zpoždění vstupu GPIO/EXTI (počet taktů mezi změnou pinu a viditelností v INDR/EXTI),
  11. A-011 zmrazení celé desky při ladění bez ohledu na `DBGMCU_CR` (záměrná odchylka od HW),
  12. A-012 zastavení = řez v klíči: čip stojí za všemi instrukcemi s menším klíčem (6.2, 7.2),
  13. A-013 rozlišení času desky 1 ns (rozsah 2⁵³ ns), zaokrouhlení `floor` při převodu, přístup instrukce ke sběrnici v čase jejího začátku a pořadí událostí ve stejném okamžiku podle klíče `(čas, index, pořadí)` (6.2),
  14. A-014 signál ve stop reply pro čipy, které zastavení nezpůsobily (režim „Zastavit všechny relace“),
  15. A-015 hodnota plovoucího vstupu (síť bez budiče),
  16. A-016 hodnota sítě při zkratu dvou silných budičů,
  17. A-017 zjednodušení vzorkování USART RX (a později I2C/SPI) oproti TRM,
  18. A-018 zpoždění emulovaného debug hostitele (printf je rychlejší než se skutečným programátorem),
  19. A-019 sémantika `DMSTATUS_SENTINEL` (jen ch32fun, ne debug manuál),
  20. A-020 registry debug modulu (DMDATA0/1) přežijí reset čipu,
  21. A-021 `mtvec`: nezarovnaná báze a výklad MODE1 (nekonzistence kapitol manuálu),
  22. A-022 přístup k debug CSR (`dcsr`, `dpc`, `dscratch0/1`) z M-módu,
  23. A-023 kódování a sémantika XW (zdroj LLVM, ne manuál),
  24. A-024 ADC: převod napětí na kód (lineární, bez šumu a nelinearit), interní kanály,
  25. A-025 doby a chování řadiče FLASH (zápis do flash z debuggeru a obsah systémové flash / bootloaderu: A-058),
  26. A-026 zdržení CPU přenosy DMA (v instrukčním modelu žádné, v kalibrovaném podle tabulky),
  27. A-027 obsah SRAM a registrů po zapnutí a po resetu (zachování při SYSRESET, watchdogu a standby),
  28. A-028 rozsahy variací (6.8) a jejich zdroje.
- **Předpoklady, které přibudou ve F9–F10** (čísla přiděluj od A-049 v pořadí vzniku): chování nevyvedeného pinu a sdruženého vývodu včetně SWIO na J4M6 (5.13.3), limity napětí pro ERC (6.10), časování jádra V2C do změření (kopie tabulky V2A, cena `mul*`), rozdíly sdílených periferií V00x, které RM nepopisuje jednoznačně (8.8), ideální OPA/CMP a TKEY.

---

## 12. UI (`apps/desktop`, Vue 3 + Pinia)

Rozsah podle milníků (víc později):
- **Hlavní okno – deska:** čipy jako bloky, součástky, sítě jako dráty (z `board.json`), stav desky (běží / zastaveno + důvod a čip / čeká na …), čas desky a poměr k reálnému času, ovládání Run / Pause / Reset desky, režim rychlosti. U jednoho čipu jednoduchý pohled.
- **Panel čipu** (v hlavním okně, **odtržitelný do samostatného okna** od M10):
  - Ovládání: Step, Reset čipu, indikace stavu (běží / spí / zastaveno + důvod), počet taktů a frekvence HCLK.
  - Konzole: výstup `printf` z debug schránky (volitelně i z USART), vstupní řádek (posílá text do firmwaru).
  - Registry CPU: x0–x15 s ABI názvy, pc (ve skupinách podle významu), hlavní CSR; zvýraznění změn od posledního zastavení.
  - Disassembly okolo PC se symboly z ELF (včetně XW); klik = breakpoint.
  - **Zdrojový kód (od M7):** aktuální řádek z DWARF, breakpoint na řádek.
  - Paměť: hexdump flash/RAM s přechodem na adresu nebo symbol.
  - Piny: stav pinů PA/PC/PD (vstup/výstup/AF, hodnota); u vstupu přepínač (tlačítko).
  - **Panely periferií (od M11):** dekódované registry periferií (pole a bity), čtené přes `peek`. Popis registrů ber z `ch32v003hw.h`; SVD z `platform-ch32v` (`CH32V003xx.svd`) použij jen po ověření licence.
- **Součástky (od M4/M12/M13):** tlačítko, LED, posuvník analogového zdroje, displej SSD1306, hodnoty generických I2C/SPI zařízení. Změny jdou přes deník vstupů.
- **Log varování** (sekce 11), filtrovatelný podle čipu, s počty (deduplikace).
- **Profil a semínko** (6.8): výběr profilu, zobrazení semínka a losovaných hodnot, „spustit znovu se semínkem…“, otevření `board.json` selhaného běhu z `apps/cli` (od M8, UI od M10).
- **Logický analyzátor (od M10):** vybrané sítě všech čipů na jedné časové ose desky (u desky s jedním čipem jeho piny), kurzor v okamžiku zastavení. Volitelné dekodéry UART/I2C/SPI.
- Později: editace propojení v UI, ovládání ladění pozpátku (M15).

Design střídmý a funkční; tmavé i světlé téma.

- **Od M20/M23:** blok čipu ukazuje díl a pouzdro, panel pinů porty podle popisu čipu (GPIOB u V006) a čísla vývodů včetně sdružených, panely periferií podle popisu čipu, varování ERC v logu s vysvětlením.

### 12.1 Průvodce v aplikaci (M17)

- **Lekce jsou data** (`apps/desktop/lessons/<id>/lesson.json` nebo ekvivalent; formát verzovaný a validovaný): název, popis, deska (`board.json` + předpřeložené ELF z `firmware/`), zdrojové soubory pro zdrojový pohled, seznam kroků.
- **Krok:** text (Markdown, anglicky, 1.2 bod 5), kotva prvku UI (`data-tour`), na který se zvýrazní, **podmínka splnění** a **referenční řešení**.
  - Podmínka je **deklarativní výraz nad stavem desky ve storech Pinia**, ne kód: např. „čip X zastaven na řádku `blink.c:14`“, „na síti LED aspoň 4 hrany“, „konzole čipu X obsahuje text“, „deska je v minulosti“, „breakpoint na řádku“, „registr má hodnotu“. Seznam druhů podmínek je pevný a rozšiřuje se kódem s testem.
  - Referenční řešení = posloupnost příkazů protokolu (`EmuCommand`), kterou by udělal uživatel. Automatický test lekci projde řešeními a ověří, že po každém kroku platí jeho podmínka (**každá lekce je test**; nápověda tak nezastará).
- Panel **Lessons** (menu Help): seznam lekcí, postup, další/zpět, „ukaž mi“ (zvýraznění kotvy), „udělej za mě“ (provede referenční řešení kroku). Průvodce sám pozná splnění podmínky a pokračuje. Postup se ukládá do nastavení (`emulator-settings.json`) a jde vynulovat.
- Komponenty nevolají MessagePort přímo (§3); podmínky se vyhodnocují ve storu průvodce nad existujícími událostmi.
- **Galerie příkladů:** „Open example“ nabídne desky z `docs/boards/` a lekce s krátkým popisem.
- Test hlídá, že každá kotva použitá v lekcích v komponentách existuje (1.2 bod 4).

### 12.2 Dokumentace s živým emulátorem (M18)

- **Web dokumentace** (VitePress, nový balíček `apps/docs`, anglicky): začínáme, pojmy (deska, sítě, čas desky a řez, kontrolní body, profily a semínka), návody (VS Code, PlatformIO, `apps/cli`, kalibrace od M24), reference (`board.json`, CLI, příkazy `monitor`, formát lekcí), lekce.
- **Živý emulátor na stránce:** skutečný `core` běží v prohlížeči ve **Web Workeru** se stejným protokolem `EmuCommand`/`EmuEvent` jako utility proces (jádro v prohlížeči už běží v režimu mock, `apps/desktop/src/renderer/src/mockHost.ts`). Widget umí aspoň: Run/Pause/Step/Step back, konzoli, piny a LED, zdrojový řádek, logický analyzátor jedné až dvou sítí. Komponenty a story rendereru použij znovu, kde to jde; je-li potřeba je vyčlenit do sdíleného balíčku, předlož návrh.
- Stránka lekce a lekce v aplikaci mají **jeden zdroj dat** (12.1).
- Výstupy v textu (výpis `printf`, počty taktů, periody) se generují při sestavení během emulátoru, takže odpovídají verzi (determinismus).
- **Offline v aplikaci:** sestavený web je přibalený do Electronu (Help → Documentation), vnější odkazy se otevírají v systémovém prohlížeči. **Kontextová nápověda:** tlačítko `?` u každého panelu otevře příslušnou stránku; sestavení kontroluje mrtvé odkazy.
- Zveřejnění webu (hosting) určí zadavatel; do té doby se jen sestavuje (§0 bod 5).

---

## 13. Testování

- **Jednotkové testy CPU:** každá instrukce včetně C a XW variant a krajních případů (posuny o 31, `INT_MIN`, znaménkové rozšíření, `rd = x0` u load/jal/CSR, RVC HINT jako NOP, rezervovaná kódování → illegal, CSR pravidla 5.8).
- **Testy shody RISC-V:** zjisti, zda a jak lze přeložit `riscv-arch-test` nebo `riscv-tests` pro RV32E (rv32e: I + C). Pokud to nepůjde rozumně, zdůvodni to a nahraď vlastní sadou. Výsledek zapiš. Kódování XW ověř proti `llvm-mc`/`llvm-objdump` (testovací vektory uložené v testu).
- **Integrační testy na firmware z ch32fun** (`firmware/`): předpřeložené `.elf` (verzované v repu) + skript na jejich přeložení (`riscv-none-elf-gcc` z xPack nebo `riscv64-unknown-elf-gcc`). Testy běží headless nad `core` (bez Electronu) a ověřují:
  - dosažení `main` a návrat ze `SystemInit` (symboly z ELF; `main` volá `SystemInit` sám, `blink.c`),
  - konkrétní `printf` výstup a vstup (`examples/debugprintfdemo`, M3),
  - průběh pinů v čase (`examples/blink`: perioda podle `Delay_Ms`, M4),
  - SysTick přerušení (`examples/systick_irq`, M6),
  - kód v RAM (`examples/function_in_ram` M4, `examples/self_modify_code` M3; očekávaný výpis CSR odpovídá modelu 5.8 a je uložený v testu),
  - přímý `mtvec` (`examples/vector_free_table_irq` beze změny: `FUNCONF_TINYVECTOR`, `TEST_VTF 0`) a VTF (varianta `firmware/variants/vector_free_table_irq_vtf` s `TEST_VTF 1`, generovaná skriptem z originálu), M6,
  - EXTI (`examples/exti_pin_change_isr` s `board.json`, kde PD3 budí generátor průběhu), M6,
  - USART (`examples/uartdemo`, M7) a periferie F5 podle 8.3–8.6 (M11–M14).
- **Vlastní testovací firmwary jednoho čipu** (`firmware/`, vlastní zdroje nad ch32fun + předpřeložené ELF):
  - `debug_target` (`-Og -g`, bez LTO; 10.5),
  - `button_input` (čte tlačítko na pinu a vypisuje změny přes printf; M4),
  - `hpe_test` (naked handlery v asembleru s `mret`, HPE zapnuté, vnoření 2 úrovní s prioritami; M6),
  - `i2c_sensor_read` (M13).
- **Vlastní testovací firmwary pro víc čipů** (`firmware/multi/`), minimálně:
  - `uart_ping` (M8): čip A posílá přes USART, čip B odpovídá echem (bez IDLE; varianta `uart_ping_idle` s přerušením IDLE pro test lookaheadu, varianta s DMA + IDLE v M12),
  - `uart_ring` (M8): N čipů v kruhu si předává token přes USART; N je parametr generátoru desky (6.9), ověřuje se pro N = 2, 5, 10, 20,
  - `gpio_exti_handshake` (M8): dvoufázový handshake přes GPIO a EXTI,
  - `bitbang_uart` (M8): softwarový UART vysílač na A (časovaný přes SysTick, ne počtem instrukcí), hardwarový USART RX na B,
  - `i2c_master_slave` a `spi_master_slave` (M13): dva čipy jako master a slave.
- **Determinismus:** dva běhy téhož ELF / téže desky = identická historie sítí a výstup.
- **Víc instancí:** dva čipy s různým firmwarem v jednom procesu se neovlivňují (M2).
- **Snímky:** běh → snímek → pokračování = obnova snímku → pokračování (identický stav i historie), v libovolném okamžiku (M2, M9), včetně periferií F5.
- **Převod času:** vlastnostní testy `timeOf` / `firstCycleAtOrAfter` (6.2) proti referenci v `BigInt`, včetně horní meze rozsahu.
- **Model časování (5.11):** jednotkové testy každého prvku struktury kalibrovaného modelu; test „jen data“ (změna tabulky změní takty bez změny kódu); validace schématu tabulky; `firmware/calibration` v emulátoru odpovídá naměřenému protokolu, pokud existuje, jinak předpovědi tabulky; test, že u firmwarů, jejichž výstup na rychlosti CPU nezávisí (`debugprintfdemo` bez vstupu, `uartdemo`, `blink`), dávají oba modely stejný textový výstup a stejné periody (časování přes SysTick), liší se jen počty taktů.
- **Kauzální plánovač vs. lockstep (6.7):** identické výsledky na všech firmwarech pro víc čipů (M9) a pro každou periferii s citlivým vstupem přidanou v F5.
- **Nezávislost výsledku na plánování (M9):** stejná deska spuštěná s různou délkou dávky a s různými přípustnými volbami plánovače musí dát identické výsledky (historie sítí, výstupy, konečné stavy). Volby se mění jen tam, kde to pravidla 6.4 dovolují: který z čipů se stejnou mezí se spustí, kratší úseky než horizont. Pořadí řídí generátor se semínkem **jen v testu**, nikdy v `core`. Semínko neúspěšného běhu se vypíše, aby šel běh zopakovat. (Hranice dávek mění jen razítka vstupů z UI; testy nezávislosti běží bez vstupů z UI.)
- **Výkonnostní práh kauzálního plánovače (M9):** na `firmware/multi/uart_ping` se 2 čipy musí být kauzální plánovač **aspoň 5× rychlejší než lockstep** (emulovaný čas za sekundu reálného času, stejný stroj, výsledek v `BENCHMARKS.md`). Když práh nesplní, agent se zastaví a předloží zadavateli analýzu (kde se čas tráví, kolik je přepnutí mezi čipy a proč). Funkčnost desky na tom nezávisí (lockstep zůstává). Pro desky s desítkami čipů se navíc měří `uart_ring` s N = 10 a 20 (bez prahu, výsledek v `BENCHMARKS.md`).
- **Zarovnání při zastavení:** breakpoint na A → všechny čipy v řezu `kA` mají stav shodný s lockstep referencí; test „vyhrává nejdřívější zastavení“; krok A s breakpointem B v intervalu (10.4).
- **Vzor RAM, variace a profily (6.8):** stejné semínko = identický běh; různá semínka mění jen položky z tabulky variací a jen v jejich rozsahu; losování je bezstavové (snímek → pokračování = obnova → pokračování i s variacemi); kauzální plánovač = lockstep i se zapnutými variacemi (M9); firmware čtoucí neinicializovanou proměnnou dává v `standalone` s různými semínky různé výsledky; `examples/debugprintfdemo` v `standalone` nevisí; `apps/cli` vrátí nenulový kód a semínko selhání pro úmyslně chybný testovací firmware `firmware/race_demo` (souběh přerušení a hlavní smyčky, který se projeví jen u části semínek).
- **Série a průzkum (6.9, M8):** výsledek série nezávisí na `--jobs` ani na pořadí dokončení; `emu sweep --sample` se stejným semínkem vybere stejné kombinace; příkaz k zopakování selhání dá stejné selhání.
- **Ladění pozpátku:** `reverse-stepi` N× a pak `stepi` N× vrátí identický stav; soubor relace přehraný znovu = identický průběh (M15).
- **Benchmark** dispatch variant (5.7), celkové rychlosti (MIPS na blink smyčce, instrukční i kalibrovaný model) a desky (1, 2, 10, 20 čipů; spící i běžící; lockstep i kauzální) a paralelních sérií (běhy za minutu podle `--jobs`) → `docs/BENCHMARKS.md`.
- **Od verze 3.0 navíc:**
  - **Lekce (M17, M18):** každá lekce projde referenčním řešením a po každém kroku platí jeho podmínka; každá kotva z lekcí existuje; web dokumentace se sestaví bez mrtvých odkazů a jeho živý emulátor dá stejný výstup jako `core` v Node (stejná deska, stejné semínko).
  - **Kontrolní body (M19):** obnova bodu dá stav bit po bitu shodný s během vpřed, pro body libovolného stáří a po libovolném ředění; doba obnovy nezávisí na počtu bodů; vlastnostní test všech cest zápisu do RAM a flash (CPU, DMA, debugger, programování flash, deník) proti referenci s úplnou kopií; stávající testy M15 beze změny.
  - **Popis čipu (M20):** popis souhlasí s hlavičkami ch32fun; CH32V003 sestavený z popisu dává ve všech dosavadních testech stejné výsledky; pouzdra podle datasheetu (test na sdružený vývod a nevyvedený pin).
  - **Jádro V2C (M21):** jednotkové testy `mul*` včetně krajních hodnot proti referenci v `BigInt` (jen v testu); `mul*` na V2A je výjimka 2; benchmark CH32V003 bez zpomalení proti M15 (v rámci rozptylu měření).
  - **Smíšená deska (M23):** CH32V003 + CH32V006: kauzální = lockstep, zastavení v řezu, krok zpět, soubor relace; ERC pravidla každé zvlášť.
  - **Kalibrace uživateli (M24):** celý postup `emu calibrate` proti „čipu“, kterým je emulátor (náhradní `minichlink` spouštějící emulátor), na Linuxu i ve Windows.

---

## 14. Milníky a fáze

Úkoly a akceptační kritéria jsou v souborech fází. Přehled:

| Fáze | Soubor | Milníky |
|---|---|---|
| F1 Základ | `faze/F1-zaklad.md` | M0 Kostra · M1 Jádro CPU (RV32EC + XW), kalibrační firmware etapa 1 · M2 Sběrnice, loader, start firmwaru, čas, model časování, deska s 1 čipem, snímky |
| F2 Ladění jednoho čipu | `faze/F2-ladeni-jednoho-cipu.md` | M3 printf + základní UI · M4 GPIO, sítě, součástky, blink · M5 GDB stub (VS Code, PlatformIO) |
| F3 Přerušení, USART, zdrojový kód | `faze/F3-preruseni-usart-dwarf.md` | M6 Přerušení naplno (PFIC, HPE, VTF, EXTI, AFIO) · M7 USART1 + DWARF `.debug_line` + zdrojový pohled |
| F4 Více čipů a automatizace | `faze/F4-vice-cipu.md` | M8 Deska s více čipy v lockstepu + `apps/cli` (paralelní série, průzkum kombinací) + variace a profily · M9 Kauzální plánovač (shoda s lockstepem, práh 5×, benchmark 20 čipů) · M10 GDB a UI desky, logický analyzátor |
| F5 Periferie | `faze/F5-periferie.md` | M11 TIM1, TIM2 + panely periferií · M12 DMA + ADC + analogový zdroj · M13 I2C + SPI + modely zařízení · M14 IWDG, WWDG, PWR, FLASH, úplné RCC, HEX/BIN |
| F6 Ladění pozpátku | `faze/F6-ladeni-pozpatku.md` | M15 Reverse step/continue, soubor relace |
| F7 Kalibrace na HW | `faze/F7-kalibrace.md` | M16 Závěrečné měření všech etap na čipu zadavatele, ověření předpokladů (průběžná měření etap 1–3 jsou dřív, 5.11.3) |
| F8 Nápověda | `faze/F8-napoveda.md` | M17 Průvodce v aplikaci, lekce 1–5 jako testy · M18 Dokumentace s živým emulátorem, kontextová nápověda |
| F9 Časová osa a popis čipu | `faze/F9-casova-osa-cipy.md` | M19 Kompaktní samostatné kontrolní body, hustší rozestup · M20 Popis čipu jako data, pouzdra CH32V003, rámec ERC |
| F10 Rodina CH32V00x | `faze/F10-ch32v00x.md` | M21 Jádro V2C (Zmmul), paměť a PFIC, CH32V002 · M22 Periferie V006/V007 (GPIOB, USART2, TIM3, ADC 12 bit, TKEY, OPA/CMP) · M23 Smíšená deska, ERC napětí, díl v UI a CLI · M24 Kalibrace uživateli (`emu calibrate`) |
| F11 Zveřejnění | `faze/F11-zverejneni.md` | M25 GitHub, licence, CI · M26 Web s emulátorem · M27 Balení aplikace (schváleno 2026-12-23) |
| F12 Editor desky | `faze/F12-editor-desky.md` | M28 Napájení, rezistor, katalog součástek · M29 Okno editoru · M30 Výběr, schránka, kroky zpět · M31 Kontrola zapojení a návod (hotovo 2026-12-27) |
| F13 Ochrana před zahlcením | `faze/F13-ochrana-pred-zahlcenim.md` | M32 Potvrzování (hotovo 2026-12-27) · M33 Metriky a otázka (hotovo 2026-12-27) · M34 Pojistka a ověření (hotovo 2026-12-27) (schváleno 2026-12-27 včetně R1 až R7) |
| F14 Schéma v panelu Board a editor na webu | `faze/F14-schema-a-web.md` | M35 Source, Disassembly a okna čipů · M36 Živé schéma v panelu Board · M37 Emulátor a editor na webu (schváleno 2026-12-29) |
| F15 Další součástky | `faze/F15-soucastky.md` | M38 Pásek a matice WS2812 · M39 Sedmisegment a bzučák · M40 Otočný enkodér a teploměr DS18B20 (hotovo 2026-12-31) |
| F16 Programy z Arduino IDE | `faze/F16-arduino.md` | M41 I2C po neobsazené adrese a rychlost čekání · M42 Sériový monitor · M43 Ukázky, návod a F5 ve VS Code · M44 Tlačítka v Arduino IDE (návrh, čeká na schválení) |
| — | — | **Po F10 (směr, 1.1):** RS-485, WS2812 (adresovatelné LED) a další součástky, most emulovaného UARTu do počítače (TCP / virtuální sériový port), modely dalších externích čipů, editace desky v UI, import z KiCadu, DiffTest, součástky ve WebAssembly, čipy V4. **Před zahájením předlož zadavateli návrh pořadí a rozsahu.** |

**Pořadí práce (rozhodnutí zadavatele 2026-12-06):** F7 (M16) čeká na hardware zadavatele. Do té doby se dělají **F8 → F9 → F10** v pořadí milníků M17 → M24. Tagy proto nejsou souvislé (`m17` vznikne dřív než `m16`). **Aktuální milník** = první milník v pořadí M0 … M15, M17 … M24 bez tagu; M16 se zařadí, jakmile zadavatel dodá protokoly měření (rozpracovaný milník se nejdřív dokončí). Ruční ověření zadavatelem blokuje tag jako dosud (§0 bod 6).

---

## 15. Rozhodnutí odsouhlasená se zadavatelem (shrnutí)

1. TypeScript + Electron + Vue 3 + Pinia, monorepo pnpm s balíčky `core`, `gdb`, `desktop` a (od M8) headless `cli`.
2. Emulace v `utilityProcess`, komunikace přes `MessagePort`. Smyčka a hodiny řidiče desky jsou v utility procesu, ne v `core`.
3. Přesnost vůči modelu je povinná. Dva modely časování: instrukční a kalibrovaný (výchozí). Kalibrovaný model je jednoduchý a řízený tabulkou; struktura je v kódu, čísla jen v tabulce. Nejdřív se měří, pak modeluje: malá měřicí sada na HW po M1, rozšíření struktury jen podle měření a se souhlasem zadavatele (5.11).
4. Ladění zdrojového kódu přes GDB stub + VS Code (a PlatformIO); vlastní UI pro hardware a vizualizaci.
5. Firmware z ch32fun (ELF) primárně, PlatformIO podporované. **XW rozšíření je v rozsahu** (M1). Firmware z MounRiver Studia se netestuje.
6. Tolerantní režim jako výchozí, přísný volitelný; předpoklady evidované v `ASSUMPTIONS.md`; varování deduplikovaná.
7. Dispatch instrukcí: `switch` vs. funkce v cache, rozhodne benchmark; `Map` v horké cestě ne.
8. Zadavatel má CH32V003 a WCH-LinkE, a měří po etapách (po M1, M6 a M12; měření neblokuje milníky), závěrečné měření a ověření předpokladů je M16. Do té doby se nezdokumentované chování řeší podle standardu RISC-V a eviduje, s připraveným ověřovacím případem `hwcheck`.
9. Vývoj probíhá primárně na Ubuntu; aplikace musí fungovat na Linuxu i Windows (pravidla v sekci 3.1, CI na obou platformách).
10. Agent smí commitovat do Gitu podle pravidel v sekci 0, bod 5; `push` a pull requesty jen na pokyn zadavatele.
11. Vlastní produkt (ne platforma pro Renode/Wokwi/Velxio); hlavním cílem je i učení. Označení: **„emulátor CH32V003 se simulací desky“**.
12. Víc čipů na desce: **všechny v jednom utility procesu, jedna společná časová osa**; pomalejší běh je přijatelný.
13. Spojení čipů je ideální drát (síť); vlastnosti vedení jsou volitelné součástky později.
14. Synchronizace: **nejdřív lockstep jako funkční základ (M8)**, **kauzální plánovač jako optimalizace (M9)** se shodou s lockstepem; žádná pevná kvanta.
15. Časová základna: nanosekundy v `number` (rozsah ≈ 104 dní, bez posunu epochy) + po částech lineární převod takty ↔ čas s přesnou celočíselnou aritmetikou mimo horkou smyčku; frekvence per čip v celých Hz (včetně odchylek).
16. Breakpoint na kterémkoli čipu **zastaví čas celé desky**; všechny čipy jsou v řezu stejného okamžiku, vyhrává nejdřívější zastavení.
17. GDB: jeden server na čip. **Výchozí režim:** zastaví se relace, která zastavení způsobila; ostatní čipy ukáže aplikace. **Volitelný režim:** „Zastavit všechny relace“. Stub podporuje `monitor` příkazy a `load`.
18. **DWARF `.debug_line` dřív** (M7), aby aplikace ukázala zdrojový řádek všech čipů.
19. **Snímky stavu** jako základ zarovnání v kauzálním plánovači a ladění pozpátku; stav `Machine` je serializovatelný od M2.
20. UX: hlavní okno s pohledem na desku, panely čipů odtržitelné do samostatných oken.
21. Pořadí událostí: klíč `(čas_ns, index, pořadí)`, instrukce přistupuje ke sběrnici v čase svého začátku, čtení vidí změny s menším klíčem, zastavení a hranice dávek jsou řezy (6.2).
22. Horizonty se počítají najednou přes celou desku (LBTS). Nejdřívější změna výstupu běžícího CPU je jeho aktuální klíč. Lookahead je funkce stavu periferie. Čip s globálně nejmenším klíčem smí vždy postoupit.
23. Čipy se ovlivňují jen přes historii budičů; vnitřní události si cílový čip odvozuje sám (6.4, pravidlo 4). Hranice dávky je synchronizační bod desky pro snímky a vstupy z UI (6.6).
24. **Pořadí práce:** po zdrojovém pohledu (M7) nejdřív deska s více čipy a automatizace (F4: lockstep a `apps/cli` M8, kauzální plánovač M9, GDB a UI desky M10), pak ostatní číslicové periferie a modely zařízení (F5, M11–M14), každá rovnou s lookaheadem a testem kauzální = lockstep, pak ladění pozpátku (F6) a závěrečná kalibrace (F7). Kauzální plánovač musí být na `uart_ping` aspoň 5× rychlejší než lockstep, jinak se předloží analýza. `board.json` se do M15 píše ručně nebo generuje skriptem v `apps/cli` (6.9); editor desky v UI patří do směru po F10 (§1.1, §14).
25. Debug schránka: hostitel potvrzuje každý stav s bitem 7 (jako minichlink).
26. **Kalibrace:** kalibrační a ověřovací firmware vzniká po etapách (M1, M6, M12), běží v emulátoru jako regresní test a zadavatel ho měří na čipu podle `docs/CALIBRATION.md`; import je výměna dat, rozšíření struktury modelu jen se souhlasem (5.11.4).
27. **Věrnost vůči HW mimo časování (6.8):** vzor RAM po zapnutí, režim variací řízený semínkem (bezstavové losování podle semínka a klíče jevu, výsledek nezávisí na plánování) a profily `dev` / `standalone`; série běhů přes `apps/cli`. Elektrické vlastnosti a errata křemíku zůstávají mimo rozsah.
28. **Automatizace a průzkum kombinací (6.9)** jsou hlavní přínos emulátoru: `apps/cli` od M8 s paralelními sériemi (`worker_threads`), generátorem konfigurace desky a výstupem pro CI; cílová velikost desky jsou desítky čipů (benchmark 20 čipů).
29. **Postup u časování: nejdřív měřit, pak modelovat** (5.11). Model CPU je malý, bez obecného vyhodnocovače podmínek; rozšiřuje se jen podle měření.
30. **Verze 3.0 (2026-12-06):** dokud se čeká na HW, dělají se F8 (nápověda), F9 (časová osa, popis čipu) a F10 (rodina CH32V00x) před F7. Podklad: `docs/NAVRH-M17.md`.
31. **Více typů čipů:** emulátor míří na rodinu WCH s jádrem QingKe; čip je popsaný daty (5.13), deska smí kombinovat různé díly. Jiné architektury (AVR, ARM, ESP32) se neplánují.
32. **Pouzdro je součást konfigurace** (`part`); nevyvedené piny a sdružené vývody se chovají jako na čipu; ERC (6.10) hlásí chyby zapojení.
33. **Kontrolní body jsou samostatné se sdílenými stránkami**, nikdy řetěz rozdílů; cílem je rychlý pohyb na časové ose a delší záznam (7.1).
34. **Kalibraci mohou dělat uživatelé** (5.11.6); import mění jen data, rozšíření struktury modelu dál schvaluje zadavatel.
35. **Nápověda:** průvodce v aplikaci a web s živým emulátorem, lekce jsou testy; texty pro uživatele anglicky a připravené na překlad (1.2).
