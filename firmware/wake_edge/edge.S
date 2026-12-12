# Sleeps entered and left in other ways than wp_seq (../wake_probe/probe.S); SysTick runs on HCLK, compare match `delta` cycles from now.
	.section .text.edge,"ax",@progbits
	.option push
	.option norvc
	.balign 4
	.global wfe_seq, soe_seq, soe_swi, soe_tick
# uint32_t wfe_seq(uint32_t delta): interrupts off, the pending interrupt wakes the wfi; returns CNT(behind the wfi) - CMP
wfe_seq:
	lui   t0, 0xE000F
	sw    zero, 4(t0)               # SR
	lw    t1, 8(t0)
	add   t1, t1, a0
	sw    t1, 16(t0)                # CMP
	li    a2, 7
	sw    a2, 0(t0)                 # STE | STIE | STCLK
	wfi
	lw    t2, 8(t0)
	li    a2, 5
	sw    a2, 0(t0)
	sub   a0, t2, t1
	ret
# uint32_t soe_seq(uint32_t delta, volatile uint32_t *sctlr): SLEEPONEXIT; the software interrupt ends, the core sleeps by its mret,
# the SysTick interrupt wakes it and clears SLEEPONEXIT
	.balign 4
soe_seq:
	lui   t0, 0xE000F
	li    t2, 0
	li    a3, 2
	sw    a3, 0(a1)                 # SLEEPONEXIT
	sw    zero, 4(t0)
	lw    t1, 8(t0)
	add   t1, t1, a0
	sw    t1, 16(t0)
	li    a2, 7
	sw    a2, 0(t0)
	lui   a2, 0x80000
	addi  a2, a2, 7
	sw    a2, 0(t0)                 # SWIE: IRQ 14
1:	beqz  t2, 1b
	li    a2, 5
	sw    a2, 0(t0)
	sub   a0, t2, t1
	ret
	.balign 4
soe_swi:
	li    a2, 7
	sw    a2, 0(t0)                 # SWIE = 0
	mret
	.balign 4
soe_tick:
	lw    t2, 8(t0)
	sw    zero, 4(t0)
	sw    zero, 0(a1)
	mret
	.option pop
