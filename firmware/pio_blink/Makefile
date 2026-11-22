# Substitute build of src/main.c with GCC (no WCH compiler needed); built by ../build.sh.
all : pio_blink.elf

TARGET:=pio_blink
TARGET_MCU?=CH32V003
CH32FUN_ROOT?=../.deps/ch32fun
ADDITIONAL_C_FILES:=substitute/xw_sum.S
EXTRA_CFLAGS:=-DPIO_BLINK_SUBSTITUTE=1 -Isrc
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk

clean : cv_clean
