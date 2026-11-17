# Zadání: Emulátor mikrokontroléru CH32V003 (TypeScript + Electron + Vue 3 + Pinia)

> Dokument je zadání pro implementaci. Shrnuje architekturu a rozhodnutí odsouhlasená se zadavatelem a fakta ověřená v originálních zdrojích (odkazy na soubory a řádky).
> **Než začneš programovat, přečti celé zadání.** U všeho, co tu není jednoznačně dané, **se zeptej a nehádej**.

---

## 0. Pravidla práce pro agenta

1. **Nejdřív studuj, pak programuj.** Před každým milníkem si projdi příslušné zdroje (sekce 2) a ověř fakta, na kterých milník stojí. Pokud zdroj tvrdí něco jiného než toto zadání, **zastav se a nahlas rozpor**.
2. **Žádné hypotézy bez důkazu.** Každé chování hardwaru v kódu musí mít v komentáři odkaz na zdroj (soubor:řádek v ch32fun, kapitolu manuálu). Nezdokumentované chování patří do `ASSUMPTIONS.md` (sekce 9).
3. **Postupuj po milnících (sekce 12)** a každý uzavři splněním akceptačních kritérií a zelenými testy. Nepředbíhej.
4. **Při nejasnostech se ptej.** Neodhaduj, jak věci fungují.
5. **Git: agent smí commitovat.** Pravidla:
   - Commituj průběžně, po každém ucelené kroku, který prochází testy (`pnpm test`, lint, typecheck). Nikdy necommituj rozbitý stav.
   - Commity malé a popisné, zprávy v angličtině ve formátu Conventional Commits (`feat(core): …`, `fix(gdb): …`, `test(cpu): …`, `docs: …`, `chore: …`).
   - Uzavření milníku označ tagem `m0`, `m1`, … na commitu, kterým milník splnil akceptační kritéria.
   - Necommituj build výstupy, `node_modules` ani lokální konfiguraci (`.gitignore` založ v M0). Výjimka: předpřeložené testovací `.elf` ve `firmware/` (sekce 11).
   - **Nepřepisuj historii** (`push --force`, `rebase` publikovaných commitů, `reset --hard` přes cizí změny) a **nedělej `push`** ani nezakládej pull requesty, pokud k tomu zadavatel nedá pokyn.

---

## 1. Cíl projektu

Multiplatformní desktopová aplikace (Electron), která emuluje mikrokontrolér **WCH CH32V003** (jádro QingKe V2A, RV32EC, 48 MHz, 16 KB flash, 2 KB SRAM). Primární použití je **vývoj firmwaru bez fyzické desky a bez senzorů**:

- Načte `.elf` přeložený přes **ch32fun** a spustí ho.
- Zobrazí `printf` výstup (debug schránka ch32fun).
- Umožní ladění na úrovni zdrojového kódu ve **VS Code přes GDB** (emulátor poskytuje GDB Remote Serial Protocol).
- Vizualizuje stav hardwaru: registry, paměť, piny, periferie, časový průběh signálů (logický analyzátor).
- Později nabídne virtuální součástky (LED, tlačítka, modely senzorů na I2C/SPI/UART).

**Mimo rozsah (zatím):** cyklově přesné časování (architektura ho ale musí umožnit), XW rozšíření WCH, analogová simulace, firmware z MounRiver Studia.

---

## 2. Zdroje (autoritativní)

| Zdroj | Kde | Použití |
|---|---|---|
| **ch32fun** (dříve ch32v003fun) | https://github.com/cnlohr/ch32fun, ověřeno na commitu `6fb28a82eaa47915455ba239a20692c90d2bb26d` (2026-11-12) | startup, linker, debug printf, registry periferií (`ch32fun/ch32v003hw.h`), příklady |
| **QingKe V2 Processor Manual V1.1** | https://code.nolog.cz/Kizarm/RISC-V/raw/branch/main/V003/doc/QingKeV2_Processor_Manual.PDF | CSR, výjimky, PFIC, HPE, VTF, SysTick |
| **QingKe V2 Debug Manual** | https://code.nolog.cz/Kizarm/RISC-V/raw/branch/main/V003/doc/RISC-V%20QingKeV2%20Microprocessor%20Debug%20Manual.pdf | debug modul (pro DMDATA schránku) |
| **CH32V003 Reference Manual (TRM)** | http://www.wch-ic.com/downloads/CH32V003RM_PDF.html | periferie: RCC, GPIO, FLASH, TIM, USART, ADC, DMA, I2C, SPI, EXTI |
| **RISC-V Unprivileged ISA spec** (RV32E, C extension) | https://github.com/riscv/riscv-isa-manual | sémantika instrukcí |

Při rozporu mezi manuálem WCH a chováním ch32fun má přednost to, **co firmware z ch32fun skutečně potřebuje**. Rozpor ale zapiš do `ASSUMPTIONS.md`.

---

## 3. Technologie a konvence

- **Jazyk:** TypeScript, `strict: true`. Identifikátory a komentáře v kódu anglicky.
- **Monorepo:** pnpm workspaces.
- **Build:** `electron-vite` pro desktop, `tsc`/`vite` pro knihovní balíčky.
- **UI:** **Vue 3 + Pinia** (povinné). Komponenty v Composition API se `<script setup lang="ts">`. Veškerý sdílený stav UI (stav emulátoru, registry, piny, konzole, log varování, nastavení) žije v **Pinia storech** (setup syntax `defineStore('id', () => { … })`), ne v globálních proměnných ani v `provide/inject`. Komunikaci s utility procesem (MessagePort) zapouzdři do jednoho modulu/storu, komponenty nevolají MessagePort přímo. Velká data ve storech drž přes `shallowRef` / `markRaw` (sekce 4).
- **Testy:** Vitest.
- **Verze závislostí:** aktuální stabilní v době založení projektu, zamčené v `pnpm-lock.yaml`. Nevymýšlej verze z paměti; ověř je přes registr.
- **Platformy:** primární vývojové prostředí je **Ubuntu**. Cílové platformy jsou **Linux (Ubuntu) a Windows**; macOS se neblokuje, ale netestuje se. Podrobnosti v sekci 3.1.

### 3.1 Multiplatformní vývoj (Ubuntu primárně)

**Vývojové prostředí na Ubuntu:**
- Node.js (aktuální LTS) + pnpm.
- RISC-V překladač pro přeložení testovacích firmwarů: xPack `riscv-none-elf-gcc` (doporučeno, stejný i na Windows), případně `gcc-riscv64-unknown-elf` z apt. ch32fun podporuje Linux nativně.
- GDB pro ověření M5: `gdb-multiarch` z apt nebo `riscv-none-elf-gdb` z xPacku. VS Code + Cortex-Debug (nebo Native Debug).
- Pro spuštění Electronu v headless CI na Linuxu použij `xvfb-run`. Testy `core` a `gdb` Electron nepotřebují.

**Pravidla, která musí kód dodržet:**
1. **Cesty k souborům:** v `apps/desktop` a `packages/gdb` vždy `node:path` (`path.join`, `path.resolve`), nikdy ručně skládané řetězce s `/` nebo `\`. `packages/core` se souborovým systémem nepracuje vůbec: ELF a ostatní vstupy dostává jako `ArrayBuffer` / `Uint8Array`.
2. **Konce řádků:** v kořeni repa `.gitattributes` s `* text=auto eol=lf`; binární soubory (`*.elf`, `*.bin`, `*.hex`, obrázky) označ jako `binary`. Editor podle `.editorconfig` (LF, UTF-8).
3. **Žádné nativní Node moduly** (`.node`, node-gyp) bez předchozího souhlasu zadavatele. Celý projekt musí jít nainstalovat a sestavit bez kompilátoru C/C++.
4. **Skripty v `package.json`** musí fungovat na Linuxu i ve Windows: žádné bashové konstrukce (`rm -rf`, `&&` s proměnnými prostředí, `export`). Použij multiplatformní nástroje (`rimraf`, `cross-env`) nebo Node skripty (`scripts/*.mjs`). Pomocné bash skripty jsou povolené jen pro překlad firmwaru (`firmware/build.sh`) a musí mít ekvivalent pro Windows, nebo být jasně označené jako „jen Linux/WSL“.
5. **Velikost písmen v názvech souborů:** Linux je case-sensitive, Windows ne. Importy musí přesně odpovídat názvu souboru (ESLint/TS `forceConsistentCasingInFileNames: true`).
6. **Síť (GDB stub):** naslouchat na `127.0.0.1`, ne na `0.0.0.0` (bez firewallových dotazů na Windows, bezpečnější). Obsazený port hlásit srozumitelnou chybou v UI.
7. **Ukončení procesů:** utility proces a TCP server se musí korektně ukončit při zavření okna na obou systémech (žádné viset zůstávající procesy).

**CI a balení:**
- GitHub Actions s maticí `ubuntu-latest` + `windows-latest`: lint, typecheck, testy (`core`, `gdb`, integrační testy firmwaru).
- Balíčky přes `electron-builder`: na Linuxu AppImage (+ volitelně `.deb`), na Windows NSIS instalátor. **Každá platforma se balí na vlastním runneru**, ne křížově přes Wine.
- Lokálně na Ubuntu stačí `pnpm dev` / `pnpm test`; balíček pro Windows vzniká v CI.

### Struktura repozitáře

```
/
├─ packages/
│  ├─ core/        # čistý TS emulátor – ŽÁDNÉ závislosti na Node.js ani Electronu
│  └─ gdb/         # GDB Remote Serial Protocol nad debug API (Node `net`)
├─ apps/
│  └─ desktop/     # Electron (main, preload, utility process) + Vue 3 renderer
├─ firmware/       # testovací firmwary (zdroje + předpřeložené .elf)
├─ docs/
│  └─ ASSUMPTIONS.md
└─ pnpm-workspace.yaml
```

**Tvrdé pravidlo:** `packages/core` nesmí importovat nic z `node:*`, `electron` ani DOM API. Pohlídej to přes ESLint (`no-restricted-imports`) a `tsconfig` bez typů Node.

---

## 4. Architektura procesů (Electron)

```
Renderer (Vue UI) ←— MessagePort —→ Utility process (Node) ←— TCP —— GDB / VS Code
        ↑                              ├─ core (emulátor)
        └──── Main process ────────────┘  └─ gdb stub
             (okno, dialogy, soubory; spouští utility process, předá MessagePort)
```

- **Emulátor běží v `utilityProcess`**, nikdy v rendereru ani v main procesu. UI tak zůstane plynulé a GDB stub může otevřít TCP port.
- **Renderer ↔ emulátor** komunikují přímo přes `MessagePort`. Main proces port jen zprostředkuje.
- **Data do UI** jdou po dávkách (snapshot stavu 30–60× za sekundu), ne po každé instrukci. Velká data (RAM, záznam pinů) posílej jako `ArrayBuffer` (transfer). `SharedArrayBuffer` až když bude potřeba.
- **Ve Vue nesmí být velká pole reaktivní:** použij `shallowRef` / `markRaw`.
- **Protokol zpráv** je typovaný (sdílený TS typ `EmuCommand` / `EmuEvent`, discriminated union) a definovaný v `core` (jen typy, bez runtime závislostí).

---

## 5. Emulační jádro (`packages/core`)

### 5.1 Moduly

```
core/src/
  cpu/          # dekodér, vykonávání, CSR, trapy, mret, HPE, sleep
  bus/          # paměťová mapa, rychlá cesta pro flash/RAM, dispatch periferií
  scheduler/    # hlavní čítač taktů + fronta událostí
  interrupts/   # PFIC (+ VTF)
  peripherals/  # RCC, FLASH, SysTick, GPIO, (později TIM, USART, ADC, DMA, I2C, SPI, EXTI, AFIO)
  debugmod/     # model debug modulu: DMDATA0/1, SENTINEL (printf schránka)
  pins/         # model pinů, záznam změn s časovou značkou (číslo taktu)
  debug/        # debug API: breakpointy, krok, halt, čtení/zápis reg/mem
  loader/       # ELF (a později HEX/BIN), symboly
  machine.ts    # sestavení celého čipu + hlavní smyčka
  assumptions.ts# registr předpokladů + tolerantní/přísný režim
```

### 5.2 Zásady

1. **Jediný zdroj času je čítač taktů** (`cycles: number`). Nikdy se nepoužívají hodiny počítače, kromě volitelného brzdění na reálný čas v hlavní smyčce.
2. **Determinismus:** stejný firmware + stejné vstupy = stejný průběh. Žádné `Math.random()` ani `Date.now()` v `core`.
3. **Plánovač událostí** místo „tikání“ periferií: periferie si naplánuje událost na konkrétní takt (např. přetečení SysTicku). Plánovač je min-halda podle čísla taktu.
4. **Sběrnice je jediný přístup k paměti.** CPU nikdy nesahá přímo do polí, kromě rychlé cesty ve sběrnici (5.4).
5. **Jedno debug API** používá UI i GDB stub.

### 5.3 Paměťová mapa (CH32V003)

| Oblast | Adresy | Poznámka / zdroj |
|---|---|---|
| Alias flash (boot) | `0x0000_0000`–`0x0000_3FFF` | ch32fun linkuje kód sem: `ch32fun/ch32fun.ld:6`. Zrcadlí uživatelskou flash. |
| Uživatelská flash | `0x0800_0000`–`0x0800_3FFF` | `FLASH_BASE` „alias region“: `ch32v003hw.h:522` |
| Systémová flash, ESIG, option bytes | `0x1FFF_F000`…, `ESIG_BASE 0x1FFFF7E0`, `OB_BASE 0x1FFFF800` | `ch32v003hw.h:562–563`. Zatím jen čtení konstant (ESIG: velikost flash, UID). Hodnoty ověř v TRM. |
| SRAM | `0x2000_0000`–`0x2000_07FF` | `ch32fun.ld:7` |
| APB1 | od `0x4000_0000` (TIM2 `+0x0000`) | `ch32v003hw.h:529, 533` |
| APB2 | od `0x4001_0000` (AFIO `+0x0000`, EXTI `+0x0400`, GPIOA `+0x0800`, GPIOC `+0x1000`, GPIOD `+0x1400`, TIM1 `+0x2C00`, USART1 `+0x3800`) | `ch32v003hw.h:530, 539–547` |
| AHB | od `0x4002_0000` (RCC `+0x1000`, FLASH reg. `+0x2000`) | `ch32v003hw.h:531, 557, 559` |
| Debug schránka | `DMDATA0 0xE00000F4`, `DMDATA1 0xE00000F8`, `DMSTATUS_SENTINEL 0xE00000FC` | `ch32v003hw.h:4332–4334` |
| PFIC | `0xE000_E000`… (`PFIC_SCTLR` `0xE000_ED10`) | manuál QingKe V2, kap. PFIC |
| SysTick | `0xE000_F000` (CTLR `+0`, SR `+4`, CNT `+8`, CMP `+0x10`) | `ch32v003hw.h:572`, struktura `ch32v003hw.h:94–102` |

- **Reset:** PC = `0x0000_0000`. První slovo je `j handle_reset` (`ch32v003hw.h:51`).
- **Nenamapovaná adresa:** v tolerantním režimu čtení vrátí 0, zápis se ignoruje a do logu jde varování. V přísném režimu nastane access fault (výjimka 5/7). Manuál uvádí access fault jako nepřesnou asynchronní výjimku; emulátor ji dělá přesnou → `ASSUMPTIONS.md`.

### 5.4 Sběrnice (`bus`)

- Rozhraní periferie: `{ name, base, size, read8/16/32(offset), write8/16/32(offset, value), reset() }`. **8/16bitové přístupy musí fungovat** i u periferií: `PFIC->VTFIDR` je pole bajtů (`ch32v003hw.h:3682`). Výchozí implementace 8/16bitového přístupu může skládat z 32bitového čtení a zápisu (read-modify-write) tam, kde to registr snese. U registrů s vedlejšími efekty (zápis 1 maže) to musí periferie řešit sama.
- **Rychlá cesta:** flash a SRAM se čtou přímo z `Uint8Array` (případně přes `DataView` / ruční skládání; rozhodni benchmarkem). Dispatch periferií jen pro adresy mimo flash a RAM.
- **Zápis do SRAM** volá zneplatnění cache dekódovaných instrukcí (5.6).
- **Watch háček** (pro budoucí watchpointy) musí jít zapnout bez zpomalení, když je vypnutý.

### 5.5 CPU: stav

| Část | Reprezentace |
|---|---|
| x0–x15 | `Int32Array(16)`; zápis do x0 se zahodí už v dekodéru (rd = 0 → operace bez zápisu) |
| PC | `number`, vždy normalizovaný `>>> 0` |
| CSR | samostatná pole (`mie`, `mpie`, `mepc`, `mcause`, `mtval`, `mscratch`, `mtvec`, `intsyscr`, `mpop`, `mppop`, `dbgmcuCr`, …); `mstatus` se při čtení skládá z bitů |
| čítač taktů | `number` |
| stav | `RUNNING` / `SLEEP` / `HALTED` + důvod zastavení |

### 5.6 CPU: načítání, dekódování, cache

- Načítá se po 16bitových částech. Dolní 2 bity `11` = 32bitová instrukce. 32bitová instrukce může ležet na adrese dělitelné 2.
- **Komprimované instrukce se při dekódování rozbalí** na 32bitový ekvivalent (RVC spec), takže vykonávací část zná jen základní operace.
- **Nelegální instrukce → výjimka 2**, mimo jiné: registr ≥ 16 (RV32E), M rozšíření (jádro ho nemá: `ch32fun.mk:76–77` překládá `-march=rv32ec`), rezervovaná RVC kódování (např. `c.addi4spn` s nulovým imm, `c.lui`/`c.addi16sp` s nulou, instrukce ze samých nul), F/D/A rozšíření.
- **Cache dekódovaných instrukcí:** pole indexované `(adresa − base) >> 1` zvlášť pro flash (8192 položek, alias 0x0 i 0x0800_0000 sdílí jednu cache) a SRAM (1024 položek). Záznam obsahuje druh operace, rd, rs1, rs2, imm, délku (2/4), základní takty a příznak breakpointu.
- **Zneplatnění:** zápis do SRAM na adresu A smaže položky A a A−2 (a A+1 při 8bit, celé slovo při 32bit podle šířky zápisu). Programování flash přes FLASH periferii (později) smaže dotčenou stránku. `fence.i` smaže vše. Testuj na příkladech `examples/function_in_ram` a `examples/self_modify_code` z ch32fun.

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
| `misa` | 0x301 | jen čtení: `0x40800014` (manuál) |
| `mtvec` | 0x305 | MODE0 = bit 0, MODE1 = bit 1, báze bity 31:2 |
| `mscratch` | 0x340 | |
| `mepc` | 0x341 | bit 0 vždy 0 |
| `mcause` | 0x342 | |
| `mtval` | 0x343 | **manuál nepopisuje** → standardní sémantika RISC-V (adresa u misaligned/access fault, instrukční bity u illegal) → `ASSUMPTIONS.md`. Používá ho crash handler ch32fun: `ch32fun.c:843` |
| `dcsr`, `dpc`, `dscratch0/1` | 0x7B0–0x7B3 | pro debug model; zatím jen úložiště |
| `DBGMCU_CR` | 0x7C0 | ch32fun ho čte i zapisuje (`ch32fun.h:819–827`); zatím jen úložiště |
| `intsyscr` | 0x804 | bit 0 HWSTKEN (HPE), bit 1 INESTEN (vnořování), bit 2 EABIEN; ch32fun zapisuje `0x0b` (`ch32fun.c:1149–1150`), bit 3 manuál nepopisuje → `ASSUMPTIONS.md` |
| `marchid` | 0xF12 | jen čtení: `0xDC68D841` (manuál) |
| `mimpid`, `mvendorid`, `mhartid` | | jen čtení; hodnoty nezdokumentované → 0 + `ASSUMPTIONS.md` |

- **Neznámé CSR:** v tolerantním režimu čtení vrátí 0 a zápis se ignoruje (s varováním). V přísném režimu nastane výjimka 2.
- Zápis do read-only CSR: tolerantně se ignoruje (s varováním), přísně výjimka 2.

### 5.9 CPU: výjimky, přerušení, `mret`

Jedna funkce `trap(cause, isInterrupt, tval)`:

1. `mepc` = u výjimky PC instrukce, u přerušení PC další nevykonané instrukce.
2. `mcause` = kód, u přerušení navíc bit 31 = 1.
3. `mtval` = podle 5.8.
4. MPIE ← MIE. Bez vnořování (INESTEN = 0) MIE ← 0. S vnořováním podle manuálu (MIE se neshazuje před poslední úrovní vnoření, max. 2 úrovně).
5. MPPOP ← MPOP, MPOP ← „stack-out“ příznak aktuálního přerušení (HPE).
6. **Cílová adresa:**
   - MODE0 = 0 → báze.
   - MODE0 = 1 → položka vektorové tabulky `báze + 4 × n`; při MODE1 = 1 je položka **absolutní adresa** (CPU přečte slovo a skočí), při MODE1 = 0 je položka instrukce (skočí se na ni).
   - **Synchronní výjimky (illegal, ecall, ebreak, misaligned, access fault) používají položku `n = 3` (EXC/HardFault).** Zdroj: tabulka v `ch32v003hw.h:53–54` má HardFault na indexu 3, manuál čísluje 3 = EXC.
   - VTF: pokud číslo přerušení odpovídá `PFIC_VTFIDR` a kanál je povolený (`VTFADDRRx` bit 0), skočí se rovnou na `VTFADDRRx & ~1`.
7. ch32fun nastavuje `mtvec = InterruptVector | 3` (`ch32fun.c:1157–1158`), tedy tabulku absolutních adres.

**`mret`:** PC ← mepc, MIE ← MPIE, MPOP ← MPPOP, při HPE obnova registrů, oznámení PFIC „konec obsluhy“ (IACTR, úroveň vnoření). **`mret` je potřeba už ve startu:** `handle_reset` skáče do `main` přes `csrw mepc` + `mret` (`ch32fun.c:1202–1203`), po `mstatus = 0x1880` (`ch32fun.c:1152–1153`), takže `main` startuje s MIE = 1.

**Kontrola přerušení:** PFIC při změně stavu přepočítá příznak „je co obsloužit“ (pending ∧ enabled ∧ priorita vs. práh a aktuální úroveň). CPU mezi instrukcemi testuje jen tento boolean, ne celý PFIC.

**`ecall`** → výjimka 11. **`ebreak`** → pokud je připojený debugger (GDB nebo UI) a ladění je aktivní, halt (důvod „ebreak“); jinak výjimka 3. Kódy výjimek: 0 instr. misaligned, 1 instr. access, 2 illegal, 3 breakpoint, 4 load misaligned, 5 load access, 6 store misaligned, 7 store access, 11 ecall-M (manuál).

**Nezarovnaný load/store:** výjimka 4/6. Chování reálného HW je nezdokumentované → `ASSUMPTIONS.md`.

**HPE (milník M6, ne dřív):** při INTSYSCR.HWSTKEN a vstupu do přerušení uložit x1, x5, x6, x7, x10, x11, x12, x13, x14, x15 na aktuální zásobník (adresy N−4 … N−40), SP −= 48. `mret` je obnoví. Podrobnosti v manuálu, kap. HPE. ch32fun má HPE ve výchozím stavu vypnuté (`ch32fun.h:143–144`).

### 5.10 CPU: spánek (WFI/WFE)

- `wfi` → stav `SLEEP`. Hlavní smyčka čítač taktů **přeskočí na nejbližší naplánovanou událost**.
- Probuzení: čekající povolené přerušení (u WFI i při MIE = 0; pak se pokračuje za `wfi` bez skoku do obsluhy).
- WFE: řídí se `PFIC_SCTLR` bity WFITOWFE(3), SEVONPEND(4), SETEVENT(5). ch32fun `__WFE` viz `ch32fun.h:574–582` (nastaví bity a provede 2× `wfi`).

### 5.11 Model časování

- Tabulka `timing.ts`: základní takty pro každou operaci. **Zatím 1 takt na instrukci**, penalizace provedeného skoku a latence flash podle `FLASH->ACTLR` jako konfigurovatelné konstanty (výchozí 0, ať je model jednoduchý).
- Manuál uvádí jen dvoustupňovou pipeline a statickou predikci skoků, žádné počty taktů → `ASSUMPTIONS.md`.
- Vše, co měří čas (SysTick, timery, UART baud), počítá z čítače taktů a **frekvence HCLK z modelu RCC**.

### 5.12 Hlavní smyčka

- Běží v dávkách (výchozí 48 000 taktů = 1 ms emulovaného času), pak vrátí řízení event loopu (`setImmediate` v utility procesu), aby se zpracovaly zprávy z UI a GDB.
- Režimy: **reálný čas** (brzdí podle `performance.now()`) a **maximální rychlost**. Volitelně násobek rychlosti.
- Mezi instrukcemi: kontrola breakpointu (příznak v cache), kontrola přerušení (jeden boolean), kontrola plánovače (`cycles >= nextEventCycle`).

---

## 6. Periferie

### 6.1 Minimální sada pro první spuštění ch32fun firmwaru (M2)

**RCC** (`0x40021000`, struktura `RCC_TypeDef` v `ch32v003hw.h` do ř. 419):
- `SystemInit` čeká na `RCC_PLLRDY` (bit 25) v `RCC->CTLR` (`ch32fun.c:2239`) a na `SWS == 0x08` v `RCC->CFGR0` (`ch32fun.c:2245`).
- Model: při zápisu `PLLON` (bit 24) nastav `PLLRDY` (okamžitě, nebo po malém zpoždění přes plánovač). Při zápisu `SW` zkopíruj hodnotu do `SWS` (bity 3:2). Totéž pro HSION → HSIRDY a HSEON → HSERDY.
- Z RCC se počítá **HCLK** (HSI 24 MHz, PLL ×2 = 48 MHz, prescaler HPRE). Ověř v TRM a `ch32v003hw.h`. Změna HCLK přepočítá časování periferií.
- Hodinové brány periferií (`APB2PCENR`, `APB1PCENR`, `AHBPCENR`) ulož a v tolerantním režimu varuj, když firmware používá periferii bez zapnutých hodin.

**FLASH registry** (`0x40022000`): `ACTLR` (latence; zapisuje `ch32fun.c:2001`) zatím jen uložit. Programování flash až v pozdějším milníku.

**SysTick** (`0xE000F000`):
- CTLR: STE(0) běh, STIE(1) přerušení, STCLK(2) zdroj (1 = HCLK, 0 = HCLK/8), STRE(3) auto-reload, SWIE(31) softwarové přerušení.
- SR: CNTIF(0) nastaví se při dosažení CMP, maže se zápisem 0.
- CNT 32bit, počítá nahoru. CMP 32bit.
- `handle_reset` zapisuje `CTLR = 1` (HCLK/8 = 6 MHz; `ch32fun.c:1197`), `Delay_Ms`/`Delay_Us` na tom stojí (`ch32fun.h:887–895`, `DelaySysTick` `ch32fun.c:1886–1890`).
- **CNT se nepočítá po taktech**, ale odvozuje se při čtení z čítače taktů: `cnt = base + (cycles − cyclesAtBase) / dělič`. Událost „CNT == CMP“ se plánuje přes plánovač. Při zápisu CNT, CMP nebo CTLR se přeplánuje.
- Přerušení SysTick = číslo 12 v PFIC.

**PFIC** (`0xE000E000`): registry ISR, IPR, ITHRESDR, CFGR (klíče, SYSRESET), GISR, VTFIDR (bajtové), VTFADDRR0/1, IENR, IRER, IPSR, IPRR, IACTR, IPRIOR (bajtové), SCTLR, adresy dle manuálu. Pevná čísla: 2 NMI, 3 EXC, 12 SysTick, 14 SW, 16+ periferie (pořadí dle vektorové tabulky `ch32v003hw.h:67–89`). `PFIC_CFGR` SYSRESET (s klíčem) → reset celého čipu.

**Debug schránka** (`debugmod`, `0xE00000F4–FC`); protokol viz `ch32fun.c:1729–1785` a hostitel `minichlink/minichlink.c:3167–3209`:
- Emulátor hraje roli **hostitele od taktu 0** (simuluje připojený programátor).
- Když firmware zapíše DMDATA0 s bitem 7 a počtem `n = (DMDATA0 & 0x0F) − 4` (1–7): znaky 0–2 jsou v bajtech 1–3 DMDATA0, znaky 3–6 v DMDATA1. Emulátor je vyzvedne a **zapíše DMDATA0 = 0** (potvrzení, viz `minichlink.c:3201`).
- Vyzvednutí se plánuje s malým zpožděním (konfigurovatelné, výchozí ~ desítky taktů). Firmware na potvrzení aktivně čeká (`ch32fun.c:1761–1767`); **při timeoutu firmware zapíše 0xC0 a `printf` trvale vypne** (`ch32fun.c:1765`, kontrola na začátku `_write` `ch32fun.c:1744`). Emulátor proto musí odpovídat dřív, než timeout (`FUNCONF_DEBUGPRINTF_TIMEOUT = 0x100000` iterací) vyprší.
- `DMSTATUS_SENTINEL` čte 0 = debugger připojen (`ch32fun.h:1104`). Výchozí stav: připojen (konfigurovatelné).
- **Vstup z UI do firmwaru** (`handle_debug_input`, `ch32fun.c:1708–1717`): když UI pošle text, emulátor ho při dalším potvrzení zapíše do DMDATA0 (bajty 1–3, nižší bity = počet + 4, bit 7 = 0). Implementuj v M3, nebo zdůvodni odklad.

**GPIO** (M4): porty A, C, D (`0x40010800`, `0x40011000`, `0x40011400`), registry CFGLR, INDR, OUTDR, BSHR, BCR, LCKR (ověř v TRM a `GPIO_TypeDef`, `ch32v003hw.h` do ř. 352). Každá změna výstupu jde do `pins` se záznamem `{pin, value, cycle}`.

### 6.2 Pozdější periferie (podle milníků)

EXTI + AFIO, USART1, TIM1, TIM2, ADC, DMA, I2C, SPI, IWDG/WWDG, PWR (standby). Každá periferie musí mít:
- implementaci podle TRM s odkazy na kapitoly,
- testy registrového chování,
- aspoň jeden příklad z `ch32fun/examples`, který na ní projde.

---

## 7. ELF loader (`core/loader`)

- Parsování ELF32 little-endian, `e_machine = EM_RISCV (243)`. Kontrola, že `e_flags` odpovídá RVE / ilp32e; jinak varování.
- Do paměti se nahrávají **segmenty PT_LOAD podle fyzické adresy (`p_paddr`)**: `.data` má LMA ve flash a VMA v RAM (`ch32fun.ld`, sekce `.data … >RAM AT>FLASH`). Do RAM se nic nenahrává, protože `.data` kopíruje startup (`ch32fun.c:1174–1182`). Segment s `p_paddr` v aliasu 0x0 zapiš do flash.
- Ze `.symtab` načti symboly (funkce, objekty) pro UI: disassembly s názvy, „kde jsem“.
- DWARF (`.debug_line`) zatím **neparsuj**; zdrojový kód zobrazuje GDB/VS Code. Volitelně v pozdějším milníku.
- Později také Intel HEX a raw BIN.

---

## 8. Debug API a GDB stub

### 8.1 Debug API (`core/debug`)

Jediné rozhraní pro UI i GDB:
- `halt(reason)`, `resume()`, `step()` (jedna instrukce, včetně případného vstupu do přerušení), `reset()`
- `readRegisters()` / `writeRegister(i, v)` (x0–x15, pc, vybrané CSR)
- `readMemory(addr, len)` / `writeMemory(addr, bytes)`, bez vedlejších efektů u periferií, kde to jde (čtení pro debugger nesmí např. mazat příznaky; pokud periferie čtení s vedlejším efektem nedokáže odlišit, vrať uloženou hodnotu)
- `addBreakpoint(addr)` / `removeBreakpoint(addr)` (příznak v cache dekódovaných instrukcí)
- Události: `halted { reason, pc }`, `resumed`
- Watchpointy později (háček na sběrnici)

### 8.2 GDB stub (`packages/gdb`)

- TCP server (výchozí port 3333, konfigurovatelný) v utility procesu.
- **GDB Remote Serial Protocol**, minimálně: `qSupported`, `?`, `g`, `G`, `p`, `P`, `m`, `M`, `X` (volitelně), `c`, `s`, `vCont?`/`vCont;c;s`, `Z0`/`z0` (SW breakpoint), `Z1`/`z1` (HW, stejné chování), `k`, `D`, `qAttached`, `qXfer:features:read` (target description), přerušení `0x03` (Ctrl-C), checksumy a `+`/`-` potvrzování (podpora `QStartNoAckMode`).
- **Target description pro RV32E:** pošli `target.xml` s feature `org.gnu.gdb.riscv.cpu` a registry x0–x15 + pc (32 bit). **Ověř**, že aktuální `gdb-multiarch` (Ubuntu) i `riscv-none-elf-gdb` (xPack, Ubuntu i Windows) 16registrovou variantu přijme. Pokud ne, posílej 32 registrů (x16–x31 = 0, zápis ignorovat) a zapiš to do `ASSUMPTIONS.md`.
- Pozastavení přes GDB musí UI ukázat (a naopak).
- **Ověřovací scénář:** VS Code + rozšíření Cortex-Debug (nebo Native Debug) s `servertype: external`. Dodej ukázkovou `launch.json` konfiguraci do `docs/`. ch32fun překládá s `-g` (`ch32fun.mk:61`), takže zdrojový kód musí být vidět.

---

## 9. Tolerantní / přísný režim a `ASSUMPTIONS.md`

- **Výchozí je tolerantní režim** (odsouhlaseno). Nezdokumentované nebo nejisté situace emulátor vyřeší nejrozumnějším způsobem a pošle varování (`EmuEvent: warning { id, pc, message }`), které UI zobrazí v logu.
- **Přísný režim** stejnou situaci hlásí jako chybu / zastaví (halt s důvodem).
- Každý předpoklad má ID (např. `A-001`) v `core/src/assumptions.ts` a záznam v `docs/ASSUMPTIONS.md`: popis, zvolené chování, zdroj nejistoty, jak to ověřit na HW.
- Počáteční seznam předpokladů:
  1. nezarovnaný load/store → výjimka 4/6,
  2. obsah `mtval`,
  3. neznámé CSR → čtení 0 / výjimka 2,
  4. INTSYSCR bit 3,
  5. počty taktů instrukcí,
  6. access fault přesný místo nepřesného,
  7. hodnoty `mimpid`/`mvendorid`,
  8. čtení nenamapované adresy,
  9. GDB target description pro RV32E (pokud se uplatní varianta s 32 registry).

---

## 10. UI (`apps/desktop`, Vue 3 + Pinia)

Rozsah v milnících M3–M5 (víc později):
- **Ovládání:** Otevřít ELF, Run, Pause, Step, Reset, režim rychlosti, indikace stavu (běží / spí / zastaveno + důvod), počet taktů a emulovaný čas.
- **Konzole:** výstup `printf` z debug schránky, vstupní řádek (posílá text do firmwaru).
- **Registry CPU:** x0–x15 s ABI názvy, pc, hlavní CSR; zvýraznění změn od posledního zastavení.
- **Disassembly** okolo PC se symboly z ELF; klik = breakpoint.
- **Paměť:** hexdump flash/RAM s přechodem na adresu nebo symbol.
- **Piny:** stav pinů PA/PC/PD (vstup/výstup, hodnota); u vstupu přepínač (tlačítko).
- **Log varování** (sekce 9).
- Později: logický analyzátor z `pins`, panely periferií, virtuální součástky.

Design střídmý a funkční; tmavé i světlé téma.

---

## 11. Testování

- **Jednotkové testy CPU:** každá instrukce včetně C variant a krajních případů (posuny o 31, `INT_MIN`, znaménkové rozšíření, `x0`, rezervovaná kódování → illegal).
- **Testy shody RISC-V:** zjisti, zda a jak lze přeložit `riscv-arch-test` nebo `riscv-tests` pro RV32E (rv32e: I + C). Pokud to nepůjde rozumně, zdůvodni to a nahraď vlastní sadou. Výsledek zapiš.
- **Integrační testy na firmware z ch32fun** (`firmware/`): předpřeložené `.elf` (verzované v repu) + skript na jejich přeložení (`riscv-none-elf-gcc` z xPack nebo `riscv64-unknown-elf-gcc`). Testy běží headless nad `core` (bez Electronu) a ověřují:
  - dosažení `main` (symbol z ELF),
  - konkrétní `printf` výstup (`examples/debugprintfdemo`),
  - průběh pinů v čase (`examples/blink`: perioda podle `Delay_Ms`),
  - SysTick přerušení (`examples/systick_irq`),
  - kód v RAM (`examples/function_in_ram`, `examples/self_modify_code`),
  - VTF (`examples/vector_free_table_irq`).
- **Determinismus:** dva běhy téhož ELF = identický záznam pinů a výstupu.
- **Benchmark** dispatch variant (5.7) a celkové rychlosti (MIPS na blink smyčce) → `docs/BENCHMARKS.md`.

---

## 12. Milníky a akceptační kritéria

### M0: Kostra
- pnpm monorepo, TS strict, ESLint (zákaz Node/Electron importů v `core`), Vitest, `electron-vite`, Vue 3 + Pinia.
- Electron okno, spuštění utility procesu, MessagePort spojení renderer ↔ utility (ping/pong).
- `.gitattributes`, `.editorconfig`, `forceConsistentCasingInFileNames`, multiplatformní npm skripty (sekce 3.1).
- GitHub Actions: matice `ubuntu-latest` + `windows-latest` (lint, typecheck, testy).
- `README.md` s postupem zprovoznění na Ubuntu (Node, pnpm, RISC-V toolchain, GDB) a stručně na Windows.
- **Hotovo, když:** `pnpm test` a `pnpm dev` fungují na Ubuntu; ping/pong je viditelný v UI; CI je zelené na Ubuntu i Windows.

### M1: Jádro CPU
- Stav, dekodér (včetně RVC rozbalení), cache dekódovaných instrukcí, vykonávání RV32EC, CSR, trapy, `mret`, `wfi` (zatím bez periferií), plánovač.
- Benchmark obou dispatch variant, výběr vítěze.
- **Hotovo, když:** projdou jednotkové testy instrukcí a testy shody (nebo náhradní sada); `BENCHMARKS.md` obsahuje výsledek a zdůvodnění.

### M2: Sběrnice, loader, start firmwaru
- Paměťová mapa, rychlá cesta, ELF loader, RCC (minimum), FLASH registry (uložení), SysTick, PFIC (základ bez VTF a vnořování).
- **Hotovo, když:** headless test s ELF z ch32fun (`examples/blink`) projde `handle_reset` a `SystemInit` a dosáhne `main`.

### M3: printf + základní UI
- Debug schránka (výstup i vstup), konzole v UI, ovládání Run/Pause/Step/Reset, panel registrů, disassembly, log varování.
- **Hotovo, když:** `examples/debugprintfdemo` vypisuje v UI očekávaný text a test ověří výstup headless.

### M4: GPIO, piny, blink
- GPIO A/C/D, model pinů se záznamem změn, panel pinů, přepínání vstupů z UI.
- **Hotovo, když:** `examples/blink` mění pin s periodou odpovídající `Delay_Ms` (test nad záznamem pinů, tolerance dle modelu časování) a UI ukazuje blikání.

### M5: GDB stub
- RSP server, target description, breakpointy, krokování, Ctrl-C, synchronizace stavu s UI.
- **Hotovo, když:** ve VS Code (Cortex-Debug nebo Native Debug) jde nad blink ELF dát breakpoint do C kódu, zastavit, krokovat po řádcích a číst proměnné. Postup je zdokumentovaný v `docs/`.

### M6: Přerušení naplno
- PFIC kompletně (priority, práh, vnořování, VTF), HPE, EXTI + AFIO, WFE.
- **Hotovo, když:** projdou `examples/systick_irq`, `examples/vector_free_table_irq`, `examples/exti_pin_change_isr` a test s `FUNCONF_ENABLE_HPE = 1`.

### M7+: Další periferie a vizualizace (rozpracovat před zahájením)
USART1, TIM1/TIM2 (PWM), ADC, DMA, I2C, SPI, IWDG, logický analyzátor, virtuální součástky, programování flash, Intel HEX/BIN. **Před M7 předlož zadavateli návrh pořadí a rozsahu.**

---

## 13. Rozhodnutí odsouhlasená se zadavatelem (shrnutí)

1. TypeScript + Electron + Vue 3 + Pinia, monorepo pnpm se 3 balíčky (`core`, `gdb`, `desktop`).
2. Emulace v `utilityProcess`, komunikace přes `MessagePort`.
3. Přesnost na úrovni instrukcí; architektura připravená na cyklovou přesnost (čítač taktů jako jediný čas, takty z tabulky, plánovač událostí, záznam pinů s časem).
4. Ladění zdrojového kódu přes GDB stub + VS Code; vlastní UI pro hardware a vizualizaci.
5. Firmware z ch32fun (ELF); XW rozšíření mimo rozsah.
6. Tolerantní režim jako výchozí, přísný volitelný; předpoklady evidované v `ASSUMPTIONS.md`.
7. Dispatch instrukcí: `switch` vs. funkce v cache, rozhodne benchmark; `Map` v horké cestě ne.
8. Zadavatel nemá fyzickou desku. Nezdokumentované chování se řeší podle standardu RISC-V a eviduje.
9. Vývoj probíhá primárně na Ubuntu; aplikace musí fungovat na Linuxu i Windows (pravidla v sekci 3.1, CI na obou platformách).
10. Agent smí commitovat do Gitu podle pravidel v sekci 0, bod 5; `push` a pull requesty jen na pokyn zadavatele.
