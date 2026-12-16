# Startup code of the probes of the RCC (FUNCONF_OVERRIDE_STARTUP = 1): the registers as the very first instructions after a reset find them, then the same initialisation as handle_reset of
# ch32fun (ch32fun.c:1129-1204). The last 0xc0 bytes of SRAM belong to the probe: they outlive a reset.
#   0x20000740  RCC +0x00 .. +0x24 (10 words), SysTick CTLR, SR, CNT, CMP, EXTEN_CTR, FLASH_ACTLR
#   0x20000780  struct keep of rcc.h
	.option arch, +zicsr
	.set CAPTURE, 0x740

	.section .init,"ax",@progbits
	.global InterruptVector
	.align 2
InterruptVector:
	.option push
	.option norvc
	j     handle_reset
	.word 0                        # 1
	.word NMI_Handler              # 2
	.word HardFault_Handler        # 3
	.word 0, 0, 0, 0, 0, 0, 0, 0   # 4 .. 11
	.word SysTick_Handler          # 12
	.word 0                        # 13
	.word 0                        # 14 SW
	.word 0                        # 15
	.word 0, 0, 0                  # 16 .. 18
	.word RCC_IRQHandler           # 19
	.word 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 # 20 .. 33
	.word TIM1_BRK_IRQHandler      # 34
	.word 0, 0, 0, 0               # 35 .. 38
	.option pop

	.weak NMI_Handler
	.weak HardFault_Handler
	.weak SysTick_Handler
	.weak RCC_IRQHandler
	.weak TIM1_BRK_IRQHandler

	.section .text.handle_reset,"ax",@progbits
	.global handle_reset
	.align 2
handle_reset:
	.option push
	.option norelax
	lui   a0, 0x20000
	addi  a0, a0, CAPTURE
	lui   a1, 0x40021
	lui   a2, 0xe000f
	lui   a4, 0x40024
	lw    t0, 0(a2)                # SysTick first: it may run
	lw    t1, 8(a2)
	lw    t2, 4(a2)
	lw    a5, 16(a2)
	sw    t0, 0x28(a0)
	sw    t2, 0x2c(a0)
	sw    t1, 0x30(a0)
	sw    a5, 0x34(a0)
	lw    t0, -0x800(a4)           # EXTEN_CTR 0x40023800
	sw    t0, 0x38(a0)
	lui   a4, 0x40022
	lw    t0, 0(a4)
	sw    t0, 0x3c(a0)
	li    t1, 10
1:	lw    t0, 0(a1)
	sw    t0, 0(a0)
	addi  a1, a1, 4
	addi  a0, a0, 4
	addi  t1, t1, -1
	bnez  t1, 1b

	la    gp, __global_pointer$
	.option pop
	lui   sp, 0x20000
	addi  sp, sp, CAPTURE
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
