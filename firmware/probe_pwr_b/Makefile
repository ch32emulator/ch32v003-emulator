# What the standby does on the chip (M16, docs/PRUZKUM-PERIFERII.md 7, groups D, E). Built by ../build.sh, one part after the other (EXTRA_CFLAGS=-DPART=n).
all : probe_pwr_b.elf

TARGET:=probe_pwr_b
TARGET_MCU?=CH32V003
ADDITIONAL_C_FILES:=../probe_common/startup_pwr.S
CH32FUN_ROOT?=../.deps/ch32fun
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk
CFLAGS+=$(EXTRA_CFLAGS)

clean : cv_clean
