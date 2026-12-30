# Lekce a průvodce v aplikaci (M17)

ZADANI.md §12.1. Nový uživatel se naučí emulátor na připravených deskách. **Lekce jsou data**, žádný kód; každá lekce je zároveň automatický test (`apps/desktop/test/lessons.test.ts`), takže nápověda nezastará. Texty pro uživatele (texty kroků, panel Lessons) jsou **anglicky** a na jednom místě (`lesson.json`, `apps/desktop/src/renderer/src/lib/strings.ts`); tento dokument je pro vývoj, proto česky.

## Kde co je

| Co | Kde |
|---|---|
| lekce | `apps/desktop/lessons/<id>/lesson.json` (sbírá je Vite, `src/lessons/registry.ts`) |
| formát, validace, druhy podmínek | `apps/desktop/src/lessons/format.ts` |
| vyhodnocení podmínek (čistá funkce nad `LessonState`) | `apps/desktop/src/lessons/conditions.ts` |
| Markdown textů kroků (malá podmnožina, vše escapované) | `apps/desktop/src/lessons/markdown.ts` |
| store průvodce (Pinia) | `apps/desktop/src/renderer/src/stores/guide.ts` |
| panel Lessons, zvýraznění | `components/GuidePanel.vue`, `components/TourOverlay.vue` |
| zdroje lekce a příkladů ve Vite | `renderer/src/lib/lessonAssets.ts` |
| firmware lekcí | `firmware/lesson_blink`, `firmware/lesson_button` (+ `debug_target`, `multi/uart_ping`) |

`src/lessons/*` nemá závislost na Vue, DOM ani Node: web dokumentace (M18) je použije beze změny.

## Lekce jen pro aplikaci (M31)

Lekce s `"editor": true` potřebuje editor desky. Aplikace ji nabízí vždy, web ji spustí na stránce *Emulator* (`/emulator?lesson=<id>`), vlastní stránku nemá (`guide.editorPlace`, `LessonList.vue`, `[id].paths.ts`). Lekce 7 *Draw your own board* tak učí kreslit desku. Průvodce zůstává v hlavním okně a pozná výsledek po **Apply to emulator** podmínkou `componentOn`; vzorové řešení je akce `applyBoard`.

## Jak aplikace otevře desku z dat

Příkaz protokolu **`openBoard { board, firmware, sources }`** (`packages/core/src/protocol`): text `board.json`, obraz firmwaru pro každý čip (podle id čipu) a zdrojové soubory pro zdrojový pohled. Okno nepotřebuje souborový systém, proto totéž otevře desku v Electronu, v prohlížeči (mock) i na webu (M18). Stará se o to `BoardHost` (`utility/boardHost.ts`): vymění desku (`Board`, řidič, kontrolér), pošle událost **`boardReplaced`** (okna zapomenou všechno o staré desce) a hned celý stav nové desky; proces utility pak znovu spustí GDB servery.

Zdroje: řádková tabulka ELF jmenuje cesty počítače, který firmware přeložil. Soubor z `sources` lekce se najde podle **konce cesty** (`debug_target/debug_target.c` sedí na `/home/x/firmware/debug_target/debug_target.c` i na windowsovou podobu), vše ostatní jde na `FileSources` (mapování kořenů). Zdroje lekce se zahodí, když se otevře jiná deska (`LayeredSources`). K zdrojům lekce (i příkladu z galerie) průvodce vždy přidá **zdroje knihovny ch32fun** (`LessonAssets.library()`, kopie `firmware/vendor/ch32fun/ch32fun.{c,h}` z commitu, kterým se firmware staví), takže panel Source ukáže start, `Delay_Ms` a `printf` i tam, kde `firmware/.deps` není (web, zabalená aplikace). Lekce musí v `sources` vyjmenovat všechny své soubory s kódem (i hlavičky s inline funkcemi, např. `multi/multi.h`); hlídá to `apps/desktop/test/library-sources.test.ts`.

## Formát `lesson.json` (`formatVersion` 1)

```json
{
  "formatVersion": 1,
  "id": "02-breakpoints-and-registers",     // malá písmena, číslice, pomlčky; je to i název složky
  "title": "…", "summary": "…",              // seznam lekcí
  "speed": "realtime" | "max",               // rychlost desky v lekci (výchozí realtime)
  "sources": ["debug_target/debug_target.c"],// cesty pod firmware/
  "board": { …board.json… },                 // deska inline; `firmware` čipu je JEN jméno souboru z firmware/prebuilt
  "steps": [ { "id", "title", "text", "anchor", "done", "solution" } ]
}
```

Validace (`parseLesson`) odmítne neznámé pole, špatný druh podmínky a nepovolený příkaz řešení; chyba jmenuje místo (`02-… step 3: …`). Verze formátu se zvyšuje při změně; jiná verze je srozumitelná chyba.

### Krok

- `text`: Markdown, anglicky: odstavce, seznamy `-` a `1.`, `**tučně**`, `*kurzíva*`, `` `kód` ``, `[odkaz](https://…)` (jen `http(s)`, otevře se v systémovém prohlížeči). Cokoli jiného se zobrazí jako text (HTML se escapuje).
- `anchor`: jméno kotvy `data-tour` prvku, který „Show me“ zvýrazní; `jméno@id` vybere jeden z více prvků (`data-tour-id`).
- `done`: **podmínka** splnění (níže). Průvodce ji vyhodnocuje stále.
- `advance` (`auto` výchozí, nebo `manual`): co se stane, když podmínka platí. `auto`: po `autoAdvanceMs` (700 ms) jde průvodce na další krok sám; krok, jehož podmínka platí už při jeho začátku, se přeskočí hned; po „Back“ na hotový krok se nehýbe. **`manual`**: krok ukáže „✓ Done“ a čeká na **Next**. Patří tam kroky, ve kterých uživatel nic nedělá a splní je deska sama („počkej na výpis“, „sleduj LED“): jinak by skončily dřív, než je uživatel přečte, a průvodce by přeskakoval několik kroků za sebou (test hlídá: krok, jehož řešení jen otevře panel, musí být `manual`).
- `solution`: referenční řešení, to, co by udělal uživatel (tlačítko „Do it for me“ a test).

**Pravidlo pro autory:** podmínka kroku nesmí platit dřív, než uživatel krok udělá (test to hlídá: „not done before it“). Podmínka má popisovat **výsledek** (konzole ukáže text, čip stojí na řádku), ne kliknutí (tlačítko se dá stisknout a hned pustit).

### Druhy podmínek (`kind`)

| kind | pole | platí, když |
|---|---|---|
| `all`, `any` | `of: [podmínky]` | platí všechny / aspoň jedna |
| `not` | `of` | neplatí vnořená |
| `boardRunning` | `running` | deska běží / stojí |
| `speed` | `mode: realtime\|max` | režim rychlosti |
| `boardTime` | `op`, `ms` | čas desky vůči číslu |
| `timeline` | `inPast?`, `atStart?`, `atEnd?` | deska je v minulosti záznamu / na začátku / na konci záznamu (konce posuvníku) |
| `chipState` | `chip`, `state: running\|sleeping\|halted` | stav čipu |
| `chipStopped` | `chip`, `reason?`, `line?`, `symbol?` | čip je zastavený (z důvodu `breakpoint`/`step`/`pause`/`ebreak`/`reset`), na řádku zdroje `{file,line}`, uvnitř funkce |
| `breakpoint` | `chip`, `line` xor `symbol` | breakpoint je na řádku (aspoň na jedné jeho adrese) / ve funkci |
| `console` | `chip`, `text`, `count?` | konzole čipu obsahuje text (aspoň `count`×) |
| `netEdges` | `net`, `op`, `value` | počet hran sítě od začátku (dotaz `readWaveforms`) |
| `pinLevel` | `pin: "chip0.PD6"`, `level` | úroveň pinu |
| `register` | `chip`, `reg` (`a0`, `x10`, `pc`, …), `op`, `value` | hodnota registru |
| `variable` | `chip`, `symbol`, `size?` 1\|2\|4, `op`, `value` | hodnota proměnné z ELF (čte se `readMemory`) |
| `componentOn` | `type`, `pin`, `lit` | na síti pinu je součástka toho typu, i přes rezistor (`lit`: LED, která svítí); na jménu nezáleží, kreslí ji uživatel |
| `buttonPressed` | `component`, `pressed` | tlačítko je drženo / puštěno |
| `panelOpen` | `panel` | panel není sbalený (`id` ze šipky panelu) |
| `chipSelected` | `chip` | panel ukazuje tento čip |
| `analyzerShows` | `nets` | logický analyzátor zobrazuje tyto sítě |

`op` je `eq ne lt le gt ge`. Neznámá hodnota (odpověď desky ještě nepřišla) je **nepravda**, ne chyba. Soubor `file` u řádku je jméno souboru, nebo konec cesty z řádkové tabulky (`debug_target.c`). Nový druh podmínky = větev ve `format.ts` (validace), `conditions.ts` (vyhodnocení, `needsOf`, `refsOf`) a test v `guide.test.ts`.

### Akce řešení (`do`)

| do | pole | dělá |
|---|---|---|
| `send` | `command` | příkaz protokolu jako z okna; povoleno jen: `run pause step stepOver stepOut stepBack reverseContinue reset resetChip setSpeed setButton setAnalog setPin setDeviceValue consoleInput seek` |
| `breakAtLine` | `chip`, `line` | breakpoint na všech adresách řádku (řádková tabulka čipu) |
| `breakAtSymbol` | `chip`, `symbol` | breakpoint na funkci |
| `seek` | `fraction` 0…1 | skok v záznamu (0 = začátek, 1 = konec; posuvník) |
| `selectChip` | `chip` | panel ukáže tento čip |
| `applyBoard` | `board` | deska, kterou uživatel v kroku kreslí v editoru, s programy, které v čipech jsou |
| `openPanel` | `panel` | rozbalí panel |
| `showNets` | `nets` | zapne sítě v logickém analyzátoru |

## Příklady součástek

`src/lessons/partExamples.ts` má pro každou součástku katalogu jednu desku z `docs/boards` a dva texty: jak je zapojená a co udělá. Z téhož souboru je seznam **One part at a time** v záložce Examples i stránka webu `reference/parts.md` (`PartGuide.vue`: kresba desky, vývody a nastavení z katalogu). **Nová součástka potřebuje záznam a oddíl stránky**; `part-examples.test.ts` to hlídá, každý příklad spustí a zkontroluje, že udělá, co text slibuje.

## Kotvy `data-tour`

Prvky UI, na které lekce odkazují, mají **stálou kotvu** (ZADANI.md §1.2 bod 4); lekce odkazují na kotvy, ne na texty ani pořadí prvků. Kotva se nepřejmenovává bez úpravy lekcí; test (`lessons-format.test.ts`) čte komponenty a hlídá, že každá kotva z lekcí existuje, a že ID kotvy (`chip-tab@B`, `component@sw1`, `source-gutter@29`) patří desce lekce.

| kotva | prvek |
|---|---|
| `run`, `pause`, `reset`, `speed` | tlačítka a výběr rychlosti v liště desky |
| `profile`, `seed`, `scheduler` | štítky profilu, semínka a plánovače |
| `timeline`, `reverse-continue`, `export-session` | posuvník času, Continue back, export relace |
| `help-lessons` | tlačítko „? Lessons“ |
| `ask-when-busy` | zaškrtávátko „Ask when the board is too busy“ (M33) |
| `busy-question`, `busy-causes`, `busy-continue`, `busy-less-output`, `busy-leave`, `busy-help` | otázka při zahlcení okna, její příčina a tlačítka (M33) |
| `stuck-question`, `stuck-wait`, `stuck-restart` | otázka na webu, když emulátor neodpovídá (M34); aplikace má dialog systému |
| `open-example` | záložka Examples |
| `board` | panel desky |
| `chip-tab` (`@chipId`) | blok čipu v panelu desky |
| `chip-part` (`@chipId`) | díl a pouzdro v bloku čipu |
| `part-select` | seznam dílů v panelu čipu (M23) |
| `component` (`@componentId`) | součástka (LED, tlačítko, …); v lekci vždy s ID |
| `push-button` (`@componentId`) | samotné tlačítko; bez ID první na desce, pro lekci, kde si desku kreslí uživatel (jméno součástky není předem známé) |
| `chip-panel`, `chip-state` | panel čipu, štítek stavu |
| `step-back`, `step`, `step-over`, `step-out`, `halt`, `continue`, `reset-chip` | tlačítka čipu |
| `console`, `console-input` | konzole a její vstup |
| `source`, `source-gutter` (`@řádek`) | panel zdroje; okraj řádku pro breakpoint |
| `disasm`, `registers`, `pins`, `peripherals`, `memory`, `warnings` | panely |
| `pin-number` (`@PD4`) | číslo vývodu v panelu Pins |
| `erc-warning` (`@ERC-002`) | ID nálezu ERC v panelu Warnings |
| `analyzer`, `analyzer-nets` | logický analyzátor, výběr sítí |

## Panel Lessons a galerie

Tlačítko **? Lessons** v liště otevře plovoucí panel: seznam lekcí (průběh, „Start“ / „Start over“ / „Continue at step n“, „Reset my progress“) a záložku **Examples** (galerie: desky z `docs/boards/` bez `ci-*`, „Open“ je otevře s jejich firmwarem). V lekci: text kroku, „Show me“ (**přepínač, ve výchozím stavu zapnutý**: rámeček kolem kotvy se ukáže hned, jak krok začne, a drží se po celou lekci; „Hide“ ho vypne pro všechny kroky a volba se pamatuje v `emulator-settings.json` jako `guideHighlight`; rámeček sleduje změny rozložení; posouvá jen krabice se scrollem, ne celou stránku, viz PREDANI), „Do it for me“ (řešení kroku), Back / Next, stav „✓ Done“.

Průběh (`lessonProgress` v `emulator-settings.json`): u každé lekce krok, ke kterému se uživatel dostal, a zda ji dokončil. „Continue at step n“ otevře **novou desku** a vykoná řešení předchozích kroků nejvyšší rychlostí (`guide.fastForward`, tentýž kód jako v testu), takže deska je ve stavu, v jakém ji lekce čeká.

## Testy

- `lessons.test.ts`: každá lekce se projde referenčním řešením přes protokol okna (host s falešnými hodinami, stejné stores jako okno). Po každém kroku platí jeho podmínka, před ním neplatila, průvodce šel sám dál, průběh se uložil; „Continue“ (`fastForward`) na lekci 2.
- `lessons-format.test.ts`: validace formátu (chybové zprávy), Markdown (escapování), kotvy existují v komponentách, chipy / sítě / piny / součástky / panely / řádky / symboly lekce existují na její desce a ve firmwaru, galerie příkladů.
- `guide.test.ts`: `openBoard` a `boardReplaced`, zdroje lekce, každý příklad se otevře a běží, store průvodce (průběh, Show me, zpoždění, chyby), každý druh podmínky na falešném stavu.

## Co lekce 1–5 učí

1. `01-blink-and-printf` (`lesson_blink`): Run, konzole, LED na síti, Pause, rychlost.
2. `02-breakpoints-and-registers` (`debug_target`): breakpoint na řádku, Step, Step over, Continue, Step into, Step out; registry a hodnota proměnné.
3. `03-button-exti-analyzer` (`lesson_button`): tlačítko s pull-upem, EXTI, počítání, logický analyzátor.
4. `04-two-chips` (`uart_ping`, profil `dev`): dva čipy na UARTu, breakpoint na jednom zastaví celou desku, stav druhého čipu ve stejném okamžiku, krok jednoho čipu.
5. `05-going-back-in-time` (`debug_target`): Step back, Continue back, posuvník času. Lekce netestuje počet ani rozestup kontrolních bodů, jen stav po kroku (M19 záznam zrychlí, F8 „Na co myslet“).
