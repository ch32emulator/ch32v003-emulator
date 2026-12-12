# One position-independent block: it runs from flash and, copied, from SRAM (so that nothing needs the flash after the wake-up).
# uint32_t wp_seq(uint32_t delta, uint32_t busy): SysTick interrupt `delta` cycles from now, waited for with wfi (busy = 0) or in a
# loop; returns the cycles from the compare match to the first instruction of the handler.
	.section .text.wp,"ax",@progbits
	.option push
	.option norvc
	.balign 4
	.global wp_seq, wp_handler, wp_end
wp_seq:
	lui   t0, 0xE000F
	li    t2, 0
	sw    zero, 4(t0)               # SR
	lw    t1, 8(t0)
	add   t1, t1, a0
	sw    t1, 16(t0)                # CMP
	li    a2, 7
	sw    a2, 0(t0)                 # STE | STIE | STCLK
	bnez  a1, 1f
	wfi
1:	beqz  t2, 1b
	li    a2, 5
	sw    a2, 0(t0)
	sub   a0, t2, t1
	ret
	.balign 4
wp_handler:                             # IRQ 12 through VTF channel 0; uses only registers of wp_seq
	lw    t2, 8(t0)
	sw    zero, 4(t0)
	mret
wp_end:
	.option pop
