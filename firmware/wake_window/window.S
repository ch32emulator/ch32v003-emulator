# uint32_t win_wfi(uint32_t delta, uint32_t ctlr): the SysTick interrupt comes `delta` cycles after CNT was read, the wfi a fixed number
# of cycles after it; returns the cycles from the read to the instruction behind the wfi.
# win_mark: the same code with a read of CNT in place of the wfi: returns the cycle in which the wfi starts.
# win_soe: the core falls asleep by the mret of the software interrupt (SLEEPONEXIT).
	.section .text.win,"ax",@progbits
	.option push
	.option norvc
	.macro head
	lui   t0, 0xE000F
	sw    zero, 4(t0)               # SR
	lw    t1, 8(t0)
	add   t2, t1, a0
	sw    t2, 16(t0)                # CMP
	sw    a1, 0(t0)                 # CTLR
	.rept 24
	nop
	.endr
	.endm
	.macro tail
	lw    a3, 8(t0)
	li    a2, 5
	sw    a2, 0(t0)
	sub   a0, a3, t1
	ret
	.endm
	.balign 64
	.global win_wfi, win_mark, win_soe, SysTick_Handler, TIM2_IRQHandler, SW_Handler
win_wfi:
	head
	wfi
	tail
	.balign 64
win_mark:
	head
	lw    a3, 8(t0)
	sub   a0, a3, t1
	ret
	.balign 64
win_soe:
	head
	lui   a2, 0x80000
	addi  a2, a2, 7
	sw    a2, 0(t0)                 # SWIE: IRQ 14
	lui   a4, 0x20000
1:	lw    a5, 0x2f0(a4)
	beqz  a5, 1b
	tail
# handlers: only t2 and a5; `served` is the word 0x200002F0; they end SLEEPONEXIT
	.balign 64
SysTick_Handler:
	lui   t2, 0xE000F
	sw    zero, 4(t2)
	j     2f
TIM2_IRQHandler:
	lui   t2, 0x40000
	sh    zero, 0x10(t2)
2:	lui   t2, 0xE000F
	sw    zero, -0x2f0(t2)          # PFIC_SCTLR
	lui   t2, 0x20000
	li    a5, 1
	sw    a5, 0x2f0(t2)
	mret
	.balign 64
SW_Handler:
	lui   t2, 0xE000F
	li    a5, 7
	sw    a5, 0(t2)
	mret
	.option pop
