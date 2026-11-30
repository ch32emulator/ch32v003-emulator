# Postup ručního ověření Q-011 (M11 a M12: panel Peripherals, PWM, záchyt, posuvník ADC)

**Provedeno zadavatelem 2026-11-30: A i B prošly celé (viz Q-011 v `docs/QUESTIONS.md`).** Odhad: 20 minut. Co se ověřuje: aplikace (Electron) ukazuje totéž, co už agent viděl v běžném prohlížeči (mock): dekódované registry časovače a ADC, průběhy PWM, záchyt na druhém čipu a změnu analogového napětí posuvníkem. Výsledek se zapíše do `docs/QUESTIONS.md` (Q-011) a podle něj se nastaví tagy `m11` a `m12`.

## 0. Příprava (jednou)

```bash
cd ~/ch32v003
git status -sb          # očekávané: větev f5, bez změn
pnpm install            # jen když je čerstvý klon
```

Každý běh níže spouští aplikaci z kořene repozitáře. Pod Linuxem s AppArmor (Electron se nespustí kvůli sandboxu) přidej `EMU_NO_SANDBOX=1` před `pnpm dev`. Aplikaci ukonči zavřením okna (utility proces se ukončí s ním).

---

## A. M11: dva čipy, PWM a záchyt (`tim-capture.json`)

```bash
EMU_NO_SANDBOX=1 EMU_BOARD=$PWD/docs/boards/tim-capture.json pnpm dev
```

| # | Akce | Očekávání | OK |
|---|---|---|---|
| A1 | Po otevření okna se podívej na pohled na desku | dva čipy **A** a **B**, drát `PWM` (A.PC6 ⟷ B.PD2) a `CH1N` (A.PC3), v liště profil `dev` a semínko | ☑ |
| A2 | Klikni **Run**; počkej 1–2 s | stav čipů „running“, čas desky roste | ☑ |
| A3 | Vyber čip **A**. V panelu **Peripherals** vyber **TIM1**, zaškrtni **live** | `CTLR1 = 0x0001 (CEN)`, `PSC = 9`, `ATRLR = 10000`, `CH1CVR = 5000`, `CCER = 0x000f (CC1E CC1P CC1NE CC1NP)`, `CHCTLR1: OC1M = PWM 1`, `BDTR` = `0x80xx` s polem `MOE` a `DTG` (hodnota DTG se mění po 20 ms), `CNT` se mění mezi čteními | ☑ |
| A4 | Dole **Logic analyzer → show**; zaškrtni sítě `PWM` a `CH1N`, okno **10 ms** | `PWM`: perioda **2,083 ms**, střída 50 %. `CH1N`: opačný průběh s malou mezerou mezi aktivními stavy (mrtvá doba) | ☑ |
| A5 | Přepni na čip **B**, **Peripherals → TIM1**, **live** (tabulka se ukáže hned a obnovuje se 4× za sekundu i za běhu; když emulátor neodpovídá, pod hlavičkou panelu je hláška „no answer from the emulator yet“) | `CHCTLR1: CC1S = input TIx, CC2S = input TIy`, `CCER: CC1E CC2E CC2P`, `DMAINTENR: CC1IE CC2IE`, `ATRLR = 65535`, `PSC = 47`; `INTFR` občas `CC1IF`/`CC2IF` | ☑ |
| A6 | V **Console** čipu B (ukazuje jen posledních ≈ 8 000 znaků, nahoře je „older output hidden“, **show all** ukáže všechno až do 100 000 znaků; UI při tom nesmí zpomalovat, poměr „emulated / real“ v liště zůstává přibližně stálý, v Electronu s dvěma čipy zhruba 0,1×, protože oba čipy běží ve smyčkách `Delay_Ms`) | přibývají řádky `capture 1 <číslo>` a `capture 0 <číslo>` střídavě; rozdíl `capture 0` − předchozí `capture 1` je **1041–1042** (50 000 taktů / 48 MHz v µs); vzestupná → vzestupná ≈ 2083 | ☑ |
| A7 | **Pause** | do desetin sekundy oba čipy „halted“ a v liště „stopped, waiting for UI“; panel Peripherals u A i B se obnoví a hodnoty se už nemění | ☑ |
| A8 | Na čipu B klikni **⧉ detach** | otevře se samostatné okno čipu B, **Peripherals** je i v něm (Refresh funguje); zavřením okna se panel vrátí | ☑ |
| A9 | **Warnings** | žádné `W-TIM` a žádné `W-GPIO-AF` (PC3, PC6 jsou piny TIM1: dřív se při resetu TIM1 přes `RCC_APB2PRSTR` na okamžik uvolnily, opraveno v Q-011) | ☑ |

Selhání poznamenej s číslem kroku a tím, co je vidět (u A3 hodnoty registrů, u A6 řádky konzole).

---

## B. M12: ADC s posuvníkem (`adc-pot.json`)

Předchozí aplikaci zavři a spusť:

```bash
EMU_NO_SANDBOX=1 EMU_BOARD=$PWD/docs/boards/adc-pot.json pnpm dev
```

| # | Akce | Očekávání | OK |
|---|---|---|---|
| B1 | Pohled na desku | jeden čip `chip0`, součástka `pot` se **posuvníkem** a hodnotou `1.00 V`, drát `A7` (chip0.PD4 ⟷ pot) | ☑ |
| B2 | **Run**, počkej asi 1 s (firmware 100 ms čeká na start) | v **Console** řádky `Count: N adc: 310` (1,0 V · 1023 / 3,3) | ☑ |
| B3 | Panel **Peripherals → ADC1**, **live** | `CTLR2 = 0x000e0001` (`ADON`, `EXTSEL = 7`), `RSQR3: SQ1 = 7`, `RDATAR = 0x0136` (310), `STATR` občas `EOC` | ☑ |
| B4 | Posuvník přetáhni na **2,5 V** (popisek ukazuje `2.50 V`) | v dalších řádcích konzole `adc: 775`; `RDATAR = 0x0307` | ☑ |
| B5 | Posuvník na **0 V** a na **3,3 V** | `adc: 0` a `adc: 1023` | ☑ |
| B6 | **Pause**, posuvník posuň na 1,0 V, **Run** | hodnota se projeví až po spuštění (nejbližší hranice dávky), pak `adc: 310` | ☑ |
| B7 | **Peripherals → DMA1** | všechny kanály `CFGR = 0` (tento příklad DMA nepoužívá), `INTFR = 0`; výběr periferie a refresh bez chyby | ☑ |
| B8 | **Peripherals**: projdi v rozbalovátku TIM1, TIM2, IWDG, WWDG, FLASH, EXTI, AFIO | každá se zobrazí bez chyby; `FLASH → CTLR = 0x8080` (LOCK, FLOCK) | ☑ |

---

## C. Zapsání výsledku

1. Do `docs/QUESTIONS.md`, Q-011, změň **Stav** na `zodpovězená <datum>` a doplň **Výsledek**: které kroky prošly, které ne (číslo kroku + popis). Příklad: `A1–A9 a B1–B8 ověřeno zadavatelem v Electronu`.
2. Když všechno prošlo, nastav tagy (M11 uzavírá commit s panelem periferií, M12 commit s DMA/ADC; hashe z `git log --oneline` na větvi `f5`):

```bash
cd ~/ch32v003
git tag m11 100d46c
git tag m12 f11e368
git tag | tail -4
```

3. Když něco neprošlo, pošli mi čísla kroků a popis; opravím a postup zopakuješ jen pro dotčené kroky. Tagy se do té doby nenastavují.

Tagy nepouštěj na sdílení (`push`); přenos na SMB sdílení dělám jen na tvůj pokyn (`git fetch ~/ch32v003 f5 refs/tags/m11:refs/tags/m11 …` uvnitř repozitáře na sdílení).
