# Časovače TIM1 a TIM2 (M11)

`packages/core/src/peripherals/tim.ts`, TRM kap. 10 (TIM1) a 11 (TIM2), ZADANI.md §5.2 bod 3, §6.4, §8.3. Předpoklady: A-040, A-041 (`docs/ASSUMPTIONS.md`).

## Model

- **Čítač se neinkrementuje po taktech.** S vnitřními hodinami je `CNT` funkcí čítače taktů čipu: hodnota `cnt` v taktu `base`, jeden krok za `PSC + 1` taktů (časovače jsou na hodinách HCLK, TRM 3.4.1). Mezi **zajímavými tiky** (aktualizace = přetečení, podtečení, obrat středově zarovnaného čítání; shoda s porovnávací hodnotou kanálu ve výstupním režimu) se nic neděje, takže jediná událost plánovače `TIM1_RUN` / `TIM2_RUN` je naplánovaná na nejbližší z nich, na konec mrtvé doby nebo na hranu vstupu čekající ve frontě. Každý přístup ke registru nejdřív dožene časovou osu časovače do taktu přístupu (`process`), takže čtení vidí přesný stav a pořadí událostí nezávisí na plánovači desky.
- **Pořadí v témže taktu:** aktualizace (nahrání stínových registrů) → porovnání s novými hodnotami → mrtvá doba → hrany vstupů.
- **Výstupy** (`OCxREF` → polarita → povolení → `MOE`/`OSSI`/`OISx` → mrtvá doba) budí piny jako alternativní funkci přes `Gpio.setAfLevel` v čase události (jen hrany). Piny kanálů v aktuálním mapování (`AFIO_PCFR1` `TIM1RM`/`TIM2RM`) mají v klidu slabou úroveň 0 (`Gpio.setAfIdle`, A-040).
- **Režimy:** čítání nahoru, dolů, středově zarovnané (CMS 1–3), předdělička s bufferem (`PSC` platí od aktualizace), `ATRLR` s `ARPE`, `CHxCVR` s `OCxPE`, opakovací čítač TIM1 (`RPTCR`), jednorázový režim (`OPM`), `UDIS`, `URS`, `UG`; výstupní komparace (zmrazený, aktivní / neaktivní / přepnutí při shodě, vynucené, PWM 1 a 2), komplementární výstupy `CHxN`, mrtvá doba `DTG` (všechna čtyři pásma, `CKD`), break `BKIN` (úrovňový, `BKE`, `BKP`, `AOE`), záchyt vstupu (přímý, nepřímý, `ICxPSC`, obě hrany `CCxP`+`CCxNP`, `CCxOF`), PWM vstup, enkodér (režimy 1–3), externí hodiny 2 (`ETR`, `ETPS`, `ECE`), podřízené režimy (reset, hradlování, spuštění, externí hodiny 1) s `TS` = `ITR0…3`, `TI1F_ED`, `TI1FP1`, `TI2FP2`, `ETRF`; master (`MMS`: reset, enable, update, compare pulse, `OCxREF`) a kaskáda TIM1 → TIM2 (`ITR0`), TIM2 → TIM1 (`ITR1`); přerušení TIM1 (BRK 34, UP 35, TRG_COM 36, CC 37) a TIM2 (38), úrovňová, znovu po `mret`.
- **Rozhraní pro M12:** `onDmaRequest(source)` (zdroje `TimDma`: UP, CC1…CC4, COM, TRIG; DMAINTENR bit 8 + zdroj) a `onTrigger(source, cycle)` (CC1…CC4 a TRGO jako spouštěče ADC) – zapojí je DMA a ADC.
- Zmrazení časovačů při zastavení desky (A-011): čítač je odvozen z taktů čipu a plánovač stojí, žádný další kód není potřeba.
- Nepodporováno (varování `W-TIM`): viz záhlaví `tim.ts` a A-041.

## Citlivé vstupy a sémantický lookahead (ZADANI.md §6.4)

Časovač je **citlivý vstup** (pravidlo 2) jen u sítí, na které právě něco závisí (`watched()`): `TI1…TI4` kanálů se záchytem (CCxS ≠ 0, CCxE), `TI1`, `TI2` v režimu enkodéru, `TI1`/`TI2` jako spouštěč podřízeného režimu, `ETR` při `ECE` nebo spouštěči `ETRF`, `BKIN` při `BKE`. Hrany se odvozují z **historie sítě** (pravidlo 4, jako EXTI: `advanceInputs`, `plan`, `TIM1_PLAN` / `TIM2_PLAN`, `settle`, `unscannedNs`), nikdy z volání zapisovatele.

| Vstup | Lookahead | Zdůvodnění (TRM) |
|---|---|---|
| záchyt `TIx` (CCxE = 1, CCxS = 01 / 10) | **0** | 10.3.1: hrana zachytí `CNT` do `CHxCVR` a nastaví `CCxIF`/`CCxOF` do několika taktů (synchronizátor, A-040); může probudit CPU přerušením |
| enkodér `TI1`, `TI2` (SMS 1–3) | **0** | 10.3.9: každá hrana mění `CNT` (čitelný CPU) a může vyvolat `UIF` |
| `ETR` (ECE) a spouštěč `ETRF` | **0** | 10.2.2.3: hrana je hodinou čítače |
| spouštěč `TI1F_ED`, `TI1FP1`, `TI2FP2` | **0** | 10.3.8: spuštění / reset / hradlo / hodiny čítače |
| `BKIN` (BKE = 1) | **0** | 10.3.7: break okamžitě vypíná výstupy (mění jiné sítě) |
| síť bez záchytu, enkodéru, spouštěče, ETR a BKIN | neomezuje (∞) | čtení CPU řeší pravidlo 1 |

Hodnota 0 je vždy správná (jen zpomaluje); větší lookahead by u záchytu vyžadoval znalost, že žádný příznak ani výstup nereaguje dřív, což u časovače se spuštěným čítáním neplatí. Vlastní výstupy (PWM) jsou **vlastní události čipu**: `E` pinu je nejbližší `TIM*_RUN` (mez daná periferií, §6.4) a klíč čipu.

## Testy

`tim.test.ts` (registry, čítač, aktualizace, PWM, mrtvá doba, break, záchyt, enkodér, ETR, kaskáda, snímky), `tim-firmware.test.ts` (příklady ch32fun), `tim-multi.test.ts` (záchyt na čipu B, jehož vstup budí PWM čipu A: kauzální = lockstep, zastavení v obsluze s rollbackem), `regmap.test.ts` (mapy registrů pro panel). Benchmark: `docs/BENCHMARKS.md`.
