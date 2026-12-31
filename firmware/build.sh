#!/usr/bin/env bash
# Builds the test firmwares (Linux / WSL only; the prebuilt .elf files are versioned,
# so Windows users do not need this script). ZADANI.md §3.1 bod 4, §13.
#
#   firmware/build.sh            build everything
#   firmware/build.sh calibration  build one firmware
#
# Needs a RISC-V GCC (riscv64-unknown-elf-gcc from apt, or xPack riscv-none-elf-gcc),
# newlib headers (libnewlib-dev) and make. ch32fun is cloned at the verified commit
# into firmware/.deps (not versioned).
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
CH32FUN_COMMIT="6fb28a82eaa47915455ba239a20692c90d2bb26d"   # ZADANI.md §2.1
DEPS="$HERE/.deps"
CH32FUN_DIR="$DEPS/ch32fun"

if [ ! -d "$CH32FUN_DIR/.git" ]; then
  mkdir -p "$DEPS"
  git clone --quiet https://github.com/cnlohr/ch32fun.git "$CH32FUN_DIR"
fi
git -C "$CH32FUN_DIR" checkout --quiet "$CH32FUN_COMMIT"

export CH32FUN_ROOT="$CH32FUN_DIR"
export CH32FUN_COMMIT

build_own() { # <dir name> <elf name> [<name in prebuilt/>]
  local dir="$HERE/$1"
  echo "== $1"
  make -C "$dir" clean >/dev/null 2>&1 || true
  make -C "$dir" -s all
  mkdir -p "$HERE/prebuilt"
  cp "$dir/$2.elf" "$HERE/prebuilt/${3:-$2}.elf"
  make -C "$dir" clean >/dev/null 2>&1 || true
}

# exti_latency: one source, six variants (handler in flash / RAM, naked / compiler `interrupt`, HPE off / on)
build_latency() { # <name> <cflags>
  local dir="$HERE/exti_latency"
  echo "== exti_latency variant $1"
  make -C "$dir" clean >/dev/null 2>&1 || true
  make -C "$dir" -s EXTRA_CFLAGS="$2" exti_latency.elf
  mkdir -p "$HERE/prebuilt"
  cp "$dir/exti_latency.elf" "$HERE/prebuilt/$1.elf"
  make -C "$dir" clean >/dev/null 2>&1 || true
}

# debug_target with DWARF 4 line tables (the loader supports versions 2-5, M7)
# multi/: one source, one ELF per role (ZADANI.md §13, M8); the role is a -D on the command line
build_multi() { # <source> <ELF name in prebuilt/> <cflags>
  local dir="$HERE/multi"
  echo "== multi/$1 -> $2 ($3)"
  make -C "$dir" clean >/dev/null 2>&1 || true
  make -C "$dir" -s SRC="$1" EXTRA_CFLAGS="$3" "$1.elf"
  mkdir -p "$HERE/prebuilt"
  cp "$dir/$1.elf" "$HERE/prebuilt/$2.elf"
  make -C "$dir" clean >/dev/null 2>&1 || true
}

# multi/ for another part (M23, mixed board): <source> <ELF name in prebuilt/> <cflags> <TARGET_MCU>
build_multi_mcu() {
  local dir="$HERE/multi"
  echo "== multi/$1 -> $2 ($3) for $4"
  make -C "$dir" clean >/dev/null 2>&1 || true
  make -C "$dir" -s SRC="$1" TARGET_MCU="$4" EXTRA_CFLAGS="$3" "$1.elf"
  mkdir -p "$HERE/prebuilt"
  cp "$dir/$1.elf" "$HERE/prebuilt/$2.elf"
  make -C "$dir" clean >/dev/null 2>&1 || true
}

# seven_segment: one source, a program for one digit and one for four (F15, M39)
build_segments() { # <name in prebuilt/> <digits>
  local dir="$HERE/seven_segment"
  echo "== seven_segment -> $1"
  make -C "$dir" clean >/dev/null 2>&1 || true
  make -C "$dir" -s EXTRA_CFLAGS="-DDIGITS=$2" seven_segment.elf
  mkdir -p "$HERE/prebuilt"
  cp "$dir/seven_segment.elf" "$HERE/prebuilt/$1.elf"
  make -C "$dir" clean >/dev/null 2>&1 || true
}

build_dwarf4() {
  local dir="$HERE/debug_target"
  echo "== debug_target (DWARF 4)"
  make -C "$dir" clean >/dev/null 2>&1 || true
  make -C "$dir" -s EXTRA_CFLAGS="-gdwarf-4" debug_target.elf
  mkdir -p "$HERE/prebuilt"
  cp "$dir/debug_target.elf" "$HERE/prebuilt/debug_target_dwarf4.elf"
  make -C "$dir" clean >/dev/null 2>&1 || true
}

build_example() { # <ch32fun example name>
  local dir="$CH32FUN_DIR/examples/$1"
  echo "== ch32fun example $1"
  make -C "$dir" clean >/dev/null 2>&1 || true
  make -C "$dir" -s "$1.elf"
  mkdir -p "$HERE/prebuilt"
  cp "$dir/$1.elf" "$HERE/prebuilt/$1.elf"
  make -C "$dir" clean >/dev/null 2>&1 || true
}

# The examples of ch32fun for the CH32V00x family (examples_x00x, M21): `<example> <TARGET_MCU>` -> prebuilt/x00x_<example>_<mcu in lower case>.elf (needs GCC >= 13 for zmmul)
build_x00x() {
  local dir="$CH32FUN_DIR/examples_x00x/$1" out="x00x_$1_$(echo "$2" | tr 'A-Z' 'a-z')"
  echo "== ch32fun examples_x00x/$1 for $2"
  make -C "$dir" clean >/dev/null 2>&1 || true
  make -C "$dir" -s TARGET_MCU="$2" "$1.elf"
  mkdir -p "$HERE/prebuilt"
  cp "$dir/$1.elf" "$HERE/prebuilt/$out.elf"
  make -C "$dir" clean >/dev/null 2>&1 || true
}

# A variant of a ch32fun example: the original is copied next to the examples, a sed expression changes it, then it is built.
# (ZADANI.md §13: `vector_free_table_irq_vtf` = the original with TEST_VTF 1.)
build_variant() { # <example> <variant name> <sed expression>
  local src="$CH32FUN_DIR/examples/$1" dir="$CH32FUN_DIR/examples/$2"
  echo "== variant $2 of $1"
  rm -rf "$dir"; cp -r "$src" "$dir"
  sed -i "s/^all : flash/all : $2.elf/; s/^TARGET:=.*/TARGET:=$2/" "$dir/Makefile"
  sed -i -e "$3" "$dir/$1.c"
  mv "$dir/$1.c" "$dir/$2.c"
  make -C "$dir" clean >/dev/null 2>&1 || true
  make -C "$dir" -s "$2.elf"
  mkdir -p "$HERE/prebuilt"
  cp "$dir/$2.elf" "$HERE/prebuilt/$2.elf"
  rm -rf "$dir"
}

# The calibration firmware for the CH32V00x (core V2C, M21): the same sources with the MUL.C32 case and LATENCY 2 (-DCH32V00x comes from TARGET_MCU)
build_calibration_v00x() {
  local dir="$HERE/calibration"
  echo "== calibration for the CH32V00x"
  make -C "$dir" clean >/dev/null 2>&1 || true
  make -C "$dir" -s TARGET_MCU=CH32V006 calibration.elf
  mkdir -p "$HERE/prebuilt"
  cp "$dir/calibration.elf" "$HERE/prebuilt/calibration-v00x.elf"
  make -C "$dir" clean >/dev/null 2>&1 || true
}

# A variant of an example of examples_x00x for one part: <example> <variant name> <TARGET_MCU> <sed expression> -> prebuilt/x00x_<variant>_<mcu>.elf
build_variant_x00x() {
  local src="$CH32FUN_DIR/examples_x00x/$1" dir="$CH32FUN_DIR/examples_x00x/$2" out="x00x_$2_$(echo "$3" | tr 'A-Z' 'a-z')"
  echo "== variant $2 of examples_x00x/$1 for $3"
  rm -rf "$dir"; cp -r "$src" "$dir"
  sed -i "s/^all : flash/all : $2.elf/; s/^TARGET:=.*/TARGET:=$2/" "$dir/Makefile"
  sed -i -e "$4" "$dir/$1.c"
  mv "$dir/$1.c" "$dir/$2.c"
  make -C "$dir" clean >/dev/null 2>&1 || true
  make -C "$dir" -s TARGET_MCU="$3" "$2.elf"
  mkdir -p "$HERE/prebuilt"
  cp "$dir/$2.elf" "$HERE/prebuilt/$out.elf"
  rm -rf "$dir"
}

WHAT="${1:-all}"
if [ "$WHAT" = all ] || [ "$WHAT" = calibration ]; then build_own calibration calibration; fi
if [ "$WHAT" = all ] || [ "$WHAT" = calibration-v00x ]; then build_calibration_v00x; fi
if [ "$WHAT" = all ] || [ "$WHAT" = calibration2 ]; then build_own calibration2 calibration2; fi
if [ "$WHAT" = all ] || [ "$WHAT" = calibration3 ]; then build_own calibration3 calibration3; fi
if [ "$WHAT" = all ] || [ "$WHAT" = calibration4 ]; then build_own calibration4 calibration4; fi
if [ "$WHAT" = all ] || [ "$WHAT" = dma_probe ]; then build_own dma_probe dma_probe; fi
# the probes of the peripherals (docs/PRUZKUM-PERIFERII.md); probe_common/probe.h is shared
for own in probe_tim_a probe_tim_b probe_usart_a probe_usart_b probe_adc_a probe_adc_b probe_gpio_a probe_gpio_b probe_rcc_a probe_rcc_b; do
  if [ "$WHAT" = all ] || [ "$WHAT" = "$own" ]; then build_own "$own" "$own"; fi
done
# probe_flash_a: one source in four parts, they have to stay below the last two sectors of the flash
if [ "$WHAT" = all ] || [ "$WHAT" = probe_flash_a ]; then
  for part in 1 2 3 4; do EXTRA_CFLAGS=-DPART=$part build_own probe_flash_a probe_flash_a "probe_flash_a$part"; done
fi
if [ "$WHAT" = all ] || [ "$WHAT" = probe_flash_b ]; then
  for part in 1 2; do EXTRA_CFLAGS=-DPART=$part build_own probe_flash_b probe_flash_b "probe_flash_b$part"; done
fi
if [ "$WHAT" = all ] || [ "$WHAT" = probe_pwr_a ]; then
  for part in "1 600" "2 3c0" "3 4a0" "4 500"; do set -- $part; EXTRA_CFLAGS="-DPART=$1 -DKEEP_AT=0x20000$2" build_own probe_pwr_a probe_pwr_a "probe_pwr_a$1"; done
fi
if [ "$WHAT" = all ] || [ "$WHAT" = probe_pwr_b ]; then
  for part in "1 400" "2 400" "3 3c0" "4 600"; do set -- $part; EXTRA_CFLAGS="-DPART=$1 -DKEEP_AT=0x20000$2" build_own probe_pwr_b probe_pwr_b "probe_pwr_b$1"; done
fi
# probe_core_a: three parts (instructions; exceptions and memory; PFIC), probe_core_b: three (lockup and reset; cold start; debug module), probe_core_e4: one per configuration
if [ "$WHAT" = all ] || [ "$WHAT" = probe_core_a ]; then
  for part in "1 780" "2 600" "3 600"; do set -- $part; EXTRA_CFLAGS="-DPART=$1 -DKEEP_AT=0x20000$2" build_own probe_core_a probe_core_a "probe_core_a$1"; done
fi
if [ "$WHAT" = all ] || [ "$WHAT" = probe_core_b ]; then
  for part in "1 600" "2 780" "3 780"; do set -- $part; EXTRA_CFLAGS="-DPART=$1 -DKEEP_AT=0x20000$2" build_own probe_core_b probe_core_b "probe_core_b$1"; done
fi
if [ "$WHAT" = all ] || [ "$WHAT" = probe_core_e4 ]; then
  for cfg in 0 1 2 3 4 5 6 7; do EXTRA_CFLAGS="-DCFG=$cfg" build_own probe_core_e4 probe_core_e4 "probe_core_e4_$cfg"; done
fi
# probe_wires: the wiring check of the two boards (docs/PRUZKUM-PERIFERII.md 9, step 0)
if [ "$WHAT" = all ] || [ "$WHAT" = probe_wires ]; then build_own probe_wires probe_wires; fi
# the two-board probes (docs/PRUZKUM-PERIFERII.md 9): probe_i2c and probe_spi in two parts, probe_link in parts 1 (USART, ADC trigger), 3 and 5 (standby of
# board A or B: E4 and E5; E3), 4 (E6, only with the temporary wire 9)
if [ "$WHAT" = all ] || [ "$WHAT" = probe_i2c ]; then for part in 1 2; do EXTRA_CFLAGS=-DPART=$part build_own probe_i2c probe_i2c "probe_i2c$part"; done; fi
# serial_echo: at 115200 Bd for the example board, at 9600 and 230400 Bd for the tests (F16, M42)
if [ "$WHAT" = all ] || [ "$WHAT" = serial_echo ]; then
  build_own serial_echo serial_echo
  for b in 9600 230400; do EXTRA_CFLAGS=-DBAUD=$b build_own serial_echo serial_echo "serial_echo_$b"; done
  EXTRA_CFLAGS=-DFLOOD build_own serial_echo serial_echo serial_flood
fi
# probe_i2c_af: the transfer behind an address nobody acknowledged, AF left set (M41, Q-055)
if [ "$WHAT" = all ] || [ "$WHAT" = probe_i2c_af ]; then build_own probe_i2c_af probe_i2c_af; fi
if [ "$WHAT" = all ] || [ "$WHAT" = probe_spi ]; then for part in 1 2; do EXTRA_CFLAGS=-DPART=$part build_own probe_spi probe_spi "probe_spi$part"; done; fi
if [ "$WHAT" = all ] || [ "$WHAT" = probe_link ]; then
  EXTRA_CFLAGS=-DPART=1 build_own probe_link probe_link probe_link1
  EXTRA_CFLAGS=-DPART=4 build_own probe_link probe_link probe_link4
  for part in 3 5; do for sl in 0 1; do EXTRA_CFLAGS="-DPART=$part -DSLEEPER=$sl" build_own probe_link probe_link "probe_link${part}s$sl"; done; done
fi
if [ "$WHAT" = all ] || [ "$WHAT" = printf_probe ]; then build_own printf_probe printf_probe; fi
if [ "$WHAT" = all ] || [ "$WHAT" = button_input ]; then build_own button_input button_input; fi
# j4m6_pins: one source, with and without a conflict on the shared pin 8 of the CH32V003J4M6 (M20)
if [ "$WHAT" = all ] || [ "$WHAT" = j4m6_pins ]; then
  EXTRA_CFLAGS=-DCONFLICT=0 build_own j4m6_pins j4m6_pins
  EXTRA_CFLAGS=-DCONFLICT=1 build_own j4m6_pins j4m6_pins j4m6_conflict
fi
for own in lesson_blink lesson_button; do
  if [ "$WHAT" = all ] || [ "$WHAT" = "$own" ]; then build_own "$own" "$own"; fi
done
if [ "$WHAT" = all ] || [ "$WHAT" = seven_segment ]; then
  build_segments seven_segment 1
  build_segments seven_segment_4 4
fi
for own in i2c_sensor_read i2c_eeprom i2c_scan spi_sensor_read touch_key wdg_margin ws2812_strip buzzer_tones encoder_exti ds18b20_read; do
  if [ "$WHAT" = all ] || [ "$WHAT" = "$own" ]; then build_own "$own" "$own"; fi
done
if [ "$WHAT" = all ] || [ "$WHAT" = debug_target ]; then build_own debug_target debug_target; fi
if [ "$WHAT" = all ] || [ "$WHAT" = debug_target_dwarf4 ]; then build_dwarf4; fi
if [ "$WHAT" = all ] || [ "$WHAT" = hpe_test ]; then build_own hpe_test hpe_test; fi
if [ "$WHAT" = all ] || [ "$WHAT" = wake_probe ]; then build_own wake_probe wake_probe; fi
if [ "$WHAT" = all ] || [ "$WHAT" = wake_sweep ]; then build_own wake_sweep wake_sweep; fi
if [ "$WHAT" = all ] || [ "$WHAT" = wake_edge ]; then build_own wake_edge wake_edge; fi
if [ "$WHAT" = all ] || [ "$WHAT" = wake_race ]; then build_own wake_race wake_race; fi
if [ "$WHAT" = all ] || [ "$WHAT" = wake_window ]; then build_own wake_window wake_window; fi
if [ "$WHAT" = all ] || [ "$WHAT" = race_demo ]; then build_own race_demo race_demo; fi
if [ "$WHAT" = all ] || [ "$WHAT" = multi ]; then
  build_multi uart_ping uart_ping_a "-DROLE=0 -DUSE_IDLE=0"
  build_multi uart_ping uart_ping_b "-DROLE=1 -DUSE_IDLE=0"
  build_multi uart_ping uart_ping_idle_a "-DROLE=0 -DUSE_IDLE=1"
  build_multi uart_ping uart_ping_idle_b "-DROLE=1 -DUSE_IDLE=1"
  build_multi uart_ping uart_ping_idle_dma_a "-DROLE=0 -DUSE_IDLE=1 -DUSE_DMA=1"
  build_multi uart_ping uart_ping_idle_dma_b "-DROLE=1 -DUSE_IDLE=1 -DUSE_DMA=1"
  build_multi uart_ring uart_ring_head "-DROLE=0"
  build_multi uart_ring uart_ring_node "-DROLE=1"
  build_multi gpio_exti_handshake gpio_exti_handshake_a "-DROLE=0"
  build_multi gpio_exti_handshake gpio_exti_handshake_b "-DROLE=1"
  build_multi bitbang_uart bitbang_uart_a "-DROLE=0"
  build_multi bitbang_uart bitbang_uart_b "-DROLE=1"
  build_multi i2c_master_slave i2c_master_slave_a "-DROLE=0"
  build_multi i2c_master_slave i2c_master_slave_b "-DROLE=1"
  build_multi spi_master_slave spi_master_slave_a "-DROLE=0"
  build_multi pin_pulser pin_pulser "-DROLE=0"
fi
# the mixed board (M23): the same sources for a CH32V006 (USART2 with the remapping 3, I2C1 on the default pins); the other chip is the CH32V003 build above
if [ "$WHAT" = all ] || [ "$WHAT" = multi ] || [ "$WHAT" = multi_v006 ]; then
  build_multi_mcu uart_ping uart_ping_v006_a "-DROLE=0 -DUSE_IDLE=0 -DUSE_USART2" CH32V006
  build_multi_mcu uart_ping uart_ping_v006_b "-DROLE=1 -DUSE_IDLE=0 -DUSE_USART2" CH32V006
  build_multi_mcu i2c_master_slave i2c_master_slave_v006_a "-DROLE=0" CH32V006
  build_multi_mcu i2c_master_slave i2c_master_slave_v006_b "-DROLE=1" CH32V006
fi
# pio_blink.elf is built by PlatformIO with the WCH compiler (docs/GDB.md); this is its GCC substitute (raw XW halfword), kept as pio_blink_gcc.elf
if [ "$WHAT" = all ] || [ "$WHAT" = pio_blink ]; then build_own pio_blink pio_blink pio_blink_gcc; fi
for ex in blink debugprintfdemo self_modify_code function_in_ram systick_irq exti_pin_change_isr vector_free_table_irq uartdemo tim1_pwm tim2_pwm tim2_pwm_remap tim1_pwm_complementary_outputs tim1_phase_shifted_pwm tim1_tim2_cascade input_capture tim2_encoder adc_polled adc_fixed_fs adc_injection dma_gpio dma_gpio_mem2mem uart_tx_dma usart_dma_rx_circular tim1_capture_dma adc_dma_opamp iwdg flashtest i2c_oled spi_oled i2c_slave spi_slave dma_spi standby_autowake standby_btn optionbytes optiondata external_crystal mco_clock_output hsitrim sysclk_config; do
  if [ "$WHAT" = all ] || [ "$WHAT" = "$ex" ]; then build_example "$ex"; fi
done
if [ "$WHAT" = all ] || [ "$WHAT" = exti_latency ]; then
  build_latency exti_lat_flash_naked "-DLAT_RAM=0 -DLAT_HPE=0"
  build_latency exti_lat_flash_naked_hpe "-DLAT_RAM=0 -DLAT_HPE=1"
  build_latency exti_lat_ram_naked "-DLAT_RAM=1 -DLAT_HPE=0"
  build_latency exti_lat_ram_naked_hpe "-DLAT_RAM=1 -DLAT_HPE=1"
  build_latency exti_lat_flash_irq "-DLAT_RAM=0 -DLAT_IRQ=1"
  build_latency exti_lat_ram_irq "-DLAT_RAM=1 -DLAT_IRQ=1"
fi
# the remaining ch32fun examples of the CH32V003 (ZADANI.md §8.7): built for the smoke test (`examples-smoke.test.ts`), see docs/EXAMPLES.md
SMOKE_EXAMPLES="app_without_flash bldc_gimbal blink_raw bootload branchless_gpio_lib breathe cap_touch_adc cap_touch_exti color_lcd constructors cpp_virtual_methods direct_gpio dma_gpio_ws2812 dma_scheduled_io gpio_and_adc hc595_demo random_numbers spi_24L01_rx spi_24L01_tx spi_dac spi_lora_sx126x spi_lora_sx127x spi_max7219 struct_direct_gpio struct_gpio template tim1_capture_dma_pwm_in ws2812bdemo"
for ex in $SMOKE_EXAMPLES; do
  if [ "$WHAT" = all ] || [ "$WHAT" = smoke ] || [ "$WHAT" = "$ex" ]; then build_example "$ex" || echo "!! $ex does not build"; fi
done
# examples_x00x: every example for the CH32V002 (16 KB / 4 KB) and the CH32V006 (62 KB / 8 KB); adc_polled and blink are the acceptance of M21, the others belong to M22
for ex in blink adc_polled dual_usart pvd_voltage_detector standby_autowake; do
  if [ "$WHAT" = all ] || [ "$WHAT" = x00x ] || [ "$WHAT" = "x00x_$ex" ]; then
    case "$ex" in
      dual_usart) build_x00x "$ex" CH32V006 ;;
      *) build_x00x "$ex" CH32V002 ; build_x00x "$ex" CH32V006 ;;
    esac
  fi
done
# standby_autowake_fast for the CH32V00x: the 5 s "time to reprogram" shortened to 5 ms and the auto-wakeup prescaler 64 (a wake-up every 32 ms instead of 2 s)
if [ "$WHAT" = all ] || [ "$WHAT" = x00x ] || [ "$WHAT" = x00x_standby_autowake_fast ]; then
  for mcu in CH32V002 CH32V006; do build_variant_x00x standby_autowake standby_autowake_fast $mcu 's/Delay_Ms(5000)/Delay_Ms(5)/;s/PWR_AWU_Prescaler_4096/PWR_AWU_Prescaler_64/'; done
fi
# iwdg_fast: the original with every delay and the reload divided by ten (the full example takes 130 s of test time); `iwdg.elf` stays the original
if [ "$WHAT" = all ] || [ "$WHAT" = iwdg_fast ]; then build_variant iwdg iwdg_fast 's/Delay_Ms( 1500 )/Delay_Ms( 150 )/;s/Delay_Ms( 1000 )/Delay_Ms( 100 )/;s/Delay_Ms( 3000 )/Delay_Ms( 300 )/;s/Delay_Ms( 250 )/Delay_Ms( 25 )/;s/iwdg_setup(0xfff,/iwdg_setup(0x199,/'; fi
# standby_*_fast: the original with the 5 s "time to reprogram" shortened to 5 ms; the auto-wakeup of standby_autowake with the prescaler 64 (a wake-up every 32 ms instead of 2 s)
if [ "$WHAT" = all ] || [ "$WHAT" = standby_autowake_fast ]; then build_variant standby_autowake standby_autowake_fast 's/Delay_Ms(5000)/Delay_Ms(5)/;s/PWR_AWU_Prescaler_4096/PWR_AWU_Prescaler_64/'; fi
if [ "$WHAT" = all ] || [ "$WHAT" = standby_btn_fast ]; then build_variant standby_btn standby_btn_fast 's/Delay_Ms(5000)/Delay_Ms(5)/g;s/Delay_Ms(\t5000)/Delay_Ms(5)/'; fi
# standby_btn_clock: the same with the clock of the PWR on. The original forgets it: on the chip PDDS is then not written and every wfe is a reset (docs/PWR.md)
if [ "$WHAT" = all ] || [ "$WHAT" = standby_btn_clock ]; then build_variant standby_btn standby_btn_clock 's/Delay_Ms(5000)/Delay_Ms(5)/g;s/Delay_Ms(\t5000)/Delay_Ms(5)/;s/PWR->CTLR |= PWR_CTLR_PDDS;/RCC->APB1PCENR |= RCC_APB1Periph_PWR; PWR->CTLR |= PWR_CTLR_PDDS;/'; fi
# mco_clock_output_fast: the original with the 5 s per MCO setting shortened to 20 ms
if [ "$WHAT" = all ] || [ "$WHAT" = mco_clock_output_fast ]; then build_variant mco_clock_output mco_clock_output_fast 's/Delay_Ms(5000)/Delay_Ms(20)/'; fi
if [ "$WHAT" = all ] || [ "$WHAT" = vector_free_table_irq_vtf ]; then build_variant vector_free_table_irq vector_free_table_irq_vtf 's/^#define TEST_VTF 0/#define TEST_VTF 1/'; fi
git -C "$CH32FUN_DIR" checkout --quiet -- . 2>/dev/null || true
echo "done: $(ls "$HERE/prebuilt")"
