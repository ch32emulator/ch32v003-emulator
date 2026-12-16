# Časovače TIM1 a TIM2 (M11)

`packages/core/src/peripherals/tim.ts`, TRM kap. 10 (TIM1) a 11 (TIM2), ZADANI.md §5.2 bod 3, §6.4, §8.3. Předpoklady: A-040, A-041 (`docs/ASSUMPTIONS.md`). Chování je od 2026-12-16 změřené na dvou čipech CH32V003 (`firmware/probe_tim_a`, `probe_tim_b`, `calibration/2026-12-16/`) a emulátor se jím řídí.

## Model

- **Čítač se neinkrementuje po taktech.** S vnitřními hodinami je `CNT` funkcí čítače taktů čipu: hodnota `cnt` v taktu `baseCycle`, jeden krok za `PSC + 1` taktů (časovače jsou na hodinách HCLK, TRM 3.4.1). Mezi **zajímavými tiky** (aktualizace; shoda s porovnávací hodnotou; první tik po zápisu, který mění výstup, `dirty`) se nic neděje, takže jediná událost plánovače `TIM1_RUN` / `TIM2_RUN` je naplánovaná na nejbližší z nich, na opožděný příznak, konec mrtvé doby nebo položku fronty. Každý přístup k registru nejdřív dožene časovou osu do taktu přístupu (`process`), takže pořadí událostí nezávisí na plánovači desky.
- **Pořadí v témže taktu:** opožděné příznaky → tik (aktualizace, nahrání stínových registrů, porovnání s novými hodnotami, výstupy) → mrtvá doba → fronta `edges` (hrany vstupů a děje, které svou příčinu následují o několik taktů: `OP_*`).
- **Čtení vidí stav předchozího taktu** (`snap`): registry před změnou v právě probíhajícím taktu se odloží. Čtení z DMA tuto kopii nebere.
- **Výstupy** (`OCxREF` → mrtvá doba → polarita → povolení, `MOE`, `OSSR`, `OISx`) budí piny jako alternativní funkci přes `Gpio.setAfLevel` v čase události (jen hrany); úroveň vypnutého výstupu je slabá (`setAfIdle`, ustoupí jiné periferii na témže pinu).
- **Hodiny časovače** (`RCC_APBxPCENR`): změna přijde přes `Rcc.gateListeners` → `Tim.onClockGate`.
- **Rozhraní:** `onDmaRequest(source, cycle)`, `onLevel(source, level, cycle)` a `levelOf(source)` (úroveň `TRGO` a výstupů kanálů, spouště ADC CH32V003), `onTrigger(source, cycle)` (shody, spouště ADC CH32V00x), `peer` (druhý časovač).

## Co dělá čip

Jména v závorkách jsou řádky sond (a = `probe_tim_a`, b = `probe_tim_b`). `c` = takt zápisu, `t` = tik, `e` = hrana za synchronizátorem (2 takty) a filtrem. TIM1 a TIM2 se chovají stejně, kde není řečeno jinak.

**Kdy se co projeví**

| Děj | Takt |
|---|---|
| `CEN` | první krok po `PSC + 1` taktech; výstupy a shoda se vyhodnotí hned v `c` (a `cen`, `up flags`, `pwm.pin`) |
| čtení registru | stav předchozího taktu |
| zápis `CNT` | hned; výstupy až s dalším tikem (a `cnt-write`, `write.cnt2`) |
| `UG` běžícího čítače | `c + 1` (a `ug.running-cnt`) |
| `ATRLR` bez `ARPE`, `CHxCVR` bez `OCxPE` | rozhodují od tiku `c + 2` (a `arr.race`, `ccr-race`) |
| `OCxM` | TIM1 od tiku `c + 2`, TIM2 od `c + 1` (a `write.mode2`) |
| polarita `CCxP`, `MOE`, softwarový break | hned (a `write.polarity`, b `moe-pin`, `break.bg`) |
| `UIF`, konec `OPM` | `t` |
| `CCxIF` výstupního kanálu | `t + 1` |
| `MOE` přes `AOE` | `t + 1` (b `aoe-moe`) |
| záchyt | hodnota `CNT` v `e`, registr a příznak v `e + 2` (b `capture.value`) |
| krok enkodéru | `e + 2` (b `encoder.delay`) |
| podřízený režim: reset, spuštění, hodiny, `TIF`; vnější hodiny 2 | `e + 1`, s `MSM` (na podřízeném) `e + 4`; hradlo v `e` (b `slave.*`, `clock.*`) |
| `TRGO` → druhý časovač | `t + 2` = jeho `e` (b `ms.*`) |

**Čítač:** předdělička drží fázi při zastavení i při zápisu `CNT`, nuluje ji `UG` (i ve stoje) a aktualizace (a `resume`, `cnt-write.psc7`). `ATRLR` je po resetu 0xFFFF; 0 čítač zastaví bez příznaku (a `arr0`). `UG` ve stoje nahraje stínové registry a nastaví `UIF`, ale `CNT` nechá (a `ug.stopped`); s `OPM` běžící čítač zastaví (a `ug.running`). `CMS` se za běhu nezmění, zápis se ignoruje; `DIR` se dá psát jen v hranovém režimu (a `cms-write`, `center.*`). Středové čítání se otočí jen při dosažení `ATRLR` zdola, od vyšší hodnoty běží dál. Bajt se zapíše do obou polovin registru (a `regs.byte`). Bez hodin se zápisy ztrácejí, čtení vrací naposled přečtenou hodnotu a čítač stojí (a `clock-off`).

**Příznaky:** jen zápisem 0; čtení `CHxCVR` maže `CCxIF` jen u vstupního kanálu, i při čtení bajtu (a `ccr-read`). Mazání ve stejném taktu, kdy se příznak nastavuje, vyhraje (a `clear-race`). `CHxCVR` > `ATRLR` nastaví `CCxIF` při každém přetečení, výstup nezmění (a `up flags`, `match.over3`). Středový režim 1 hlásí shodu cestou dolů, 2 nahoru, 3 obojí; horní obrat patří směru dolů, dolní směru nahoru. Přerušení jsou úrovňová, stažená žádost ale jednou projde (a `irq.*`).

**Výstupy:** `OCxREF` se přepočítá jen s tikem, při `CEN` a při `UG` běžícího čítače. Zápis režimu, i vynuceného, nebo porovnávací hodnoty při `CEN` = 0 nic nezmění (a `write.mode0`, `static.*0`). Konec jednoho pulsu (`OPM`) vrátí výstup režimů 001–011 do 0, programové zastavení ne (a `match.opm*`, `match.stop*`). `OCxCE`: `ETRF` = 1 vynuluje `OCxREF` hned a uvolní ho až aktualizace; vynucené úrovně ne (a `etr-clear`). `OCxFE`: spoušť dá PWM hned úroveň „po shodě“ (a `fast-enable`). Pin vypnutého výstupu má u TIM1 úroveň 0, s `OSSR` neaktivní; u TIM2 plove; bez hodin plovou všechny (a `off-pins`).

**TIM1:** mrtvá doba podle TRM ve všech pásmech a `CKD`, jen 1 takt trvá 2; působí, když jsou zapnuté oba výstupy kanálu (b `deadtime`, `pins.dt`). `MOE` = 0: na obou pinech `OISx` / `OISxN` bez ohledu na `CCxE` a `OSSI`; když by byly aktivní oba, neaktivní úrovně (b `out`). Break je úrovňový, `BIF` i `MOE` = 0 drží, dokud vstup trvá (b `break`). `CCPC` zadrží `OCxM`, `CCxE` a `CCxNE` kanálů 1–3 do `COMG`, s `CCUS` i do hrany `TRGI`; polarita platí hned (b `com`). `LOCK` se vezme z prvního zápisu `BDTR` po resetu; stupně podle TRM (b `lock`).

**Vstup pinu:** analogový režim a `PA12_RM` ho odpojí (vidí 0), přemapování na pin s jinou úrovní je hrana, `TIM1_IREMAP` dá na CH1 TIM1 LSI; výstupy více periferií na pinu se sčítají (OR). Podrobně [GPIO.md](GPIO.md).

**Vstupy:** filtr chce N stejných vzorků za sebou (vzorkování `fCK_INT`, nebo `fDTS`/2 až /32; bez filtru `fDTS`); hranu zdrží o (N − 1) až N period vzorkování (b `filter`). `ICxF` sdílí bity s `OCxM`: výstupní režim kanálu 1 filtruje TI1 pro kanál 2 (b `capture.own-output`). Předdělička záchytu počítá od zapnutí `CCxE` (b `icpsc`). Zachytává se jen jedna hrana, `CCxNP` nic nedělá (b `edges`). `TMR_CAP_OV_EN`: první záchyt kanálu po aktualizaci čte 0xFFFF (b `capture.ext`). PWM vstup změří o takt kratší periodu i střídu, protože reset přijde takt po záchytu (b `pwm-in`). `TI1S` = XOR tří pinů (b `ti1s`). `ETPS` propustí první puls z každé skupiny (b `etr.count`); `ETR` a `TI1` stíhají 24 MHz (b `train`).

**DMA:** `CCDS` přesune žádosti kanálů na aktualizaci (a `ccds`). `DMAADR` zpřístupňuje registr `DBA`; jedna žádost spustí `DBL + 1` přenosů do registrů za sebou (a `burst`).

**Nepodporováno (`W-TIM`):** `CAPLVL` (na čipu se žádný účinek nenašel).

## Citlivé vstupy a sémantický lookahead (ZADANI.md §6.4)

Časovač je **citlivý vstup** (pravidlo 2) jen u sítí, na které právě něco závisí (`watched()`): `TI1…TI4` kanálů se záchytem (CCxS ≠ 0, CCxE), `TI1`, `TI2` v režimu enkodéru, `TI1`/`TI2` jako spouštěč podřízeného režimu, `ETR` při `ECE`, spouštěči `ETRF` nebo `OCxCE`, `BKIN` při `BKE`. Hrany se odvozují z **historie sítě** (pravidlo 4, jako EXTI: `advanceInputs`, `plan`, `TIM1_PLAN` / `TIM2_PLAN`, `settle`, `unscannedNs`), nikdy z volání zapisovatele.

| Vstup | Lookahead | Zdůvodnění (TRM) |
|---|---|---|
| záchyt `TIx` (CCxE = 1, CCxS = 01 / 10) | **0** | 10.3.1: hrana zachytí `CNT` do `CHxCVR` a nastaví `CCxIF`/`CCxOF` do několika taktů (synchronizátor, A-040); může probudit CPU přerušením |
| enkodér `TI1`, `TI2` (SMS 1–3) | **0** | 10.3.9: každá hrana mění `CNT` (čitelný CPU) a může vyvolat `UIF` |
| `ETR` (ECE) a spouštěč `ETRF` | **0** | 10.2.2.3: hrana je hodinou čítače |
| spouštěč `TI1F_ED`, `TI1FP1`, `TI2FP2` | **0** | 10.3.8: spuštění / reset / hradlo / hodiny čítače |
| `ETR` (OCxCE) | **0** | 10.4.7: úroveň vynuluje `OCxREF` a tím změní pin |
| `BKIN` (BKE = 1) | **0** | 10.3.7: break okamžitě vypíná výstupy (mění jiné sítě) |
| síť bez záchytu, enkodéru, spouštěče, ETR a BKIN | neomezuje (∞) | čtení CPU řeší pravidlo 1 |

Hodnota 0 je vždy správná (jen zpomaluje); větší lookahead by u záchytu vyžadoval znalost, že žádný příznak ani výstup nereaguje dřív, což u časovače se spuštěným čítáním neplatí. Vlastní výstupy (PWM) jsou **vlastní události čipu**: `E` pinu je nejbližší `TIM*_RUN` (mez daná periferií, §6.4) a klíč čipu.

## Testy

`tim.test.ts` (registry, čítač, aktualizace, PWM, mrtvá doba, break, záchyt, enkodér, ETR, kaskáda, snímky), `tim-firmware.test.ts` (příklady ch32fun), `tim-multi.test.ts` (záchyt na čipu B, jehož vstup budí PWM čipu A: kauzální = lockstep, zastavení v obsluze s rollbackem), `regmap.test.ts` (mapy registrů pro panel), **`tim-chip.test.ts`** (sondy proti záznamu obou desek, řádek po řádku; výjimky jsou v něm vyjmenované s důvodem). Benchmark: `docs/BENCHMARKS.md`.
