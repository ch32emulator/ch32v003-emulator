# Check of the wiring of the two boards (docs/PRUZKUM-PERIFERII.md 9, step 0): weak pulls only, open drain on the I2C lines.
all : probe_wires.elf

TARGET:=probe_wires
TARGET_MCU?=CH32V003
CH32FUN_ROOT?=../.deps/ch32fun
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk
CFLAGS+=$(EXTRA_CFLAGS)

clean : cv_clean
