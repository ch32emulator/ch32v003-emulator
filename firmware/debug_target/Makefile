# Debugging target: -Og -g, no LTO (ZADANI.md §10.5). Built by ../build.sh (CH32FUN_ROOT = pinned ch32fun checkout).
all : debug_target.elf

TARGET:=debug_target
TARGET_MCU?=CH32V003
CH32FUN_ROOT?=../.deps/ch32fun
CFLAGS:=-g -Og -ffunction-sections -fdata-sections -fmessage-length=0 -msmall-data-limit=8 -fno-tree-loop-distribute-patterns
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk

clean : cv_clean
