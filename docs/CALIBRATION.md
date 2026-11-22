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

## 3. Měření

Z kořene tohoto repozitáře (cesta k `minichlink` podle místa, kde jste ho přeložili):

```bash
MINICHLINK=~/ch32fun/minichlink/minichlink
mkdir -p calibration
LOG="calibration/$(date +%Y-%m-%d)-uid-pending.log"
$MINICHLINK -w firmware/prebuilt/calibration.elf flash -b -T | tee "$LOG"
```

- `-w … flash` nahraje firmware, `-b` čip restartuje, `-T` (musí být poslední) vypisuje terminál (printf přes debug modul).
- Firmware vypíše hlavičku `CAL v1 uid=<UID z ESIG> …`, bloky `HWCHECK …`, řádky `CAL …` pro tři konfigurace hodin (48 MHz `ACTLR` = 1, 24 MHz `ACTLR` = 0 a 1) a kód z flash i z SRAM, a nakonec `HWCHECK.RESET_STATE` (po výpisu čip provede SYSRESET a vypíše stav znovu; objeví se řádek `boot=after-SYSRESET` a `HWCHECK done`).
- Celé měření trvá desítky sekund (řádků je několik set). Počkejte na řádek `HWCHECK done`, pak `Ctrl-C`.
- Měření spusťte **dvakrát** (druhé po úplném odpojení napájení na pár sekund): log o `HWCHECK.RESET_STATE boot=power-on` se pak dá porovnat se začátkem druhého běhu (obsah SRAM po zapnutí).

## 4. Uložení

Přejmenujte log podle UID z hlavičky (`CAL v1 uid=<UID> …`):

```bash
mv "$LOG" "calibration/2026-11-21-<UID>.log"   # datum dnešní, UID z první řádky logu
```

Log vložte do repozitáře (`calibration/*.log` je verzovaný) nebo ho pošlete. Nic dalšího dělat nemusíte; import (`node scripts/calibration-import.mjs calibration/<soubor>.log`) provede agent v M2 a navrhne novou tabulku časování.

## 5. Formát protokolu (verze 1)

```
CAL v1 uid=<ESIG UID> flash=<velikost> fw=<verze> ch32fun=<commit>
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

## 7. Při potížích

- `minichlink` nenajde programátor: ověřte udev pravidlo (`lsusb | grep 1a86`), jiný USB port/kabel.
- Terminál je prázdný: spusťte znovu `$MINICHLINK -T`; po nahrání čip restartujte `-b`.
- Chybí řádky: firmware je stejný jako při měření, `printf` přes debug modul má timeout, když host nečte; nechte terminál otevřený po celou dobu.
- Firmware znovu přeložit (Linux/WSL): `firmware/build.sh calibration` (vyžaduje `gcc-riscv64-unknown-elf`, `libnewlib-dev`, `make`); předpřeložené `.elf` je ale v repozitáři.

## Stav firmwaru (M3)

- **Verze 1.0.1** (`firmware/calibration/cal.h`): oprava případu `JALR.PAIR.C32` ve SRAM (v 1.0.0 se do 272bajtového bufferu kopíroval začátek bloku, vstup ale leží na jeho konci). Blok se do SRAM nevejde celý, proto se kopíruje jeho **konec** a případ `n=64` se ze SRAM neměří: protokol ho vypíše s `min=med=max=65535` a importér takový řádek přeskočí (směrnice se pak počítá z `n=1` a `n=8`).
- Firmware běží celý v emulátoru (≈ 350 ms času desky, 645 měření + řádky `HWCHECK`); `packages/core/test/calibration-emulator.test.ts` porovná výstup s uloženou předpovědí tabulky (`packages/core/test/vectors/emulator-protocol.log`, přegenerování: `UPDATE_EMULATOR_PROTOCOL=1 pnpm --filter @ch32v003/core exec vitest run test/calibration-emulator.test.ts`) a ověří zpětný import. Jakmile v `calibration/` leží naměřený protokol téže verze firmwaru, test porovná emulátor přímo s ním (medián v rozsahu `max − min` měření).

