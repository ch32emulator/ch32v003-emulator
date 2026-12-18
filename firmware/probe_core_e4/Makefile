# E4 of the core probe (M16, docs/PRUZKUM-PERIFERII.md 8): what runs while the programmer holds the core. One configuration per build (EXTRA_CFLAGS=-DCFG=n).
all : probe_core_e4.elf

TARGET:=probe_core_e4
TARGET_MCU?=CH32V003
CH32FUN_ROOT?=../.deps/ch32fun
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk
CFLAGS+=$(EXTRA_CFLAGS)

clean : cv_clean
