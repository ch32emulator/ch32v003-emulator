# Calibration stage 3, extension 3.1.0 (docs/ANALYZA-Q024.md J5): CPU loops measured beside a running DMA transfer.
# uint32_t j5_<op>(uint32_t count, volatile uint32_t *address): HCLK cycles (SysTick) of `count` iterations of
# { op ; addi ; bnez }. Position independent: j5_alu is also run from a copy in SRAM.
	.option arch, +zicsr
	.option norelax
	.section .text.j5loops,"ax",@progbits

.macro J5LOOP name, op:vararg
	.balign 4
	.global \name
	.global \name\()_end
\name:
	.option push
	.option norvc
	lui   t0, 0xE000F                 # SysTick
	lw    t1, 8(t0)                   # CNT before
1:
	\op
	addi  a0, a0, -1
	bnez  a0, 1b
	lw    a0, 8(t0)
	sub   a0, a0, t1
	ret
	.option pop
\name\()_end:
.endm
	J5LOOP j5_alu,   addi a2, a2, 1
	J5LOOP j5_load,  lw a2, 0(a1)
	J5LOOP j5_store, sw a2, 0(a1)
	J5LOOP j5_apb,   lw a2, 8(a1)     # a1 = GPIOD: INDR
