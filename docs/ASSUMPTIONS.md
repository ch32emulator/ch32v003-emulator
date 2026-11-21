# Předpoklady (ASSUMPTIONS)

Nezdokumentované nebo nejisté chování HW, které emulátor řeší po svém (ZADANI.md §11). Každý předpoklad má ID, odpovídá mu záznam v `packages/core/src/assumptions.ts` a (po M16) výsledek ověření na čipu.

## Šablona záznamu

```
### A-NNN: <název>
- **Popis:** co se děje / co manuál neříká.
- **Zvolené chování:** co dělá emulátor (tolerantní / přísný režim).
- **Zdroj nejistoty:** odkud předpoklad pochází (manuál, ch32fun, standard RISC-V, …).
- **Ověření na HW:** ID případu `hwcheck` / `CAL` (ZADANI.md §5.11.3).
- **Výsledek ověření:** (doplní se po měření; do té doby „neověřeno“).
```

## Záznamy

(Záznamy A-001 až A-007 a A-021 až A-023 vznikají v M1, A-008 a A-013 v M2.)
