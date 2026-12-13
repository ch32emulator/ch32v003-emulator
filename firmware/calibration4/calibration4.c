// Calibration firmware, STAGE 4 (ZADANI.md §5.11.3, docs/ukoly/U2A-etapa4-casovani.md): the timing parameters that have no
// measurement yet and the cases that decide the structure of the model (docs/ANALYZA-Q024.md, J1–J5 and the residuals).
// Runs the same on the real chip and in the emulator; prints the protocol "CAL v1" (docs/CALIBRATION.md).
//
// SysTick counts HCLK (STCLK = 1). Blocks, loops and snippets: blocks.S. Exceptions, interrupts, DMA probes: irq.S.
// Every case is repeated REPS times (min / median / max); printf (debug module traffic) only runs between measurements.
//
// How the parameters follow from the lines (u = (T64 − T8) / 56 in the configuration 48M.ACTLR1.RAM unless said otherwise;
// w = fetch.sram.word, f = ctrl.flush; docs/TIMING.md):
//   exec.shift.c16  = u(SHIFT.C16)                      exec.upper.c16 = u(UPPER.C16)
//   exec.branch.nt.c16 = u(BRANCH.NT.C16)
//   exec.jalr.c16   = u(JALR.CJR.C16) − exec.alu.c16 − f − w                     (also u(JALR.CJALR.C16) − …)
//   data.ahb.load   = u(LOAD.AHB.W32) − exec.load.c32   data.ahb.store = u(STORE.AHB.W32) − exec.store.c32
//   data.debug.load = u(LOAD.DEBUG.W32) − exec.load.c32
//   exec.mret.c32   = (u(MRET.LOOP) − u(MRET.REF)) / 4 + exec.alu.c32 − f − w      (u per iteration, 4 units each)
//   exception entry (48M.ACTLR1): E(x) = stamp in the handler − CNT before, x = ecall or an illegal instruction:
//     E(x) = pre + [exec of x] + ctrl.trap + (words of the handler), pre = the CNT read (the same in every case)
//     exec.ecall.c32 = E(ECALL) − E(ILLEGAL)            ctrl.trap = E(ILLEGAL) − pre − words
//   (the model fetches the handler after ctrl.trap; on the chip the first word hides in the entry: docs/ukoly/U2A-nalezy.md)
#include "ch32fun.h"
#include <stdio.h>

#ifndef CH32FUN_COMMIT
#define CH32FUN_COMMIT "unknown"
#endif

#define FW_VERSION "4.0.0"
#define REPS 9
#define RAM_BUF_BYTES 280
#define SKIPPED 0xffff

extern uint32_t cal4_call(uint32_t entry, const uint32_t *regs);
volatile uint32_t cal4_stamp[3];

/* blocks.S */
#define BLK(name) extern const char name[]
BLK(blk4_empty); BLK(blk4_slli_c16); BLK(blk4_lui_c16); BLK(blk4_bnt_c16); BLK(blk4_cjr); BLK(blk4_cjalr);
BLK(blk4_ld_w32); BLK(blk4_st_w32); BLK(blk4_alu8); BLK(blk4_jal_mis); BLK(blk4_fence_mis); BLK(blk4_jump_aln); BLK(blk4_jump_mis);
BLK(blk4_clw_flash); BLK(blk4_clw_sram); BLK(blk4_c16x8_aln); BLK(blk4_c16x8_mis);
BLK(lp4_k0); BLK(lp4_k1); BLK(lp4_k2); BLK(lp4_k4); BLK(lp4_c0); BLK(lp4_c2); BLK(lp4_c1); BLK(lp4_c3);
BLK(lp4_sw_k0); BLK(lp4_sw_k1); BLK(lp4_sw_k2); BLK(lp4_sw_k3); BLK(lp4_sw_c2); BLK(lp4_sw_c4);
BLK(lp4_lw_k0); BLK(lp4_lw_k1); BLK(lp4_lw_k2); BLK(lp4_lw_k3); BLK(lp4_lw_c2);
BLK(lp4_lwf_k0); BLK(lp4_lwf_k1); BLK(lp4_lwf_k2); BLK(lp4_lwf_k3); BLK(lp4_lwf_c2); BLK(lp4_lwf_c4);
BLK(lp4_jalu); BLK(lp4_jsw); BLK(lp4_jlw); BLK(lp4_jlwf); BLK(lp4_mret); BLK(lp4_mret_ref);
BLK(sn4_none); BLK(sn4_alu1); BLK(sn4_alu8); BLK(sn4_cal1); BLK(sn4_cal8); BLK(sn4_lws1); BLK(sn4_lws8); BLK(sn4_lwf1); BLK(sn4_lwf8);
BLK(sn4_lwt1); BLK(sn4_lwt8); BLK(sn4_swt1); BLK(sn4_swt8); BLK(sn4_sws1); BLK(sn4_sws8); BLK(sn4_lwg1); BLK(sn4_lwg8);
BLK(sn4_call_aln); BLK(sn4_call_mis); BLK(sn4_calu_aln); BLK(sn4_calu_mis);
extern const char *const sn4_slow_fn[9];

/* irq.S */
extern void s4_ecall(volatile uint32_t *stamp), s4_illegal(volatile uint32_t *stamp);
extern void s4_irq(volatile uint32_t *stamp, uint32_t mask);
typedef void (*seq_t)(volatile uint32_t *stamp);
extern void s4_pfic_nop(volatile uint32_t *), s4_pfic_cnop(volatile uint32_t *), s4_pfic_lwf(volatile uint32_t *);
extern void s4_exti_nop(volatile uint32_t *), s4_exti_cnop(volatile uint32_t *), s4_exti_lwf(volatile uint32_t *);
BLK(s4_pfic_nop_end); BLK(s4_pfic_cnop_end); BLK(s4_pfic_lwf_end); BLK(s4_exti_cnop_end);
BLK(h4_exc); BLK(h4_exc_end); BLK(h4_aln); BLK(h4_aln_end); BLK(h4_mis); BLK(h4_alu1); BLK(h4_alu1_end); BLK(h4_lw1); BLK(h4_lw1_end);
BLK(h4_mret); BLK(h4_mret_end); BLK(h4_sw); BLK(h4_sw_end); BLK(h4_lw); BLK(h4_lw_end); BLK(h4_j4_pfic); BLK(h4_j4_exti);
typedef uint32_t (*probe_t)(uint32_t entry, volatile uint32_t *cfgr, uint32_t cfg, volatile uint32_t *probe);
extern uint32_t dma4_probe_even(uint32_t, volatile uint32_t *, uint32_t, volatile uint32_t *);
extern uint32_t dma4_probe_odd(uint32_t, volatile uint32_t *, uint32_t, volatile uint32_t *);
BLK(dma4_sled_even); BLK(dma4_sled_odd);
extern uint32_t dma4_start_ts(volatile uint32_t *cfgr, uint32_t cfg);
extern void InterruptVector(void);
extern void s4_set_mtvec(uint32_t v), s4_set_intsyscr(uint32_t v);

/* read by the flash data loads (J2, C1, C3, J4) */
const uint32_t s4_const[4] __attribute__((aligned(4))) = { 0x12345678u, 0x9abcdef0u, 0x0badf00du, 0xc0ffee11u };
static volatile uint32_t sram_scratch[4] __attribute__((aligned(4)));
static uint8_t ram_buf[RAM_BUF_BYTES] __attribute__((aligned(4)));
static uint32_t ram_handler[8] __attribute__((aligned(4)));
/* the unified exception entry in SRAM needs a 1 KB aligned address (manual 3.2); this one is free: .data and .bss end below
 * it (checked at the start) and the stack is far above */
#define RAM_EXC_ADDR 0x20000400u
extern uint32_t _ebss[];

// ------------------------------------------------------------------------------------------------ results
typedef struct { const char *id; const char *suffix; uint16_t n, min, med, max; } line_t;
#define MAXLINES 32
static line_t lines[MAXLINES];
static int nlines;
static const char *config = "48M.ACTLR1";

static void flush_lines(void) {
	for (int i = 0; i < nlines; i++)
		printf("CAL %s%s %s n=%d min=%d med=%d max=%d\n", lines[i].id, lines[i].suffix, config, lines[i].n, lines[i].min, lines[i].med, lines[i].max);
	nlines = 0;
}

static void add_line(const char *id, const char *suffix, int n, uint16_t *v) {
	for (int i = 1; i < REPS; i++) { /* insertion sort */
		uint16_t x = v[i];
		int j = i - 1;
		while (j >= 0 && v[j] > x) { v[j + 1] = v[j]; j--; }
		v[j + 1] = x;
	}
	if (nlines == MAXLINES) flush_lines(); /* between two cases, never inside a measurement */
	line_t *l = &lines[nlines++];
	l->id = id;
	l->suffix = suffix;
	l->n = (uint16_t)n;
	l->min = v[0];
	l->med = v[REPS / 2];
	l->max = v[REPS - 1];
}

// ------------------------------------------------------------------------------------------------ blocks, loops, snippets
enum { K_BLOCK, K_WHOLE, K_LOOP, K_SNIP, K_SLOW };
enum { NS_STD, NS_HALF, NS_C3, NS_K, NS_ONE };
enum { A5_GPIO, A5_RCC, A5_FLASHIF, A5_DEBUG };

typedef struct {
	const char *id;
	const char *blk;
	uint8_t unit;   /* K_BLOCK: bytes per unit */
	uint8_t first;  /* K_BLOCK: offset of the first unit */
	uint8_t nunits; /* K_BLOCK: units in the block; K_WHOLE, K_SNIP: the n of the line */
	uint8_t kind, ns, a5;
} case_t;

static const case_t cases[] = {
	{ "S4.EMPTY", blk4_empty, 0, 0, 0, K_BLOCK, NS_STD, A5_GPIO },
	// A
	{ "SHIFT.C16", blk4_slli_c16, 2, 0, 64, K_BLOCK, NS_STD, A5_GPIO },
	{ "UPPER.C16", blk4_lui_c16, 2, 0, 64, K_BLOCK, NS_STD, A5_GPIO },
	{ "BRANCH.NT.C16", blk4_bnt_c16, 2, 0, 64, K_BLOCK, NS_STD, A5_GPIO },
	{ "JALR.CJR.C16", blk4_cjr, 4, 0, 64, K_BLOCK, NS_STD, A5_GPIO },
	{ "JALR.CJALR.C16", blk4_cjalr, 4, 0, 64, K_BLOCK, NS_STD, A5_GPIO },
	{ "LOAD.AHB.W32", blk4_ld_w32, 4, 0, 64, K_BLOCK, NS_STD, A5_RCC },
	{ "LOAD.AHB.FLASHIF.W32", blk4_ld_w32, 4, 0, 64, K_BLOCK, NS_STD, A5_FLASHIF },
	{ "STORE.AHB.W32", blk4_st_w32, 4, 0, 64, K_BLOCK, NS_STD, A5_RCC },
	{ "LOAD.DEBUG.W32", blk4_ld_w32, 4, 0, 64, K_BLOCK, NS_STD, A5_DEBUG },
	// A.3: how many instructions behind a jump / behind a slow prefix run at full speed (totals, not slopes)
	{ "FETCH.AFTERJUMP", blk4_alu8, 4, 0, 8, K_BLOCK, NS_K, A5_GPIO },
	{ "FETCH.AFTERSLOW", 0, 0, 0, 0, K_SLOW, NS_K, A5_GPIO },
	// exec.mret
	{ "MRET.LOOP", lp4_mret, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "MRET.REF", lp4_mret_ref, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	// B1 (J1)
	{ "J1.LOOP.K0", lp4_k0, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J1.LOOP.K1", lp4_k1, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J1.LOOP.K2", lp4_k2, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J1.LOOP.K4", lp4_k4, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J1.LOOP.C16.K0", lp4_c0, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J1.LOOP.C16.K2", lp4_c2, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J1.LOOP.C16.K1", lp4_c1, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J1.LOOP.C16.K3", lp4_c3, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J1.JAL.MIS", blk4_jal_mis, 4, 2, 64, K_BLOCK, NS_STD, A5_GPIO },
	{ "J1.FENCE.MIS", blk4_fence_mis, 4, 2, 64, K_BLOCK, NS_STD, A5_GPIO },
	{ "J1.JUMP.ALN", blk4_jump_aln, 8, 0, 32, K_BLOCK, NS_HALF, A5_GPIO },
	{ "J1.JUMP.MIS", blk4_jump_mis, 8, 0, 32, K_BLOCK, NS_HALF, A5_GPIO },
	// B2 (J2): 8 units per iteration
	{ "J2.SW.K0", lp4_sw_k0, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J2.SW.K1", lp4_sw_k1, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J2.SW.K2", lp4_sw_k2, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J2.SW.K3", lp4_sw_k3, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J2.SW.C16.K2", lp4_sw_c2, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J2.SW.C16.K4", lp4_sw_c4, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J2.LW.K0", lp4_lw_k0, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J2.LW.K1", lp4_lw_k1, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J2.LW.K2", lp4_lw_k2, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J2.LW.K3", lp4_lw_k3, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J2.LW.C16.K2", lp4_lw_c2, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J2.LWF.K0", lp4_lwf_k0, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J2.LWF.K1", lp4_lwf_k1, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J2.LWF.K2", lp4_lwf_k2, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J2.LWF.K3", lp4_lwf_k3, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J2.LWF.C16.K2", lp4_lwf_c2, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J2.LWF.C16.K4", lp4_lwf_c4, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J2.JUMP.ALU", lp4_jalu, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J2.JUMP.SW", lp4_jsw, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J2.JUMP.LW", lp4_jlw, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	{ "J2.JUMP.LWF", lp4_jlwf, 0, 0, 0, K_LOOP, NS_STD, A5_GPIO },
	// C1: the way into the code (.IN) and back (.OUT); n = how many of the named instructions before the return
	{ "C1.NONE", sn4_none, 0, 0, 0, K_SNIP, NS_ONE, A5_GPIO },
	{ "C1.ALU", sn4_alu1, 0, 0, 1, K_SNIP, NS_ONE, A5_GPIO },
	{ "C1.ALU", sn4_alu8, 0, 0, 8, K_SNIP, NS_ONE, A5_GPIO },
	{ "C1.ALU16", sn4_cal1, 0, 0, 1, K_SNIP, NS_ONE, A5_GPIO },
	{ "C1.ALU16", sn4_cal8, 0, 0, 8, K_SNIP, NS_ONE, A5_GPIO },
	{ "C1.LW.SRAM", sn4_lws1, 0, 0, 1, K_SNIP, NS_ONE, A5_GPIO },
	{ "C1.LW.SRAM", sn4_lws8, 0, 0, 8, K_SNIP, NS_ONE, A5_GPIO },
	{ "C1.LW.FLASH", sn4_lwf1, 0, 0, 1, K_SNIP, NS_ONE, A5_GPIO },
	{ "C1.LW.FLASH", sn4_lwf8, 0, 0, 8, K_SNIP, NS_ONE, A5_GPIO },
	{ "C1.LW.SYSTICK", sn4_lwt1, 0, 0, 1, K_SNIP, NS_ONE, A5_GPIO },
	{ "C1.LW.SYSTICK", sn4_lwt8, 0, 0, 8, K_SNIP, NS_ONE, A5_GPIO },
	{ "C1.SW.SYSTICK", sn4_swt1, 0, 0, 1, K_SNIP, NS_ONE, A5_GPIO },
	{ "C1.SW.SYSTICK", sn4_swt8, 0, 0, 8, K_SNIP, NS_ONE, A5_GPIO },
	{ "C1.SW.SRAM", sn4_sws1, 0, 0, 1, K_SNIP, NS_ONE, A5_GPIO },
	{ "C1.SW.SRAM", sn4_sws8, 0, 0, 8, K_SNIP, NS_ONE, A5_GPIO },
	{ "C1.LW.GPIO", sn4_lwg1, 0, 0, 1, K_SNIP, NS_ONE, A5_GPIO },
	{ "C1.LW.GPIO", sn4_lwg8, 0, 0, 8, K_SNIP, NS_ONE, A5_GPIO },
	{ "C1.C16X8.ALN", blk4_c16x8_aln, 2, 0, 8, K_WHOLE, NS_ONE, A5_GPIO },
	{ "C1.C16X8.MIS", blk4_c16x8_mis, 2, 0, 8, K_WHOLE, NS_ONE, A5_GPIO },
	// C2: a call to a 32-bit instruction at 4k and at 4k+2
	{ "C2.CALL.ALN", sn4_call_aln, 0, 0, 1, K_SNIP, NS_ONE, A5_GPIO },
	{ "C2.CALL.MIS", sn4_call_mis, 0, 0, 1, K_SNIP, NS_ONE, A5_GPIO },
	{ "C2.CALL.ALU.ALN", sn4_calu_aln, 0, 0, 1, K_SNIP, NS_ONE, A5_GPIO },
	{ "C2.CALL.ALU.MIS", sn4_calu_mis, 0, 0, 1, K_SNIP, NS_ONE, A5_GPIO },
	// C3
	{ "C3.CLW.FLASH", blk4_clw_flash, 2, 0, 16, K_BLOCK, NS_C3, A5_GPIO },
	{ "C3.CLW.SRAM", blk4_clw_sram, 2, 0, 16, K_BLOCK, NS_C3, A5_GPIO },
};
#define NCASES (sizeof(cases) / sizeof(cases[0]))

static const uint8_t ns_std[] = { 1, 8, 64 }, ns_half[] = { 1, 8, 32 }, ns_c3[] = { 1, 2, 3, 4, 8, 16 }, ns_k[] = { 0, 1, 2, 3, 4, 5, 6, 7, 8 }, ns_one[] = { 1 };
static const struct { const uint8_t *n; uint8_t count; } nsets[] = { { ns_std, 3 }, { ns_half, 3 }, { ns_c3, 6 }, { ns_k, 9 }, { ns_one, 1 } };

/* Copy the code at [from, from + size) into ram_buf keeping its position within a word; returns the offset of `from`. */
static uint32_t to_ram(const char *from, uint32_t size) {
	uint32_t odd = (uint32_t)from & 3u;
	const uint8_t *src = (const uint8_t *)((uint32_t)from - odd);
	for (uint32_t i = 0; i < odd + size && i < RAM_BUF_BYTES; i++) ram_buf[i] = src[i];
	asm volatile("fence" ::: "memory");
	return (uint32_t)ram_buf + odd;
}

static void measure_blocks(int in_ram) {
	uint32_t regs[4];
	regs[1] = (uint32_t)&sram_scratch[0];
	regs[2] = (uint32_t)&s4_const[0];
	for (unsigned ci = 0; ci < NCASES; ci++) {
		const case_t *c = &cases[ci];
		const uint32_t a5[4] = { (uint32_t)GPIOD, (uint32_t)&RCC->APB2PCENR, (uint32_t)&FLASH->ACTLR, (uint32_t)DMDATA1 };
		regs[3] = a5[c->a5];
		for (unsigned ni = 0; ni < nsets[c->ns].count; ni++) {
			int n = nsets[c->ns].n[ni];
			uint16_t v[REPS], out[REPS];
			uint32_t entry;
			const char *blk = c->kind == K_SLOW ? sn4_slow_fn[n] : c->blk;
			uint32_t skip = 0; /* units cut off the start of a block that does not fit into the SRAM buffer */
			regs[0] = c->kind == K_LOOP ? (uint32_t)n : c->blk == blk4_st_w32 ? RCC->APB2PCENR : 1u;
			entry = (uint32_t)blk;
			if (c->kind == K_BLOCK && c->unit) entry += c->first + (uint32_t)(c->nunits - n) * c->unit;
			if (in_ram) {
				if (c->kind == K_BLOCK) {
					uint32_t size = c->first + (uint32_t)c->nunits * c->unit + 4;
					if (size > RAM_BUF_BYTES) skip = size - RAM_BUF_BYTES; /* only the tail is copied: the large N is not measured */
					if (entry - (uint32_t)blk < skip) {
						for (int r = 0; r < REPS; r++) v[r] = SKIPPED;
						add_line(c->id, "", n, v);
						continue;
					}
					entry = to_ram(blk + skip, size - skip) + (entry - (uint32_t)blk - skip);
				} else entry = to_ram(blk, RAM_BUF_BYTES - 4);
			}
			cal4_call(entry, regs); /* warm-up */
			for (int r = 0; r < REPS; r++) {
				uint32_t t = cal4_call(entry, regs);
				if (c->kind == K_SNIP) {
					v[r] = (uint16_t)(cal4_stamp[1] - cal4_stamp[0]);
					out[r] = (uint16_t)(cal4_stamp[2] - cal4_stamp[1]);
				} else v[r] = (uint16_t)t;
			}
			if (c->kind == K_SNIP) {
				add_line(c->id, ".IN", c->nunits ? c->nunits : 1, v);
				add_line(c->id, ".OUT", c->nunits ? c->nunits : 1, out);
			} else add_line(c->id, "", c->kind == K_WHOLE ? c->nunits : n, v);
		}
	}
	flush_lines();
}

// ------------------------------------------------------------------------------------------------ exceptions and interrupts
static volatile uint32_t stamp[4];
static void spin(int n) { for (volatile int i = 0; i < n; i++) {} }

static void copy_handler(const char *from, const char *to) {
	const uint32_t *src = (const uint32_t *)from;
	for (uint32_t i = 0; src + i < (const uint32_t *)to; i++) ram_handler[i] = src[i];
	asm volatile("fence" ::: "memory");
}

static void vtf(int channel, int irq, uint32_t handler) {
	PFIC->VTFIDR[channel] = (uint8_t)irq;
	PFIC->VTFADDR[channel] = handler ? handler | 1 : 0;
}

static void table_entry(void) {
	PFIC->VTFADDR[0] = 0;
	PFIC->VTFADDR[1] = 0;
	s4_set_mtvec((uint32_t)InterruptVector | 3);
	s4_set_intsyscr(0);
}

static void run_exceptions(void) {
	static const struct { const char *id; seq_t fn; uint8_t ram; } x[] = {
		{ "EXC.ECALL.TABLE.FLASH", s4_ecall, 0 },
		{ "EXC.ILLEGAL.TABLE.FLASH", s4_illegal, 0 },
		{ "EXC.ECALL.DIRECT.RAM", s4_ecall, 1 },
		{ "EXC.ILLEGAL.DIRECT.RAM", s4_illegal, 1 },
	};
	volatile uint32_t *dst = (volatile uint32_t *)RAM_EXC_ADDR;
	for (uint32_t i = 0; (const uint32_t *)h4_exc + i < (const uint32_t *)h4_exc_end; i++) dst[i] = ((const uint32_t *)h4_exc)[i];
	asm volatile("fence" ::: "memory");
	for (unsigned k = 0; k < sizeof(x) / sizeof(x[0]); k++) {
		uint16_t e[REPS], r[REPS];
		s4_set_mtvec(x[k].ram ? RAM_EXC_ADDR : (uint32_t)InterruptVector | 3);
		x[k].fn(stamp); /* warm-up */
		for (int i = 0; i < REPS; i++) {
			x[k].fn(stamp);
			e[i] = (uint16_t)(stamp[0] - stamp[1]);
			r[i] = (uint16_t)(stamp[2] - stamp[0]);
		}
		table_entry();
		add_line(x[k].id, ".E", 1, e);
		add_line(x[k].id, ".R", 1, r);
	}
	flush_lines();
}

/* J3: where the handler lies, how its first instruction is aligned and what it is; table of ch32fun or VTF; HPE */
static void run_entry(void) {
	static const struct { const char *id; const char *from, *to; uint8_t irq; } x[] = {
		// through VTF channel 0 (no table read)
		{ "J3.VTF.FLASH.ALN", h4_aln, 0, 14 },
		{ "J3.VTF.FLASH.MIS", h4_mis, 0, 14 },
		{ "J3.VTF.FLASH.ALU1ST", h4_alu1, 0, 14 },
		{ "J3.VTF.FLASH.LW1ST", h4_lw1, 0, 14 },
		{ "J3.VTF.RAM.ALN", h4_aln, h4_aln_end, 14 },
		{ "J3.VTF.RAM.ALU1ST", h4_alu1, h4_alu1_end, 14 },
		{ "J3.VTF.RAM.LW1ST", h4_lw1, h4_lw1_end, 14 },
		// through the table of absolute addresses: the entry says which handler (IRQ 18 FLASH, 16 WWDG, 14 software → SRAM)
		{ "J3.TABLE.FLASH.ALN", 0, 0, 18 },
		{ "J3.TABLE.FLASH.MIS", 0, 0, 16 },
		{ "J3.TABLE.RAM", 0, 0, 14 },
	};
	static const char *const sfx[2][2] = { { ".E", ".R" }, { ".HPE.E", ".HPE.R" } };
	for (int hpe = 0; hpe < 2; hpe++) {
		for (unsigned k = 0; k < sizeof(x) / sizeof(x[0]); k++) {
			uint16_t e[REPS], r[REPS];
			table_entry();
			if (x[k].from) {
				uint32_t h = (uint32_t)x[k].from;
				if (x[k].to) {
					copy_handler(x[k].from, x[k].to);
					h = (uint32_t)ram_handler;
				}
				vtf(0, x[k].irq, h);
			}
			s4_set_intsyscr(hpe ? 3 : 0);
			s4_irq(stamp, 1u << x[k].irq); /* warm-up */
			for (int i = 0; i < REPS; i++) {
				spin(8);
				s4_irq(stamp, 1u << x[k].irq);
				e[i] = (uint16_t)(stamp[0] - stamp[1]);
				r[i] = (uint16_t)(stamp[2] - stamp[0]);
			}
			table_entry();
			add_line(x[k].id, sfx[hpe][0], 1, e);
			add_line(x[k].id, sfx[hpe][1], 1, r);
		}
	}
	flush_lines();
}

/* C4: the round trip of an interrupt by what the handler does before its mret */
static void run_return(void) {
	static const struct { const char *id[2]; const char *from, *to; } x[] = {
		{ { "C4.RT.MRET.FLASH", "C4.RT.MRET.RAM" }, h4_mret, h4_mret_end },
		{ { "C4.RT.SW.FLASH", "C4.RT.SW.RAM" }, h4_sw, h4_sw_end },
		{ { "C4.RT.LW.FLASH", "C4.RT.LW.RAM" }, h4_lw, h4_lw_end },
		{ { "C4.RT.LWSW.FLASH", "C4.RT.LWSW.RAM" }, h4_aln, h4_aln_end },
	};
	for (unsigned k = 0; k < sizeof(x) / sizeof(x[0]); k++) {
		for (int ram = 0; ram < 2; ram++) {
			for (int hpe = 0; hpe < 2; hpe++) {
				uint16_t t[REPS];
				table_entry();
				uint32_t h = (uint32_t)x[k].from;
				if (ram) {
					copy_handler(x[k].from, x[k].to);
					h = (uint32_t)ram_handler;
				}
				vtf(0, 14, h);
				s4_set_intsyscr(hpe ? 3 : 0);
				s4_irq(stamp, 1u << 14);
				for (int i = 0; i < REPS; i++) {
					spin(8);
					s4_irq(stamp, 1u << 14);
					t[i] = (uint16_t)(stamp[2] - stamp[1]);
				}
				table_entry();
				add_line(x[k].id[ram], hpe ? ".HPE.T" : ".T", 1, t);
			}
		}
	}
	flush_lines();
}

/* J4: the request made by a store to PFIC / EXTI: how many instructions behind the store run (.CNT), when the handler starts (.T) */
static void run_delay(void) {
	static const struct { const char *id; seq_t fn; const char *end; uint8_t len, ram; } x[] = {
		{ "J4.PFIC.NOP", s4_pfic_nop, s4_pfic_nop_end, 4, 0 },
		{ "J4.PFIC.CNOP", s4_pfic_cnop, s4_pfic_cnop_end, 2, 0 },
		{ "J4.PFIC.LWF", s4_pfic_lwf, s4_pfic_lwf_end, 4, 0 },
		{ "J4.PFIC.NOP.RAM", s4_pfic_nop, s4_pfic_nop_end, 4, 1 },
		{ "J4.PFIC.CNOP.RAM", s4_pfic_cnop, s4_pfic_cnop_end, 2, 1 },
		{ "J4.PFIC.LWF.RAM", s4_pfic_lwf, s4_pfic_lwf_end, 4, 1 },
		{ "J4.EXTI.NOP", s4_exti_nop, 0, 4, 0 },
		{ "J4.EXTI.CNOP", s4_exti_cnop, 0, 2, 0 },
		{ "J4.EXTI.LWF", s4_exti_lwf, 0, 4, 0 },
		{ "J4.EXTI.CNOP.RAM", s4_exti_cnop, s4_exti_cnop_end, 2, 1 },
	};
	table_entry();
	vtf(0, 14, (uint32_t)h4_j4_pfic);
	vtf(1, 17, (uint32_t)h4_j4_exti);
	EXTI->INTENR = 1u << 8; /* line 8 = PVD: no pin */
	for (unsigned k = 0; k < sizeof(x) / sizeof(x[0]); k++) {
		uint16_t cnt[REPS], t[REPS];
		seq_t fn = x[k].fn;
		if (x[k].ram) fn = (seq_t)to_ram((const char *)x[k].fn, (uint32_t)(x[k].end - (const char *)x[k].fn));
		fn(stamp); /* warm-up */
		for (int i = 0; i < REPS; i++) {
			spin(8);
			fn(stamp);
			cnt[i] = (uint16_t)((stamp[1] - stamp[3]) / x[k].len);
			t[i] = (uint16_t)(stamp[0] - stamp[2]);
		}
		add_line(x[k].id, ".CNT", 1, cnt);
		add_line(x[k].id, ".T", 1, t);
	}
	EXTI->INTENR = 0;
	table_entry();
	flush_lines();
}

// ------------------------------------------------------------------------------------------------ C5: DMA
/* a wait without any memory access, so that it cannot compete with a running transfer */
static void idle(uint32_t n) { asm volatile("1: addi %0, %0, -1\n bnez %0, 1b" : "+r"(n)); }
#define DMA_M2M_W (DMA_CFGR1_MEM2MEM | DMA_CFGR1_PINC | DMA_CFGR1_MINC | (2 << 8) | (2 << 10))
#define DMA_M2M_TS (DMA_CFGR1_MEM2MEM | DMA_CFGR1_MINC | (1 << 8) | (1 << 10) | DMA_CFGR1_TCIE)
#define DMA_P2M_TS (DMA_CFGR1_MINC | (1 << 8) | (1 << 10) | DMA_CFGR1_TCIE)
/* volatile: the DMA reads and writes them behind the back of the compiler */
static volatile uint32_t dma_src[8], dma_dst[8];
static volatile uint16_t ts_buf[8];
volatile uint32_t dma4_tc_cnt;

static void dma_channel(uint32_t paddr, uint32_t maddr, int count, uint32_t cfg) {
	DMA1_Channel2->CFGR = 0;
	DMA1->INTFCR = 0xf0;
	DMA1_Channel2->PADDR = paddr;
	DMA1_Channel2->MADDR = maddr;
	DMA1_Channel2->CNTR = count;
	DMA1_Channel2->CFGR = cfg;
}

/* The first k (cycles of `c.nop` behind the enabling write) after which the probe sees: what = 0 the word dst[n-1] written,
 * what = 1 TCIF of channel 2. 255: never within 63 cycles. */
static uint16_t first_k(int what, int n) {
	for (int k = 0; k < 64; k++) {
		for (int i = 0; i < 8; i++) dma_dst[i] = 0;
		dma_channel((uint32_t)dma_src, (uint32_t)dma_dst, n, DMA_M2M_W);
		uint32_t entry = (uint32_t)(k & 1 ? dma4_sled_odd : dma4_sled_even) - (uint32_t)(k / 2) * 4;
		probe_t probe = k & 1 ? dma4_probe_odd : dma4_probe_even;
		uint32_t v = probe(entry, &DMA1_Channel2->CFGR, DMA_M2M_W | DMA_CFGR1_EN, what ? (volatile uint32_t *)&DMA1->INTFR : (volatile uint32_t *)&dma_dst[n - 1]);
		if (what ? (v & 0x20) != 0 : v != 0) return (uint16_t)k;
	}
	return 255;
}

static void run_dma(void) {
	static const struct { const char *id; uint8_t what, n; } x[] = {
		{ "C5.M2M.FIRST.K", 0, 1 },
		{ "C5.M2M.LAST.K", 0, 2 },
		{ "C5.M2M.LAST.K", 0, 4 },
		{ "C5.M2M.LAST.K", 0, 8 },
		{ "C5.M2M.TC.K", 1, 1 },
		{ "C5.M2M.TC.K", 1, 2 },
		{ "C5.M2M.TC.K", 1, 4 },
		{ "C5.M2M.TC.K", 1, 8 },
	};
	for (int i = 0; i < 8; i++) dma_src[i] = 0x1000 + i;
	/* what the registers of a channel read after a transfer in normal mode is over (EN kept or cleared by the chip?) */
	dma_channel((uint32_t)dma_src, (uint32_t)dma_dst, 4, DMA_M2M_W);
	DMA1_Channel2->CFGR = DMA_M2M_W | DMA_CFGR1_EN;
	idle(100);
	printf("HWCHECK HWCHECK.DMA_DONE m2m-normal cfgr=%08x cntr=%u intfr=%03x\n", (unsigned)DMA1_Channel2->CFGR, (unsigned)DMA1_Channel2->CNTR, (unsigned)DMA1->INTFR);
	DMA1_Channel2->CFGR = 0;
	for (unsigned k = 0; k < sizeof(x) / sizeof(x[0]); k++) {
		uint16_t v[REPS];
		for (int i = 0; i < REPS; i++) v[i] = first_k(x[k].what, x[k].n);
		add_line(x[k].id, "", x[k].n, v);
	}
	DMA1_Channel2->CFGR = 0;
	DMA1->INTFCR = 0xf0;

	/* time stamps: the source of the transfers is TIM2->CNT (HCLK, no prescaler), so dst[i] is the time of transfer i */
	TIM2->PSC = 0;
	TIM2->ATRLR = 0xffff;
	TIM2->SWEVGR = 1; /* UG */
	TIM2->CTLR1 = 1;  /* CEN */
	PFIC->IENR[0] = 1u << 23; /* DMA1 channel 2 */
	uint16_t first[REPS], step1[REPS], step7[REPS], tc[REPS];
	for (int i = -1; i < REPS; i++) {
		dma_channel((uint32_t)&TIM2->CNT, (uint32_t)ts_buf, 8, DMA_M2M_TS);
		uint32_t t0 = dma4_start_ts(&DMA1_Channel2->CFGR, DMA_M2M_TS | DMA_CFGR1_EN);
		idle(200);
		if (i < 0) continue;
		first[i] = (uint16_t)(ts_buf[0] - t0);
		step1[i] = (uint16_t)(ts_buf[1] - ts_buf[0]);
		step7[i] = (uint16_t)(ts_buf[7] - ts_buf[0]);
		tc[i] = (uint16_t)(dma4_tc_cnt - ts_buf[7]);
	}
	add_line("C5.TS.M2M.FIRST", "", 8, first);
	add_line("C5.TS.M2M.STEP", "", 1, step1);
	add_line("C5.TS.M2M.STEP", "", 7, step7);
	add_line("C5.TS.M2M.TCIRQ", "", 8, tc);

	/* peripheral → memory: the update of TIM2 requests channel 2, which reads TIM2->CNT: dst[i] = request → read. A request
	 * of an earlier update (with UDE set, one that nobody served in the previous turn; firmware/dma_probe shows that the UG with
	 * UDE clear leaves none) may still be waiting and be served the moment UDE is set (HWCHECK.DMA_TIMREQ): only
	 * the last four of eight transfers are reported, they are requested by updates of the running counter. */
	uint16_t lat[4][REPS];
	unsigned left = 0;
	for (int i = -1; i < REPS; i++) {
		TIM2->CTLR1 = 0;
		TIM2->DMAINTENR = 0;
		DMA1_Channel2->CFGR = 0;
		TIM2->ATRLR = 999;
		TIM2->SWEVGR = 1;
		TIM2->INTFR = 0;
		dma_channel((uint32_t)&TIM2->CNT, (uint32_t)ts_buf, 8, DMA_P2M_TS | DMA_CFGR1_EN);
		TIM2->DMAINTENR = 1u << 8; /* UDE */
		if (i == REPS - 1) left = DMA1_Channel2->CNTR;
		TIM2->CTLR1 = 1;
		idle(8000); /* 8 updates of 1000 cycles; a turn of the loop takes at least 2 cycles */
		TIM2->CTLR1 = 0;
		if (i < 0) continue;
		for (int j = 0; j < 4; j++) lat[j][i] = ts_buf[4 + j];
		tc[i] = (uint16_t)(dma4_tc_cnt - ts_buf[7]);
	}
	printf("HWCHECK HWCHECK.DMA_TIMREQ update-before-UDE cntr-after-UDE=%u of 8\n", left);
	TIM2->DMAINTENR = 0;
	DMA1_Channel2->CFGR = 0;
	PFIC->IRER[0] = 1u << 23;
	for (int j = 0; j < 4; j++) add_line("C5.TS.P2M.LAT", "", j + 1, lat[j]);
	add_line("C5.TS.P2M.TCIRQ", "", 4, tc);
	flush_lines();
}

// ---- clock configurations (ZADANI.md §5.11.3): HCLK = SYSCLK, SysTick counts HCLK ----
static void set_48mhz(void) {
	FLASH->ACTLR = FLASH_ACTLR_LATENCY_1; /* latency first when speeding up */
	RCC->CTLR |= RCC_PLLON;
	while (!(RCC->CTLR & RCC_PLLRDY)) {}
	RCC->CFGR0 = (RCC->CFGR0 & ~3u) | RCC_SW_PLL;
	while ((RCC->CFGR0 & RCC_SWS) != 0x08) {}
}
static void set_24mhz(uint32_t latency) {
	RCC->CFGR0 = (RCC->CFGR0 & ~3u) | RCC_SW_HSI;
	while ((RCC->CFGR0 & RCC_SWS) != 0x00) {}
	FLASH->ACTLR = latency; /* latency after slowing down */
}

int main(void) {
	SystemInit();
	RCC->APB2PCENR |= RCC_IOPDEN | RCC_AFIOEN;
	RCC->APB1PCENR |= RCC_APB1Periph_TIM2;
	RCC->AHBPCENR |= RCC_AHBPeriph_DMA1 | RCC_AHBPeriph_SRAM;
	SysTick->CMP = 0xffffffffu;
	SysTick->CNT = 0;
	SysTick->CTLR = 5; /* STE | STCLK: count HCLK */

	printf("CAL v1 uid=%08x%08x%08x flash=%d fw=" FW_VERSION " ch32fun=" CH32FUN_COMMIT "\n",
	       (unsigned)ESIG->UNIID1, (unsigned)ESIG->UNIID2, (unsigned)ESIG->UNIID3, (int)ESIG->FLACAP);
	if ((uint32_t)_ebss > RAM_EXC_ADDR) {
		printf("CAL.ERROR .bss reaches %08x\n", (unsigned)(uint32_t)_ebss);
		for (;;) {}
	}

	static const struct { const char *name[2]; uint8_t mhz, latency; } cfgs[] = {
		{ { "48M.ACTLR1.FLASH", "48M.ACTLR1.RAM" }, 48, FLASH_ACTLR_LATENCY_1 },
		{ { "24M.ACTLR0.FLASH", "24M.ACTLR0.RAM" }, 24, FLASH_ACTLR_LATENCY_0 },
		{ { "24M.ACTLR1.FLASH", "24M.ACTLR1.RAM" }, 24, FLASH_ACTLR_LATENCY_1 },
	};
	for (unsigned k = 0; k < sizeof(cfgs) / sizeof(cfgs[0]); k++) {
		for (int in_ram = 0; in_ram < 2; in_ram++) {
			config = cfgs[k].name[in_ram];
			if (cfgs[k].mhz == 48) set_48mhz();
			else set_24mhz(cfgs[k].latency);
			measure_blocks(in_ram); /* prints at this clock, between the cases */
		}
	}
	set_48mhz();
	config = "48M.ACTLR1";

	PFIC->IENR[0] = (1u << 14) | (1u << 16) | (1u << 17) | (1u << 18);
	run_exceptions();
	run_entry();
	run_return();
	run_delay();
	run_dma();

	printf("CAL.END stage4\n");
	for (;;) {}
}
