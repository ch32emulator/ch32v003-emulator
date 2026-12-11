# Calibration measurement sequences (ZADANI.md §5.11.3, stage 1).
#
# Every case is a block of 64 identical units followed by `ret`. The C driver enters
# the block at (end of units − N × unit size) for N = 1, 8, 64, so the work between
# the two SysTick reads grows with N while the fixed entry/exit overhead stays the
# same (it is measured separately by the EMPTY case). The blocks are written in
# assembly so that the compiler cannot reorder, merge or compress them.
#
# Register convention of the measured code (set by cal_call below):
#   a0 accumulator (starts 0)   a2 = 0   a3 = &SRAM scratch   a4 = &flash constants
#   a5 = GPIOD base             t0 = SysTick base            ra = return address
# Blocks are position independent (relative control flow only), so they run unchanged
# from flash and from a copy in SRAM.

	.option arch, +zicsr
	.section .text.calcases,"ax",@progbits
	.balign 4

# unit repeated 64 times, 4-byte aligned start, 32-bit encodings forced
.macro BLOCK32 label, unit:vararg
	.balign 4
	.global \label
\label:
	.option push
	.option norvc
	.rept 64
	\unit
	.endr
	.option pop
	ret
.endm

# same, but the first unit starts at 4k+2 (a halfword of padding precedes it)
.macro BLOCK32M label, unit:vararg
	.balign 4
	.global \label
\label:
	.2byte 0x0001                     # c.nop (padding), units start at +2
	.option push
	.option norvc
	.rept 64
	\unit
	.endr
	.option pop
	ret
.endm

# 16-bit (compressed) unit
.macro BLOCK16 label, unit:vararg
	.balign 4
	.global \label
\label:
	.option push
	.option rvc
	.rept 64
	\unit
	.endr
	.option pop
	ret
.endm

	.balign 4
	.global blk_empty
blk_empty:
	ret

BLOCK16  blk_alu_c16,    c.addi a0, 1
BLOCK32  blk_alu_c32,    addi a0, a0, 1
BLOCK32M blk_alu_c32m,   addi a0, a0, 1
#ifdef CH32V00x
# Zmmul (core V2C, M21): a multiplication of the accumulator by itself (0), 32-bit encoding
BLOCK32  blk_mul_c32,    mul a0, a0, a0
#endif
BLOCK32  blk_shift_c32,  slli a0, a0, 1
BLOCK32  blk_upper_c32,  lui a0, 1
BLOCK32  blk_csr_c32,    csrr a0, 0xf12
BLOCK32  blk_fence_c32,  fence

# branches: never taken / taken to the very next unit
BLOCK32  blk_br_nt_c32,  bne x0, x0, .+8
BLOCK32  blk_br_t_c32,   beq x0, x0, .+4
BLOCK16  blk_br_t_c16,   c.beqz a2, .+2
BLOCK32  blk_jal_c32,    jal x0, .+4
BLOCK16  blk_jal_c16,    c.j .+2
# jalr needs its target in a register: auipc + jalr pair (two units of 4 bytes = one 8-byte unit)
	.balign 4
	.global blk_jalr_pair
blk_jalr_pair:
	.option push
	.option norvc
	.rept 64
	auipc a0, 0
	jalr x0, 8(a0)
	.endr
	.option pop
	ret

# SRAM data accesses
BLOCK32  blk_ld_sram_w8,   lbu a0, 0(a3)
BLOCK32  blk_ld_sram_w16,  lhu a0, 0(a3)
BLOCK32  blk_ld_sram_w32,  lw a0, 0(a3)
BLOCK16  blk_ld_sram_w32c, c.lw a0, 0(a3)
BLOCK32  blk_st_sram_w8,   sb a0, 0(a3)
BLOCK32  blk_st_sram_w16,  sh a0, 0(a3)
BLOCK32  blk_st_sram_w32,  sw a0, 0(a3)
BLOCK16  blk_st_sram_w32c, c.sw a0, 0(a3)

# flash data reads (a4 points to a constant table in flash)
BLOCK32  blk_ld_flash_w8,   lbu a0, 0(a4)
BLOCK32  blk_ld_flash_w16,  lhu a0, 0(a4)
BLOCK32  blk_ld_flash_w32,  lw a0, 0(a4)
BLOCK16  blk_ld_flash_w32c, c.lw a0, 0(a4)

# GPIOD: INDR read (+8), BSHR write of 0 (+0x10, no pin changes)
BLOCK32  blk_ld_gpio_w32,   lw a0, 8(a5)
BLOCK32  blk_st_gpio_w32,   sw a0, 16(a5)
BLOCK16  blk_st_gpio_w32c,  c.sw a0, 16(a5)
BLOCK32  blk_st_gpio_w8,    sb a0, 16(a5)

# SysTick: CNT reads (+8), SR write (+4, writing 0 only clears the flag)
BLOCK32  blk_ld_systick_w32, lw a0, 8(t0)
BLOCK32  blk_ld_systick_w16, lhu a0, 8(t0)
BLOCK32  blk_ld_systick_w8,  lbu a0, 8(t0)
BLOCK32  blk_st_systick_w32, sw x0, 4(t0)

# ---------------------------------------------------------------------------
# uint32_t cal_call(uint32_t entry, const uint32_t *regs)
#   Reads SysTick->CNT, calls `entry` with the register convention above, reads
#   SysTick->CNT again and returns the difference (HCLK cycles, includes the fixed overhead).
#   regs[0] = &SRAM scratch, regs[1] = &flash constants, regs[2] = GPIOD base
# ---------------------------------------------------------------------------
	.balign 4
	.global cal_call
cal_call:
	.option push
	.option norvc
	mv    t2, ra
	mv    t1, a0
	lw    a3, 0(a1)
	lw    a4, 4(a1)
	lw    a5, 8(a1)
	lui   t0, 0xE000F                 # SysTick base 0xE000F000
	li    a0, 0
	li    a2, 0
	lw    a1, 8(t0)                   # CNT before
	jalr  ra, 0(t1)                   # run the measured block
	lw    a2, 8(t0)                   # CNT after
	sub   a0, a2, a1
	mv    ra, t2
	ret
	.option pop

# void cal_flush(void): executes a 64-instruction flash block that is not part of any
# measured case, so that the next measurement starts with a cold prefetch buffer.
	.balign 4
	.global cal_flush
cal_flush:
	.option push
	.option norvc
	.rept 32
	addi t1, t1, 1
	.endr
	ret
	.option pop

# uint32_t call_with_sp(uint32_t fn, uint32_t a0, uint32_t a1, uint32_t newsp)
# Calls fn(a0, a1) with sp temporarily replaced (HWCHECK.XW stack-relative accesses).
	.balign 4
	.global call_with_sp
call_with_sp:
	addi  sp, sp, -8
	sw    ra, 0(sp)
	sw    s0, 4(sp)
	mv    s0, sp
	mv    t1, a0
	mv    sp, a3
	mv    a0, a1
	mv    a1, a2
	jalr  ra, 0(t1)
	mv    sp, s0
	lw    ra, 0(sp)
	lw    s0, 4(sp)
	addi  sp, sp, 8
	ret
