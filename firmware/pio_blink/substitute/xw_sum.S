# Substitute for the XW instruction selection of the WCH compiler (see ../src/main.c):
# uint32_t xw_sum(const uint8_t *p /*a0*/, int n /*a1*/) with a XW compressed load in the loop.
# The halfword 0x2114 is `c.lbu a3, 0(a0)` of the XW extension (llvm-mc 21: `qk.c.lbu`, encoding [0x14, 0x21]; A-023).
	.section .text.xw_sum,"ax",@progbits
	.balign 2
	.global xw_sum
	.type xw_sum, @function
xw_sum:
	li   a2, 0
1:	beqz a1, 2f
	.2byte 0x2114            # c.lbu a3, 0(a0)  (XW)
	add  a2, a2, a3
	addi a0, a0, 1
	addi a1, a1, -1
	j    1b
2:	mv   a0, a2
	ret
	.size xw_sum, .-xw_sum
