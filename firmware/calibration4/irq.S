# Calibration stage 4: exceptions, interrupt entry and return, the delay of a request, DMA probes.
#
# Sequences set t0 = SysTick base and t2 = &stamp; the handlers only use them (and t1, which the sequences do not need).
# `norvc` everywhere except where a halfword is wanted: every instruction of a sequence has a known place.
	.option arch, +zicsr
	.option norelax                  # .balign must be exact: no linker relaxation in the measured code

# ---------------------------------------------------------------- exception handler (ecall / illegal instruction)
# Reached through the vector table of ch32fun (entry 3 = HardFault_Handler) or, copied to SRAM, through a unified mtvec.
# Both faulting instructions of the sequences are 32-bit: mepc + 4.
	.section .text.s4exc,"ax",@progbits
	.balign 4
	.option push
	.option norvc
	.global HardFault_Handler
	.global h4_exc
	.global h4_exc_end
HardFault_Handler:
h4_exc:
	lw    t1, 8(t0)                   # CNT in the handler
	sw    t1, 0(t2)
	csrr  t1, mepc
	addi  t1, t1, 4
	csrw  mepc, t1
	mret
h4_exc_end:

# ---------------------------------------------------------------- interrupt handlers (J3, C4, J4)
# J3: aligned (also FLASH_IRQHandler = IRQ 18 of the vector table)
	.balign 4
	.global FLASH_IRQHandler
	.global h4_aln
	.global h4_aln_end
FLASH_IRQHandler:
h4_aln:
	lw    t1, 8(t0)
	sw    t1, 0(t2)
	mret
h4_aln_end:
# J3: the first instruction is 32-bit at 4k+2 (also WWDG_IRQHandler = IRQ 16 of the vector table)
	.balign 4
	.option push
	.option rvc
	c.nop
	.option pop
	.global WWDG_IRQHandler
	.global h4_mis
WWDG_IRQHandler:
h4_mis:
	lw    t1, 8(t0)
	sw    t1, 0(t2)
	mret
# J3: an ALU instruction first (reference) / a load from SRAM first
	.balign 4
	.global h4_alu1
	.global h4_alu1_end
h4_alu1:
	addi  t1, t1, 0
	lw    t1, 8(t0)
	sw    t1, 0(t2)
	mret
h4_alu1_end:
	.balign 4
	.global h4_lw1
	.global h4_lw1_end
h4_lw1:
	lw    t1, 0(t2)
	lw    t1, 8(t0)
	sw    t1, 0(t2)
	mret
h4_lw1_end:
# C4: what the handler does before its mret
	.balign 4
	.global h4_mret
	.global h4_mret_end
h4_mret:
	mret
h4_mret_end:
	.balign 4
	.global h4_sw
	.global h4_sw_end
h4_sw:
	sw    t1, 0(t2)
	mret
h4_sw_end:
	.balign 4
	.global h4_lw
	.global h4_lw_end
h4_lw:
	lw    t1, 8(t0)
	mret
h4_lw_end:
# J4: CNT first, then where the interrupt came (mepc)
	.balign 4
	.global h4_j4_pfic
h4_j4_pfic:
	lw    t1, 8(t0)
	sw    t1, 0(t2)
	csrr  t1, mepc
	sw    t1, 4(t2)
	mret
	.balign 4
	.global h4_j4_exti
h4_j4_exti:
	lw    t1, 8(t0)
	sw    t1, 0(t2)
	csrr  t1, mepc
	sw    t1, 4(t2)
	sw    a5, 0(a4)                   # EXTI->INTFR: acknowledge (also clears SWIEVR)
	mret
	.option pop

# J3: the handler of the software interrupt lies in SRAM, the vector table of ch32fun points at it (.data)
	.section .data.s4swh,"aw",@progbits
	.balign 4
	.option push
	.option norvc
	.global SW_Handler
SW_Handler:
	lw    t1, 8(t0)
	sw    t1, 0(t2)
	mret
	.option pop

# ---------------------------------------------------------------- sequences: stamp[0] handler, [1] before, [2] after
	.section .text.s4seq,"ax",@progbits
	.balign 4
	.option push
	.option norvc

.macro EXCSEQ name, insn:vararg
	.balign 4
	.global \name
\name:
	mv    t2, a0
	lui   t0, 0xE000F
	sw    zero, 0(t2)
	lw    a0, 8(t0)                   # CNT before
	\insn
	lw    a3, 8(t0)                   # CNT after
	sw    a0, 4(t2)
	sw    a3, 8(t2)
	ret
.endm
	EXCSEQ s4_ecall,   ecall
	EXCSEQ s4_illegal, .word 0xffffffff

# void s4_irq(volatile uint32_t *stamp, uint32_t mask): pend the interrupt of `mask` with a store to PFIC_IPSR0
	.balign 4
	.global s4_irq
s4_irq:
	mv    t2, a0
	lui   t0, 0xE000F
	lui   a2, 0xE000E
	addi  a2, a2, 0x200
	sw    zero, 0(t2)
	lw    a0, 8(t0)                   # CNT before
	sw    a1, 0(a2)                   # the interrupt is taken behind this store
	nop
	nop
	lw    a3, 8(t0)                   # CNT after the return
	sw    a0, 4(t2)
	sw    a3, 8(t2)
	ret
	.option pop

# ---------------------------------------------------------------- J4: what runs behind the triggering store
# stamp[0] = CNT in the handler, [1] = mepc, [2] = CNT before, [3] = address of the first instruction behind the store.
# The functions are copied to SRAM for the *.RAM cases: only pc-relative references inside them, absolute ones outside.
.macro J4PFIC name, unit:vararg
	.balign 4
	.global \name
	.global \name\()_end
\name:
	.option push
	.option norvc
	.option norelax
	mv    t2, a0
	lui   t0, 0xE000F
	lui   a2, 0xE000E
	addi  a2, a2, 0x200
	li    a1, 0x4000                  # IRQ 14
	lui   a3, %hi(s4_const)
	addi  a3, a3, %lo(s4_const)
	la    t1, 1f
	sw    t1, 12(t2)
	sw    zero, 0(t2)
	lw    a0, 8(t0)                   # CNT before
	sw    a1, 0(a2)
	.option pop
1:
	.rept 8
	\unit
	.endr
	.option push
	.option norvc
	sw    a0, 8(t2)
	ret
	.option pop
\name\()_end:
.endm

# EXTI line 8 (PVD, no pin) triggered by software
.macro J4EXTI name, unit:vararg
	.balign 4
	.global \name
	.global \name\()_end
\name:
	.option push
	.option norvc
	.option norelax
	mv    t2, a0
	lui   t0, 0xE000F
	lui   a2, 0x40010
	addi  a2, a2, 0x400               # EXTI
	addi  a4, a2, 0x14                # EXTI->INTFR
	li    a5, 0x100
	li    a1, 0x100
	lui   a3, %hi(s4_const)
	addi  a3, a3, %lo(s4_const)
	la    t1, 1f
	sw    t1, 12(t2)
	sw    zero, 0(t2)
	lw    a0, 8(t0)
	sw    a1, 0x10(a2)                # EXTI->SWIEVR
	.option pop
1:
	.rept 8
	\unit
	.endr
	.option push
	.option norvc
	sw    a0, 8(t2)
	ret
	.option pop
\name\()_end:
.endm

.macro UNIT_NOP
	.option push
	.option norvc
	nop
	.option pop
.endm
.macro UNIT_CNOP
	.option push
	.option rvc
	c.nop
	.option pop
.endm
.macro UNIT_LWF
	.option push
	.option norvc
	lw    a1, 0(a3)                   # a1 (the trigger value) is not needed any more
	.option pop
.endm
	J4PFIC s4_pfic_nop,  UNIT_NOP
	J4PFIC s4_pfic_cnop, UNIT_CNOP
	J4PFIC s4_pfic_lwf,  UNIT_LWF
	J4EXTI s4_exti_nop,  UNIT_NOP
	J4EXTI s4_exti_cnop, UNIT_CNOP
	J4EXTI s4_exti_lwf,  UNIT_LWF

	.balign 4
	.global s4_set_mtvec
s4_set_mtvec:
	csrw  mtvec, a0
	ret
	.global s4_set_intsyscr
s4_set_intsyscr:
	csrw  0x804, a0
	ret

# ---------------------------------------------------------------- C5: DMA probes
# uint32_t dma4_probe_even/odd(uint32_t entry, volatile uint32_t *cfgr, uint32_t cfg_en, volatile uint32_t *probe)
#   enables the channel, runs k one-cycle `c.nop` (k = 2p or 2p+1: entry = end of the sled − 4p) and reads *probe.
.macro PROBE name, sled, tail:vararg
	.balign 4
	.global \name
\name:
	.option push
	.option norvc
	sw    a2, 0(a1)                   # EN
	jr    a0
	.option pop
	.balign 4
	.option push
	.option rvc
	.rept 32
	c.nop
	c.nop
	.endr
	.global \sled
\sled:
	\tail
	c.lw  a0, 0(a3)
	c.jr  ra
	.option pop
.endm
	PROBE dma4_probe_even, dma4_sled_even
	PROBE dma4_probe_odd,  dma4_sled_odd, c.nop

# uint32_t dma4_start_ts(volatile uint32_t *cfgr, uint32_t cfg_en): TIM2->CNT just before the write of EN
	.balign 4
	.global dma4_start_ts
dma4_start_ts:
	.option push
	.option norvc
	lui   a2, 0x40000                 # TIM2
	lhu   a3, 0x24(a2)                # CNT
	sw    a1, 0(a0)
	mv    a0, a3
	ret
	.option pop

# transfer complete of DMA1 channel 2: TIM2->CNT first
	.balign 4
	.option push
	.option norvc
	.global DMA1_Channel2_IRQHandler
DMA1_Channel2_IRQHandler:
	addi  sp, sp, -16
	sw    a4, 0(sp)
	sw    a5, 4(sp)
	lui   a5, 0x40000
	lhu   a4, 0x24(a5)
	lui   a5, %hi(dma4_tc_cnt)
	sw    a4, %lo(dma4_tc_cnt)(a5)
	lui   a5, 0x40020                 # DMA1
	li    a4, 0xf0
	sw    a4, 4(a5)                   # INTFCR: flags of channel 2
	lw    a4, 0(sp)
	lw    a5, 4(sp)
	addi  sp, sp, 16
	mret
	.option pop
