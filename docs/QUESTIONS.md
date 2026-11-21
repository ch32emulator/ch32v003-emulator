# Otázky pro zadavatele (QUESTIONS)

Nejasnosti, které agent nerozhoduje po svém (ZADANI.md §0 bod 4). Formát:

```
### Q-NNN: <název>
- **Stav:** otevřená / zodpovězená / čeká na ruční ověření zadavatelem / čeká na měření zadavatelem
- **Kontext:** …
- **Možnosti:** …
- **Doporučení:** …
- **Blokuje:** část, která na odpovědi závisí
```

Položky „čeká na ruční ověření zadavatelem“ blokují tag milníku, „čeká na měření zadavatelem“ milník neblokuje (ZADANI.md §5.11.3).

## Otevřené otázky

### Q-001: Hodnota `mimpid`
- **Stav:** otevřená (neblokuje)
- **Kontext:** ZADANI.md §5.8 říká, že manuál u `mimpid` dává jen rozložení polí, ne hodnotu, a předepisuje čtení 0 (A-007). Tabulka 7-4 manuálu QingKe V2 (kap. 7.2) ale uvádí u polí *reset hodnoty*: bit 31 = 1, Vender0 = 0x17 („W“), Vender1 = 0x03 („C“), Vender2 = 0x08 („H“), bit 15 = 1, bity 14:1 = 0, bit 0 = 1. Složením vychází `0xDC688001`. Podobně u `marchid` tabulka 7-2 uvádí „Serial = 4“, kdežto příklad hodnoty `0xDC68D841` odpovídá Serial = 2; použita je hodnota z manuálu (`0xDC68D841`, shodná se zadáním).
- **Možnosti:** (a) `mimpid` = 0 (zadání, nyní implementováno); (b) `mimpid` = `0xDC688001` (z reset hodnot polí).
- **Doporučení:** nechat (a), dokud to neověří `HWCHECK.IDREGS` (výpis `mimpid` na čipu). Přepnutí je změna jediné konstanty (`MIMPID_VALUE` v `packages/core/src/cpu/csr.ts`).
- **Blokuje:** nic (firmware z ch32fun `mimpid` nečte).

### Q-002: Měření kalibrační etapy 1 na čipu zadavatele
- **Stav:** čeká na měření zadavatelem (etapa 1)
- **Kontext:** `firmware/prebuilt/calibration.elf` (verze 1.0.0) a postup v `docs/CALIBRATION.md` jsou připravené. Do doby měření používá kalibrovaný model zveřejněné hodnoty a odhady (`packages/core/src/timing/tables/ch32v003.timing.json`).
- **Možnosti:** změřit před M2 (ideálně, tabulka pak vznikne z `measured`) nebo později (M2 poběží na odhadech).
- **Doporučení:** změřit před M2; trvá do 15 minut.
- **Blokuje:** nic (milníky neblokuje).

### Q-003: Testy shody `riscv-arch-test` (ACT4) pro RV32E
- **Stav:** otevřená (neblokuje)
- **Kontext:** viz `docs/CONFORMANCE.md`: `riscv-tests` nemají varianty RV32E, ACT4 má `tests/rv32e/{E,Zca,…}`, ale vyžaduje Ruby/UDB, Sail model a vlastní konfiguraci DUT. Pro M1 platí vlastní sada s nezávislými orákuly (GNU as, llvm-mc, BigInt).
- **Možnosti:** (a) zůstat u vlastní sady; (b) v pozdější fázi (např. při M16) vygenerovat ACT4 ELF pro `rv32e` jednorázově, uložit je do repa a spouštět je v emulátoru jako další regresní sadu.
- **Doporučení:** (b) po M2 jako nepovinný úkol; rozhodnutí je na zadavateli.
- **Blokuje:** nic.
