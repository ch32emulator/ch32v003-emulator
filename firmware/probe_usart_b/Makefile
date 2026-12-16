# What USART1 does on the chip (M16, docs/PRUZKUM-PERIFERII.md 2). Built by ../build.sh.
all : probe_usart_b.elf

TARGET:=probe_usart_b
TARGET_MCU?=CH32V003
CH32FUN_ROOT?=../.deps/ch32fun
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk

clean : cv_clean
