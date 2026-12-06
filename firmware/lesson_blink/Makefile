# Firmware of a lesson (apps/desktop/lessons). Built by ../build.sh (CH32FUN_ROOT = pinned ch32fun checkout).
all : lesson_blink.elf

TARGET:=lesson_blink
TARGET_MCU?=CH32V003
CH32FUN_ROOT?=../.deps/ch32fun
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk

clean : cv_clean
