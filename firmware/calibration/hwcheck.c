// Verification part (HWCHECK) of the calibration firmware (ZADANI.md §5.11.3, §11).
// Each line `HWCHECK <id> <result>` verifies one assumption from docs/ASSUMPTIONS.md
// on the real chip; the same firmware runs in the emulator. Raw instruction words are
// executed from SRAM trampolines; the exception handler (startup.S) records the trap
// and resumes after the faulting instruction.
#include "ch32fun.h"
#include "cal.h"
#include <stdio.h>

volatile hw_trap_t hw_trap;
/* Scratch memory for the access tests (a static object, so it cannot collide with the stack). */
static volatile uint32_t hw_scratch[8] __attribute__((aligned(4)));

typedef uint32_t (*fn_t)(uint32_t, uint32_t);
extern uint32_t call_with_sp(uint32_t fn, uint32_t a0, uint32_t a1, uint32_t newsp);
static uint32_t tramp[4] __attribute__((aligned(4)));

static void clear_trap(void) {
	hw_trap.count = hw_trap.cause = hw_trap.epc = hw_trap.tval = 0;
}

/* Execute one 32-bit instruction followed by ret from SRAM. */
static uint32_t run32(uint32_t insn, uint32_t a0, uint32_t a1) {
	tramp[0] = insn;
	tramp[1] = 0x00008067u; /* ret */
	asm volatile("fence" ::: "memory");
	clear_trap();
	return ((fn_t)tramp)(a0, a1);
}

/* Execute one 16-bit instruction followed by ret. */
static uint32_t run16(uint16_t insn, uint32_t a0, uint32_t a1) {
	volatile uint16_t *h = (volatile uint16_t *)tramp;
	h[0] = insn;
	h[1] = 0x8067u; /* ret, low half  */
	h[2] = 0x0000u; /* ret, high half */
	asm volatile("fence" ::: "memory");
	clear_trap();
	return ((fn_t)tramp)(a0, a1);
}

#define CSRR(csr)    (0x00002573u | ((uint32_t)(csr) << 20)) /* csrrs a0, csr, x0 */
#define CSRW(csr)    (0x00051073u | ((uint32_t)(csr) << 20)) /* csrrw x0, csr, a0 */

static void report(const char *id, const char *what, uint32_t value) {
	if (hw_trap.count)
		printf("HWCHECK %s %s exc=%d mcause=%08x mepc=%08x mtval=%08x\n", id, what, (int)hw_trap.count,
		       (unsigned)hw_trap.cause, (unsigned)hw_trap.epc, (unsigned)hw_trap.tval);
	else
		printf("HWCHECK %s %s exc=0 value=%08x\n", id, what, (unsigned)value);
}

void hwcheck_run(void) {
	volatile uint32_t *scratch = hw_scratch;
	scratch[0] = 0x44332211u;
	scratch[1] = 0x88776655u;

	// A-001 / A-002: misaligned accesses
	uint32_t v;
	v = run32(0x00052503u, (uint32_t)scratch + 1, 0); /* lw a0, 0(a0) */
	report("HWCHECK.MISALIGNED", "lw@+1", v);
	v = run32(0x00051503u, (uint32_t)scratch + 1, 0); /* lh a0, 0(a0) */
	report("HWCHECK.MISALIGNED", "lh@+1", v);
	v = run32(0x00b52023u, (uint32_t)scratch + 1, 0x5a5a5a5au); /* sw a1, 0(a0) */
	report("HWCHECK.MISALIGNED", "sw@+1", scratch[0]);
	v = run32(0x00b51023u, (uint32_t)scratch + 1, 0x5a5a5a5au); /* sh a1, 0(a0) */
	report("HWCHECK.MISALIGNED", "sh@+1", scratch[0]);

	// A-006 / A-008: access to an unmapped address
	v = run32(0x00052503u, 0x50000000u, 0); /* lw a0, 0(a0) */
	report("HWCHECK.UNMAPPED", "lw@0x50000000", v);
	v = run32(0x00b52023u, 0x50000000u, 1);
	report("HWCHECK.UNMAPPED", "sw@0x50000000", 0);

	// A-002 / A-003: illegal instructions (mtval content, which encodings trap)
	v = run32(0xffffffffu, 0x1234, 0);
	report("HWCHECK.MTVAL", "illegal32-ffffffff", v);
	v = run16(0x0000u, 0x1234, 0);
	report("HWCHECK.MTVAL", "illegal16-0000", v);
	v = run32(CSRR(0x123), 0xdead, 0);
	report("HWCHECK.ILLEGAL", "csrr-unknown-0x123", v);
	v = run32(CSRW(0x123), 0xdead, 0);
	report("HWCHECK.ILLEGAL", "csrw-unknown-0x123", v);
	v = run32(0x0000100fu, 0xdead, 0);
	report("HWCHECK.ILLEGAL", "fence.i", v);
	v = run32(0x02b50533u, 7, 6); /* mul a0, a0, a1 */
	report("HWCHECK.ILLEGAL", "mul(7,6)", v);
	v = run16(0x1506u, 1, 0); /* c.slli a0, 33 (shamt[5] = 1) */
	report("HWCHECK.ILLEGAL", "c.slli-shamt33", v);
	v = run16(0x9105u, 0x100, 0); /* c.srli a0, 33 */
	report("HWCHECK.ILLEGAL", "c.srli-shamt33", v);
	v = run16(0x9505u, 0x100, 0); /* c.srai a0, 33 */
	report("HWCHECK.ILLEGAL", "c.srai-shamt33", v);
	v = run32(0x00100813u, 0xdead, 0); /* addi x16, x0, 1 (register does not exist in RV32E) */
	report("HWCHECK.ILLEGAL", "addi-x16", v);

	// A-007: identification registers and misa write
	for (int i = 0; i < 5; i++) {
		static const uint16_t ids[5] = { 0x301, 0xf12, 0xf13, 0xf11, 0xf14 };
		static const char *names[5] = { "misa", "marchid", "mimpid", "mvendorid", "mhartid" };
		v = run32(CSRR(ids[i]), 0xdead, 0);
		report("HWCHECK.IDREGS", names[i], v);
	}
	run32(CSRW(0x301), 0xffffffffu, 0); /* write misa */
	v = run32(CSRR(0x301), 0xdead, 0);
	report("HWCHECK.IDREGS", "misa-after-write", v);
	run32(CSRW(0xf12), 0, 0);
	report("HWCHECK.IDREGS", "marchid-write", 0);

	// A-004: INTSYSCR
	run32(CSRW(0x804), 0x0b, 0);
	v = run32(CSRR(0x804), 0xdead, 0);
	report("HWCHECK.INTSYSCR", "write-0x0b", v);
	run32(CSRW(0x804), 0xffffffffu, 0);
	v = run32(CSRR(0x804), 0xdead, 0);
	report("HWCHECK.INTSYSCR", "write-ffffffff", v);
	run32(CSRW(0x804), 0, 0);

	// A-022: debug CSRs from machine mode
	static const uint16_t dbg[4] = { 0x7b0, 0x7b1, 0x7b2, 0x7b3 };
	static const char *dnames[4] = { "dcsr", "dpc", "dscratch0", "dscratch1" };
	for (int i = 0; i < 4; i++) {
		v = run32(CSRR(dbg[i]), 0xdead, 0);
		report("HWCHECK.DEBUGCSR", dnames[i], v);
		run32(CSRW(dbg[i]), 0x1234abcdu, 0);
		report("HWCHECK.DEBUGCSR", dnames[i], 0); /* write: shows exc= only */
	}

	// A-021: mtvec. Restore the real value afterwards.
	uint32_t saved_mtvec = run32(CSRR(0x305), 0, 0);
	static const uint32_t mt[] = { 0x00000403u, 0x00000103u, 0x00000401u, 0x00000402u, 0x00000400u };
	for (unsigned i = 0; i < sizeof(mt) / sizeof(mt[0]); i++) {
		run32(CSRW(0x305), mt[i], 0);
		v = run32(CSRR(0x305), 0xdead, 0);
		printf("HWCHECK.MTVEC write=%08x read=%08x\n", (unsigned)mt[i], (unsigned)v);
	}
	run32(CSRW(0x305), saved_mtvec, 0);

	// A-029: mstatus after mret; A-003: mstatus bit behaviour
	{
		uint32_t before, after;
		asm volatile(
			".option arch, +zicsr\n"
			"la   t0, 1f\n"
			"csrw mepc, t0\n"
			"li   t0, 0x1880\n"
			"csrw mstatus, t0\n"
			"mret\n"
			"1: csrr %0, mstatus\n"
			: "=r"(after) : : "t0", "memory");
		before = after;
		printf("HWCHECK.MRET mstatus-after-mret-with-0x1880=%08x\n", (unsigned)before);
		run32(CSRW(0x300), 0xffffffffu, 0);
		v = run32(CSRR(0x300), 0, 0);
		printf("HWCHECK.MSTATUS write-ffffffff read=%08x\n", (unsigned)v);
		run32(CSRW(0x300), 0x1880u, 0);
	}

	// A-023: XW instructions (encodings from llvm-mc, ZADANI.md §2.1; a0 = x10, a1 = x11).
	{
		static const struct { const char *name; uint16_t insn; int sp; int store; int off; int width; } xw[] = {
			{ "qk.c.lbu a0,5(a1)",   0x31c8, 0, 0, 5, 1 }, { "qk.c.lhu a0,6(a1)",   0x21ea, 0, 0, 6, 2 },
			{ "qk.c.sb a0,7(a1)",    0xb1e8, 0, 1, 7, 1 }, { "qk.c.sh a0,10(a1)",   0xa5aa, 0, 1, 10, 2 },
			{ "qk.c.lbusp a0,3(sp)", 0x8188, 1, 0, 3, 1 }, { "qk.c.lhusp a0,6(sp)", 0x8328, 1, 0, 6, 2 },
			{ "qk.c.sbsp a0,3(sp)",  0x81c8, 1, 1, 3, 1 }, { "qk.c.shsp a0,6(sp)",  0x8368, 1, 1, 6, 2 },
		};
		volatile uint8_t *b = (volatile uint8_t *)scratch;
		scratch[2] = scratch[3] = 0;
		for (unsigned i = 0; i < sizeof(xw) / sizeof(xw[0]); i++) {
			for (int k = 0; k < 16; k++) b[k] = (uint8_t)(0xa0 + k);
			uint32_t base = (uint32_t)b;
			uint32_t arg = xw[i].store ? (xw[i].width == 1 ? 0x5au : 0x1234u) : 0xdeadu;
			volatile uint16_t *h = (volatile uint16_t *)tramp;
			h[0] = xw[i].insn; h[1] = 0x8067u; h[2] = 0x0000u;
			asm volatile("fence" ::: "memory");
			clear_trap();
			uint32_t r = xw[i].sp ? call_with_sp((uint32_t)tramp, arg, 0, base) : ((fn_t)tramp)(arg, base);
			uint32_t want;
			int ok;
			if (xw[i].store) {
				want = arg;
				uint32_t got = xw[i].width == 1 ? b[xw[i].off] : (uint32_t)(b[xw[i].off] | (b[xw[i].off + 1] << 8));
				ok = !hw_trap.count && got == want;
				r = got;
			} else {
				want = xw[i].width == 1 ? (uint32_t)b[xw[i].off] : (uint32_t)(b[xw[i].off] | (b[xw[i].off + 1] << 8));
				ok = !hw_trap.count && r == want;
			}
			printf("HWCHECK.XW %s %s got=%08x want=%08x exc=%d mcause=%08x\n", xw[i].name, ok ? "ok" : "FAIL", (unsigned)r,
			       (unsigned)want, (int)hw_trap.count, (unsigned)hw_trap.cause);
		}
	}

	// CSR dump (like examples/self_modify_code): which CSRs exist, and their values
	{
		int readable = 0, trapped = 0;
		for (uint32_t csr = 0; csr < 4096; csr++) {
			v = run32(CSRR(csr), 0, 0);
			if (hw_trap.count) { trapped++; continue; }
			readable++;
			if (v) printf("HWCHECK.CSRDUMP csr=%03x value=%08x\n", (unsigned)csr, (unsigned)v);
		}
		printf("HWCHECK.CSRDUMP readable=%d trapped=%d\n", readable, trapped);
	}
	clear_trap();
}

// ---- HWCHECK.RESET_STATE (A-027) ----

static void print_capture(const char *tag) {
	volatile uint32_t *c = CAPTURE_BASE;
	printf("HWCHECK.RESET_STATE %s regs", tag);
	for (int i = 0; i < 15; i++) printf(" x%d=%08x", i + 1, (unsigned)c[i]);
	printf("\nHWCHECK.RESET_STATE %s ramsum=%08x sample=%08x,%08x,%08x,%08x marker-survived=%d\n", tag, (unsigned)c[15],
	       (unsigned)c[16], (unsigned)c[17], (unsigned)c[18], (unsigned)c[19], (int)c[22]);
	printf("HWCHECK.RESET_STATE %s rcc ctlr=%08x cfgr0=%08x rstsckr=%08x\n", tag, (unsigned)c[23], (unsigned)c[24], (unsigned)c[25]);
}

/* Called early in main(): if this boot follows our own SYSRESET, print its capture and stop.
 * SFTRSTF alone does not say that: a programmer (minichlink -b / -T) reboots the chip with a
 * software reset too. Only our own SYSRESET finds the marker (startup.S consumes it). */
uint32_t hwcheck_after_sysreset(void) {
	if (!(RCC->RSTSCKR & RCC_SFTRSTF) || !CAPTURE_BASE[22]) return 0;
	RCC->RSTSCKR |= RCC_RMVF;
	printf("HWCHECK.RESET_STATE boot=after-SYSRESET\n");
	print_capture("after-SYSRESET");
	printf("HWCHECK done\n");
	return 1;
}

/* Power-on capture was taken by startup.S; print it, plant the marker and reset. */
void hwcheck_reset_state(void) {
	/* after a reboot by the programmer this capture is not the one of a power-on */
	const char *tag = (CAPTURE_BASE[25] & RCC_SFTRSTF) ? "programmer-reset" : "power-on";
	printf("HWCHECK.RESET_STATE boot=%s\n", tag);
	print_capture(tag);
	volatile uint32_t *c = CAPTURE_BASE;
	c[20] = 0xC0FFEE11u;
	c[21] = 0x0BADF00Du;
	printf("HWCHECK.RESET_STATE SYSRESET follows\n");
	for (volatile int i = 0; i < 200000; i++) {} /* let the host read the line */
	PFIC->CFGR = 0xBEEF0000u | (1u << 7); /* NVIC_SystemReset (ch32fun.h:610-612) */
	for (;;) {}
}
