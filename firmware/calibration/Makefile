# Calibration + verification firmware. Built by ../build.sh, which exports CH32FUN
# (CH32FUN_ROOT = pinned ch32fun checkout) and CH32FUN_COMMIT.
all : calibration.elf

TARGET:=calibration
TARGET_MCU?=CH32V003
CH32FUN_ROOT?=../.deps/ch32fun
CH32FUN_COMMIT?=unknown
ADDITIONAL_C_FILES:=cases.S startup.S hwcheck.c
EXTRA_CFLAGS:=-DCH32FUN_COMMIT=\"$(CH32FUN_COMMIT)\"
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk

clean : cv_clean
