# U2B: etapa 5 kalibrace (chování na jedné desce)

Společná pravidla, desky a postup s pracovním stromem: [README.md](README.md). Větev `m16-u2b`. **Pracuješ jen s deskou B** (`MINICHLINK_LINKE_SERIAL=69618F06EEFE`). Začni až po sloučení U1 do `f10` (registr etapy 5, volba `--programmer`).

## Kontext

M16 chce u každého předpokladu v `docs/ASSUMPTIONS.md` výsledek ověření na čipu. U mnoha předpokladů je jmenovaný ověřovací případ `HWCHECK.*`, který ve firmwaru zatím **neexistuje**. Tvým úkolem je napsat ty, které jdou na jedné desce bez dalšího zapojení, a změřit je na desce B. Chování emulátoru neměň.

Čti: `docs/ASSUMPTIONS.md` (u každého předpokladu níže „Zvolené chování“, „Zdroj nejistoty“, „Ověření na HW“), `docs/PROGRAMATOR.md` (celé, hlavně standby a studený start), `docs/CALIBRATION.md`, `firmware/calibration/hwcheck.c` a `firmware/calibration2/hwcheck2.c` (vzor obsluhy výjimek a výpisu `HWCHECK <id> <výsledek>`), `firmware/wake_probe/` (vzor: výsledek uložený do flash a vypsaný při dalším připojení), TRM CH32V003 (kapitoly periferií) a `ch32v003hw.h` z ch32fun (`firmware/.deps/ch32fun`).

## Pravidla navíc

- Výstup jako dosavadní etapy: hlavička `CAL v1 … fw=5.0.0 …`, řádky `HWCHECK <id> <výsledek>` (a `CAL` řádky, kde se měří doba), konec `CAL.END stage5`. Pokud se kontroly nevejdou do jednoho obrazu nebo potřebují restart či studený start, rozděl je (např. `calibration5.elf` a samostatný `firmware/hwcheck_cold`), výsledky ukládej do flash a vypisuj při dalším připojení. Navrhni, jak je pustí `emu calibrate`, a napiš to do nálezů.
- Vyhrazené piny (README) nebuď. Testy, které pin potřebují, dělej na volných pinech: PC0, PC3, PC4, PD0, PD2, PD3, PD4, PA1, PA2. Výstup pinu, který si čip sám čte vstupní cestou (stejný pin jako výstup), funguje bez drátu (`firmware/calibration2` to tak dělá s PD0 a EXTI). Pokud kontrola vyžaduje vyhrazený pin nebo dva čipy, přesuň ji do nálezů jako kandidáta pro U3.
- Option bytes: smíš měnit **jen `USER`** (kvůli polaritě `STANDBY_RST`) a na konci ho vrátit na 0xF5. `RDPR`, `WRPR` a `DATA` neměň.
- Firmware se spánkem, standby nebo watchdogem: na začátku několik sekund prodlevy (`docs/PROGRAMATOR.md`, pravidlo 5).

## Kontroly etapy 5

| Případ | Předpoklad | Co zjistit |
|---|---|---|
| `HWCHECK.FETCHFAULT` | A-030 | skok na nenamapovanou adresu (0x50000000), do periferie (GPIO) a do neplatné části flash: `mcause`, `mepc`, `mtval` |
| `HWCHECK.DMDATA_RESET` | A-020 | `DMDATA0/1` po `SYSRESET` (s připojeným programátorem zapsat známou hodnotu do `DMDATA1`, restart, přečíst); pozor, terminál `minichlink` `DMDATA0` čte |
| `HWCHECK.DEBUGHOST` | A-018 | doba od zápisu do `DMDATA0` (s bitem 7) do potvrzení hostitelem, přes SysTick, rozdělení na 100 vzorcích |
| `HWCHECK.FLOAT` | A-015 | opakované čtení nezapojeného volného pinu jako plovoucího vstupu, se slabým pull-up a pull-down předtím (drží úroveň?) |
| `HWCHECK.CLOCKS` | A-028, Q-005 | doba od `PLLON` do `PLLRDY` v taktech HSI (SysTick), opakovaně; poměr LSI / HSI (SysTick proti IWDG nebo AWU), opakovaně a na začátku i po zahřátí |
| `HWCHECK.SYSTICK` | A-032 | perioda s `STRE` (`CMP + 1`?), okamžik `CNTIF` vůči `CNT == CMP`, fáze děličky /8 po zápisu `CTLR`, chování zápisu 1 do `CNTIF`, `SWIE` |
| `HWCHECK.FLASH_AND`, `CAL FLASH.*` | A-025 | programování přes už naprogramované půlslovo (výsledek AND?), doby mazání stránky (64 B), programování půlslova a rychlého zápisu stránky přes SysTick; jen v poslední stránce flash nad firmwarem |
| `HWCHECK.OPTIONBYTES` | A-045, Q-015 | `FLASH_OBR`, `FLASH_STATR` po resetu; polarita `STANDBY_RST` (bit 2 `USER`): standby s AWU s bitem 1 a 0, zachová se RAM, nebo restart? |
| `HWCHECK.STANDBY` | A-046 | perioda AWU pro několik `AWUPSC` / `AWUWR` (měřeno SysTickem po probuzení, nebo počtem probuzení za známou dobu), probuzení z EXTI na volném pinu, stav periferií po probuzení |
| `HWCHECK.ADC` | A-024 | kód Vrefint (a Vcal, pokud ho V003 má) při VDD 3,3 V; doba převodu pro několik vzorkovacích dob (SysTick); doba kalibrace `CAL`; vnitřní kanály |
| `HWCHECK.TIM_FILTER`, `HWCHECK.TIM_ENCODER`, `HWCHECK.TIM_BREAK` | A-040, A-041 | vstupní filtr a synchronizace záchytu (hrany z vlastního výstupu na stejném pinu, posouvané po taktu), posloupnost kvadraturních hran a `CNT` v režimu enkodéru, break (vstup BKIN je na vyhrazeném PC2, v nálezech posuď remapování nebo přesun do U3) |
| `HWCHECK.CLOCKOUT` | A-047 | MCO na PC4 pro HSI, SYSCLK, PLL (frekvenci změř záchytem časovače na stejném pinu vstupní cestou, s děličkou vstupu); CSS bez krystalu nejde → „neověřitelné bez HW“ |
| `HWCHECK.RESET_STATE` po studeném startu | A-027 | registry x1–x15, `RSTSCKR`, otisk a vzorek SRAM po **skutečném** zapnutí napájení (`minichlink -ktf`, 4 s, `-k3`), několikrát po sobě; výsledek do flash, výpis při dalším připojení |

Případy, které potřebují hardware, který zadavatel nemá (CH32V00x, J4M6, 24C02, SSD1306, krystal, zdroj napětí, `HWCHECK.OPA003`), **nedělej**.

## Emulátor

Regresní test `packages/core/test/calibration5-emulator.test.ts` s předpovědí `packages/core/test/vectors/emulator-protocol5.log` (dnešní emulátor), podle vzoru `calibration3-emulator.test.ts`. Neimplementované chování emulátoru (zasekne se, varování, jiný výsledek) neopravuj: zapiš nález, případ v testu vynech s odkazem na nález.

## Měření

Na desce B dva běhy: `pnpm emu calibrate --part CH32V003F4P6 --programmer 69618F06EEFE --stages 5 --runs 2 --out calibration/2026-12-13` a části, které `emu calibrate` neumí (studený start, standby), postupem z nálezů; jejich výstupy také do `calibration/2026-12-13/`. Commituj protokoly i firmware.

## Hotovo, když

- firmware etapy 5 (a případné samostatné obrazy) je v `firmware/prebuilt`, `firmware/build.sh` ho postaví, regresní test zelený, `pnpm test`, `lint`, `typecheck` zelené,
- dva běhy na desce B jsou v `calibration/2026-12-13/`, `USER` je zpět 0xF5 (ověř `minichlink -i`),
- v `docs/ASSUMPTIONS.md` je u každého dotčeného předpokladu skutečné ID případu (řádek „Ověření na HW“), `docs/CALIBRATION.md` popisuje etapu 5,
- `docs/ukoly/U2B-nalezy.md` obsahuje pro každý případ: výsledek na čipu, chování emulátoru, shoda / rozdíl, návrh (bez úpravy emulátoru), plus kandidáty pro U3 a otázky.
