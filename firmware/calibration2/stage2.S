# Calibration stage 2: interrupt latency, return, wake-up, input synchronizer (ZADANI.md §5.11.3).
#
# Method (docs/TIMING.md "Etapa 2"): SysTick runs on HCLK (STCLK = 1). A measured sequence reads CNT, makes an interrupt
# happen, and the handler's FIRST instruction reads CNT again and stores it:
#     t0 = SysTick base, t2 = &stamp   (set by the sequence; the handlers only read them)
#     handler:  lw t1, 8(t0) ; sw t1, 0(t2) ; <acknowledge> ; mret
# The registers t0, t2, a4, a5 survive the interrupt (HPE stacks and restores them, it does not change them).
# Entry latency = stamp − before; return = after − stamp (handler store, mret, refetch, two nops).
	.option arch, +zicsr

# ---------------------------------------------------------------- handlers
	.section .text.s2h,"ax",@progbits
	.balign 4
	.option push
	.option norvc

	.global s2_h_sw
	.global SW_Handler
SW_Handler:
s2_h_sw:
	lw    t1, 8(t0)
	sw    t1, 0(t2)
	mret
	.global s2_h_sw_end
s2_h_sw_end:

	.global SysTick_Handler
	.global s2_h_tick
SysTick_Handler:
s2_h_tick:
	lw    t1, 8(t0)
	sw    t1, 0(t2)
	sw    zero, 4(t0)               # SysTick->SR = 0: acknowledge
	mret

	.global EXTI7_0_IRQHandler
	.global s2_h_exti
EXTI7_0_IRQHandler:
s2_h_exti:
	lw    t1, 8(t0)
	sw    t1, 0(t2)
	sw    a5, 0(a4)                 # EXTI->INTFR = mask: acknowledge
	mret
	.option pop

# handlers that record WHERE the interrupt came (mepc) instead of when: SYNC.*.NOPS
	.option push
	.option norvc
	.global s2_h_mepc_sw
s2_h_mepc_sw:
	csrr  t1, mepc
	sw    t1, 0(t2)
	mret
	.global s2_h_mepc_exti
s2_h_mepc_exti:
	csrr  t1, mepc
	sw    t1, 0(t2)
	sw    a5, 0(a4)                 # EXTI->INTFR = 1
	mret
	.option pop

# 1 KB aligned copy of the software-interrupt handler: mtvec MODE0 = 0 needs a 1 KB aligned base (manual 3.2)
	.section .text.s2al,"ax",@progbits
	.balign 1024
	.option push
	.option norvc
	.global s2_h_sw_al
s2_h_sw_al:
	lw    t1, 8(t0)
	sw    t1, 0(t2)
	mret
	.option pop

# vector table of instructions (MODE1 = 0): entry n at +4n holds a jump to the handler
	.balign 1024
	.option push
	.option norvc
	.global s2_table_insn
s2_table_insn:
	.rept 12
	.word 0
	.endr
	j     s2_h_tick                 # 12
	.word 0                         # 13
	j     s2_h_sw                   # 14
	.rept 5
	.word 0                         # 15 .. 19
	.endr
	j     s2_h_exti                 # 20
	.option pop

# ----------------------------------------------------------- measured sequences
	.section .text.s2seq,"ax",@progbits
	.balign 4
	.option push
	.option norvc

# void s2_sw_seq(volatile uint32_t *stamp): pend the software interrupt (IRQ 14) with a store to PFIC_IPSR
	.global s2_sw_seq
s2_sw_seq:
	mv    t2, a0
	lui   t0, 0xE000F
	lui   a2, 0xE000E
	addi  a2, a2, 0x200             # PFIC_IPSR0
	li    a1, 0x4000                # IRQ 14
	sw    zero, 0(t2)
	lw    a0, 8(t0)                 # CNT before
	sw    a1, 0(a2)                 # the interrupt is taken after this store
	nop
	nop
	lw    a3, 8(t0)                 # CNT after the return
	sw    a0, 4(t2)
	sw    a3, 8(t2)
	ret

# void s2_exti_seq(volatile uint32_t *stamp): PD0 (push-pull output, EXTI line 0 on PD0, rising edge) goes high
	.global s2_exti_seq
s2_exti_seq:
	mv    t2, a0
	lui   t0, 0xE000F
	lui   a2, 0x40011
	addi  a2, a2, 0x400             # GPIOD
	lui   a4, 0x40010
	addi  a4, a4, 0x414             # EXTI_INTFR
	li    a5, 1
	li    a1, 1                     # BSHR: PD0 high
	sw    zero, 0(t2)
	lw    a0, 8(t0)
	sw    a1, 16(a2)
	nop
	nop
	lw    a3, 8(t0)
	sw    a0, 4(t2)
	sw    a3, 8(t2)
	li    a1, 0x10000               # PD0 low again
	sw    a1, 16(a2)
	ret

# SYNC.SW.NOPS / SYNC.EXTI.NOPS: the trigger store is followed by a sled of 8 nops; the handler stores mepc, so
# (mepc − s2_sled_*_nop) / 4 is the number of nops that ran before the interrupt was taken: it shows how long the
# request needs from the store to the PFIC (the same store latency in both cases, only the path differs).
	.balign 4
	.global s2_sled_sw
	.global s2_sled_sw_nop
s2_sled_sw:
	mv    t2, a0
	lui   a2, 0xE000E
	addi  a2, a2, 0x200
	li    a1, 0x4000
	sw    zero, 0(t2)
	sw    a1, 0(a2)
s2_sled_sw_nop:
	.rept 8
	nop
	.endr
	ret
	.balign 4
	.global s2_sled_exti
	.global s2_sled_exti_nop
s2_sled_exti:
	mv    t2, a0
	lui   a2, 0x40011
	addi  a2, a2, 0x400             # GPIOD
	lui   a4, 0x40010
	addi  a4, a4, 0x414             # EXTI_INTFR
	li    a5, 1
	li    a1, 1
	sw    zero, 0(t2)
	sw    a1, 16(a2)                # PD0 high
s2_sled_exti_nop:
	.rept 8
	nop
	.endr
	li    a1, 0x10000
	sw    a1, 16(a2)                # PD0 low
	ret

# loops: the interrupt (SysTick, CMP set by the caller) arrives while 16 instructions of one kind run in a loop
.macro LOOP name, body:vararg
	.balign 4
	.global \name
\name:
	mv    t2, a0
	lui   t0, 0xE000F
	addi  a4, t2, 16                # a scratch word for the load / store variants
	sw    zero, 0(t2)
1:
	.rept 16
	\body
	.endr
	lw    a3, 0(t2)
	beqz  a3, 1b
	ret
.endm
	LOOP  s2_loop_alu,   addi a1, a1, 1
	LOOP  s2_loop_load,  lw a1, 0(a4)
	LOOP  s2_loop_store, sw a1, 0(a4)
	LOOP  s2_loop_jump,  j .+4

# void s2_wfi_wait(volatile uint32_t *stamp): sleep until the SysTick interrupt
	.balign 4
	.global s2_wfi_wait
s2_wfi_wait:
	mv    t2, a0
	lui   t0, 0xE000F
	sw    zero, 0(t2)
	wfi
	nop
	ret

# uint32_t s2_indr_kN(void): PD0 (output) goes high, N nops, read GPIOD->INDR bit 0, PD0 low
.macro INDRK k
	.balign 4
	.global s2_indr_k\k
s2_indr_k\k:
	lui   a5, 0x40011
	addi  a5, a5, 0x400
	li    a1, 1
	li    a3, 0x10000
	sw    a1, 16(a5)
	.rept \k
	nop
	.endr
	lw    a0, 8(a5)
	andi  a0, a0, 1
	sw    a3, 16(a5)
	ret
.endm
	INDRK 0
	INDRK 1
	INDRK 2
	INDRK 3
	INDRK 4
	INDRK 5
	INDRK 6

	.global s2_set_intsyscr
s2_set_intsyscr:
	csrw  0x804, a0
	ret
	.global s2_set_mtvec
s2_set_mtvec:
	csrw  mtvec, a0
	ret
	.option pop

	.section .rodata.s2tab,"a",@progbits
	.balign 4
	.global s2_indr_fn
s2_indr_fn:
	.word s2_indr_k0, s2_indr_k1, s2_indr_k2, s2_indr_k3, s2_indr_k4, s2_indr_k5, s2_indr_k6

# ------------------------------------------------- handlers of the HWCHECK part (hwcheck2.c)
	.section .text.s2hw,"ax",@progbits
	.balign 4
	.option push
	.option norvc

.macro LOG val
	la    t1, s2_log_n
	lw    t2, 0(t1)
	slli  t0, t2, 2
	la    t1, s2_log
	add   t1, t1, t0
	li    a0, \val
	sw    a0, 0(t1)
	addi  t2, t2, 1
	la    t1, s2_log_n
	sw    t2, 0(t1)
.endm

# outer handler (IRQ 14): log 1, pend IRQ 12, log 3
	.global s2_h_nest_outer
s2_h_nest_outer:
	lui   t0, 0xE000F
	sw    zero, 0(t0)               # SWIE off
	LOG   1
	lui   t0, 0xE000E
	addi  t0, t0, 0x200
	li    t1, 0x1000
	sw    t1, 0(t0)
	LOG   3
	mret
# inner handler (IRQ 12): log 2
	.global s2_h_nest_inner
s2_h_nest_inner:
	LOG   2
	mret

# frame dumper (IRQ 14): copies the 12 words at sp .. sp+44 and sp itself to the buffer in s0, switches SWIE off (s1 = SysTick)
	.global s2_h_frame
s2_h_frame:
	.set  i, 0
	.rept 12
	lw    t1, i*4(sp)
	sw    t1, i*4(s0)
	.set  i, i+1
	.endr
	mv    t1, sp
	sw    t1, 48(s0)
	sw    zero, 0(s1)
	mret

# handler of IRQ 20 that does NOT acknowledge: counts its entries in s2_count; at the 5th it switches INTENR off so that
# an interrupt that is requested again and again cannot starve the main program, at the 10th it clears INTFR too (the count
# says which of the two stopped the requests). Both handlers run without HPE, so they save what they use.
	.global s2_h_noack_exti
s2_h_noack_exti:
	addi  sp, sp, -16
	sw    t0, 0(sp)
	sw    t1, 4(sp)
	la    t1, s2_count
	lw    t0, 0(t1)
	addi  t0, t0, 1
	sw    t0, 0(t1)
	li    t1, 5
	blt   t0, t1, 1f
	lui   t1, 0x40010
	addi  t1, t1, 0x400
	sw    zero, 0(t1)               # EXTI->INTENR = 0
	li    t1, 10
	blt   t0, t1, 1f
	lui   t1, 0x40010
	addi  t1, t1, 0x400
	li    t0, 0x3ff
	sw    t0, 0x14(t1)              # EXTI->INTFR: acknowledge all lines
1:	lw    t0, 0(sp)
	lw    t1, 4(sp)
	addi  sp, sp, 16
	mret
# handler of IRQ 14 that does NOT clear SWIE: counts its entries in s2_count; at the 5th it clears SWIE
	.global s2_h_noack_sw
s2_h_noack_sw:
	addi  sp, sp, -16
	sw    t0, 0(sp)
	sw    t1, 4(sp)
	la    t1, s2_count
	lw    t0, 0(t1)
	addi  t0, t0, 1
	sw    t0, 0(t1)
	li    t1, 5
	blt   t0, t1, 1f
	lui   t1, 0xE000F
	sw    zero, 0(t1)               # SysTick->CTLR = 0
1:	lw    t0, 0(sp)
	lw    t1, 4(sp)
	addi  sp, sp, 16
	mret

# ---- HWCHECK.NEST_MEPC: what happens to mepc / mcause / mstatus of an interrupt when something nests inside it.
# s2_nf: [0] mepc [1] mcause [2] mstatus of the outer handler on entry, [3..5] the same after the nested one returned,
#        [6] sp on entry of the nested handler [7] word at sp+0 [8] word at sp+4 [9] mepc [10] mcause [11] mstatus there,
#        [12] sp of the outer handler when the nested one was triggered, [13] 0: nest IRQ 12, 1: nest an `ecall`, 2: IRQ 12 and an `ecall` in it,
#        [14] mepc [15] mcause of IRQ 12 before that `ecall`, [16], [17] after it
# The handlers save every register they use and the outer one restores mepc itself, so they return in every mode.
	.global s2_h_nf_outer
s2_h_nf_outer:
	addi  sp, sp, -16
	sw    t0, 0(sp)
	sw    t1, 4(sp)
	sw    t2, 8(sp)
	lui   t0, 0xE000F
	sw    zero, 0(t0)               # SWIE off
	la    t2, s2_nf
	csrr  t1, mepc
	sw    t1, 0(t2)
	csrr  t1, mcause
	sw    t1, 4(t2)
	csrr  t1, mstatus
	sw    t1, 8(t2)
	sw    sp, 48(t2)
	li    t1, 0x5a5a5a5a            # mark the two words of the frame the manual does not describe
	sw    t1, -44(sp)
	sw    t1, -48(sp)
	lw    t1, 52(t2)
	addi  t1, t1, -1
	beqz  t1, 2f
	lui   t0, 0xE000E
	addi  t0, t0, 0x200
	li    t1, 0x1000
	sw    t1, 0(t0)                 # PFIC->IPSR: IRQ 12
	j     3f
2:	ecall
3:	nop
	nop
	nop
	nop
	csrr  t1, mepc
	sw    t1, 12(t2)
	csrr  t1, mcause
	sw    t1, 16(t2)
	csrr  t1, mstatus
	sw    t1, 20(t2)
	lw    t1, 0(t2)
	csrw  mepc, t1
	lw    t0, 0(sp)
	lw    t1, 4(sp)
	lw    t2, 8(sp)
	addi  sp, sp, 16
	mret

# the nested handler: IRQ 12 through VTF, and the exceptions `ecall` (11) and illegal instruction (2), which are skipped
	.global HardFault_Handler
	.global s2_h_nf_inner
HardFault_Handler:
s2_h_nf_inner:
	addi  sp, sp, -16
	sw    t1, 0(sp)
	sw    t2, 4(sp)
	la    t2, s2_nf
	addi  t1, sp, 16
	sw    t1, 24(t2)
	lw    t1, 16(sp)
	sw    t1, 28(t2)
	lw    t1, 20(sp)
	sw    t1, 32(t2)
	csrr  t1, mstatus
	sw    t1, 44(t2)
	csrr  t1, mepc
	sw    t1, 36(t2)
	csrr  t1, mcause
	sw    t1, 40(t2)
	bltz  t1, 1f                    # an interrupt
	addi  t1, t1, -11
	beqz  t1, 2f
	addi  t1, t1, 9
9:	bnez  t1, 9b                    # any other exception: stop here
2:	csrr  t1, mepc
	addi  t1, t1, 4
	csrw  mepc, t1
	j     4f
1:	lw    t1, 52(t2)                # mode 2: an `ecall` nests in the nested interrupt (third level)
	addi  t1, t1, -2
	bnez  t1, 4f
	csrr  t1, mepc
	sw    t1, 56(t2)
	csrr  t1, mcause
	sw    t1, 60(t2)
	ecall
	csrr  t1, mepc
	sw    t1, 64(t2)
	csrr  t1, mcause
	sw    t1, 68(t2)
	lw    t1, 56(t2)
	csrw  mepc, t1
4:	lw    t1, 0(sp)
	lw    t2, 4(sp)
	addi  sp, sp, 16
	mret

# uint32_t s2_ecall_top(void): an `ecall` outside of any handler; returns sp at that point
	.global s2_ecall_top
s2_ecall_top:
	li    a0, 0x5a5a5a5a
	sw    a0, -44(sp)
	sw    a0, -48(sp)
	li    a0, 0x1230                # what do mepc and mcause read after the return to the main program?
	csrw  mepc, a0
	li    a0, 7
	csrw  mcause, a0
	ecall
	la    a1, s2_nf
	csrr  a0, mepc
	sw    a0, 12(a1)
	csrr  a0, mcause
	sw    a0, 16(a1)
	mv    a0, sp
	ret
# uint32_t s2_mtval(uint32_t write): write mtval, return what it reads
	.global s2_mtval
s2_mtval:
	csrw  0x343, a0
	csrr  a0, 0x343
	ret
# uint32_t s2_mtvec(uint32_t write): write mtvec, return what it reads, restore it
	.global s2_mtvec
s2_mtvec:
	csrr  a1, mtvec
	csrw  mtvec, a0
	csrr  a0, mtvec
	csrw  mtvec, a1
	ret
# MISC-MEM encodings: fence.i, fence.i with its reserved fields set, funct3 2 … 7
	.global s2_miscmem
s2_miscmem:
	.word 0x0000100f
	ret
	.word 0x0015950f
	ret
	.word 0x0000200f
	ret
	.word 0x0000300f
	ret
	.word 0x0000400f
	ret
	.word 0x0000500f
	ret
	.word 0x0000600f
	ret
	.word 0x0000700f
	ret

# uint32_t s2_frame_test(uint32_t *frame): known register values, software interrupt (IRQ 14 through VTF channel 0)
	.global s2_frame_test
s2_frame_test:
	addi  sp, sp, -16
	sw    ra, 0(sp)
	sw    s0, 4(sp)
	sw    s1, 8(sp)
	sw    tp, 12(sp)
	mv    s0, a0
	lui   s1, 0xE000F
	lui   tp, 0x80000               # SWIE
	li    ra, 0x11110001
	li    t0, 0x22220005
	li    t1, 0x22220006
	li    t2, 0x22220007
	li    a0, 0x3333000a
	li    a1, 0x3333000b
	li    a2, 0x3333000c
	li    a3, 0x3333000d
	li    a4, 0x3333000e
	li    a5, 0x3333000f
	sw    tp, 0(s1)
	nop
	nop
	lw    ra, 0(sp)
	lw    s0, 4(sp)
	lw    s1, 8(sp)
	lw    tp, 12(sp)
	addi  sp, sp, 16
	ret
	.option pop
