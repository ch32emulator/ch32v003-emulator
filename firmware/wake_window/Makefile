# Where exactly, counted from the wfi, an interrupt hangs the core (docs/PROGRAMATOR.md). Built by ../build.sh.
all : wake_window.elf

TARGET:=wake_window
TARGET_MCU?=CH32V003
CH32FUN_ROOT?=../.deps/ch32fun
ADDITIONAL_C_FILES:=window.S
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk

clean : cv_clean
