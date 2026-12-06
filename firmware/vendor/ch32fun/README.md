# ch32fun sources shown by the emulator

`ch32fun.c` and `ch32fun.h` are unchanged copies from [ch32fun](https://github.com/cnlohr/ch32fun) at commit
`6fb28a82eaa47915455ba239a20692c90d2bb26d` (the commit `firmware/build.sh` builds the prebuilt firmware with), under the MIT license in `LICENSE`.

They are **not** used to build anything. The lessons, the examples and the documentation site hand them to the emulator so that the Source
panel can show the library code (start-up, `Delay_Ms`, `printf`) on any computer, also where `firmware/.deps` does not exist.
A test (`apps/desktop/test/library-sources.test.ts`) checks that they match the commit when `firmware/.deps/ch32fun` is there.
