# What the PWR, the AWU, the PVD and the watchdogs do on the chip (M16, docs/PRUZKUM-PERIFERII.md 7, groups A, B, C). Built by ../build.sh, one part after the other (EXTRA_CFLAGS=-DPART=n).
all : probe_pwr_a.elf

TARGET:=probe_pwr_a
TARGET_MCU?=CH32V003
ADDITIONAL_C_FILES:=../probe_common/startup_pwr.S
CH32FUN_ROOT?=../.deps/ch32fun
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk
# where the log begins: parts 2 to 4 print it only at the end
CFLAGS+=$(EXTRA_CFLAGS)

clean : cv_clean
