# Own startup code (FUNCONF_OVERRIDE_STARTUP = 1).
#
# 1. Captures x1..x15 on the very first instructions after reset, a checksum and the
#    first 16 bytes of SRAM as they were at power-on / after SYSRESET, into a capture
#    area at the end of SRAM (HWCHECK.RESET_STATE, assumption A-027).
# 2. Then performs the same initialisation as ch32fun's handle_reset
#    (ch32fun.c:1129-1204) with the stack placed below the capture area.
#
# Capture area (0x2000_0780 .. 0x2000_07FF):
#   +0x00 .. +0x3b  x1 .. x15 (15 words)
#   +0x3c           word sum of SRAM 0x2000_0000 .. 0x2000_077f
#   +0x40 .. +0x4f  first 16 bytes of SRAM (before any initialisation)
#   +0x50, +0x54    "survived" marker words written by main() before SYSRESET
#   +0x58           1 if the marker was found after this reset (SRAM contents preserved)
#   +0x5c, +0x60, +0x64  RCC_CTLR, RCC_CFGR0, RCC_RSTSCKR as they were at reset

	.option arch, +zicsr
	.set CAPTURE, 0x780            # offset from 0x2000_0000 (fits a 12-bit immediate)

	.section .init,"ax",@progbits
	.global InterruptVector
	.align 2
InterruptVector:
	.option push
	.option norvc
	j     handle_reset
	.word 0                        # 1
	.word 0                        # 2  NMI
	.word HardFault_Handler        # 3  EXC (all synchronous exceptions)
	.rept 35
	.word 0                        # 4 .. 38
	.endr
	.option pop

	.section .text.handle_reset,"ax",@progbits
	.global handle_reset
	.align 2
handle_reset:
	.option push
	.option norelax
	csrw  mscratch, t0             # keep the power-on value of x5
	lui   t0, 0x20000
	sw    ra,  CAPTURE+0x00(t0)
	sw    sp,  CAPTURE+0x04(t0)
	sw    gp,  CAPTURE+0x08(t0)
	sw    tp,  CAPTURE+0x0c(t0)
	sw    t1,  CAPTURE+0x14(t0)
	sw    t2,  CAPTURE+0x18(t0)
	sw    s0,  CAPTURE+0x1c(t0)
	sw    s1,  CAPTURE+0x20(t0)
	sw    a0,  CAPTURE+0x24(t0)
	sw    a1,  CAPTURE+0x28(t0)
	sw    a2,  CAPTURE+0x2c(t0)
	sw    a3,  CAPTURE+0x30(t0)
	sw    a4,  CAPTURE+0x34(t0)
	sw    a5,  CAPTURE+0x38(t0)
	csrr  t1, mscratch
	sw    t1,  CAPTURE+0x10(t0)    # x5
	# checksum of SRAM below the capture area (x6, x7, x10, x11 are already saved)
	li    t1, 0
	mv    a0, t0
	addi  a1, t0, CAPTURE
1:	lw    t2, 0(a0)
	add   t1, t1, t2
	addi  a0, a0, 4
	bltu  a0, a1, 1b
	sw    t1,  CAPTURE+0x3c(t0)
	lw    t2, 0(t0)
	sw    t2,  CAPTURE+0x40(t0)
	lw    t2, 4(t0)
	sw    t2,  CAPTURE+0x44(t0)
	lw    t2, 8(t0)
	sw    t2,  CAPTURE+0x48(t0)
	lw    t2, 12(t0)
	sw    t2,  CAPTURE+0x4c(t0)
	# RCC state at reset (docs/QUESTIONS.md Q-004: is HCLK 8 MHz (CFGR0 = 0x20) or 24 MHz (0) after reset?)
	lui   t1, 0x40021
	lw    t2, 0(t1)
	sw    t2,  CAPTURE+0x5c(t0)    # RCC_CTLR
	lw    t2, 4(t1)
	sw    t2,  CAPTURE+0x60(t0)    # RCC_CFGR0
	lw    t2, 0x24(t1)
	sw    t2,  CAPTURE+0x64(t0)    # RCC_RSTSCKR
	# was the marker preserved across this reset?
	lw    t1, CAPTURE+0x50(t0)
	lw    t2, CAPTURE+0x54(t0)
	li    a0, 0
	li    a1, 0xC0FFEE11           # marker words (written by main() before SYSRESET)
	bne   t1, a1, 2f
	li    a1, 0x0BADF00D
	bne   t2, a1, 2f
	li    a0, 1
2:	sw    a0, CAPTURE+0x58(t0)
	sw    x0, CAPTURE+0x50(t0)     # consume the marker
	sw    x0, CAPTURE+0x54(t0)

	# --- ch32fun handle_reset, stack below the capture area ---
	la    gp, __global_pointer$
	addi  sp, t0, CAPTURE          # 0x2000_0780
	li    a0, 0x1880
	csrw  mstatus, a0
	la    a3, InterruptVector
	ori   a3, a3, 3
	csrw  mtvec, a3
	la    a0, _sbss
	la    a1, _ebss
	li    a2, 0
	bge   a0, a1, 4f
3:	sw    a2, 0(a0)
	addi  a0, a0, 4
	blt   a0, a1, 3b
4:	la    a0, _data_lma
	la    a1, _data_vma
	la    a2, _edata
5:	beq   a1, a2, 6f
	lw    a3, 0(a0)
	sw    a3, 0(a1)
	addi  a0, a0, 4
	addi  a1, a1, 4
	bne   a1, a2, 5b
6:	li    a0, 1
	lui   a1, 0xE000F              # SysTick->CTLR = 1 (ch32fun.c:1197)
	sw    a0, 0(a1)
	la    a0, main
	csrw  mepc, a0
	mret
	.option pop

# Exception handler (vector entry 3): records mcause, mepc, mtval into hw_trap and
# resumes after the faulting instruction. Clobbers only t0 and t1 (caller-saved).
	.section .text.hwcheck_trap,"ax",@progbits
	.global HardFault_Handler
	.align 2
HardFault_Handler:
	la    t1, hw_trap
	lw    t0, 0(t1)
	addi  t0, t0, 1
	sw    t0, 0(t1)
	csrr  t0, mcause
	sw    t0, 4(t1)
	csrr  t0, mepc
	sw    t0, 8(t1)
	csrr  t0, mtval
	sw    t0, 12(t1)
	csrr  t0, mepc
	lhu   t1, 0(t0)
	andi  t1, t1, 3
	addi  t1, t1, -3
	seqz  t1, t1                   # 1 for a 32-bit instruction
	slli  t1, t1, 1
	addi  t0, t0, 2
	add   t0, t0, t1               # mepc += 2 or 4
	csrw  mepc, t0
	mret
