# uint32_t tim_seq(uint32_t arr): TIM2 one-pulse update interrupt after arr cycles, wfi; returns CNT(handler) - CNT(start)
	.section .text.tim,"ax",@progbits
	.option push
	.option norvc
	.balign 4
	.global tim_seq, tim_handler
tim_seq:
	lui   t0, 0xE000F
	lui   a3, 0x40000
	li    t2, 0
	lw    t1, 8(t0)
	li    a2, 9                     # CEN | OPM
	sw    a2, 0(a3)
	bnez  a1, 1f
	wfi
1:	beqz  t2, 1b
	sub   a0, t2, t1
	ret
	.balign 4
tim_handler:
	lw    t2, 8(t0)
	sw    zero, 16(a3)              # TIM2->INTFR
	mret
	.option pop
