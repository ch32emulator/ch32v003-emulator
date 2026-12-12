# Wake-up from wfi and the influence of the programmer (docs/PROGRAMATOR.md). Built by ../build.sh.
all : wake_probe.elf

TARGET:=wake_probe
TARGET_MCU?=CH32V003
CH32FUN_ROOT?=../.deps/ch32fun
ADDITIONAL_C_FILES:=probe.S
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk

clean : cv_clean
