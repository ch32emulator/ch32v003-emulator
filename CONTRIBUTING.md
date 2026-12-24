# Contributing

Thank you for your interest. Two things to know first:

- **The project is unofficial.** It has nothing to do with WCH, the maker of the chip.
- **The code, tests and documentation are written by [Claude](https://claude.com), the AI of Anthropic**, directed and checked by a human. Changes written by people are welcome too.

## Report a problem or an idea

[Open an issue](https://github.com/ch32emulator/ch32v003-emulator/issues/new/choose); the form asks for what is needed. The most useful report is a small program that behaves differently on a real CH32V003 than in the emulator.

## Run it from the source code

You need [Node.js](https://nodejs.org) 22.12 or newer and [pnpm](https://pnpm.io).

```bash
git clone https://github.com/ch32emulator/ch32v003-emulator.git
cd ch32v003-emulator
pnpm install
pnpm dev
```

No compiler is needed: the programs for the tests are in the repository already built.

## Before you send a change

For a bigger change open an issue first, so that you do not work in vain.

```bash
pnpm lint
pnpm typecheck
pnpm test
```

All tests take about half an hour, most of it in `packages/core`. While you work, run only the part you change, for example `pnpm --filter @ch32v003/desktop test`. GitHub runs everything on Ubuntu and Windows for every pull request.

- **The behaviour of the chip needs a source.** Write in a comment where it comes from: a chapter of the reference manual, a file and line of [ch32fun](https://github.com/cnlohr/ch32fun), or a measurement on a real chip. What no source says belongs in [`docs/ASSUMPTIONS.md`](docs/ASSUMPTIONS.md). Please do not guess.
- **`packages/core` is pure TypeScript:** no Node.js, no Electron, no DOM, no clock and no `Math.random()`. The linter checks it.
- **Text for users is in English.** Commit messages are in English too, in the form of [Conventional Commits](https://www.conventionalcommits.org), such as `fix(core): …`.
- Your change will be published under the [MIT license](LICENSE).

## Where to read more

The documentation for developers is in Czech; a translator in the browser helps.

- [`docs/VYVOJ.md`](docs/VYVOJ.md): commands and the structure of the repository
- [`ZADANI.md`](ZADANI.md): the specification, with the rules and the reasons for them
- [`docs/`](docs): the timing model, the debugger, the board file, the measurements on real chips

The [documentation for users](https://ch32emulator.github.io/ch32v003-emulator/) is in English, its sources are in [`apps/docs`](apps/docs/getting-started.md).
