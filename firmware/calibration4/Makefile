# Calibration firmware, STAGE 4: the timing parameters without a measurement and the cases of docs/ANALYZA-Q024.md
# (ZADANI.md §5.11.3, docs/ukoly/U2A-etapa4-casovani.md). A separate image like the other stages. Built by ../build.sh.
all : calibration4.elf

TARGET:=calibration4
TARGET_MCU?=CH32V003
CH32FUN_ROOT?=../.deps/ch32fun
CH32FUN_COMMIT?=unknown
ADDITIONAL_C_FILES:=blocks.S irq.S
EXTRA_CFLAGS:=-DCH32FUN_COMMIT=\"$(CH32FUN_COMMIT)\"
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk

clean : cv_clean
