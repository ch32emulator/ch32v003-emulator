# Calibration + verification firmware, STAGE 3: DMA (ZADANI.md §5.11.3, M12). A separate image like stage 2. Built by ../build.sh.
all : calibration3.elf

TARGET:=calibration3
TARGET_MCU?=CH32V003
ADDITIONAL_C_FILES:=j5.c j5.S
CH32FUN_ROOT?=../.deps/ch32fun
CH32FUN_COMMIT?=unknown
EXTRA_CFLAGS:=-DCH32FUN_COMMIT=\"$(CH32FUN_COMMIT)\"
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk

clean : cv_clean
