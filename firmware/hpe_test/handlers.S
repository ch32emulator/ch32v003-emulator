# Interrupt handlers and the register test of hpe_test (ZADANI.md §5.9, §13).
#
# Handlers are "naked": with HPE (INTSYSCR.HWSTKEN) the hardware stacks x1, x5–x7, x10–x15 on entry and `mret` unstacks
# them, so the handlers use those registers freely and end with a bare `mret`. They only use x0–x15 (RV32E).
#
#   SW_Handler (IRQ 14)       the "low" handler: logs 1, pends SysTick (IRQ 12), logs 3
#   SysTick_Handler (IRQ 12)  the "high" handler: logs 2
# The log (`hpe_log`, `hpe_log_n`) records the order of service; whether the SysTick handler runs inside SW_Handler
# (between 1 and 3) or after it depends on the priorities set by the C code.
	.option arch, +zicsr
	.section .text.hpe_handlers,"ax",@progbits
	.balign 4

.macro LOG val
	la   t1, hpe_log_n
	lw   t2, 0(t1)
	slli t0, t2, 2
	la   t1, hpe_log
	add  t1, t1, t0
	li   a0, \val
	sw   a0, 0(t1)
	addi t2, t2, 1
	la   t1, hpe_log_n
	sw   t2, 0(t1)
.endm

# destroys everything the hardware stacks: the test proves that mret restores it
.macro CLOBBER
	li   ra, 0xdead0001
	li   t0, 0xdead0005
	li   t1, 0xdead0006
	li   t2, 0xdead0007
	li   a0, 0xdead000a
	li   a1, 0xdead000b
	li   a2, 0xdead000c
	li   a3, 0xdead000d
	li   a4, 0xdead000e
	li   a5, 0xdead000f
.endm

	.global SW_Handler
SW_Handler:
	li   t0, 0xE000F000          # SysTick->CTLR = 0: SWIE is a level, it must be cleared (manual 4.2)
	sw   zero, 0(t0)
	LOG  1
	li   t0, 0xE000E200          # PFIC->IPSR[0]: pend IRQ 12 (SysTick)
	li   t1, 0x1000
	sw   t1, 0(t0)
	LOG  3
	CLOBBER
	mret

	.global SysTick_Handler
SysTick_Handler:
	LOG  2
	CLOBBER
	mret

# uint32_t hpe_regs_test(void): sets x1, x5–x7, x10–x15 to known values, raises the software interrupt
# and returns the number of registers that did not come back unchanged.
	.global hpe_regs_test
hpe_regs_test:
	addi sp, sp, -12
	sw   ra, 0(sp)
	sw   s0, 4(sp)
	sw   s1, 8(sp)
	li   s0, 0xE000F000
	li   s1, 0x80000000          # SWIE
	li   ra, 0x11110001
	li   t0, 0x22220005
	li   t1, 0x22220006
	li   t2, 0x22220007
	li   a0, 0x3333000a
	li   a1, 0x3333000b
	li   a2, 0x3333000c
	li   a3, 0x3333000d
	li   a4, 0x3333000e
	li   a5, 0x3333000f
	sw   s1, 0(s0)               # the software interrupt is taken right after this store
	li   s0, 0
.macro CHECK reg, val
	li   s1, \val
	beq  \reg, s1, 1f
	addi s0, s0, 1
1:
.endm
	CHECK ra, 0x11110001
	CHECK t0, 0x22220005
	CHECK t1, 0x22220006
	CHECK t2, 0x22220007
	CHECK a0, 0x3333000a
	CHECK a1, 0x3333000b
	CHECK a2, 0x3333000c
	CHECK a3, 0x3333000d
	CHECK a4, 0x3333000e
	CHECK a5, 0x3333000f
	mv   a0, s0
	lw   ra, 0(sp)
	lw   s0, 4(sp)
	lw   s1, 8(sp)
	addi sp, sp, 12
	ret
