# What the option bytes do on the chip (M16, docs/PRUZKUM-PERIFERII.md 6). Built by ../build.sh.
all : probe_flash_b.elf

TARGET:=probe_flash_b
TARGET_MCU?=CH32V003
ADDITIONAL_C_FILES:=../probe_common/startup_flash.S
CH32FUN_ROOT?=../.deps/ch32fun
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk
# a jump table would lie in the flash, where code in the SRAM must not look while an operation runs
CFLAGS+=-fno-jump-tables $(EXTRA_CFLAGS)

clean : cv_clean
