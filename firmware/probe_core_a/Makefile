# The core, the exceptions and the PFIC of the chip (M16, docs/PRUZKUM-PERIFERII.md 8, groups A, B, C). Built by ../build.sh, one part after the other (EXTRA_CFLAGS=-DPART=n -DKEEP_AT=…).
all : probe_core_a.elf

TARGET:=probe_core_a
TARGET_MCU?=CH32V003
ADDITIONAL_C_FILES:=../probe_common/startup_core.S
CH32FUN_ROOT?=../.deps/ch32fun
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk
CFLAGS+=$(EXTRA_CFLAGS)

clean : cv_clean
