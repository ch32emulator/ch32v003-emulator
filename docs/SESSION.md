# Soubor relace (M15, formát 3 od M20, ZADANI.md §7.4)

Záznam běhu desky, který jde přenést na jiný počítač a přesně přehrát (bit po bitu stejná historie sítí, výstupy a konečný stav; test `packages/core/test/session.test.ts`). Je to JSON (UTF-8), přípona `.json`, výchozí název `session.ch32v003-session.json`.

Vytvoření: `Board.exportSession({ embedFirmware })` (UI: **Export session…**, příkaz `exportSession` → událost `sessionFile`). Otevření: `Board.fromSession(session, { firmware?, reverse? })` (UI: **Import session…**, příkaz `importSession`: celá deska se nahradí deskou relace, stojí na jejím začátku a **Run** ji přehrává; vstupy se použijí v jejich řezech, potom běh pokračuje živě).

## Formát (`formatVersion` 4)

| Pole | Obsah |
|---|---|
| `format` | `"ch32v003-session"` |
| `formatVersion` | `19`; jiná verze = srozumitelná chyba („session file format version 1 is not supported by this build (it reads version 19)“). Verze 1 (M15) měla stav čipu jako strom objektů, verze 2 (M19) neměla díl, verze 3 neměla skrytou kopii `mepc` a `mcause` (A-034), verze 4 neměla stav probouzení ze spánku (A-037), verze 5 neměla zpoždění žádostí o přerušení v PFIC a tabulku časování formátu 2 (model po měření na čipu, `docs/TIMING.md`), verze 6 měla stav DMA z doby před měřením jeho chování (A-026), verze 7 stav časovačů z doby před měřením (A-040, A-041), verze 8 stav USART z doby před měřením (A-017, A-039), verze 9 stav ADC z doby před měřením (A-024), verze 10 stav GPIO, AFIO a EXTI z doby před měřením (A-036) a neměla úrovně vstupních bran pinů v `start.bases`, verze 11 stav RCC a SysTick z doby před měřením (A-032, A-047), verze 12 stav FLASH z doby před měřením (A-025), verze 13 stav PWR, IWDG a WWDG z doby před měřením (A-046) a neměla zastavené hodiny ve standby, verze 14 neměla `start.changes`, takže relace uložená uprostřed znaku se přehrála jinak, verze 15 neměla stav jádra a PFIC podle měření (zvláštní kopie `mepc` pro NMI, dozvuk přerušení po `IRER` a prahu, Q-037), verze 16 měla stav I2C1, SPI1 a USART z doby před měřením mezi dvěma čipy (PEC, POS, RTS, zamrznutí při `PE` = 0, Q-038), verze 17 měla přijímač USART, který v synchronním režimu přijímal jako asynchronně (Q-038 bod 13), verze 18 měla model časování a tabulku formátu 2 z doby před závěrečným měřením (předvýběr bez obsazení sběrnice daty, DMA bez zpoždění žádosti a příznaků; Q1 až Q7, `docs/TIMING.md`). |
| `writtenBy` | informativní |
| `config` | `BoardConfig` jako data (`encodeValue`): čipy (`chipId`, hodinová konfigurace, `uid`, `timing`, `ramInit`, `optionBytes`, …), sítě, součástky, **profil, semínko desky, variace**, plánovač, délka dávky, nastavení záznamu |
| `chips[]` | na čip: `id`; **`part`** (díl, [CHIPS.md](CHIPS.md)); `firmware`: `name`, `size`, **`sha256`** souboru, `source` (`file`, nebo `flash` = otisk 16 KB obrazu flash, když firmware nešel přes API desky), volitelně `embedded` (soubor v Base64); `timing`: **`model`** (`instruction`/`calibrated`) a **`tableHash`** (otisk tabulky časování); **`stateLayout`**: otisk rozložení zabaleného stavu čipu (`Machine.stateLayout`) |
| `start` | `cut` `{timeNs, index}` (nejstarší kontrolní bod = počáteční snímek), `state` (`encodeValue` kontrolního bodu: na čip `ram`, `flash`, `state` = zabalený stav jako bajty, `warnings`; `clusters` a `parts` = zabalený stav shluků a ostatních součástek, `partsLayout` = otisk jejich rozložení, `stimuli` = piny vynucené z UI, `partWarnings`), `bases` (stav ovladačů sítí před začátkem a před `changes`; klíč `síť:ovladač`, u vstupních bran pinů `síť:i<pořadí>`, [GPIO.md](GPIO.md)), `changes` (poslední změny před startem, které některý přijímač ještě čte, po čtveřicích čas, index, pořadí, stav; [REVERSE.md](REVERSE.md) „Kam až běh čte zpět“) |
| `journal[]` | deník vstupů **od startu** (`encodeValue`): `timeNs`, `cutIndex?` (řez, kde vstup platí), `kind` a údaje (`button`, `analog`, `deviceValue`, `pin`, `console`, `debugger`, `vdd`, `hseFail`, `coldReset`, `loadElf` s **obrazem firmwaru** v `bytes`, `writeMemory`, `writeRegister`, `reset`, `flashWrite`) |
| `end` | nejzazší řez záznamu |

**Kódování stavů** (`snapshot/codec.ts`): prostá data jako JSON; typovaná pole `{"$t":"u8"|"i32"|…, "b64":"…"}`; čísla, která JSON nezná, `{"$n":"NaN"|"Inf"|"-Inf"|"-0"|"undef"}`. Žádné závislosti na Node (`Buffer`, `btoa`). Klíče `$t`, `$n` jsou rezervované.

**Rozložení zabaleného stavu** popisuje schéma generované z `visitState` (`snapshot/state.ts`, [REVERSE.md](REVERSE.md)): řádky `cpu.cycles:f64`, `pfic.enabled:u32[8]`, `sched.cycle:f64[]`. V souboru je jen jeho otisk. Změna kteréhokoli pole otisk změní, takže starší relace se odmítne i tehdy, když by někdo zapomněl zvýšit `formatVersion`. Čitelný obsah stavu dá `Machine.saveState()` po otevření.

## Kontroly při otevření (`SessionError`)

- soubor není relace / jiná verze formátu / poškozený (`checkSession`, `parseSession`),
- počet a názvy čipů,
- **díl** každého čipu (`chips[].part`): „the session was recorded with a CH32V003J4M6, this board has a …“, nebo díl, který build nezná,
- **rozložení stavu** čipů a součástek: „the session holds the chip state in another layout … it was recorded by another version of the emulator“,
- **model časování a otisk jeho tabulky** na čipu: „the session was recorded with the calibrated timing model (table …); this board has …: a replay with another timing table gives another run“,
- **otisk firmwaru**: soubor hostitele (`firmware[chipId]`) musí mít `sha256` ze záznamu: „chip "A": the firmware file "x.elf" is not the one of the session (SHA-256 …)“; vložený (`embedded`) i obraz flash se ověřují proti otisku (poškození souboru).

Bez `firmware` hostitele a bez vloženého souboru se relace přehraje (obraz flash je ve snímku), jen **bez symbolů a DWARF** (panel zdroje, symboly) — proto UI exportuje s `embedFirmware: true`.

## Co v souboru **není**

Historie sítí před startem (kromě posledních změn v `start.changes`), výstup konzole (vzniká přehráním), nastavení UI, breakpointy, držení relacemi GDB (relace se po importu připojují znovu). Relace nese **přesný běh**; změna konfigurace nebo firmwaru po otevření (vstup v minulosti, §7.3) začíná jinou budoucnost.
