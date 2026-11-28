# HPE / nesting test firmware (ZADANI.md §5.9, §13). Built by ../build.sh (CH32FUN_ROOT = pinned ch32fun checkout).
all : hpe_test.elf

TARGET:=hpe_test
TARGET_MCU?=CH32V003
CH32FUN_ROOT?=../.deps/ch32fun
ADDITIONAL_C_FILES:=handlers.S
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk

clean : cv_clean
