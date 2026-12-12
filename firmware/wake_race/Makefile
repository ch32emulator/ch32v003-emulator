# Is a wake-up lost when the interrupt comes exactly while the core falls asleep? (docs/PROGRAMATOR.md). Built by ../build.sh.
all : wake_race.elf

TARGET:=wake_race
TARGET_MCU?=CH32V003
CH32FUN_ROOT?=../.deps/ch32fun
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk

clean : cv_clean
