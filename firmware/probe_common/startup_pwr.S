# Startup code of the probes of the PWR, the standby, the AWU and the watchdogs (FUNCONF_OVERRIDE_STARTUP = 1): the registers as the very first instructions after a reset find them, then the same
# initialisation as handle_reset of ch32fun (ch32fun.c:1129-1204). The end of the SRAM belongs to the probe and outlives a reset (KEEP_AT from the Makefile):
#   KEEP_AT - 0x40  IWDG PSCR, RLDR, STATR; PWR CTLR, CSR, AWUCSR, AWUWR, AWUPSC; WWDG CTLR, CFGR, STATR; SysTick CNT; RCC RSTSCKR, CTLR, CFGR0; 0
#   KEEP_AT         struct keep of pwr.h
	.option arch, +zicsr
	.set CAPTURE, KEEP_AT - 0x20000040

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
	.word 0, 0, 0                  # 13 .. 15
	.word WWDG_IRQHandler          # 16
	.word PVD_IRQHandler           # 17
	.word 0, 0                     # 18, 19
	.word EXTI7_0_IRQHandler       # 20
	.word AWU_IRQHandler           # 21
	.word 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0 # 22 .. 37
	.word TIM2_IRQHandler          # 38
	.option pop

	.weak NMI_Handler
	.weak HardFault_Handler
	.weak SysTick_Handler
	.weak WWDG_IRQHandler
	.weak PVD_IRQHandler
	.weak EXTI7_0_IRQHandler
	.weak AWU_IRQHandler
	.weak TIM2_IRQHandler

	.section .text.handle_reset,"ax",@progbits
	.global handle_reset
	.align 2
handle_reset:
	.option push
	.option norelax
	lui   a0, 0x20000
	addi  a0, a0, CAPTURE
	lui   a1, 0x40003              # IWDG; WWDG at -0x400
	lui   a2, 0x40007              # PWR
	lui   a3, 0x40021              # RCC
	lui   a4, 0xe000f              # SysTick
	lw    t0, 12(a1)               # STATR first: an update may be under way
	lw    t1, 4(a1)
	lw    t2, 8(a1)
	sw    t1, 0(a0)
	sw    t2, 4(a0)
	sw    t0, 8(a0)
	lw    t0, 0(a2)
	lw    t1, 4(a2)
	lw    t2, 8(a2)
	sw    t0, 12(a0)
	sw    t1, 16(a0)
	sw    t2, 20(a0)
	lw    t0, 12(a2)
	lw    t1, 16(a2)
	sw    t0, 24(a0)
	sw    t1, 28(a0)
	lw    t0, -0x400(a1)
	lw    t1, -0x3fc(a1)
	lw    t2, -0x3f8(a1)
	sw    t0, 32(a0)
	sw    t1, 36(a0)
	sw    t2, 40(a0)
	lw    t0, 8(a4)
	sw    t0, 44(a0)
	lw    t0, 0x24(a3)
	lw    t1, 0(a3)
	lw    t2, 4(a3)
	sw    t0, 48(a0)
	sw    t1, 52(a0)
	sw    t2, 56(a0)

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
