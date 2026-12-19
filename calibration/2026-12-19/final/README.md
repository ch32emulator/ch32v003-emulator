# Závěrečné měření M16 (U3, 2026-12-19)

Protokoly čtyř běhů (`2026-12-19-<UID>-run1.log`, `-run2.log`, desky A `e8f1abcd5331be73` a B `db0dabcd454dbe73`) jsou od U4 přímo v `calibration/`: validační test a srovnání s emulátorem je čtou odtud (`packages/core/test/calibration-chip.test.ts`, `calibration-emulator.test.ts`). V této složce zůstaly tabulky a zprávy `emu calibrate` z doby měření (tabulky formátu 2, model před U4), option bytes a jejich zpráva. Rozbor: `docs/ukoly/U3-nalezy.md`, po změně modelu `docs/ukoly/U4-nalezy.md`.
