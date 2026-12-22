# `make build` builds app.elf. (In a project of ch32fun plain `make` flashes a chip: here it only builds.)
all : build

TARGET:=app
# more source files of the project
ADDITIONAL_C_FILES:=button.c
TARGET_MCU:=CH32V003
# For debugging: -Og and no -flto, so that variables can be shown and lines stepped. For a release leave the line out (ch32fun then uses -Os -flto).
CFLAGS:=-g -Og -ffunction-sections -fdata-sections -fmessage-length=0 -msmall-data-limit=8 -fno-tree-loop-distribute-patterns
EXTRA_ELF_DEPENDENCIES:=$(wildcard *.h)

CH32FUN_DIR?=../ch32fun
include $(CH32FUN_DIR)/ch32fun.mk

clean : cv_clean
