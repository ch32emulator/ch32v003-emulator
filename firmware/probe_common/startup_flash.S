# Startup code of the probes of the FLASH (FUNCONF_OVERRIDE_STARTUP = 1): the registers as the very first instructions after a reset find them, then the same initialisation as handle_reset of
# ch32fun (ch32fun.c:1129-1204). The last 0x1a0 bytes of SRAM belong to the probe: they outlive a reset.
#   0x20000660  the steps of the script with their results (flash.h)
#   0x20000740  FLASH +0x00 .. +0x28 (11 words), RCC_RSTSCKR, RCC_CTLR, SysTick CNT
#   0x20000780  struct keep of flash.h
	.option arch, +zicsr
	.set CAPTURE, 0x740
	.set STACK, 0x660

	.section .init,"ax",@progbits
	.global InterruptVector
	.align 2
InterruptVector:
	.option push
	.option norvc
	j     handle_reset
	.word 0                        # 1
	.word 0                        # 2
	.word HardFault_Handler        # 3
	.word 0, 0, 0, 0, 0, 0, 0, 0   # 4 .. 11
	.word 0                        # 12
	.word 0, 0, 0, 0, 0            # 13 .. 17
	.word FLASH_IRQHandler         # 18
	.word 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 # 19 .. 37
	.word TIM2_IRQHandler          # 38
	.option pop

	.section .text.handle_reset,"ax",@progbits
	.global handle_reset
	.align 2
handle_reset:
	.option push
	.option norelax
	lui   a0, 0x20000
	addi  a0, a0, CAPTURE
	lui   a1, 0x40022
	lui   a2, 0x40021
	lui   a3, 0xe000f
	lw    t0, 0x0c(a1)             # STATR first: an operation may still be running
	lw    t1, 8(a3)
	sw    t1, 0x34(a0)
	sw    t0, 0x0c(a0)
	lw    t0, 0x24(a2)
	sw    t0, 0x2c(a0)
	lw    t0, 0(a2)
	sw    t0, 0x30(a0)
	li    t1, 11
	li    t2, 8                    # STATR is there already
1:	lw    t0, 0(a1)
	beq   t1, t2, 2f
	sw    t0, 0(a0)
2:	addi  a1, a1, 4
	addi  a0, a0, 4
	addi  t1, t1, -1
	bnez  t1, 1b

	la    gp, __global_pointer$
	.option pop
	lui   sp, 0x20000
	addi  sp, sp, STACK
	li    a0, 0x1880
	csrw  mstatus, a0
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
