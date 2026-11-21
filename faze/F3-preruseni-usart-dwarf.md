# Fáze F3: Přerušení, USART, zdrojový kód (M6 – M7)

> Zdroj pravdy je `ZADANI.md`. Odkazy `§x.y` míří do `ZADANI.md`. Před začátkem fáze si přečti celé `ZADANI.md`.

**Cíl fáze:** připravit všechno, co deska s víc čipy (F4) a periferie (F5) potřebují od jednoho čipu: kompletní přerušení včetně EXTI (asynchronní citlivost na vstupy), USART1 vysílající a přijímající přes sítě (dekódování z historie) a zdrojový pohled v UI z DWARF.

---

## M6: Přerušení naplno

**Studuj:** §5.9 (vnořování, VTF, HPE, SLEEPONEXIT), §5.10 (WFE, SCTLR), §6.4 (citlivé vstupy, lookahead), §8; QingKe V2 manuál (PFIC, HPE, VTF), TRM (EXTI, AFIO).

**Úkoly:**
- PFIC kompletně: priority (IPRIOR bity 7:6, bit 7 preempce při vnořování), práh, vnořování (max. 2 úrovně), VTF (2 kanály), IACTR, GISR, SCTLR (SLEEPONEXIT, SEVONPEND, WFITOWFE, SETEVENT) (§5.9, §5.10, §8.1).
- HPE: uložení a obnova registrů při `INTSYSCR.HWSTKEN` (§5.9). Vlastní firmware `firmware/hpe_test` (naked handlery v asembleru s `mret`, HPE + vnoření 2 úrovní; upstream GCC atribut `WCH-Interrupt-fast` nezná).
- WFE a bity `PFIC_SCTLR` (§5.10).
- EXTI + AFIO podle TRM. **EXTI je citlivý vstup** ve smyslu §6.4 (pravidlo 2): hrana se doručuje jako událost v plánovači čipu v čase hrany. U jednoho čipu jde o vstup z UI, generátoru nebo vlastního výstupu, ale rozhraní „citlivý vstup + lookahead jako funkce stavu“ navrhni pro víc čipů už teď.
- Varianta `firmware/variants/vector_free_table_irq_vtf` (`TEST_VTF 1`, generovaná skriptem z originálu na ověřeném commitu).
- `board.json` pro `examples/exti_pin_change_isr`: PD3 budí generátor průběhu.
- Kalibrovaný model: latence přerušení pro všechny způsoby vstupu (tabulka adres, tabulka instrukcí, přímý `mtvec`, VTF), takty HPE, `mret` a probuzení z `wfi`, zpoždění GPIO → EXTI (§5.11.1 body 5–6); předvyplnění z `examples/exti_pin_change_isr/README.md` s odvozením v `docs/TIMING.md`.
- **Kalibrační firmware, etapa 2** (§5.11.3): případy přerušení a vstupů, nová verze `calibration.elf`; do `docs/QUESTIONS.md` „čeká na měření zadavatelem (etapa 2)“. Dodaný protokol importuj a odchylky řeš podle §5.11.4.
- Upřesni a zapiš A-010 (synchronizační zpoždění vstupu) a A-021.
- Všechny nové periferie se `saveState`/`loadState`.

**Hotovo, když:**
- projdou `examples/systick_irq`, `examples/exti_pin_change_isr` (s generátorem; PC1 pulzuje po každé náběžné hraně PD3),
- projde `examples/vector_free_table_irq` beze změny (přímý `mtvec`, handler volaný vlastním výstupem PD3) i varianta `_vtf` (VTF kanál 0),
- projde `firmware/hpe_test` (registry obnovené, vnoření 2 úrovní s prioritami, správné pořadí obsluhy),
- test vnoření dvou úrovní přerušení s prioritami a prahem,
- test SLEEPONEXIT: po `mret` z poslední úrovně čip spí a probudí ho další přerušení,
- test snímku uprostřed obsluhy přerušení (vnořené, s HPE) → identické pokračování,
- případy etapy 2 z `firmware/calibration` běží v emulátoru a odpovídají protokolu etapy 2 (pokud existuje) nebo předpovědi tabulky; latence pin-pin u `exti_pin_change_isr` v kalibrovaném modelu odpovídá zveřejněnému měření pro tutéž variantu obsluhy (§5.11.2: 15–29 taktů podle HPE, umístění obsluhy a prologu), nebo je odchylka zdůvodněná v `docs/TIMING.md`.

Tag `m6`.

---

## M7: USART1 + DWARF `.debug_line` + zdrojový pohled

**Studuj:** §8.2, §6.4 (lookahead jako funkce stavu, přijímače dekódují z historie), §9 (DWARF, LTO), §12 (zdrojový kód); TRM kapitola USART, datasheet (mapování pinů), specifikace DWARF (verze, kterou emituje toolchain ch32fun i PlatformIO).

**Úkoly – USART1:**
- Registry a chování podle TRM (§8.2), mapování pinů včetně remapu přes `AFIO_PCFR1` (USART1_RM1 bit 21 + USART1_RM bit 2).
- TX budí síť po bitech přes plánované události.
- RX **dekóduje z historie budičů** ve vlastních vzorkovacích okamžicích. Odvoď a zdokumentuj **sémantický lookahead RX jako funkci stavu** a projdi všechny příznaky, které by mohly reagovat dřív než RXNE, zejména IDLE (reaguje na nepřítomnost hrany), LBD, NE, FE, ORE (§6.4). Výsledek zapiš do `docs/` a A-017 do `ASSUMPTIONS.md`.
- Přerušení USART přes PFIC.
- Test smyčky TX → RX na jednom čipu (propojení pinů sítí) a s odchylkou frekvence HSI (simulovaná konfigurace).
- Příklad z ch32fun: `examples/uartdemo` (§8.2).

**Úkoly – DWARF a zdrojový pohled:**
- Zjisti verzi DWARF v ELF přeložených toolchainem ch32fun (xPack) i PlatformIO (WCH) a parsuj `.debug_line` (§9). Druhou verzi 4/5 podle §9. Ošetři jednotky z LTO (§9).
- API: adresa → soubor:řádek, soubor:řádek → adresy (pro breakpointy).
- Desktop čte zdrojové soubory (node:path), mapování kořene zdrojů v UI.
- UI: panel zdrojového kódu s aktuálním řádkem a breakpointem na řádek (§12).

**Hotovo, když:**
- `examples/uartdemo` projde a výstup USART na síti PD5 dekódovaný testem odpovídá `Count: N`,
- test: smyčka TX → RX přes síť přenese data správně; při nastavené odchylce HSI za mezí tolerance se objeví chyby rámců (a v rámci tolerance ne),
- test: příznak IDLE se nastaví přesně o jeden rámec po posledním stop bitu a nenastaví se, když přijde další start bit dřív,
- test: mapování adresa ↔ řádek pro blink ELF (`-flto`) i `debug_target` souhlasí s výstupem `riscv-none-elf-addr2line` / `objdump --dwarf=decodedline` (referenční hodnoty uložené v testu),
- v UI je při zastavení vidět aktuální řádek C kódu a breakpoint na řádek funguje.

Tag `m7`.
