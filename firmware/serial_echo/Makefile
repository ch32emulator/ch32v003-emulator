# serial_echo (faze/F16-arduino.md, M42). Built by ../build.sh (CH32FUN_ROOT = pinned ch32fun checkout).
all : serial_echo.elf

TARGET:=serial_echo
TARGET_MCU?=CH32V003
CH32FUN_ROOT?=../.deps/ch32fun
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk

CFLAGS+=$(EXTRA_CFLAGS)

clean : cv_clean
