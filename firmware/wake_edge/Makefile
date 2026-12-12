# The exact moments of the wake-up from sleep and the reset flags (docs/PROGRAMATOR.md). Built by ../build.sh.
all : wake_edge.elf

TARGET:=wake_edge
TARGET_MCU?=CH32V003
CH32FUN_ROOT?=../.deps/ch32fun
ADDITIONAL_C_FILES:=../wake_probe/probe.S edge.S
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk

clean : cv_clean
