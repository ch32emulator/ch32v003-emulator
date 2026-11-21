# Fáze F2: Ladění jednoho čipu (M3 – M5)

> Zdroj pravdy je `ZADANI.md`. Odkazy `§x.y` míří do `ZADANI.md`. Před začátkem fáze si přečti celé `ZADANI.md`.

**Cíl fáze:** jeden čip CH32V003 použitelný pro každodenní vývoj. `printf` v konzoli, ovládání a inspekce v UI, GPIO a piny přes model sítí a součástek, ladění zdrojového kódu ve VS Code a v PlatformIO přes GDB stub. Vše nad API `Board` a připravené na víc čipů.

---

## M3: printf + základní UI

**Studuj:** §8.1 (Debug schránka), §7.1 (deník vstupů), §10.1, §10.2, §11 (deduplikace varování), §12; `ch32fun.c:1704–1826`, `minichlink/minichlink.c:571–593` a `3167–3209`.

**Úkoly:**
- Debug schránka: emulovaný hostitel podle §8.1 – **potvrzuje každý stav s bitem 7** (`0x80` po `SetupDebugPrintf`, `0x84` z `poll_input`, `0xCx` po timeoutu i zprávy s 1–7 znaky), výstup i vstup, vyzvednutí plánované zpožděním, `DMSTATUS_SENTINEL` konfigurovatelný (`debuggerAttached`).
- Deník vstupů (§7.1): text z konzole UI se zapisuje s časem desky.
- Debug API čipu a desky (§10.1, §10.2): halt / resume / step / reset (vč. `resetChip({ halt })`), breakpointy jako příznak v cache, koncept **držení (hold)** už teď (zatím jen z UI).
- Potvrzený čas (§6.5): UI zobrazuje výstupy jen do potvrzeného času (u jednoho čipu triviálně čas čipu, ale přes stejné API).
- UI (§12): hlavní okno s jednoduchým pohledem na desku (jeden čip), panel čipu: konzole se vstupním řádkem, Run/Pause/Step/Reset, stav a čas, registry se zvýrazněním změn, disassembly se symboly (vč. XW) a breakpointem kliknutím, hexdump paměti, log varování s počty. Stav v Pinia storech, MessagePort zapouzdřený (§3).
- Protokol `EmuCommand`/`EmuEvent` s `chipId` u zpráv čipu (§4).
- Integrační test `examples/self_modify_code` (výpis nenulových CSR odpovídá modelu §5.8; očekávaný výstup uložený v testu).
- Profil `dev` (§6.8) jako výchozí nastavení čipu; nastavení `debuggerAttached`, režim a `ramInit` přepisovatelná v konfiguraci.
- Záznamy A-018, A-019, A-020, A-027 v `ASSUMPTIONS.md`.
- **`firmware/calibration` (etapa 1 a `hwcheck`, §5.11.3) běží v emulátoru.** Pokud zadavatel dodal protokol etapy 1, validační test porovná emulátor s ním; jinak s předpovědí tabulky. Odchylky řeš podle §5.11.4 (jen data → import; nový mechanismus → otázka s analýzou).

**Hotovo, když:**
- `examples/debugprintfdemo` vypisuje v UI očekávaný text (střídavě `+N` a `-N[c]`),
- headless test ověří výstup `printf` a vstup z konzole (text odeslaný přes deník se objeví ve firmwaru přes `handle_debug_input`, tj. ve výpisu `[c]`),
- test: bez potvrzení `0x80` by firmware visel – test ověří, že `debugprintfdemo` projde `while( !DebugPrintfBufferFree() )` do 1000 taktů po návratu ze `SystemInit`,
- test: s `debuggerAttached = false` firmware po timeoutu (`0xC0`) běží dál bez výstupu a nevisí,
- `examples/self_modify_code` projde s očekávaným výpisem a log varování obsahuje deduplikovaná varování (ne tisíce řádků),
- Step/breakpoint z UI funguje a zvýrazní změněné registry,
- `firmware/calibration` (etapa 1) běží v emulátoru, vypíše výsledky ve formátu §5.11.3 a ty odpovídají naměřenému protokolu (pokud existuje) nebo předpovědi tabulky,
- `scripts/calibration-import.mjs` zpracuje syntetický protokol (vygenerovaný emulátorem) a z něj odvozená tabulka je shodná s tabulkou, ze které protokol vznikl (zpětný test importu).

Tag `m3`.

---

## M4: GPIO, sítě, součástky, blink

**Studuj:** §6.1 (součástky), §6.3, §8.1 (GPIO), TRM kapitola GPIO (CFGLR, INDR, OUTDR, BSHR, BCR, LCKR, pull-up/down); `GPIO_TypeDef` v `ch32v003hw.h:343–352`.

**Úkoly:**
- GPIO A/C/D podle TRM (§8.1).
- **Model sítí** (§6.3): budiče (push-pull, open-drain, pull-up/down, součástka), vyhodnocení hodnoty, zkrat, plovoucí vstup, **historie po budičích s klíči** a pravidlo platnosti podle klíče. Piny jediného čipu jsou sítě a vstupní cesta čte síť i u výstupního pinu. Model se navrhuje pro víc čipů, i když zatím je jen jeden.
- Čtení `INDR` přes sítě. Pravidlo 1 z §6.4 zatím u jednoho čipu nenastane, ale cesta přes přerušitelné čtení musí být zapojená a otestovaná umělým budičem „pozadu“ (včetně rovnosti času s nižším indexem).
- **Rozhraní součástky** (§6.1) a součástky: tlačítko (vstup z UI přes deník), pull-up/pull-down, LED (jen vizualizace), **generátor průběhu** (deterministický seznam hran nebo periodický signál, z `board.json`). Rozhraní navrhni tak, aby M12 (analogový zdroj) a M13 (zařízení I2C/SPI) nevyžadovaly přepis.
- `board.json` pro jeden čip se součástkami (formát verzovaný, `docs/`).
- Čištění historie (§6.3 poslední bod) s konfigurovatelným limitem.
- UI: panel pinů (vstup/výstup/AF, hodnota, přepínač u vstupu), vizualizace blikání.
- Vlastní firmware `firmware/button_input` (§13); integrační test `examples/function_in_ram`.
- Kalibrovaný model: synchronizační zpoždění GPIO → `INDR` (§5.11.1 bod 6) jako parametr tabulky.
- Záznamy A-010, A-015, A-016 v `ASSUMPTIONS.md`.

**Hotovo, když:**
- `examples/blink` mění pin s periodou odpovídající `Delay_Ms` (test nad historií sítě, tolerance dle modelu časování, čas desky v ns),
- `examples/function_in_ram` mění piny PD0/PD4/PC0 s očekávanou periodou,
- UI ukazuje blikání,
- test: přepnutí tlačítka z UI (přes deník) firmware `button_input` přečte na nejbližší hranici dávky a vypíše změnu,
- test: generátor průběhu na vstupním pinu se v `INDR` objeví ve správných okamžicích,
- test: zkrat dvou push-pull budičů vyvolá varování (tolerantní) / halt (přísný),
- test: umělý budič „pozadu“ vyvolá `needSync` a instrukce čtení se po synchronizaci vykoná znovu se správnou hodnotou; budič se stejným časem a nižším indexem, který ještě nevykonal svou instrukci, také vyvolá `needSync`.

Tag `m4`.

---

## M5: GDB stub (VS Code, PlatformIO)

**Studuj:** §10.1 – §10.5; GDB Remote Serial Protocol (pakety, stop reply, `qSupported`, `qXfer:features:read`, `qRcmd`, extended-remote); Cortex-Debug wiki (External gdb server, Under the hood); PlatformIO (`debug_tool = custom`) a platforma `platform-ch32v` (`boards/genericCH32V003F4P6.json`, `platform.py`).

**Úkoly:**
- GDB stub nad debug API desky (§10.3): všechny povinné pakety včetně `qRcmd` (`monitor reset halt` / `reset` / `halt` / `resume` / `help`), extended-remote (`!`), `QStartNoAckMode`, Ctrl-C, `load` (zápis do flash z debuggeru, §10.1, do deníku).
- **Server na čip** (port 3333 + index, konfigurovatelné), `127.0.0.1`, srozumitelná chyba při obsazeném portu (§3.1 bod 6).
- Držení (hold) z relace GDB (§10.2): stav relace „zastaveno“ drží čip. Deska běží, jen když nikdo nedrží.
- Target description RV32E: ověř s `gdb-multiarch` (Ubuntu) i `riscv-none-elf-gdb` (xPack) včetně číslování registrů. Případně varianta s 32 registry + A-009.
- Synchronizace stavu GDB ↔ UI (zastavení přes GDB vidí UI a naopak).
- Vlastní firmware `firmware/debug_target` (`-Og -g`, bez LTO; §10.5, §13).
- `docs/`: návod VS Code + Cortex-Debug (nebo Native Debug), ukázková `launch.json` (výchozí spouštěcí příkazy nebo `overrideLaunchCommands`); návod PlatformIO s ukázkovým `platformio.ini` (`debug_tool = custom`, `debug_port = localhost:3333`, vlastní `debug_init_cmds` bez `set disassembler-options xw`; přesné klíče ověř). Firmware z PlatformIO obsahuje XW (§5.6).
- Záznam A-025 (zápis do flash z debuggeru) v `ASSUMPTIONS.md`.
- Testy `packages/gdb`: parser paketů, checksumy, ack/no-ack, `qRcmd`, extended-remote, `load`, scénáře breakpoint/step/continue/Ctrl-C proti `core` bez sítě i přes TCP.

**Hotovo, když:**
- automatizovaný test spustí `gdb-multiarch` v batch režimu proti stubu nad `debug_target` a ověří: `monitor reset halt`, `load`, breakpoint na řádek C, `next`/`step`, čtení globální i lokální proměnné a struktury, `continue` a Ctrl-C (jen Ubuntu CI; na Windows test označ a zdůvodni),
- automatizovaný test nad `examples/blink`: breakpoint do C kódu a krok po řádcích,
- automatizovaný test: ELF přeložený překladačem WCH s `rv32ecxw` (předpřeložený `firmware/pio_blink.elf`, postup překladu v `docs/`) běží v emulátoru a jde v něm krokovat,
- ve VS Code (Cortex-Debug nebo Native Debug) a z **PlatformIO** podle návodů v `docs/` jde nad `debug_target` totéž: breakpoint, krokování po řádcích, čtení proměnných (ruční ověření podle kontrolního seznamu, §0 bod 6),
- zastavení z GDB se projeví v UI a pauza z UI se projeví v GDB,
- postup je zdokumentovaný v `docs/`.

Tag `m5`.
