# Návrh M17+: další čipy, různé čipy na jedné desce, časová osa a interaktivní nápověda

> **Stav: zapracováno do ZADANI.md verze 3.0** (2026-12-06, fáze F8–F10). Tento dokument zůstává jako rešerše a zdůvodnění; při rozporu platí `ZADANI.md`.
>
> Podklad pro rozhodnutí zadavatele (ZADANI.md §14: „Před M17 předlož zadavateli návrh pořadí a rozsahu“). Vznikl 2026-12-06, když F7 (M16) čeká na hardware. **Nic z toho není implementované** a nic nemění zadání, dokud to zadavatel neodsouhlasí. Fakta z internetu jsou v sekci Zdroje. Co jsem neověřil, je označené „neověřeno“.

## 0. Rozhodnutí zadavatele (2026-12-06)

- Kroky 1–4 z doporučeného pořadí (sekce 6) se udělají **před M16**, dokud nepřijde HW. Rozdělení do fází je v sekci 6.
- Cizí architektury (G) se zatím neplánují.
- Zadavatel bude mít jen CH32V003. Otázka: mohou si uživatelé po světě kalibrovat své čipy sami? Odpověď je v 4 (I).
- Obava, že rozdílové kontrolní body zpomalí pohyb na časové ose: vyřešeno v 4 (B). Body budou **samostatné, ne řetězené**.
- Pouzdro čipu: viz 3.5.

## 1. Shrnutí

1. **Nejlevnější rozšíření je rodina CH32V00x** (CH32V002, V004, V005, V006, V007, CH32M007) a **CH641**. Mají stejné jádro nebo jeho nejbližšího příbuzného, stejnou paměťovou mapu a většinu periferií na stejných adresách. CH32V00x má jádro QingKe V2C, což je V2A plus násobení (Zmmul), RAM 4–8 KB a flash až 62 KB. CH641 má přímo jádro V2A jako CH32V003.
2. **Různé čipy na jedné desce architektura už unese.** Každý čip má vlastní převod takty ↔ čas (vlastní `freqHz`), pořadí určuje klíč `(čas, index, pořadí)` a sítě i kauzální plánovač na instrukční sadě nezávisí. Chybí jen jedna věc: popis čipu jako **data** místo konstant v kódu (dnes `bus/memmap.ts` a dalších 11 souborů v `core`).
3. **Časová osa:** kontrolní bod dnes stojí ≈ 21 KiB na čip. Změřil jsem, z čeho se skládá: ≈ 20 KiB jsou **registry periferií uložené jako objekty s čísly**, RAM jsou jen 2 KiB. U větších čipů roste hlavně tato část. Kompaktní binární stav a ukládání jen změněných stránek RAM by u CH32V003 prodloužily dosah záznamu odhadem 4–6× a u velkých čipů ho udělaly vůbec použitelným (tabulka v 3.2).
4. **Inovace s největším přínosem** (sekce 4):
   - (A) popis čipu generovaný z hlaviček ch32fun,
   - (B) kompaktní a rozdílové kontrolní body,
   - (C) **DiffTest proti skutečnému čipu** přes WCH-LinkE, navazuje na F7,
   - (D) **kontrola elektrických pravidel desky (ERC)**: napěťové úrovně, chybějící pull-upy, pin v pouzdře,
   - (E) **import zapojení z KiCadu**,
   - (F) uživatelské součástky jako **WASM moduly** s deterministickým snímkem,
   - (G) volitelně cizí architektury (AVR, RP2040) přes existující emulátory v TypeScriptu.
5. **Interaktivní nápověda** (sekce 5) jde udělat hned a nezávisle na čipech. Jsou to dvě části: průvodce v aplikaci, který krok splněné lekce sám pozná podle stavu emulátoru, a **dokumentace s živým emulátorem v prohlížeči**. Jádro v prohlížeči už běží (`apps/desktop/src/renderer/src/mockHost.ts` vytváří `Board` přímo v rendereru).

## 2. Kandidátní čipy (rešerše)

Náročnost je odhad práce v tomto projektu: **S** = dny, **M** = jeden milník, **L** = víc milníků, **XL** = nedoporučuji.

| Čip | Jádro / ISA | Takt | Flash / SRAM | Navíc proti CH32V003 | Příkladů v ch32fun | Náročnost |
|---|---|---|---|---|---|---|
| **CH32V003** (dnes) | V2A / RV32EC + XW | 48 MHz | 16 K / 2 K | — | 68 (`examples/`) | — |
| **CH32V002** | V2C / RV32EmC | 48 MHz | 16 K / 4 K | Zmmul, ADC 12 bit / 3 Msps (V003: 10 bit) | 5 (`examples_x00x/`) + část společných | **S–M** |
| **CH32V004 / V005** | V2C / RV32EmC | 48 MHz | 32 K / 6 K | V005: USART2, OPA | tamtéž | **M** |
| **CH32V006 / V007** | V2C / RV32EmC | 48 MHz | 62 K / 8 K (V006 i 16 K / 4 K) | GPIOB (až 31 GPIO), TIM3 („streamlined timer“), USART2, dotyková tlačítka (TKEY), OPA, V007 2 komparátory | tamtéž | **M** |
| **CH32M007** | V2C / RV32EmC | 48 MHz | 62 K / 8 K | jako V007 a budiče pro motory (HO1/2/3 v blokovém schématu RM) | — | **M–L** |
| **CH641** | V2A / RV32EC | 48 MHz | 16 K / 2 K | USB PD PHY, BC1.2, napájení 4–12,6 V | `ch641hw.h` | **M** (bez PD protokolu), PD = L |
| CH32X033 / X035 | V4C / RV32IMAC | 48 MHz | 62 K / 20 K | USB FS host/device, USB PD, 32 registrů, celé M a A | 20 (`examples_x035/`) | **L** |
| CH32L103 | V4C / RV32IMAC | 96 MHz | 64 K / 20 K | CAN FD, PD, nízká spotřeba, 1,8–3,6 V | 2 | **L** |
| CH32V203 | V4B / RV32IMAC | 144 MHz | 32–256 K / 10–64 K | USB FS, CAN, 4 časovače, 2 ADC, až 4 USART | 12 (`examples_v20x/`) | **L** |
| CH32V303/305/307/317 | V4F / RV32IMAFC | 144 MHz | až 256 K / 64 K (dělení flash/RAM volitelné) | FPU, USB HS, Ethernet (V307), DVP | 26 (`examples_v30x/`) | **L–XL** |
| CH570/572, CH58x, CH59x | V3C/V4A / RV32IMAC | — | až 448 K / 128 K | rádio BLE | 25 (`examples_ch5xx/`) | **XL** (rádio) |
| CH32H417 | V5F + V3F (dvě jádra) | — | 960 K / 512 K+ | dvoujádro, TCM | 5 | **XL** |

Poznámky z rešerše:
- RM CH32V00x (V1.6, kap. Overview): „QingKe V2C core, supports the RV32EmC instruction set“; „m“ je jen podmnožina násobení z rozšíření M (`mul`, `mulh`, `mulhsu`, `mulhu`, bez dělení). Vnoření přerušení a hardwarový zásobník mají 2 úrovně (kap. 6). ADC: „12-bit … up to 8 external channels and 2 internal channels … up to 3Msps“ (kap. 9).
- ch32fun překládá V00x jako `-march=rv32ec_zmmul -mabi=ilp32e` (`ch32fun.mk:76–81`) a paměť bere z `ch32fun.ld` (`TARGET_MCU_LD` 5/6/7). Báze periferií jsou v `ch32x00xhw.h:655–697` shodné s CH32V003. Přibyly `TIM3_BASE` (APB1 + 0x0800), `USART2_BASE` (APB1 + 0x4400), `GPIOB_BASE` (APB2 + 0x0C00) a `OPA_BASE` (AHB + 0x4000).
- Rozšíření XW mají podle tabulky jader V2A, V2C i V4C/V4F. U V4B se zdroje rozcházejí (neověřeno). ch32fun ho stejně nepoužívá (upstream GCC).
- QEMU fork `lintel/qemu-ch32v` emuluje hlavně CH32V307/V317 a CH32V003 má jen jako zástupný model s jádrem V2C. Prohlížečový „TIF Sandbox“ uvádí CH32V003 jako cíl RV32EC. Ani jeden nemá desku s více čipy na společné časové ose ani ladění pozpátku. **Tohle zůstává hlavní odlišení tohoto emulátoru.**

**Doporučení:** jako první CH32V006, protože pokrývá V002–V007 (podmnožiny). Pak CH641 a čipy V4 (CH32X035, potom CH32V203) až podle toho, co chce zadavatel stavět. Rádiové čipy a dvoujádrový H417 nedoporučuji.

## 3. Co začlenění znamená

### 3.1 Kód

| Oblast | CH32V00x / CH641 | Čipy V4 (X035, L103, V203, V30x) |
|---|---|---|
| Paměťová mapa | velikosti flash/RAM z popisu čipu; cache dekódovaných instrukcí podle velikosti (62 K flash = 31 744 položek) | totéž a další oblasti |
| Dekodér a horká smyčka | Zmmul: 4 instrukce. `mul` = `Math.imul`, horní polovina rozkladem na 16bitové části (bez `BigInt`, §5.7). Šablona `dispatch.template.txt` vygeneruje variantu pro každou ISA, takže CH32V003 nic nezpomalí. | 32 registrů (RV32I), celé M včetně dělení, A (`lr`/`sc`, AMO; na jednom jádře jednoduché). V4F navíc F: `Math.fround` stačí pro zaokrouhlení k nejbližšímu, **jiné režimy zaokrouhlení a příznaky `fflags` jsou v JS pracné** (riziko). |
| Přerušení, CSR | stejný PFIC, 2 úrovně HPE, další čísla přerušení | PFIC V4 (víc kanálů, 4 kanály VTF), další CSR → manuál QingKe V4 |
| Periferie | GPIOB = další instance, USART2 = druhá instance; ADC 12 bit (rozdíly v registrech ověřit v RM); nové: TIM3 (zjednodušený časovač), TKEY, OPA/CMP (OPA je dnes mimo rozsah, s analogovou hodnotou sítě jde udělat jako ideální prvek) | USB, CAN, RTC/BKP, víc časovačů a ADC; **USB je samostatný velký celek** |
| GDB | jako dnes (16 registrů) | popis cíle pro 32 registrů a FPU, panel registrů v UI |
| Časování | V2C nemá změřenou tabulku: do měření instrukční model nebo kopie tabulky V2A se `source: estimate`. Kalibrační firmware jde přeložit i pro V00x. | každé jádro vlastní tabulka a vlastní měření (čip v ruce) |

### 3.2 Paměť časové osy

Změřeno teď (`Machine.saveState` po 20 ms `blink`, `estimateBytes`): periferie ≈ 20,4 KiB (PFIC 2,7; GPIO 2,4 na port; TIM 2,0; DMA 1,0; ADC 1,0; USART 0,7; I2C 0,6; SPI 0,4), RAM 2,0 KiB, CPU 1,2 KiB, plánovač a čas ≈ 1,2 KiB. Flash je sdílená mezi body a nepočítá se.

Odhad dosahu záznamu při výchozím rozpočtu 64 MiB a bodu každých 10 ms. Dnešní stav je spočítaný z ceny instancí výše. Sloupec „po (B)“ je odhad pro kompaktní stav s RAM po stránkách a potvrdí ho až měření:

| Čip | RAM | kontrolní bod dnes | dosah dnes (1 čip) | po (B), odhad | dosah po (B) |
|---|---|---|---|---|---|
| CH32V003 | 2 K | ≈ 21–25 KiB | ≈ 30 s | 3–5 KiB | 2–3 min |
| CH32V006 | 8 K | ≈ 36 KiB | ≈ 18 s | 4–10 KiB | 1–2,5 min |
| CH32V203 (C8) | 20 K | ≈ 62 KiB | ≈ 10 s | 6–20 KiB | 0,5–2 min |
| CH32V307 | 64 K | ≈ 125 KiB | ≈ 5 s | 10–70 KiB | 15 s–1 min |

Dosah klesá úměrně počtu čipů. Historie sítí (21 B na změnu) na typu čipu nezávisí. Flash zapisovaná za běhu (emulace EEPROM) dnes znamená kopii celé flash. U 256 K flash je potřeba kopie jen změněných stránek (copy-on-write).

### 3.3 Výkon

Jedna instance dnes vykoná 23–26 MIPS v kalibrovaném modelu a 56–57 MIPS v instrukčním (BENCHMARKS.md, M6/M7). Čipy na 48 MHz (V00x, CH641, X035) poběží jako CH32V003, tedy ≈ 0,5× reálného času, při spánku rychleji. **Čipy na 144 MHz** (V203, V30x) zhruba 0,2× (kalibrovaný) až 0,4× (instrukční) reálného času, když nespí. Pro ladění to stačí, pro dlouhé série je to brzda. Náměty na zrychlení jsou v sekci 4 (H).

### 3.4 Různé čipy na jedné desce

**Ano, je to přirozené rozšíření.** Už dnes funguje vlastní frekvence každého čipu (§6.2), klíč pořadí nezávislý na typu čipu, sítě, kauzální plánovač s lookaheadem odvozeným z periferií, GDB server pro každý čip a soubor relace s otisky ELF. Chybí:
- pole `part` u čipu v `board.json` (např. `"CH32V006F8P6"`), které vybere popis čipu včetně pouzdra a dostupných pinů,
- napěťová doména čipu a kontrola úrovní na síti (viz ERC, 4 D),
- verze formátu snímků a relací se zvýší, protože snímek nese typ čipu.

Pro vývoj skutečných kombinací bude užitečné zejména:
- CH32V003 jako levné „uzly“ a CH32X035 nebo V203 jako „brána“ s USB,
- CH641 jako řízení napájení USB PD,
- smíšené napájení: L103 má 1,8–3,6 V, V00x 2,0–5,5 V a CH641 má vstup 4–12,6 V.

### 3.5 Pouzdro čipu

**Pouzdro je pro uživatele důležité, emulovat jen „plný“ CH32V003 nestačí.** Datasheet CH32V003 (V1.1, tab. 2-1 a obr. pouzder, `~/refs/ds.txt`):

| Pouzdro | Typ | GPIO | Chybí proti TSSOP20 | Sdružené vývody |
|---|---|---|---|---|
| TSSOP20 / QFN20 | F4P6 / F4U6 | 18 | — | — |
| SOP16 | A4M6 | 14 | PD0, PC5, PD2, PD3 | — |
| SOP8 | J4M6 | 6 vývodů | většina | **vývod 1 = PD6 + PA1**, **vývod 8 = PD1 (SWIO) + PD4 + PD5** |

U SOP8 jsou některé GPIO na čipu **spojené na jeden vývod**. Firmware, který na J4M6 použije UART TX na PD5, má TX na stejném vývodu jako SWIO a PD4. Dva GPIO nastavené jako výstupy s různou hodnotou tam znamenají zkrat uvnitř pouzdra. Na desce TSSOP20 takový firmware funguje a na SOP8 ne. Přesně tyhle chyby má emulátor odhalit.

Návrh:
- Popis čipu (A) obsahuje pouzdra: vývod → seznam GPIO. Sdružené GPIO tvoří **jednu vnitřní síť**, takže konflikt hlásí stávající detekce zkratu.
- `part` v `board.json` vybere pouzdro. Výchozí je TSSOP20, takže stávající desky fungují beze změny.
- ERC (D) upozorní na pin, který v pouzdře není vyvedený, a na 5V úroveň na pinu, který podle datasheetu není 5V tolerantní (FT mají jen PC1, PC2, PC5, PC6).
- Pohled na desku v UI ukáže skutečné vývody pouzdra.

**KiCad to vyřeší přirozeně.** Ve schématu je vždy konkrétní symbol a pouzdro, takže import netlistu (E) dá čip se správným `part` a sítě po vývodech. Převod vývod → GPIO bere emulátor ze svého popisu čipu (z datasheetu), ne z knihovny KiCadu, takže nezávisí na kvalitě konkrétního symbolu. Symboly WCH v oficiální knihovně KiCadu jsou zatím jen ve formě návrhů na začlenění (neověřeno, zda přijatých); stačí ale i komunitní symbol se správným názvem dílu.

## 4. Inovativní řešení

**(A) Popis čipu jako data, generovaný z ch32fun.** Skript přečte `ch32x00xhw.h`, `ch32fun.ld` a `ch32fun.mk` (báze periferií, čísla přerušení, velikosti paměti, `-march`) a vytvoří `chips/<part>.json`. Ručně se doplní jen to, co v hlavičkách není: pouzdro → piny a remapování, typ a varianta periferie. `Machine` se z popisu sestaví. CH32V003 se převede jako první a všechny testy musí zůstat zelené se stejnými výsledky. Výhoda: každý další čip je hlavně data a odkaz na zdroj je u každého čísla, jak chce §0.

**(B) Kompaktní kontrolní body se sdílenými stránkami.**
- (1) Periferie ukládají registry do jednoho `Uint32Array` místo objektu s klíči (dnes ≈ 20 KiB → odhad 1–3 KiB).
- (2) RAM po stránkách 256 B se „špinavým“ bitem. Nastavuje se tam, kde zápis do SRAM už dnes zneplatňuje cache dekódovaných instrukcí (`bus/bus.ts:175`), takže rychlá cesta nic nového nepočítá.
- (3) Flash stejně, po stránkách.

**Každý kontrolní bod je samostatný a úplný**, žádné řetězení rozdílů. Bod drží úplnou tabulku odkazů na všechny stránky. Nezměněná stránka se nekopíruje, bod jen odkazuje na stejný neměnný blok jako předchozí bod (sdílení jako u copy-on-write snímků souborových systémů). Úspora paměti je tedy stejná jako u rozdílů, ale **obnova je jedno zkopírování stránek z tabulky** (2–64 KB, mikrosekundy) a **nikdy neskládá řadu bodů**. Odstranění bodu při ředění uvolní jen stránky, na které už nic neodkazuje.

**Pohyb na časové ose se tím zrychlí.** Dnes skok (krok zpět, posuvník) stojí 27–47 ms (BENCHMARKS.md, M15). Skoro všechno z toho je **přehrání** z nejbližšího bodu do cíle (až 10 ms emulovaného času), obnova je zanedbatelná. Menší body dovolí při stejném rozpočtu hustší rozestup, např. 1–2 ms místo 10 ms, takže přehrání bude 5–10× kratší. Adaptivní ředění už existuje: blízká minulost zůstane hustá a vzdálená řidší. Měřítko úspěchu: dosah záznamu, doba skoku a cena za běhu v BENCHMARKS.md.

Řádkový krok zpět přes dlouhou smyčku (omezení v REVERSE.md) se tím zrychlí, ale nevyřeší: pořád jde o miliony kroků.

**(C) DiffTest proti skutečnému čipu (až přijde HW).** Technika z vývoje procesorů (DiffTest v projektu XiangShan): stejný firmware běží na čipu a v emulátoru a po každém kroku se porovná stav. Přes WCH-LinkE a debug rozhraní (minichlink umí zastavit, krokovat a číst registry i paměť) emulátor krokuje čip a sebe. Při první odchylce se zastaví a ukáže instrukci, registr a periferii. Je to pomalé (ms na krok), ale pro krátké sekvence a čtení registrů periferií po resetu ideální. **Každý nový čip se tak ověří levně:** stačí kus čipu, ne ruční kontrolní seznamy. Navazuje na M16 a `hwcheck`; rozsah M16 tím nemění, šlo by o samostatný nástroj.

**(D) Kontrola elektrických pravidel desky (ERC).** Jako ERC v KiCadu, ale nad `board.json` a **za běhu podle skutečné konfigurace pinů**. Kontroluje:
- výstup 5 V do vstupu čipu s doménou 3,6 V,
- open-drain síť (I2C) bez pull-upu,
- pin, který ve zvoleném pouzdře neexistuje,
- EXTI na plovoucím vstupu,
- dva push-pull výstupy (zkrat už hlásíme).

Je to levné (pravidla nad sítěmi) a míří přesně na chyby, které se jinak najdou až na DPS.

**(E) Import zapojení z KiCadu.** Netlist (`.net`, S-výrazy) → `board.json`: symboly čipů podle pole `part`, součástky podle hodnoty nebo vlastního pole (LED, tlačítko, pull-up, I2C zařízení). Navrhne se schéma, spustí se na něm firmware a sweep. To je „vývoj hardwarových kombinací“ dotažený do konce. Souvisí s položkou „editace desky v UI“ z §14.

**(F) Uživatelské součástky jako WASM moduly.** Model externího čipu (senzor, ESP-AT modem na UARTu, budič motoru) napsaný v C nebo Rustu a přeložený do WebAssembly, podobně jako „Custom Chips“ ve Wokwi. Rozdíl: **snímek modulu je kopie jeho lineární paměti**, takže je serializovatelný a deterministický zdarma, pokud modul nedostane hodiny ani náhodu (importy jen přes API desky). Ladění pozpátku a soubory relací tak budou fungovat i pro cizí modely. Rozhraní je to stávající rozhraní součástky (budič/čtenář sítí, vlastní události, lookahead).

**(G) Cizí architektury (volitelné).** `avr8js` (AVR, ATmega/ATtiny) a `rp2040js` (RP2040, Cortex-M0+) jsou emulátory v TypeScriptu pod licencí MIT. Adaptér `Machine` by je zapojil do sítí a na časovou osu. Podmínka: jejich stav musí jít serializovat (vestavěné uložení a obnovu jsem v nich nenašel, takže by to znamenalo fork nebo úpravu). ESP32 v JS emulátor nemá. Spojení s QEMU by porušilo determinismus. Doporučuji jen tehdy, když zadavatel opravdu kombinuje WCH s AVR nebo RP2040.

**(H) Rychlost pro čipy na 144 MHz.** (1) Rozpoznání čekacích smyček na SysTick (přeskok času jako u `wfi`), (2) překlad základních bloků do JS funkcí (cache se neukládá do snímku, determinismus zůstává). Obojí je interní změna bez vlivu na chování a obojí zrychlí i CH32V003.

**(I) Kalibrace uživateli a sdílené tabulky časování.** Ano, jde to a hodí se to k tomu, že emulátor bude používat hodně lidí s různými čipy. Uživatel potřebuje totéž co zadavatel: čip a WCH-LinkE.
- Příkaz `emu calibrate --part CH32V006F8P6` vybere předpřeložený kalibrační firmware pro danou rodinu, nahraje ho přes `minichlink`, zachytí výstup, provede import (`calibration-import.mjs`) a **validační test** (emulátor s novou tabulkou musí dát stejný protokol). Výsledek je tabulka s hlavičkou (díl, verze firmwaru, otisk) a protokol.
- Tabulky se sdílí jako soubory (veřejný repozitář tabulek nebo příloha k chybě). Emulátor vybírá tabulku podle `part`. Otisk tabulky už je v souboru relace (§7.4), takže každý běh zůstane přesně opakovatelný.
- **Víc měření od víc lidí je lepší než dva kusy u zadavatele:** z protokolů různých kusů jde spočítat medián a skutečný rozptyl (`tolerance`) pro režim variací.
- **Mez:** automaticky jde jen „jen data“ (§5.11.4). Když jiné jádro (třeba V4) ukáže jev, který struktura modelu nevyjádří, import to nahlásí jako nesoulad struktury a rozšíření modelu dál schvaluje zadavatel. Uživatel tedy kalibraci provede sám, ale nový typ jádra poprvé vyžaduje analýzu.
- Totéž platí pro `hwcheck` (ověření předpokladů) a DiffTest (C): uživatel spustí, výsledek pošle.
- UID čipu v hlavičce protokolu je sériové číslo čipu, ne osobní údaj. Při sdílení ho jde nahradit otiskem.

## 5. Interaktivní nápověda pro nové uživatele

**V aplikaci: průvodce nad připravenými příklady.**
- Panel „Průvodce“ s lekcemi. Lekce je soubor dat: `board.json` + předpřeložené ELF + kroky.
- Krok má text, kotvu v UI (`data-tour="breakpoint-gutter"`), na kterou se zvýrazní, a **podmínku splnění nad stavem desky**, například „čip zastaven na řádku 14 `blink.c`“ nebo „na PD0 proběhly 4 hrany“. Průvodce tak pozná, že uživatel krok udělal, a sám pokračuje.
- Determinismus (semínko) zaručí, že lekce dopadne u všech stejně. **Každá lekce je zároveň test**: projde ji automat přes stejné API a nápověda tak nezastará.
- Kontextová nápověda: tlačítko `?` u každého panelu otevře příslušnou stránku dokumentace. U registrů periferií je odkaz na kapitolu TRM (popisy bitů už jsou v `peripherals/regmap.ts`).

**Mimo aplikaci: dokumentace s živým emulátorem.**
- Web s dokumentací ve VitePressu (Vue, sedí do stacku).
- Na stránce běží **skutečné jádro emulátoru v prohlížeči**: blink, printf, logický analyzátor, krok zpět, bez instalace. Že to jde, dokládá `mockHost.ts`.
- Stejný web se přibalí do aplikace (menu Nápověda, offline).
- Obrázky a čísla v návodech se generují z běhu, takže odpovídají verzi.

**Návrh lekcí:**
1. blink a printf,
2. breakpoint, krok, registry, paměť,
3. tlačítko, EXTI a logický analyzátor,
4. dva čipy na UARTu (`uart_ping`),
5. krok zpět a reverse continue,
6. profil `standalone` a semínka (chyba z neinicializované RAM),
7. série `emu run` a `emu sweep`,
8. VS Code a PlatformIO.

## 6. Doporučené pořadí

Podle §14 přichází M17+ až po M16. Zadavatel může rozhodnout, že se část udělá dřív, protože M16 čeká na HW. Návrh:

| Krok | Obsah | Závisí na HW | Přínos |
|---|---|---|---|
| 1 | Interaktivní nápověda: průvodce v UI (lekce 1–5) a dokumentace s živým emulátorem | ne | noví uživatelé hned |
| 2 | (B) Kompaktní a rozdílové kontrolní body | ne | 4–6× delší záznam už pro CH32V003; předpoklad větších čipů |
| 3 | (A) Popis čipu jako data, CH32V003 převedený beze změny chování | ne | základ pro další čipy |
| 4 | CH32V006 (pokryje V002–V007): Zmmul, GPIOB, USART2, TIM3, ADC 12 bit; deska V003 + V006; (D) ERC | jen pro kalibraci V2C | první heterogenní deska |
| 5 | (C) DiffTest přes WCH-LinkE | **ano** | rychlé ověření každého čipu |
| 6 | Další položky §14 (RS-485, WS2812, most UART do PC, OPA) a (E) import z KiCadu | ne | skutečné zapojení |
| 7 | Čipy V4 (CH32X035, CH32V203), bez USB, pak USB jako samostatný celek; (H) zrychlení | pro kalibraci | „brány“ s USB |
| — | (F) WASM součástky, (G) AVR/RP2040 | ne | podle potřeby zadavatele |

### 6.1 Rozdělení kroků 1–4 do fází (návrh)

| Fáze | Milník | Obsah | Hotovo, když (zkráceně) |
|---|---|---|---|
| **F8 Nápověda** | M17 | Průvodce v aplikaci: lekce jako data, kotvy v UI, podmínky splnění nad stavem desky; lekce 1–5; každá lekce je automatický test | lekce projde automat i člověk (ruční ověření zadavatelem) |
| | M18 | Dokumentace (VitePress) s živým emulátorem v prohlížeči, přibalená do aplikace offline; kontextové `?` u panelů | stránky s živým emulátorem se sestaví v CI, odkazy z UI vedou na správné stránky |
| **F9 Časová osa a popis čipu** | M19 | (B) samostatné kontrolní body se sdílenými stránkami, kompaktní stav periferií, hustší výchozí rozestup | skok na časové ose ≥ 5× rychlejší a dosah ≥ 4× delší při stejném rozpočtu (BENCHMARKS.md); všechny testy beze změny |
| | M20 | (A) popis čipu jako data (generátor z ch32fun), CH32V003 převedený beze změny chování; pouzdra (3.5) se sdruženými vývody; základ ERC (D) | všechny dosavadní testy zelené; deska s J4M6 hlásí konflikt na vývodu 8 |
| **F10 Rodina CH32V00x** | M21 | Jádro V2C (Zmmul), paměť, PFIC se 2 úrovněmi, CH32V002 s firmwary z `examples_x00x` | testy instrukcí proti referenci, příklady x00x běží |
| | M22 | Periferie V006/V007: GPIOB, USART2, TIM3, ADC 12 bit, TKEY, OPA/CMP | testy registrů podle RM, příklady |
| | M23 | Deska s CH32V003 + CH32V006, ERC napěťových domén, `part` v UI a CLI | integrační test smíšené desky, lockstep = kauzální |
| | M24 | (I) `emu calibrate` a výběr tabulky podle `part` (kalibrační firmware i pro V00x) | celý postup ověřený na emulátoru jako „čipu“; na HW až s M16 |

Poznámky:
- F7 (M16) zůstává, jak je, a udělá se, až přijde HW. Číslování tagů pak není souvislé (m17 dřív než m16). Pravidlo v CLAUDE.md („poslední tag mN → M(N+1)“) je potřeba změnit na „první milník v tabulce §14 bez tagu, jehož předpoklady jsou splněné“.
- M24 je navíc proti krokům 1–4 (odpověď na otázku o kalibraci). Když ho zadavatel nechce teď, přesune se za M16.

### 6.2 Jak to zapsat do zadání

Navrhuji **nevytvářet druhé samostatné zadání**, ale vydat **ZADANI.md verze 3.0** jako jediný zdroj pravdy:
- nová sekce **„Cílový stav“** na začátku: kam projekt směřuje po všech fázích (více typů čipů, pouzdra, kalibrace uživateli, nápověda). Agent každé fáze tak ví, co přijde, a nevyrobí řešení, které by se pak přepisovalo,
- **invarianty platné hned**, i když funkce přijde později. Například: nový kód nesmí přidávat konstanty konkrétního čipu (velikosti paměti, báze), stav periferií se ukládá kompaktně, UI prvky dostávají kotvy `data-tour`,
- nové sekce pro popis čipu, pouzdra, ERC, formát kontrolních bodů, nápovědu a kalibraci uživateli, a úprava §14 (fáze F8–F10),
- soubory `faze/F8-napoveda.md`, `faze/F9-casova-osa-cipy.md`, `faze/F10-ch32v00x.md`. Každý bude mít oddíl „Na co myslet kvůli dalším fázím“,
- záznam v `ZMENY.md` a úprava `CLAUDE.md` (určení aktuálního milníku, přehled fází).

Pravidlo „přečti celé ZADANI.md před každou fází“ zůstane. Zadání naroste odhadem o 15–20 %.

## Zdroje

- ch32fun, commit `6fb28a8` (lokální klon): `ch32fun/ch32fun.mk:70–99, 101–180`, `ch32fun/ch32fun.ld:1–135`, `ch32fun/ch32x00xhw.h:643–697`, adresáře `examples*`.
- CH32V00X Reference Manual V1.6: https://ch32-riscv-ug.github.io/CH32V006/datasheet_en/CH32V00XRM.PDF (Overview, kap. 6, 9, 13, 17).
- Srovnání rodiny CH32V00x: https://github.com/ch32-riscv-ug/CH32V006/blob/main/README.md
- CH641: https://github.com/openwch/ch641, datasheet (čínsky) https://atta.szlcsc.com/upload/public/pdf/source/20251203/980BFF5CEEC799F005853C8F52FC65C4.pdf
- CH32X035: https://github.com/ch32-riscv-ug/CH32X035 · CH32L103: https://github.com/ch32-riscv-ug/CH32L103 · CH32V20x: https://github.com/ch32-riscv-ug/CH32V20x · CH32V307: https://github.com/ch32-riscv-ug/CH32V307
- Jádra QingKe a XW: https://muxup.com/2023q1/commercially-available-risc-v-silicon, https://github.com/ch32-rs/ch32-data, QingKe V4 manual http://gbgmv.se/dl/pdf/md307/QingKeV4_Processor_Manual.pdf
- Existující emulátory: https://github.com/lintel/qemu-ch32v, https://sandbox.tiflabs.in/esp32-c3-simulator/
- Wokwi Custom Chips (WASM): https://docs.wokwi.com/guides/custom-chips-to-wasm
- avr8js (MIT): https://github.com/wokwi/avr8js · rp2040js (MIT): https://www.github.com/wokwi/rp2040js
- Rozdílové kontrolní body a ladění pozpátku: TTVM https://www.usenix.org/legacy/event/usenix05/tech/general/king/king_html/index.html, SimuBoost (KIT) https://os.itec.kit.edu/3414.php
