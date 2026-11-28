# Deliberately faulty firmware (ZADANI.md §13): a race between an interrupt and the main loop that shows only for some seeds.
all : race_demo.elf

TARGET:=race_demo
TARGET_MCU?=CH32V003
CH32FUN_ROOT?=../.deps/ch32fun
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk

clean : cv_clean
