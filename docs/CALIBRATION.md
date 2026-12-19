# Měření na čipu: kalibrační firmware (postup zadavatele)

Kalibrační firmware (`firmware/prebuilt/calibration.elf`, zdroje `firmware/calibration/`) běží stejně na skutečném CH32V003 i v emulátoru (ZADANI.md §5.11.3). Změří takty skupin instrukcí, ověří předpoklady o chování HW (`HWCHECK`) a zachytí stav po resetu. Výsledkem je textový protokol, který se importuje do tabulky časování (`scripts/calibration-import.mjs`, M2).

**Potřebujete:** CH32V003 (pouzdro libovolné), WCH-LinkE, tři dráty (SWIO, GND, 3V3), Ubuntu. Odhad: **do 15 minut**.

## 1. Zapojení

| WCH-LinkE | CH32V003 |
|---|---|
| SWDIO / SWIO | pin SWIO (PD1) |
| GND | GND |
| 3V3 | VDD |

Čip musí být napájený z WCH-LinkE (3,3 V). Žádné další zapojení není potřeba, pin PD1 (SWIO) i ostatní zůstávají bez zátěže.

## 2. Příprava (jednorázově)

```bash
sudo apt install build-essential libusb-1.0-0-dev git
git clone https://github.com/cnlohr/ch32fun.git
cd ch32fun
git checkout 6fb28a82eaa47915455ba239a20692c90d2bb26d     # ověřený commit (ZADANI.md §2.1)
make -C minichlink
sudo make -C minichlink install_udev_rules                  # pravidlo pro WCH-LinkE, pak odpojit a znovu připojit LinkE
```

**Pokud nejste ve skupině `dialout`:** nainstalované pravidlo `99-minichlink.rules` má na každý programátor dva řádky (`plugdev`, potom `dialout`) a platí ten druhý. Zjistíte to příkazem `id -nG`; bez skupiny skončí `minichlink` chybou přístupu k zařízení. Vyberte jednu z možností, potom LinkE odpojte a znovu připojte:

- přidat se do skupiny (platí po novém přihlášení):
  ```bash
  sudo usermod -aG dialout "$USER"
  ```
- nebo, jste-li ve skupině `plugdev`, přidat vlastní pravidlo, jehož jméno se řadí za `99-minichlink.rules`:
  ```bash
  echo 'SUBSYSTEM=="usb", ATTRS{idVendor}=="1a86", ATTRS{idProduct}=="8010|8012", GROUP="plugdev", MODE="0660"' | sudo tee /etc/udev/rules.d/99-wch-linke-plugdev.rules
  ```
  ```bash
  sudo udevadm control --reload
  ```

## 3. Měření

Od M24 stačí jeden příkaz z kořene tohoto repozitáře (cesta k `minichlink` podle místa, kde jste ho přeložili; je-li v `PATH`, volbu vynechte):

```bash
pnpm emu calibrate --part CH32V003F4P6 --minichlink ~/ch32fun/minichlink/minichlink --runs 2
```

Příkaz nahraje postupně všechny kalibrační obrazy, které pro díl existují (etapy 1 až 4), zachytí jejich výstup, každý běh uloží do `calibration/<datum>-<UID>-run<n>.log`, spočítá tabulku časování (`calibration/<datum>-merged-2.timing.json`), ověří ji v emulátoru a vypíše zprávu. Celé to trvá jednotky minut. Volby: `--stages 1` (jen jedna etapa), `--programmer <sériové číslo>`, `--anonymize-uid`, `--json`, `--timeout 5m`; všechny vypíše `pnpm emu calibrate --help`.

**Dva připojené programátory:** bez volby si `minichlink` vezme první, který najde, a to může být cizí deska. Sériová čísla vypíše `lsusb -v -d 1a86:8010 | grep iSerial`; vybraný programátor zadejte takto:

```bash
pnpm emu calibrate --part CH32V003F4P6 --programmer <sériové číslo> --runs 2
```

`emu calibrate` předá číslo `minichlink` volbou `-l` (má přednost před proměnnou `MINICHLINK_LINKE_SERIAL`, která při ručním volání `minichlink` funguje také), vypíše ho ve zprávě a zapíše do hlavičky každého protokolu (`programmer=…`; s `--anonymize-uid` jako otisk). Verze `minichlink` bez volby `-l` skončí chybou.

**Etapy:** etapa N je obraz `calibrationN.elf` (první `calibration.elf`), v hlavičce má `fw=N.x.y` a končí řádkem `CAL.END stageN` (etapy 1 a 2 svými starými řádky `HWCHECK done` a `CAL done`). `emu calibrate` zná etapy 1 až 4 (`--stages` 1 až 4); obraz, který ve `firmware/prebuilt` není, při výchozím výběru přeskočí a `--stages` s ním skončí chybou. Kalibrace měří jen časování. Etapy 5 (chování) a 6 (dvě desky) se nepíšou (rozhodnutí P26 a, 2026-12-19, [ukoly/U3-dve-desky.md](ukoly/U3-dve-desky.md)): chování čipu ověřily sondy průzkumu periferií ([PRUZKUM-PERIFERII.md](PRUZKUM-PERIFERII.md)) na obou deskách a testy `*-chip.test.ts` ho porovnávají s emulátorem.

**Pozor (oprava M24):** `minichlink` **neumí nahrát soubor ELF** (vypíše jen varování a zapíše soubor jako surová data). Dřívější postup v tomto dokumentu (`-w firmware/prebuilt/calibration.elf flash`) byl chybný; `emu calibrate` si z ELF vyrobí binární obraz sám. Kdo chce `minichlink` volat ručně, vyrobí si ho takto a pak pustí `$MINICHLINK -w calibration.bin flash -b -T | tee <log>`:

```bash
riscv64-unknown-elf-objcopy -O binary firmware/prebuilt/calibration.elf calibration.bin
```

Měření spusťte **dvakrát** (`--runs 2`, nebo podruhé po úplném odpojení napájení na pár sekund a logy spojte): řádek `HWCHECK.RESET_STATE boot=power-on` se pak dá porovnat se začátkem druhého běhu (obsah SRAM po zapnutí).

## 3a. Windows (postup pro zadavatele, P29 a)

Ověření `emu calibrate` ve Windows (Q-022) zadavatel spustí, až bude chtít; agent ho neprovádí. Postup je sepsaný z nastavení tohoto stroje (VM s Ubuntu v Hyper-V, programátory přes USB/IP z `usbipd-win`, skript `/usr/local/bin/wch-link-attach`) a **ve Windows ho zatím nikdo nevyzkoušel**.

1. **Vrátit programátory z VM do Windows** (v Linuxu): `sudo wch-link-attach --release`. Příkaz zastaví službu `wch-link-attach.service` (jinak by programátory hned znovu připojila) a odpojí oba LinkE. `lsusb | grep 1a86` pak v Linuxu nic neukáže.
2. **Ve Windows** (PowerShell): `usbipd list` má u obou WCH-Link (`1a86:8010`) stav „Shared“, ne „Attached“. Kdyby je `minichlink.exe` ani tak neviděl, `usbipd unbind --hardware-id 1a86:8010` (jako správce) je Windows vrátí úplně; zpátky do VM pak bude potřeba znovu `usbipd bind --hardware-id 1a86:8010`.
3. **Jednorázově:** `minichlink.exe` z ch32fun (`minichlink/minichlink.exe` v repozitáři ch32fun, nebo přeložit `winbuild.bat`) a ovladač WinUSB pro LinkE (například Zadig), jak říká web (`apps/docs/guides/calibration.md`, věta „On Windows …“). Repozitář je sdílená složka (`E:\NET\a\vyvoj\ch32v003`), `pnpm install` v ní.
4. **Měření** jedné desky (druhá má mít nahraný `printf_probe`, jak ho nechal U3; desky jsou propojené, etapy 1 až 4 budí jen PD0):
   ```powershell
   pnpm emu calibrate --part CH32V003F4P6 --minichlink C:\cesta\minichlink.exe --programmer 7DBE8F06035B --runs 2 --timeout 8m --out calibration\<datum>\windows
   ```
   Etapa 4 trvá přes ladicí drát 2 až 4 minuty, proto `--timeout 8m` (jednotku `m` umí `emu calibrate` od U3, dřív jen `480s`). Pro desku B `--programmer 69618F06EEFE`.
5. **Vrátit programátory do VM:** ve Windows (správce) `usbipd bind --hardware-id 1a86:8010`, jen pokud se v kroku 2 dělal `unbind`; v Linuxu `sudo systemctl start wch-link-attach.service` a `lsusb | grep 1a86` ukáže dva programátory. Na závěr v Linuxu `minichlink -l <sériové číslo> -i` u obou desek (option bytes `USER/RDPR` 0af5/5aa5).
6. Protokoly z `calibration\<datum>\windows` porovnat s `calibration/2026-12-19/final/` (`pnpm emu calibrate --merge …`); stejný kus má dát stejné řádky jako na Linuxu (U3: dva běhy na kus se shodují, [ukoly/U3-nalezy.md](ukoly/U3-nalezy.md)).

## 4. Uložení a import

Logy a tabulku z adresáře `calibration/` vložte do repozitáře (`calibration/*.log` je verzovaný) nebo je pošlete. **Závěrečné protokoly M16** (dvě desky po dvou bězích, etapy 1 až 4, 2026-12-19) jsou od U4 přímo v `calibration/` (`2026-12-19-<UID>-run1.log`, `-run2.log`); validační test (`calibration-emulator.test.ts`) a srovnání všech etap (`calibration-chip.test.ts`) běží proti nim, zbytek je v `packages/core/test/vectors/calibration-residuals.json`. Tabulky a zprávy `emu calibrate` k nim zůstaly v `calibration/2026-12-19/final/` (formát 2, z doby před U4). Spojení logů z více kusů a běhů (medián a `tolerance`):

```bash
pnpm emu calibrate --merge calibration/prvni.log calibration/druhy.log calibration/treti.log
```

`node scripts/calibration-import.mjs calibration/<soubor>.log` (jeden log, etapy 1 a 2) zůstává pro práci s parametry ručně. Tabulku, kterou emulátor dodává, mění jen agent po vašem souhlasu (§5.11.4).

## 5. Formát protokolu (verze 1)

```
CAL v1 uid=<ESIG UID> flash=<velikost> fw=<verze> ch32fun=<commit> [programmer=<sériové číslo>]
CAL <idPřípadu> <konfigurace> n=<N> min=<takty> med=<takty> max=<takty>
HWCHECK.<id> <položka> exc=<0|n> value=<hex> | mcause=… mepc=… mtval=…
```

- `<konfigurace>` = `<hodiny>.<ACTLR>.<umístění>`, např. `48M.ACTLR1.FLASH`, `24M.ACTLR0.RAM`.
- Takty jsou takty HCLK (SysTick počítá z HCLK). Každý případ se měří pro N = 1, 8 a 64 opakování sekvence; `EMPTY` je pevná režie volání (čtení SysTicku, `jalr`, `ret`), kterou je potřeba odečíst. Za sekvenci se bere `(T(64) − T(8)) / 56` taktů na jednotku.
- ID případů jsou stálá. Seznam a význam: `firmware/calibration/calibration.c` (tabulka `cases`) a `docs/TIMING.md`.

## 6. Co se měří (etapa 1)

| Skupina | Případy |
|---|---|
| Vykonání | `ALU.C16`, `ALU.C32`, `ALU.C32.MISALIGNED` (32bitové instrukce na adrese 4k + 2), `SHIFT.C32`, `UPPER.C32`, `CSR.C32`, `FENCE.C32` |
| Studený fetch | `ALU.C16.COLD`, `ALU.C32.COLD` (před každým měřením se spustí jiný kód z flash) |
| Skoky | `BRANCH.NT.C32`, `BRANCH.T.C32`, `BRANCH.T.C16`, `JAL.C32`, `JAL.C16`, `JALR.PAIR.C32` (`auipc` + `jalr`) |
| Data SRAM | `LOAD.SRAM.W8/W16/W32`, `LOAD.SRAM.W32.C16`, `STORE.SRAM.W8/W16/W32`, `STORE.SRAM.W32.C16` |
| Data flash | `LOAD.FLASH.W8/W16/W32`, `LOAD.FLASH.W32.C16` |
| GPIO, SysTick | `LOAD.GPIO.W32`, `STORE.GPIO.W32`, `STORE.GPIO.W32.C16`, `STORE.GPIO.W8`, `LOAD.SYSTICK.W8/W16/W32`, `STORE.SYSTICK.W32` |
| Ověření předpokladů | `HWCHECK.MISALIGNED`, `.UNMAPPED`, `.MTVAL`, `.ILLEGAL`, `.IDREGS`, `.INTSYSCR`, `.DEBUGCSR`, `.MTVEC`, `.MRET`, `.MSTATUS`, `.XW`, `.CSRDUMP` (A-001 … A-007, A-021 … A-023, A-029), `.RESET_STATE` (A-027) |

**Stav 2026-12-12:** postup poprvé proběhl na skutečném čipu (Linux, Hyper-V, USB/IP), výsledky `docs/MERENI-2026-12-12.md`. Firmware je od té doby ve verzích 1.0.2 (etapa 1), 2.1.0 (etapa 2; 2.0.1 při prvním měření) a 3.0.0 (etapa 3); starší 1.0.1 a 2.0.0 na čipu nedoběhly. Pravidlo z `make install_udev_rules` končí skupinou `dialout`; řešení pro ostatní je v odd. 2 (ověřeno jen vlastní pravidlo pro `plugdev` na tomto stroji).

## 7. Při potížích

- `minichlink` nenajde programátor: ověřte udev pravidlo (`lsusb | grep 1a86`), jiný USB port/kabel.
- Terminál je prázdný: `emu calibrate` počká do `--timeout` a řekne, co přišlo naposledy; ručně `$MINICHLINK -T`, po nahrání čip restartujte `-b`.
- Zpráva „the chip does not answer“ / „no programmer was found“: zkontrolujte tři dráty, napájení, udev pravidla (odd. 2) a že LinkE nedrží jiný program. „no WCH-LinkE with the serial number …“: číslo v `--programmer` neodpovídá žádnému připojenému programátoru, zpráva vyjmenuje ta, která `minichlink` vidí.
- Chybí řádky: firmware je stejný jako při měření, `printf` přes debug modul má timeout, když host nečte; nechte terminál otevřený po celou dobu.
- Firmware znovu přeložit (Linux/WSL): `firmware/build.sh calibration` (vyžaduje `gcc-riscv64-unknown-elf`, `libnewlib-dev`, `make`); předpřeložené `.elf` je ale v repozitáři.

## Stav firmwaru (M3)

- **Verze 1.0.1** (`firmware/calibration/cal.h`): oprava případu `JALR.PAIR.C32` ve SRAM (v 1.0.0 se do 272bajtového bufferu kopíroval začátek bloku, vstup ale leží na jeho konci). Blok se do SRAM nevejde celý, proto se kopíruje jeho **konec** a případ `n=64` se ze SRAM neměří: protokol ho vypíše s `min=med=max=65535` a importér takový řádek přeskočí (směrnice se pak počítá z `n=1` a `n=8`).
- Firmware běží celý v emulátoru (≈ 350 ms času desky, 645 měření + řádky `HWCHECK`); `packages/core/test/calibration-emulator.test.ts` porovná výstup s uloženou předpovědí tabulky (`packages/core/test/vectors/emulator-protocol.log`, přegenerování: `UPDATE_EMULATOR_PROTOCOL=1 pnpm --filter @ch32v003/core exec vitest run test/calibration-emulator.test.ts`) a ověří zpětný import. Jakmile v `calibration/` leží naměřený protokol téže verze firmwaru, test porovná emulátor přímo s ním (medián v rozsahu `max − min` měření).

---

# Etapa 2: přerušení a vstupy (M6)

Etapa 2 je **samostatný obraz** `firmware/prebuilt/calibration2.elf` (zdroje `firmware/calibration2/`, verze `fw=2.0.0`, protokol `CAL v1`). Etapa 1 zaplňuje 16 KB flash téměř celou (15,8 KB), proto se etapa 2 nevešla do téhož ELF (odchylka od znění ZADANI.md §5.11.3 „nová verze calibration.elf“, Q-009). Zapojení, příprava a postup jsou stejné jako u etapy 1 (odd. 1–4); `emu calibrate` ji spouští sám (`--stages 2` jen ji), import: viz odd. 4.

## Co se měří

| Skupina | Případy (konfigurace `48M.ACTLR1`, N = 1, 9 opakování: min / med / max) |
|---|---|
| Vstup do přerušení (SW přerušení 14 spuštěné zápisem do `PFIC_IPSR`) a návrat | `IRQ.SW.<m>` a `IRQ.RET.<m>` pro `m` = `TABLE_ABS.FLASH`, `TABLE_ABS.FLASH.HPE`, `TABLE_INSN.FLASH`, `DIRECT.FLASH`, `DIRECT.RAM`, `DIRECT.FLASH.HPE`, `DIRECT.RAM.HPE`, `VTF.FLASH`, `VTF.RAM` (způsob vstupu · umístění obsluhy · HPE) |
| Rozpracovaná instrukce | `IRQ.PHASE.ALU/LOAD/STORE/JUMP` (SysTick přeruší smyčku 16 instrukcí; fáze se posouvá po 1 taktu), `IRQ.TICK.RUN` |
| Probuzení z `wfi` | `IRQ.TICK.WFI` (jen kontrola modelu; parametry spánku měří `firmware/wake_edge`, `docs/TIMING.md`) |
| Vstup z pinu | `SYNC.GPIO.INDR.K0…K6` (nastavení pinu, k × `nop`, čtení `INDR`; 1 = nová úroveň vidět), `SYNC.NOPS.SW` a `SYNC.NOPS.EXTI` (kolik `nop` proběhlo před vstupem do přerušení), `IRQ.EXTI.TABLE_ABS.FLASH` a `IRQ.EXTI.RET.…` (vlastní výstup PD0 → EXTI0 → obsluha) |
| Ověření předpokladů | `HWCHECK.HPE_FRAME` (A-034), `HWCHECK.NEST` (A-035), `HWCHECK.EXTI`, `.EXTI_LEVEL` (A-036), `HWCHECK.SWIE`, `HWCHECK.WFE` (A-037) |

Žádné externí zapojení se nepoužívá: PD0 je vlastní výstup (smyčka pin → EXTI jako v `examples/vector_free_table_irq`). Odvození parametrů: `docs/TIMING.md`, sekce „Přerušení“; import: `node scripts/calibration-import.mjs calibration/<soubor>.log`.



## Etapa 3 (DMA, M12): `firmware/prebuilt/calibration3.elf`

Samostatný obraz (jako etapa 2; `firmware/calibration3`, `firmware/build.sh calibration3`), verze 3.1.0, HCLK 48 MHz, `ACTLR` = 1, výstup protokolem `CAL v1` ve stejném formátu jako etapy 1 a 2 (po dokončení všech měření, `CAL.END stage3`).

| Případ | Co se měří |
|---|---|
| `DMA.M2M.{B,H,W}.N{8,32,64}` | takty HCLK od povolení mem→mem kanálu (SRAM → SRAM, `PINC`, `MINC`) do pozorování `TCIF` čekací smyčkou; velikost jednotky bajt / půlslovo / slovo |
| `DMA.STALL.OFF` / `ON` | takty smyčky 200 instrukcí `addi` bez DMA / vedle kruhového mem→mem přenosu, který neskončí |
| `DMA.STALL.SRAM.ALU.OFF` / `.ON` (3.1.0) | táž dvojice pro smyčku ALU, která běží ze SRAM |
| `DMA.STALL.SRAM.LOAD.*`, `.SRAM.STORE.*` (3.1.0) | smyčka ve flash se čtením / zápisem do SRAM |
| `DMA.STALL.APB.LOAD.*` (3.1.0) | smyčka ve flash se čtením `GPIOD->INDR` |

Smyčky 3.1.0 (`firmware/calibration3/j5.S`, `j5.c`) mají 200 iterací `{ operace ; addi ; bnez }`. Kód případů 3.0.0 se nezměnil (instrukce ani zarovnání), jejich protokoly jsou dál srovnatelné. J5 na čipu: `docs/ukoly/U2A-nalezy.md`.

Postup stejný jako u etap 1 a 2 (`emu calibrate`, sám pustí všechny etapy). Import (`scripts/calibration-import.mjs`, stejně `emu calibrate`) z etapy 3 odvozuje `dma.transfer` = (`N64` − `N8`) / 56; `dma.cpu.stall` se neodvozuje (J5, `docs/TIMING.md`). V emulátoru běží jako regresní test `calibration3-emulator.test.ts` proti předpovědi tabulky.

## Etapa 4 (časování, M16): `firmware/prebuilt/calibration4.elf`

Samostatný obraz (`firmware/calibration4`, `firmware/build.sh calibration4`), verze 4.0.0, protokol `CAL v1`, konec `CAL.END stage4`. Měří parametry, které dosud neměly měření, a případy, které rozhodují o struktuře modelu (`docs/ANALYZA-Q024.md`, J1–J5 a zbytkové odchylky). Na čipu trvá asi 2 minuty. Žádný pin nebudí. Výsledky z desky A: `calibration/2026-12-13/`, rozbor `docs/ukoly/U2A-nalezy.md`.

Konfigurace: bloky, smyčky a úryvky v šesti konfiguracích jako etapa 1 (`48M.ACTLR1`, `24M.ACTLR0`, `24M.ACTLR1`; `.FLASH` / `.RAM`), přerušení, výjimky a DMA jen `48M.ACTLR1` s N = 1. Tři tvary měřeného kódu (`blocks.S`): **blok** jako v etapě 1 (N jednotek), **smyčka** (N iterací těla zakončeného `addi` + `bnez`; u `J2.*` je v těle 8 přístupů) a **úryvek**, který si sám přečte `CNT`, takže cesta dovnitř (`.IN`) a zpět (`.OUT`) jsou zvlášť.

| Skupina | Případy | Co `n` a hodnota znamenají |
|---|---|---|
| Parametry bez měření | `S4.EMPTY`, `SHIFT.C16`, `UPPER.C16`, `BRANCH.NT.C16`, `JALR.CJR.C16`, `JALR.CJALR.C16`, `LOAD.AHB.W32` (RCC), `LOAD.AHB.FLASHIF.W32` (`FLASH->ACTLR`), `STORE.AHB.W32` (zápis téže hodnoty do `RCC->APB2PCENR`), `LOAD.DEBUG.W32` (`DMDATA1`) | N jednotek, takty |
| Předvýběr | `FETCH.AFTERJUMP` (k instrukcí hned za skokem), `FETCH.AFTERSLOW` (za 8 × `c.lw` ze SRAM) | n = k (0 … 8), celkové takty |
| `mret` | `MRET.LOOP`, `MRET.REF` (`nop` místo `mret`) | N iterací po 4 jednotkách |
| J1 | `J1.LOOP.K0/K1/K2/K4`, `J1.LOOP.C16.K0…K3`, `J1.JAL.MIS`, `J1.FENCE.MIS`, `J1.JUMP.ALN` / `.MIS` | `JUMP`: N = 1, 8, 32 |
| J2 | `J2.SW/LW/LWF.K0…K3`, `.C16.K2/K4`, `J2.JUMP.ALU/SW/LW/LWF` | N iterací |
| Zbytek C1, C2 | `C1.<X>.IN/.OUT` (X = poslední instrukce před návratem; n = kolikrát), `C1.C16X8.ALN/.MIS`, `C2.CALL.*.IN/.OUT` | takty |
| Zbytek C3 | `C3.CLW.FLASH`, `C3.CLW.SRAM` | N = 1, 2, 3, 4, 8, 16 |
| Výjimky | `EXC.ECALL/ILLEGAL.TABLE.FLASH/DIRECT.RAM.E/.R` | `.E` vstup (`CNT` v obsluze − před), `.R` návrat |
| J3 | `J3.VTF.*`, `J3.TABLE.*` (`.E`/`.R`, `.HPE.E`/`.R`) | jako etapa 2 |
| Zbytek C4 | `C4.RT.<obsluha>.FLASH/RAM.T`, `.HPE.T` | takty od před spuštěním po návrat |
| J4 | `J4.PFIC.*`, `J4.EXTI.*` (`.CNT`, `.T`) | `.CNT` počet instrukcí za spouštěcím zápisem, `.T` vstup |
| Zbytek C5 | `C5.M2M.FIRST/LAST/TC.K` | hodnota = první počet 1taktových `c.nop` po `EN`, po kterém je vidět data / `TCIF`; n = délka přenosu |
| | `C5.TS.M2M.*`, `C5.TS.P2M.*` | zdrojem přenosu je `TIM2->CNT`: cíl obsahuje čas každého přenosu |
| Chování | `HWCHECK.DMA_DONE` (`CFGR`, `CNTR` po dokončení), `HWCHECK.DMA_TIMREQ` (žádost z doby před `UDE`) | |

Import (`scripts/calibration-import.mjs`, `emu calibrate`) z etapy 4 od U4 (2026-12-19) odvozuje `exec.shift/upper/branch.nt/jalr.c16`, `data.ahb.*`, `data.debug.load`, `exec.mret.c32`, `ctrl.trap`, `dma.req.delay` a `dma.cpu.stall` (vzorce v `docs/TIMING.md`, „Parametry z etapy 4“); `fetch.depth` a `dma.tc.delay` ne. Chování registrů a žádostí DMA se neměří etapou, ale zvlášť sondou `firmware/dma_probe` (řádky `DMAPROBE`, záznam `calibration/2026-12-13/dma-probe-….log`, test `dma-chip.test.ts`). V emulátoru běží jako regresní test `calibration4-emulator.test.ts` proti `vectors/emulator-protocol4.log` (přegenerování: `UPDATE_EMULATOR_PROTOCOL=1 pnpm --filter @ch32v003/core exec vitest run test/calibration4-emulator.test.ts`).

## Uživatelé a jiné díly (M24)

Stejný příkaz je pro uživatele emulátoru popsán anglicky na webu (`apps/docs/guides/calibration.md`): díly CH32V00x mají jeden obraz (`calibration-v00x.elf`, etapa 1), tabulka se v desce vybírá `timing.table` v `board.json` nebo `--timing-table` v CLI. Ověření `emu calibrate` na skutečném čipu (Linux, případně Windows) proběhne s M16 (Q-022).
