# Firmwares of the multi-chip tests (ZADANI.md §13). One source per scenario, the role of the chip is a -D on the command
# line (built by ../build.sh, one ELF per role): `make SRC=uart_ping EXTRA_CFLAGS="-DROLE=0" uart_ping.elf`.
SRC ?= uart_ping
all : $(SRC).elf

TARGET:=$(SRC)
TARGET_MCU?=CH32V003
CH32FUN_ROOT?=../.deps/ch32fun
include $(CH32FUN_ROOT)/ch32fun/ch32fun.mk

clean : cv_clean
