// Calibration stage 3, extension 3.1.0 (docs/ANALYZA-Q024.md J5, docs/ukoly/U2A-etapa4-casovani.md): which accesses of the CPU a
// running transfer delays. The loops of j5.S are measured without DMA (.OFF) and beside an endless circular SRAM → SRAM transfer
// (.ON): ALU instructions from SRAM; from flash with a load from SRAM, a store to SRAM and a load from a GPIO register.
// The cases of 3.0.0 (calibration3.c) are unchanged, in their code too.
#include "ch32fun.h"
#include <stdio.h>

#define REPS 9
#define CONFIG "48M.ACTLR1"
#define LOOP 200

typedef uint32_t (*loop_t)(uint32_t count, volatile uint32_t *address);
extern uint32_t j5_alu(uint32_t, volatile uint32_t *), j5_load(uint32_t, volatile uint32_t *), j5_store(uint32_t, volatile uint32_t *), j5_apb(uint32_t, volatile uint32_t *);
extern const char j5_alu_end[];

static uint32_t ram_loop[10];
static volatile uint32_t scratch;

__attribute__((noinline)) void j5_end(void) {
	static const char *const id[4] = { "DMA.STALL.SRAM.ALU", "DMA.STALL.SRAM.LOAD", "DMA.STALL.SRAM.STORE", "DMA.STALL.APB.LOAD" };
	uint16_t v[4][2][REPS];
	/* the buffers of calibration3.c: its last transfer left their addresses in the channel */
	const uint32_t src = DMA1_Channel1->PADDR, dst = DMA1_Channel1->MADDR;
	RCC->APB2PCENR |= RCC_IOPDEN;
	for (uint32_t i = 0; (const uint32_t *)j5_alu + i < (const uint32_t *)j5_alu_end; i++) ram_loop[i] = ((const uint32_t *)j5_alu)[i];
	asm volatile("fence" ::: "memory");
	const loop_t fn[4] = { (loop_t)ram_loop, j5_load, j5_store, j5_apb };
	volatile uint32_t *const address[4] = { &scratch, &scratch, &scratch, (volatile uint32_t *)GPIOD };
	for (int on = 0; on < 2; on++) {
		DMA1_Channel1->CFGR = 0;
		if (on) {
			DMA1_Channel1->PADDR = src;
			DMA1_Channel1->MADDR = dst;
			DMA1_Channel1->CNTR = 256;
			DMA1_Channel1->CFGR = DMA_CFGR1_MEM2MEM | DMA_CFGR1_PINC | DMA_CFGR1_MINC | DMA_CFGR1_CIRC | DMA_CFGR1_EN;
		}
		for (int k = 0; k < 4; k++) {
			fn[k](LOOP, address[k]); /* warm-up */
			for (int r = 0; r < REPS; r++) v[k][on][r] = (uint16_t)fn[k](LOOP, address[k]);
		}
	}
	DMA1_Channel1->CFGR = 0;
	for (int k = 0; k < 4; k++) {
		for (int on = 0; on < 2; on++) {
			uint16_t *a = v[k][on];
			for (int i = 1; i < REPS; i++) { /* insertion sort */
				uint16_t x = a[i];
				int j = i - 1;
				while (j >= 0 && a[j] > x) { a[j + 1] = a[j]; j--; }
				a[j + 1] = x;
			}
			printf("CAL %s.%s " CONFIG " n=1 min=%d med=%d max=%d\n", id[k], on ? "ON" : "OFF", a[0], a[REPS / 2], a[REPS - 1]);
		}
	}
	printf("CAL.END stage3\n");
}
