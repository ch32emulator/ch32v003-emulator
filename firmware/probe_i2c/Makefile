# I2C1 between the two boards (M16, docs/PRUZKUM-PERIFERII.md 9). Built by ../build.sh with -DPART=1 and 2.
all : probe_i2c.elf

TARGET:=probe_i2c
TARGET_MCU?=CH32V003
CH32FUN_ROOT?=../.deps/ch32fun
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk
CFLAGS+=$(EXTRA_CFLAGS)

clean : cv_clean
