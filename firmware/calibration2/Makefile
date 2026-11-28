# Calibration + verification firmware, STAGE 2: interrupts and inputs (ZADANI.md §5.11.3).
# A separate image: stage 1 (../calibration) already fills the 16 KB flash. Built by ../build.sh.
all : calibration2.elf

TARGET:=calibration2
TARGET_MCU?=CH32V003
CH32FUN_ROOT?=../.deps/ch32fun
CH32FUN_COMMIT?=unknown
ADDITIONAL_C_FILES:=stage2.S hwcheck2.c
EXTRA_CFLAGS:=-DCH32FUN_COMMIT=\"$(CH32FUN_COMMIT)\"
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk

clean : cv_clean
