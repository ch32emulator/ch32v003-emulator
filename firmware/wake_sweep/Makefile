# Wake-up from wfi against the length of the sleep, SysTick and TIM2 as the source (docs/PROGRAMATOR.md). Built by ../build.sh.
all : wake_sweep.elf

TARGET:=wake_sweep
TARGET_MCU?=CH32V003
CH32FUN_ROOT?=../.deps/ch32fun
ADDITIONAL_C_FILES:=../wake_probe/probe.S tim_seq.S
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk

clean : cv_clean
