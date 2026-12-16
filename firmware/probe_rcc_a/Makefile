# What the RCC, the SysTick and the MCO do on the chip (M16, docs/PRUZKUM-PERIFERII.md 5). Built by ../build.sh.
all : probe_rcc_a.elf

TARGET:=probe_rcc_a
TARGET_MCU?=CH32V003
ADDITIONAL_C_FILES:=../probe_common/startup_rcc.S
CH32FUN_ROOT?=../.deps/ch32fun
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk

clean : cv_clean
