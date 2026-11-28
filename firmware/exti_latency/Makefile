# Pin-to-pin latency of EXTI interrupts (ZADANI.md §5.11.2): the variants of examples/exti_pin_change_isr/README.md
# (handler in flash / RAM, "naked" / `interrupt`, HPE off / on). Built by ../build.sh with EXTRA_CFLAGS on the command line (one ELF per variant).
all : exti_latency.elf

TARGET:=exti_latency
TARGET_MCU?=CH32V003
CH32FUN_ROOT?=../.deps/ch32fun
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk

clean : cv_clean
