// Calibration firmware, STAGE 3 (ZADANI.md §5.11.3, M12): DMA. Runs the same on the real chip and in the emulator and prints the protocol "CAL v1"
// (docs/CALIBRATION.md). SysTick counts HCLK (STCLK = 1); results are kept in SRAM and printed after the group.
//   DMA.M2M.<B|H|W>.N<n>   time in HCLK cycles from the enabling of a mem-to-mem channel (SRAM → SRAM, PINC, MINC) to the observation of TCIF
//                          (the polling loop adds a fixed overhead: the per-transfer time is the slope between the N values, docs/TIMING.md)
//   DMA.STALL.OFF / ON     cycles of a CPU loop of LOOP ALU instructions without / with a circular mem-to-mem transfer running in the background
//   DMA.STALL.SRAM.* and DMA.STALL.APB.LOAD (3.1.0) are in j5.c, called instead of the print of the last line: the code of the
//   cases above stays the same as in 3.0.0 (instructions and alignment), their results stay comparable.
#include "ch32fun.h"
#include <stdio.h>

#ifndef CH32FUN_COMMIT
#define CH32FUN_COMMIT "unknown"
#endif

#define REPS 9
#define CONFIG "48M.ACTLR1"
#define LOOP 200

static uint8_t src[256] __attribute__((aligned(4)));
static uint8_t dst[256] __attribute__((aligned(4)));

extern void j5_end(void); /* j5.c: the cases added in 3.1.0, then "CAL.END stage3" */

typedef struct { const char *name; uint16_t v[REPS]; } series_t;
static series_t series[16];
static int nseries;

static void sort9(uint16_t *a) {
	for (int i = 1; i < REPS; i++) {
		uint16_t v = a[i];
		int j = i - 1;
		while (j >= 0 && a[j] > v) { a[j + 1] = a[j]; j--; }
		a[j + 1] = v;
	}
}

static void flush_series(void) {
	for (int i = 0; i < nseries; i++) {
		sort9(series[i].v);
		printf("CAL %s " CONFIG " n=1 min=%d med=%d max=%d\n", series[i].name, series[i].v[0], series[i].v[REPS / 2], series[i].v[REPS - 1]);
	}
	nseries = 0;
}

static uint32_t now(void) { return SysTick->CNT; }

/* one mem-to-mem transfer of `n` units of `size` (0 = byte, 1 = halfword, 2 = word) */
static uint32_t dma_time(int size, int n) {
	DMA1_Channel1->CFGR = 0;
	DMA1->INTFCR = 0xf;
	DMA1_Channel1->PADDR = (uint32_t)src;
	DMA1_Channel1->MADDR = (uint32_t)dst;
	DMA1_Channel1->CNTR = n;
	uint32_t cfg = DMA_CFGR1_MEM2MEM | DMA_CFGR1_PINC | DMA_CFGR1_MINC | (size << 8) | (size << 10);
	DMA1_Channel1->CFGR = cfg;
	uint32_t t0 = now();
	DMA1_Channel1->CFGR = cfg | DMA_CFGR1_EN;
	while (!(DMA1->INTFR & DMA1_FLAG_TC1)) {}
	return now() - t0;
}

static uint32_t cpu_loop(void) {
	register uint32_t a = 0;
	uint32_t t0 = now();
	for (int i = 0; i < LOOP; i++) { asm volatile("addi %0, %0, 1" : "+r"(a)); }
	return now() - t0;
}

/* main at a multiple of 4 as in 3.0.0: the measured loops inside it keep their place within the flash words */
int main(void) __attribute__((aligned(4)));
int main() {
	SystemInit();
	SysTick->CTLR = 5; // STE | STCLK (HCLK)
	RCC->AHBPCENR |= RCC_AHBPeriph_DMA1 | RCC_AHBPeriph_SRAM;
	for (int i = 0; i < 256; i++) src[i] = i;
	static const char *const sz[3] = { "B", "H", "W" };
	static const int counts[3] = { 8, 32, 64 }; // 64 words = the 256 bytes of the buffers
	static char names[9][20];
	for (int s = 0; s < 3; s++) {
		for (int c = 0; c < 3; c++) {
			series_t *se = &series[nseries++];
			snprintf(names[s * 3 + c], 20, "DMA.M2M.%s.N%d", sz[s], counts[c]);
			se->name = names[s * 3 + c];
			for (int r = 0; r < REPS; r++) se->v[r] = dma_time(s, counts[c]);
		}
	}
	// the CPU loop alone, then beside a transfer that never ends (circular mem-to-mem)
	series_t *off = &series[nseries++];
	off->name = "DMA.STALL.OFF";
	for (int r = 0; r < REPS; r++) off->v[r] = cpu_loop();
	DMA1_Channel1->CFGR = 0;
	DMA1_Channel1->PADDR = (uint32_t)src;
	DMA1_Channel1->MADDR = (uint32_t)dst;
	DMA1_Channel1->CNTR = 256;
	DMA1_Channel1->CFGR = DMA_CFGR1_MEM2MEM | DMA_CFGR1_PINC | DMA_CFGR1_MINC | DMA_CFGR1_CIRC | DMA_CFGR1_EN;
	series_t *on = &series[nseries++];
	on->name = "DMA.STALL.ON";
	for (int r = 0; r < REPS; r++) on->v[r] = cpu_loop();
	DMA1_Channel1->CFGR = 0;
	printf("CAL v1 uid=%08lx%08lx%08lx flash=%d fw=3.1.0 ch32fun=" CH32FUN_COMMIT "\n", ESIG->UNIID1, ESIG->UNIID2, ESIG->UNIID3, (int)ESIG->FLACAP);
	flush_series();
	j5_end();
	while (1) {}
}
