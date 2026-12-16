# What the GPIO, AFIO and EXTI do on the chip (M16, docs/PRUZKUM-PERIFERII.md 4). Built by ../build.sh.
all : probe_gpio_a.elf

TARGET:=probe_gpio_a
TARGET_MCU?=CH32V003
CH32FUN_ROOT?=../.deps/ch32fun
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk

clean : cv_clean
