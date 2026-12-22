# `make build` builds the firmware of both chips: a.elf and b.elf.
all : build

ifeq ($(TARGET),)
build :
	$(MAKE) TARGET=a build
	$(MAKE) TARGET=b build
clean :
	$(MAKE) TARGET=a clean
	$(MAKE) TARGET=b clean
else
TARGET_MCU:=CH32V003
CFLAGS:=-g -Og -ffunction-sections -fdata-sections -fmessage-length=0 -msmall-data-limit=8 -fno-tree-loop-distribute-patterns
EXTRA_ELF_DEPENDENCIES:=$(wildcard *.h)

CH32FUN_DIR?=../ch32fun
include $(CH32FUN_DIR)/ch32fun.mk

clean : cv_clean
endif
