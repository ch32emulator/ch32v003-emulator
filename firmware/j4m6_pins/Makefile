# Shared pins of the CH32V003J4M6. Built by ../build.sh (CH32FUN_ROOT = pinned ch32fun checkout).
all : j4m6_pins.elf

TARGET:=j4m6_pins
TARGET_MCU?=CH32V003
CH32FUN_ROOT?=../.deps/ch32fun
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk
CFLAGS+=$(EXTRA_CFLAGS)

clean : cv_clean
