# Startup code of the probes of the core (FUNCONF_OVERRIDE_STARTUP = 1, docs/PRUZKUM-PERIFERII.md 8): x1 to x15, the CSRs and a few registers as the very first instructions after a
# reset (or a jump to 0) find them, then the same initialisation as handle_reset of ch32fun (ch32fun.c:1129-1204). The end of the SRAM belongs to the probe and outlives a reset
# (KEEP_AT from the Makefile, core.h):
#   KEEP_AT - 0x100  TR: mode, x1 to x15, mcause, mepc, mstatus, resume address (the trap harness, core.h; mode != 0: exceptions go to Exc_Handler)
#   KEEP_AT - 0xb0   HS: ra, sp, gp, tp, s0, s1 of the caller of run_code
#   KEEP_AT - 0xa0   HOOK: what the next start does before anything else: 1 an illegal instruction before mtvec is set, 2 back to the caller of run_code (a jump to 0)
#   KEEP_AT - 0x80   CAP: x1 to x15; mstatus, mtvec, mscratch, mepc, mcause, intsyscr, 0x7c0, dcsr, dpc; RSTSCKR, EXTEN_CTR, DMDATA0, DMDATA1, PFIC GISR, SysTick CNT, starts
#   KEEP_AT          struct keep of core.h
# x5 (t0) goes through dscratch0 (0x7b2), which the core lets the program write (A-022): its own value is not kept.
	.option arch, +zicsr
	.set TR, KEEP_AT - 0x100
	.set HS, KEEP_AT - 0xb0
	.set HOOK, KEEP_AT - 0xa0
	.set CAPTURE, KEEP_AT - 0x80

	.section .init,"ax",@progbits
	.global InterruptVector
	.align 2
InterruptVector:
	.option push
	.option norvc
	j     handle_reset
	.word 0                        # 1
	.word NMI_Handler              # 2
	.word exc_entry                # 3
	.word 0, 0, 0, 0, 0, 0, 0, 0   # 4 .. 11
	.word SysTick_Handler          # 12
	.word 0                        # 13
	.word SW_Handler               # 14
	.word 0                        # 15
	.word WWDG_IRQHandler          # 16
	.word 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 # 17 .. 37
	.word TIM2_IRQHandler          # 38
	.option pop

	.weak NMI_Handler
	.weak SysTick_Handler
	.weak SW_Handler
	.weak WWDG_IRQHandler
	.weak TIM2_IRQHandler
	.weak Exc_Handler

	.section .text.handle_reset,"ax",@progbits
	.global handle_reset
	.align 2
handle_reset:
	.option push
	.option norelax
	.option norvc
	csrw  0x7b2, t0
	lui   t0, %hi(CAPTURE)
	addi  t0, t0, %lo(CAPTURE)
	sw    x1, 0(t0)
	sw    x2, 4(t0)
	sw    x3, 8(t0)
	sw    x4, 12(t0)
	sw    x6, 20(t0)
	sw    x7, 24(t0)
	sw    x8, 28(t0)
	sw    x9, 32(t0)
	sw    x10, 36(t0)
	sw    x11, 40(t0)
	sw    x12, 44(t0)
	sw    x13, 48(t0)
	sw    x14, 52(t0)
	sw    x15, 56(t0)
	csrr  x1, 0x7b2
	sw    x1, 16(t0)
	csrr  x1, mstatus
	sw    x1, 60(t0)
	csrr  x1, mtvec
	sw    x1, 64(t0)
	csrr  x1, mscratch
	sw    x1, 68(t0)
	csrr  x1, mepc
	sw    x1, 72(t0)
	csrr  x1, mcause
	sw    x1, 76(t0)
	csrr  x1, 0x804
	sw    x1, 80(t0)
	csrr  x1, 0x7c0
	sw    x1, 84(t0)
	csrr  x1, 0x7b0
	sw    x1, 88(t0)
	csrr  x1, 0x7b1
	sw    x1, 92(t0)
	lui   x2, 0x40021              # RCC
	lw    x1, 0x24(x2)
	sw    x1, 96(t0)
	lui   x2, 0x40024              # EXTEN at 0x40023800
	lw    x1, -0x800(x2)
	sw    x1, 100(t0)
	lui   x2, 0xe0000              # DMDATA0, DMDATA1
	lw    x1, 0xf4(x2)
	sw    x1, 104(t0)
	lw    x1, 0xf8(x2)
	sw    x1, 108(t0)
	lui   x2, 0xe000e              # PFIC GISR
	lw    x1, 0x4c(x2)
	sw    x1, 112(t0)
	lui   x2, 0xe000f              # SysTick CNT
	lw    x1, 8(x2)
	sw    x1, 116(t0)
	lw    x1, 120(t0)              # starts (garbage behind a power-on)
	addi  x1, x1, 1
	sw    x1, 120(t0)
	# the hook of this start (core.h): 1 an illegal instruction before mtvec is set (B5); the resume address of the harness is the code behind it
	lw    x1, -0x20(t0)            # HOOK
	sw    x0, -0x20(t0)
	li    x2, 2                    # 2: a case of the harness may jump to 0: back to its caller, CAP tells what happened
	bne   x1, x2, 2f
	lw    x1, -0x80 + 76(t0)       # TR[19]
	beqz  x1, 1f
	jr    x1
2:	li    x2, 1
	bne   x1, x2, 1f
	la    x1, hook_back
	sw    x1, -0x80 + 76(t0)       # TR[19]
	.word 0                        # illegal: where does it go with the mtvec the reset left?
hook_back:
1:	lui   t0, %hi(TR)
	addi  t0, t0, %lo(TR)
	sw    x0, 76(t0)               # no resume address: an exception now is unexpected
	sw    x0, 0(t0)                # and it goes to the harness

	la    gp, __global_pointer$
	.option pop
	lui   sp, %hi(TR)
	addi  sp, sp, %lo(TR)
	li    a0, 0x1800               # MIE = MPIE = 0 behind the mret
	csrw  mstatus, a0
	csrw  0x804, x0                # no HPE, no nesting: the cases set what they need
	la    a3, InterruptVector
	ori   a3, a3, 3
	csrw  mtvec, a3
	la    a0, _sbss
	la    a1, _ebss
	bge   a0, a1, 2f
1:	sw    x0, 0(a0)
	addi  a0, a0, 4
	blt   a0, a1, 1b
2:	la    a0, _data_lma
	la    a1, _data_vma
	la    a2, _edata
1:	beq   a1, a2, 2f
	lw    a3, 0(a0)
	sw    a3, 0(a1)
	addi  a0, a0, 4
	addi  a1, a1, 4
	bne   a1, a2, 1b
2:	li    a0, 5                    # SysTick counts HCLK (FUNCONF_SYSTICK_USE_HCLK)
	lui   a2, 0xe000f
	sw    a0, 0(a2)
	la    a0, main
	csrw  mepc, a0
	mret

# ------------------------------------------------------------------------------------------------ the trap harness (core.h)
# run_code(a0 = address): the registers x1 to x15 from TR[1..15], MIE = 0 and MPIE = TR[18] bit 7, then a jump to the address through mret. The code ends with an ecall (or any exception):
# exc_entry stores x1 to x15, mcause, mepc and mstatus into TR and goes on at TR[19] (run_back), which returns to the caller of run_code.
	.section .text.run_code,"ax",@progbits
	.global run_code
	.global run_back
	.global exc_entry
	.align 2
run_code:
	lui   t0, %hi(HS)
	addi  t0, t0, %lo(HS)
	sw    ra, 0(t0)
	sw    sp, 4(t0)
	sw    gp, 8(t0)
	sw    tp, 12(t0)
	sw    s0, 16(t0)
	sw    s1, 20(t0)
	csrw  mepc, a0
	lui   t0, %hi(TR)
	addi  t0, t0, %lo(TR)
	la    t1, run_back
	sw    t1, 76(t0)
	lw    t1, 72(t0)               # mstatus: MPP = 3, MPIE as asked, MIE = 0
	andi  t1, t1, 0x80
	li    t2, 0x1800
	or    t1, t1, t2
	csrw  mstatus, t1
	lw    x1, 4(t0)
	lw    x2, 8(t0)
	lw    x3, 12(t0)
	lw    x4, 16(t0)
	lw    x6, 24(t0)
	lw    x7, 28(t0)
	lw    x8, 32(t0)
	lw    x9, 36(t0)
	lw    x10, 40(t0)
	lw    x11, 44(t0)
	lw    x12, 48(t0)
	lw    x13, 52(t0)
	lw    x14, 56(t0)
	lw    x15, 60(t0)
	lw    x5, 20(t0)
	mret
run_back:
	lui   t0, %hi(HS)
	addi  t0, t0, %lo(HS)
	lw    ra, 0(t0)
	lw    sp, 4(t0)
	lw    gp, 8(t0)
	lw    tp, 12(t0)
	lw    s0, 16(t0)
	lw    s1, 20(t0)
	ret

	.align 2
exc_entry:
	csrw  mscratch, t0
	lui   t0, %hi(TR)
	addi  t0, t0, %lo(TR)
	lw    t0, 0(t0)                # TR[0] != 0: an ordinary handler (Exc_Handler of the probe) instead of the harness
	beqz  t0, 2f
	csrr  t0, mscratch
	j     Exc_Handler
2:	lui   t0, %hi(TR)
	addi  t0, t0, %lo(TR)
	sw    x1, 4(t0)
	sw    x2, 8(t0)
	sw    x3, 12(t0)
	sw    x4, 16(t0)
	sw    x6, 24(t0)
	sw    x7, 28(t0)
	sw    x8, 32(t0)
	sw    x9, 36(t0)
	sw    x10, 40(t0)
	sw    x11, 44(t0)
	sw    x12, 48(t0)
	sw    x13, 52(t0)
	sw    x14, 56(t0)
	sw    x15, 60(t0)
	csrr  x1, mscratch
	sw    x1, 20(t0)
	csrr  x1, mcause
	sw    x1, 64(t0)
	csrr  x1, mepc
	sw    x1, 68(t0)
	csrr  x1, mstatus
	sw    x1, 72(t0)
	lw    x1, 76(t0)               # where to go on
	bnez  x1, 1f
	la    x1, unexpected           # core.h: reports the exception and resets
1:	csrw  mepc, x1
	li    x1, 0x1800               # MIE = MPIE = 0 behind the mret
	csrw  mstatus, x1
	mret
