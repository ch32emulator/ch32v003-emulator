# I2C1 behind an address nobody acknowledged (M41, Q-055), between the two boards. Built by ../build.sh.
all : probe_i2c_af.elf

TARGET:=probe_i2c_af
TARGET_MCU?=CH32V003
CH32FUN_ROOT?=../.deps/ch32fun
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk
CFLAGS+=$(EXTRA_CFLAGS)

clean : cv_clean
