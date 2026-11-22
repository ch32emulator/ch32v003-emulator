# Formát `board.json` (verze 1)

Konfigurace desky (ZADANI.md §6.1): čipy, součástky a sítě. `core` ji dostává jako data (`parseBoardJson` → `BoardSpec` → `specToBoardConfig` → `new Board(...)`); soubory (JSON i firmware, který zmiňuje) čte desktop (`apps/desktop/src/utility/loadBoard.ts`) nebo `apps/cli` (M8). Formát se verzuje polem `formatVersion`; jiná verze je srozumitelná chyba. Příklady: `docs/boards/*.json`. Spuštění: `EMU_BOARD=docs/boards/blink-leds.json pnpm dev`, nebo **Open board…** v hlavním okně.

```jsonc
{
  "formatVersion": 1,
  "name": "volitelný název",
  "profile": "dev",               // dev (výchozí) | standalone, ZADANI.md §6.8
  "seed": 0,                      // semínko desky (losování, §6.8)
  "batchNs": 1000000,             // délka dávky; výsledek na ní nesmí záviset
  "chips": [
    {
      "id": "chip0",              // písmena, číslice, - a _; jedinečné v celé desce
      "firmware": "blink.elf",    // cesta k ELF, relativně k souboru desky
      "gdbPort": 3333,            // port GDB serveru (M5), výchozí 3333 + index čipu
      "timing": "calibrated",     // calibrated (výchozí) | instruction
      "debuggerAttached": true,   // přepisuje profil (A-019)
      "strict": false,            // přepisuje profil (tolerantní / přísný režim, §11)
      "ramInit": { "mode": "random" },   // zero | fill (+ "byte") | random, přepisuje profil
      "clock": { "hsiHz": 24000000 },    // skutečná frekvence HSI atd. v celých Hz (ClockConfig)
      "uid": [1, 2, 3],           // ESIG UID, výchozí odvozené z indexu čipu
      "debugHostDelayCycles": 64  // zpoždění emulovaného hostitele printf (A-018)
    }
  ],
  "components": [ /* viz níže */ ],
  "nets": [
    { "id": "BTN", "pins": ["chip0.PD3", "pu.a", "sw1.a"] }   // chipId.PXn nebo komponenta.vývod
  ]
}
```

## Sítě

Síť je ideální drát (bez zpoždění a délky, ZADANI.md §6.3). Členem je pin čipu `chipId.PXn` (PA1–PA2, PC0–PC7, PD0–PD7) nebo vývod součástky `idSoučástky.vývod`. Pin, který v žádné síti není, má vlastní vnitřní síť. Pin ani vývod nesmí být ve dvou sítích. **Do M8 nesmí síť spojovat piny různých čipů** (spojení čipů potřebuje lockstep plánovač); součástky a více pinů jednoho čipu jsou v pořádku.

Hodnota sítě: silný budič (push-pull, součástka) převáží slabý (pull-up/pull-down, vstup s pull režimem). Dva silné budiče s různou hodnotou jsou **zkrat** (A-016: varování, v přísném režimu zastavení čipu s důvodem `fault`; čte se nízká úroveň). Síť bez budiče (plovoucí vstup) čte 0 s varováním A-015.

## Součástky

| `type` | Vývody | Parametry | Popis |
|---|---|---|---|
| `pullup`, `pulldown` | `a` | `ohms` (jen informativní) | slabý budič na VDD / GND |
| `button` | `a` | `to`: `gnd` (výchozí) / `vdd` | tlačítko (spínač) mezi `a` a GND / VDD; stisknuté budí silně, uvolněné nic. Stav z UI přes deník vstupů, mění se na hranici dávky (§6.6) |
| `led` | `a` (anoda) | `color` | jen vizualizace (jas = podíl posledních 50 ms ve stavu 1); nebudí síť |
| `generator` | `out` | `waveform` | silný budič, čistá funkce času desky |

`generator.waveform`:

- `{ "kind": "square", "periodNs": 1000000, "duty": 50, "offsetNs": 0, "startLevel": 0 }`: perioda v celých ns (≥ 2), `duty` v % (0–100 bez mezí) je podíl periody v úrovni `startLevel`, před `offsetNs` je opačná úroveň;
- `{ "kind": "edges", "initial": 0, "edges": [{ "tNs": 100000, "level": 1 }, …], "repeatNs": 0 }`: deterministický seznam hran (časy rostoucí, celé ns), volitelné opakování po `repeatNs`.

Pořadí událostí ve stejné nanosekundě určuje klíč `(čas, index, pořadí)` (§6.2): součástky mají indexy za čipy (N + pořadí v `components`), proto čtení čipu přesně v čase hrany generátoru hranu ještě nevidí.

## Vstupy z UI a deník

Tlačítko a vynucení pinu (`setButton`, `setPin`) dostanou čas **nejbližší hranice dávky** a jdou do deníku vstupů (§7.1): `{ kind: 'button', componentId, pressed }`, `{ kind: 'pin', chipId, pin, drive }`. Vynucení pinu je silný budič `0` / `1` (nebo `z` = pustit) navíc na síti pinu.
