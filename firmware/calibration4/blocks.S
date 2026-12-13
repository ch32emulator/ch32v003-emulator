# Calibration stage 4, block, loop and snippet cases (docs/ukoly/U2A-etapa4-casovani.md, docs/CALIBRATION.md).
#
# Method as in stage 1 (ZADANI.md §5.11.3): SysTick runs on HCLK, cal4_call reads CNT, calls the measured code and reads CNT
# again. Three shapes of measured code, all position independent (they run from flash and from a copy in SRAM):
#   block    64 (or 8, 16) identical units followed by `ret`, entered at (end of the units − N × unit size)
#   loop     `a1` = N iterations of a body closed by `addi a1,a1,-1; bnez a1` (bodies that are too big to repeat 64 times)
#   snippet  reads CNT itself into t2, so that the way INTO the code and the way BACK are measured separately
#
# Register convention of the measured code (set by cal4_call):
#   a0 = 0   a1 = regs[0] (loop count, or an operand)   a2 = 0   a3 = regs[1]   a4 = regs[2]   a5 = regs[3]
#   t0 = SysTick base   t1 = entry address   t2 = 0 (snippets: CNT inside)   s0 = CNT before (do not touch)
#   ra = return address   s1 = the same return address (for code that overwrites ra)

	.option arch, +zicsr
	.option norelax                  # .balign must be exact: no linker relaxation in the measured code
	.section .text.cal4blocks,"ax",@progbits
	.balign 4

# ---------------------------------------------------------------- block shapes
.macro BLOCK32 label, count, unit:vararg
	.balign 4
	.global \label
\label:
	.option push
	.option norvc
	.rept \count
	\unit
	.endr
	.option pop
	ret
.endm

# same, the first unit starts at 4k+2
.macro BLOCK32M label, count, unit:vararg
	.balign 4
	.global \label
\label:
	.option push
	.option rvc
	c.nop
	.option pop
	.option push
	.option norvc
	.rept \count
	\unit
	.endr
	.option pop
	ret
.endm

.macro BLOCK16 label, count, unit:vararg
	.balign 4
	.global \label
\label:
	.option push
	.option rvc
	.rept \count
	\unit
	.endr
	.option pop
	ret
.endm

	.balign 4
	.global blk4_empty
blk4_empty:
	ret

# ---- A: parameters without a measurement (16-bit forms, AHB and debug data accesses)
BLOCK16  blk4_slli_c16,  64, c.slli a0, 1
BLOCK16  blk4_lui_c16,   64, c.lui a0, 1
# a1 is never 0 here: the branch is not taken
BLOCK16  blk4_bnt_c16,   64, c.beqz a1, .+2

# c.jr / c.jalr to the next unit; the unit is `c.addi t1,4; c.j<al>r t1`, t1 starts as the entry address
	.balign 4
	.global blk4_cjr
blk4_cjr:
	.option push
	.option rvc
	.rept 64
	c.addi t1, 4
	c.jr t1
	.endr
	.option pop
	ret

	.balign 4
	.global blk4_cjalr
blk4_cjalr:
	.option push
	.option rvc
	.rept 64
	c.addi t1, 4
	c.jalr t1
	.endr
	c.jr s1                          # ra was overwritten by c.jalr
	.option pop

# a5 = the address of the accessed register (RCC, FLASH interface, debug module)
BLOCK32  blk4_ld_w32,    64, lw a0, 0(a5)
# a1 = the value the register holds: the same value is written again
BLOCK32  blk4_st_w32,    64, sw a1, 0(a5)

# ---- series right behind a jump (FETCH.AFTERJUMP): 8 ALU instructions, entered at end − 4k
BLOCK32  blk4_alu8,      8, addi a0, a0, 1

# ---- B1 (J1): taken jumps to a 32-bit instruction at 4k+2, `fence` followed by one
BLOCK32M blk4_jal_mis,   64, jal x0, .+4
BLOCK32M blk4_fence_mis, 64, fence

# unit of 8 bytes: c.j over one halfword to a 32-bit instruction; in the MIS block that instruction sits at 4k+2, in ALN at 4k
.macro JUMPUNIT
	.option push
	.option rvc
	c.j .+4
	c.nop
	.option pop
	.option push
	.option norvc
	addi a0, a0, 1
	.option pop
.endm
	.balign 4
	.global blk4_jump_aln
blk4_jump_aln:
	.rept 32
	JUMPUNIT
	.endr
	ret
	.balign 4
	.option push
	.option rvc
	c.nop                            # the units of the MIS block start at 4k+2
	.option pop
	.global blk4_jump_mis
blk4_jump_mis:
	.rept 32
	JUMPUNIT
	.endr
	ret

# ---- C3: c.lw from flash (a4) and from SRAM (a3), 16 units
BLOCK16  blk4_clw_flash, 16, c.lw a0, 0(a4)
BLOCK16  blk4_clw_sram,  16, c.lw a0, 0(a3)

# ---------------------------------------------------------------- loop shape: a1 = N iterations
.macro LOOPEND label
	.option push
	.option norvc
	addi a1, a1, -1
	bnez a1, \label
	.option pop
	ret
.endm

# body: k 32-bit ALU instructions (LOOP.K<k>: the real backward jump of a loop, J1)
.macro LOOPK label, k
	.balign 4
	.global \label
\label:
	.option push
	.option norvc
	.rept \k
	addi a0, a0, 1
	.endr
	.option pop
	LOOPEND \label
.endm
LOOPK lp4_k0, 0
LOOPK lp4_k1, 1
LOOPK lp4_k2, 2
LOOPK lp4_k4, 4

# the same loop in 16-bit forms: the branch is at 4k+2 for an even k, at 4k for an odd one
.macro LOOPC label, k
	.balign 4
	.global \label
\label:
	.option push
	.option rvc
	.rept \k
	c.addi a0, 1
	.endr
	c.addi a1, -1
	c.bnez a1, \label
	.option pop
	ret
.endm
LOOPC lp4_c0, 0
LOOPC lp4_c2, 2
LOOPC lp4_c1, 1
LOOPC lp4_c3, 3

# J2: body = 8 × (data access, k 32-bit ALU instructions)
.macro J2LOOP label, k, access:vararg
	.balign 4
	.global \label
\label:
	.option push
	.option norvc
	.rept 8
	\access
	.rept \k
	addi a0, a0, 1
	.endr
	.endr
	.option pop
	LOOPEND \label
.endm
# the same with k 16-bit ALU instructions (k even: the next access is 4-byte aligned again)
.macro J2LOOPC label, k, access:vararg
	.balign 4
	.global \label
\label:
	.rept 8
	.option push
	.option norvc
	\access
	.option pop
	.option push
	.option rvc
	.rept \k
	c.addi a0, 1
	.endr
	.option pop
	.endr
	LOOPEND \label
.endm
J2LOOP  lp4_sw_k0, 0, sw a0, 0(a3)
J2LOOP  lp4_sw_k1, 1, sw a0, 0(a3)
J2LOOP  lp4_sw_k2, 2, sw a0, 0(a3)
J2LOOP  lp4_sw_k3, 3, sw a0, 0(a3)
J2LOOPC lp4_sw_c2, 2, sw a0, 0(a3)
J2LOOPC lp4_sw_c4, 4, sw a0, 0(a3)
J2LOOP  lp4_lw_k0, 0, lw a0, 0(a3)
J2LOOP  lp4_lw_k1, 1, lw a0, 0(a3)
J2LOOP  lp4_lw_k2, 2, lw a0, 0(a3)
J2LOOP  lp4_lw_k3, 3, lw a0, 0(a3)
J2LOOPC lp4_lw_c2, 2, lw a0, 0(a3)
J2LOOP  lp4_lwf_k0, 0, lw a0, 0(a4)
J2LOOP  lp4_lwf_k1, 1, lw a0, 0(a4)
J2LOOP  lp4_lwf_k2, 2, lw a0, 0(a4)
J2LOOP  lp4_lwf_k3, 3, lw a0, 0(a4)
J2LOOPC lp4_lwf_c2, 2, lw a0, 0(a4)
J2LOOPC lp4_lwf_c4, 4, lw a0, 0(a4)

# J2 (c): the data access is the first instruction behind a jump (8 × `jal .+4; access`)
.macro J2JUMP label, access:vararg
	.balign 4
	.global \label
\label:
	.option push
	.option norvc
	.rept 8
	jal x0, .+4
	\access
	.endr
	.option pop
	LOOPEND \label
.endm
J2JUMP lp4_jalu, addi a0, a0, 1
J2JUMP lp4_jsw,  sw a0, 0(a3)
J2JUMP lp4_jlw,  lw a0, 0(a3)
J2JUMP lp4_jlwf, lw a0, 0(a4)

# `mret` used as a jump to the next unit (exec.mret): 4 units of `auipc t1; addi t1,16; csrw mepc,t1; mret`.
# The reference loop has a 32-bit `nop` in place of the `mret` and falls through.
.macro MRETLOOP label, last
	.balign 4
	.global \label
\label:
	.option push
	.option norvc
	.rept 4
	auipc t1, 0
	addi  t1, t1, 16
	csrw  mepc, t1
	\last
	.endr
	.option pop
	LOOPEND \label
.endm
MRETLOOP lp4_mret, mret
MRETLOOP lp4_mret_ref, nop

# ---------------------------------------------------------------- snippets with their own CNT read (C1, C2)
# The way in (CNT here − CNT before the call) and the way back (CNT after the return − CNT here) are reported apart.
.macro SNIP name, count, insn:vararg
	.balign 4
	.global \name
\name:
	.option push
	.option norvc
	lw t2, 8(t0)
	.rept \count
	\insn
	.endr
	.option pop
	ret
.endm
.macro SNIPC name, count, insn:vararg
	.balign 4
	.global \name
\name:
	.option push
	.option norvc
	lw t2, 8(t0)
	.option pop
	.option push
	.option rvc
	.rept \count
	\insn
	.endr
	.option pop
	ret
.endm
# C1: what the last instructions before the return to the caller are
SNIP  sn4_none,   0, nop
SNIP  sn4_alu1,   1, addi a0, a0, 1
SNIP  sn4_alu8,   8, addi a0, a0, 1
SNIPC sn4_cal1,   1, c.addi a0, 1
SNIPC sn4_cal8,   8, c.addi a0, 1
SNIP  sn4_lws1,   1, lw a0, 0(a3)
SNIP  sn4_lws8,   8, lw a0, 0(a3)
SNIP  sn4_lwf1,   1, lw a0, 0(a4)
SNIP  sn4_lwf8,   8, lw a0, 0(a4)
SNIP  sn4_lwt1,   1, lw a0, 8(t0)
SNIP  sn4_lwt8,   8, lw a0, 8(t0)
SNIP  sn4_swt1,   1, sw x0, 4(t0)
SNIP  sn4_swt8,   8, sw x0, 4(t0)
SNIP  sn4_sws1,   1, sw a0, 0(a3)
SNIP  sn4_sws8,   8, sw a0, 0(a3)
SNIP  sn4_lwg1,   1, lw a0, 8(a5)
SNIP  sn4_lwg8,   8, lw a0, 8(a5)

# C1: 8 compressed ALU instructions, starting at 4k and at 4k+2 (no CNT read inside)
BLOCK16  blk4_c16x8_aln, 8, c.addi a0, 1
	.balign 4
	.option push
	.option rvc
	c.nop
	.global blk4_c16x8_mis
blk4_c16x8_mis:
	.rept 8
	c.addi a0, 1
	.endr
	ret
	.option pop

# C2: the target of a call is a 32-bit instruction at 4k and at 4k+2
	.balign 4
	.global sn4_call_aln
sn4_call_aln:
	.option push
	.option norvc
	lw t2, 8(t0)
	.option pop
	ret
	.balign 4
	.option push
	.option rvc
	c.nop
	.option pop
	.global sn4_call_mis
sn4_call_mis:
	.option push
	.option norvc
	lw t2, 8(t0)
	.option pop
	ret
	.balign 4
	.global sn4_calu_aln
sn4_calu_aln:
	.option push
	.option norvc
	addi a0, a0, 1
	lw t2, 8(t0)
	.option pop
	ret
	.balign 4
	.option push
	.option rvc
	c.nop
	.option pop
	.global sn4_calu_mis
sn4_calu_mis:
	.option push
	.option norvc
	addi a0, a0, 1
	lw t2, 8(t0)
	.option pop
	ret

# ---------------------------------------------------------------- FETCH.AFTERSLOW: a slow prefix, then k 32-bit ALU
# 8 × c.lw from SRAM (2 cycles each, 2 bytes of code each) lets the prefetcher run ahead; the first instructions of the
# series behind it are then already there. One block per k.
.macro SLOW k
	.balign 4
sn4_slow_\k:
	.option push
	.option rvc
	.rept 8
	c.lw a0, 0(a3)
	.endr
	.option pop
	.option push
	.option norvc
	.rept \k
	addi a0, a0, 1
	.endr
	.option pop
	ret
.endm
	SLOW 0
	SLOW 1
	SLOW 2
	SLOW 3
	SLOW 4
	SLOW 5
	SLOW 6
	SLOW 7
	SLOW 8

# ---------------------------------------------------------------------------
# uint32_t cal4_call(uint32_t entry, const uint32_t *regs)
#   Reads SysTick->CNT, calls `entry`, reads CNT again; returns the difference and stores
#   { CNT before, t2, CNT after } into cal4_stamp.
# ---------------------------------------------------------------------------
	.balign 4
	.global cal4_call
cal4_call:
	.option push
	.option norvc
	addi  sp, sp, -16
	sw    ra, 0(sp)
	sw    s0, 4(sp)
	sw    s1, 8(sp)
	mv    t1, a0
	lw    a3, 4(a1)
	lw    a4, 8(a1)
	lw    a5, 12(a1)
	lw    a1, 0(a1)
	lui   t0, 0xE000F                 # SysTick base 0xE000F000
	la    s1, 9f
	li    a0, 0
	li    a2, 0
	li    t2, 0
	.balign 4
	lw    s0, 8(t0)                   # CNT before
	jalr  ra, 0(t1)
9:	lw    a2, 8(t0)                   # CNT after
	la    a1, cal4_stamp
	sw    s0, 0(a1)
	sw    t2, 4(a1)
	sw    a2, 8(a1)
	sub   a0, a2, s0
	lw    ra, 0(sp)
	lw    s0, 4(sp)
	lw    s1, 8(sp)
	addi  sp, sp, 16
	ret
	.option pop

	.section .rodata.cal4tab,"a",@progbits
	.balign 4
	.global sn4_slow_fn
sn4_slow_fn:
	.word sn4_slow_0, sn4_slow_1, sn4_slow_2, sn4_slow_3, sn4_slow_4, sn4_slow_5, sn4_slow_6, sn4_slow_7, sn4_slow_8
