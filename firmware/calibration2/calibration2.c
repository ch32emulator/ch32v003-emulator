// Calibration firmware, STAGE 2 (ZADANI.md §5.11.3): interrupt entry, return, wake-up, input synchronizer.
// Runs the same on the real chip and in the emulator; prints the protocol "CAL v1" (docs/CALIBRATION.md).
//
// SysTick counts HCLK (STCLK = 1). The measured sequences are in stage2.S: they read CNT, make an interrupt
// happen, and the handler's first instruction reads CNT again. Every case is repeated REPS times (min / median
// / max); results are kept in SRAM and printed after the group, so printf (debug module traffic) cannot disturb them.
#include "ch32fun.h"
#include "cal2.h"
#include <stdio.h>

#ifndef CH32FUN_COMMIT
#define CH32FUN_COMMIT "unknown"
#endif

#define REPS 9
#define CONFIG "48M.ACTLR1"

volatile uint32_t s2_stamp[8];
volatile uint32_t s2_log[8], s2_log_n, s2_count;
/* The RAM copy of the software-interrupt handler: 1 KB aligned (mtvec direct mode). Initialised, so it is the
 * first object of .data and lies at the very start of SRAM, 0x20000000. */
static uint32_t ram_handler[4] __attribute__((aligned(1024))) = { 1, 1, 1, 1 };

typedef struct {
	const char *prefix;
	const char *name;
	uint16_t v[REPS];
} series_t;
#define MAXSERIES 20
static series_t series[MAXSERIES];
static int nseries;

static void sort9(uint16_t *a) {
	for (int i = 1; i < REPS; i++) {
		uint16_t v = a[i];
		int j = i - 1;
		while (j >= 0 && a[j] > v) { a[j + 1] = a[j]; j--; }
		a[j + 1] = v;
	}
}

static series_t *new_series(const char *prefix, const char *name) {
	series_t *s = &series[nseries++];
	s->prefix = prefix;
	s->name = name;
	return s;
}

static void flush_series(void) {
	for (int i = 0; i < nseries; i++) {
		sort9(series[i].v);
		printf("CAL %s%s " CONFIG " n=1 min=%d med=%d max=%d\n", series[i].prefix, series[i].name, series[i].v[0], series[i].v[REPS / 2], series[i].v[REPS - 1]);
	}
	nseries = 0;
}

static void spin(int n) {
	for (volatile int i = 0; i < n; i++) {}
}

// ------------------------------------------------------------------ entry modes
enum { M_TABLE_ABS, M_TABLE_INSN, M_DIRECT, M_VTF };

static void set_entry(int mode, uint32_t handler) {
	switch (mode) {
	case M_TABLE_ABS: s2_set_mtvec((uint32_t)InterruptVector | 3); break;           /* ch32fun table of absolute addresses */
	case M_TABLE_INSN: s2_set_mtvec((uint32_t)s2_table_insn | 1); break;            /* table of jump instructions */
	case M_DIRECT: s2_set_mtvec(handler); break;                                    /* unified entry at the handler */
	case M_VTF:
		s2_set_mtvec((uint32_t)InterruptVector | 3);
		PFIC->VTFIDR[0] = 14;
		PFIC->VTFADDR[0] = handler | 1;
		break;
	}
}
static void clear_entry(void) {
	PFIC->VTFADDR[0] = 0;
	PFIC->VTFADDR[1] = 0;
	s2_set_mtvec((uint32_t)InterruptVector | 3);
	s2_set_intsyscr(0);
}

static void measure_sw(const char *name, int mode, int ram, int hpe) {
	uint32_t handler;
	if (ram) {
		const uint32_t *src = (const uint32_t *)s2_h_sw;
		uint32_t words = ((uint32_t)s2_h_sw_end - (uint32_t)s2_h_sw) / 4;
		for (uint32_t i = 0; i < words; i++) ram_handler[i] = src[i];
		asm volatile("fence" ::: "memory");
		handler = (uint32_t)ram_handler;
	} else {
		handler = mode == M_DIRECT ? (uint32_t)s2_h_sw_al : (uint32_t)s2_h_sw;
	}
	s2_set_intsyscr(hpe ? 3 : 0);
	set_entry(mode, handler);
	series_t *e = new_series("IRQ.SW.", name);
	series_t *r = new_series("IRQ.RET.", name);
	s2_sw_seq(s2_stamp); /* warm-up */
	for (int k = 0; k < REPS; k++) {
		s2_sw_seq(s2_stamp);
		e->v[k] = (uint16_t)(s2_stamp[0] - s2_stamp[1]);
		r->v[k] = (uint16_t)(s2_stamp[2] - s2_stamp[0]);
		spin(8);
	}
	clear_entry();
}

static void measure_loop(const char *name, void (*fn)(volatile uint32_t *)) {
	series_t *s = new_series("IRQ.PHASE.", name);
	for (int k = 0; k < REPS; k++) {
		/* the match tick of SysTick is at CMP; the phase against the loop moves by one cycle per repetition */
		uint32_t cmp = SysTick->CNT + 400 + (uint32_t)k;
		SysTick->CMP = cmp;
		SysTick->SR = 0;
		SysTick->CTLR = 7; /* STE | STIE | STCLK */
		fn(s2_stamp);
		SysTick->CTLR = 5;
		s->v[k] = (uint16_t)(s2_stamp[0] - cmp);
	}
}

static void measure_tick(const char *name, int use_wfi) {
	series_t *s = new_series("IRQ.TICK.", name);
	for (int k = 0; k < REPS; k++) {
		uint32_t cmp = SysTick->CNT + 400 + (uint32_t)k;
		SysTick->CMP = cmp;
		SysTick->SR = 0;
		SysTick->CTLR = 7;
		if (use_wfi) s2_wfi_wait(s2_stamp);
		else s2_loop_jump(s2_stamp);
		SysTick->CTLR = 5;
		s->v[k] = (uint16_t)(s2_stamp[0] - cmp);
	}
}

int main(void) {
	SystemInit();
	RCC->APB2PCENR |= RCC_IOPDEN | RCC_IOPCEN | RCC_AFIOEN;
	SysTick->CMP = 0xffffffffu;
	SysTick->CNT = 0;
	SysTick->CTLR = 5; /* STE | STCLK: count HCLK */

	printf(CAL2_FORMAT " uid=%08x%08x%08x flash=%d fw=" CAL2_FW_VERSION " ch32fun=" CH32FUN_COMMIT "\n",
	       (unsigned)ESIG->UNIID1, (unsigned)ESIG->UNIID2, (unsigned)ESIG->UNIID3, (int)ESIG->FLACAP);

	hwcheck2_run();

	/* PD0: push-pull output (the input of EXTI line 0 and of the INDR probe) */
	GPIOD->CFGLR = (GPIOD->CFGLR & ~0xfu) | (GPIO_Speed_10MHz | GPIO_CNF_OUT_PP);
	GPIOD->BSHR = 1u << 16;

	// ---- interrupt entry through the vector table / mtvec / VTF, handler in flash / SRAM, HPE off / on
	PFIC->IENR[0] = (1u << 12) | (1u << 14) | (1u << 20) | 0; /* SysTick, software, EXTI7_0 */
	measure_sw("TABLE_ABS.FLASH", M_TABLE_ABS, 0, 0);
	measure_sw("TABLE_ABS.FLASH.HPE", M_TABLE_ABS, 0, 1);
	measure_sw("TABLE_INSN.FLASH", M_TABLE_INSN, 0, 0);
	measure_sw("DIRECT.FLASH", M_DIRECT, 0, 0);
	measure_sw("DIRECT.RAM", M_DIRECT, 1, 0);
	measure_sw("DIRECT.FLASH.HPE", M_DIRECT, 0, 1);
	measure_sw("DIRECT.RAM.HPE", M_DIRECT, 1, 1);
	measure_sw("VTF.FLASH", M_VTF, 0, 0);
	measure_sw("VTF.RAM", M_VTF, 1, 0);
	flush_series();

	// ---- interrupt latency by the instruction in flight, and wake-up from wfi (table of absolute addresses, handler in flash)
	set_entry(M_TABLE_ABS, 0);
	measure_loop("ALU", s2_loop_alu);
	measure_loop("LOAD", s2_loop_load);
	measure_loop("STORE", s2_loop_store);
	measure_loop("JUMP", s2_loop_jump);
	measure_tick("RUN", 0);
	measure_tick("WFI", 1);
	flush_series();

	// ---- input synchronizer: GPIO -> INDR (k nops between the store to BSHR and the read), GPIO -> EXTI -> handler
	for (int k = 0; k <= 6; k++) {
		static const char *const kn[7] = { "0", "1", "2", "3", "4", "5", "6" };
		series_t *s = new_series("SYNC.GPIO.INDR.K", kn[k]);
		s2_indr_fn[k](); /* warm-up */
		spin(8);
		for (int i = 0; i < REPS; i++) {
			s->v[i] = (uint16_t)s2_indr_fn[k]();
			spin(8);
		}
	}
	flush_series();
	AFIO->EXTICR = 3u << 0; /* line 0 = PD0 */
	EXTI->RTENR = 1;
	EXTI->INTENR = 1;
	{
		series_t *e = new_series("IRQ.EXTI.", "TABLE_ABS.FLASH");
		series_t *r = new_series("IRQ.EXTI.RET.", "TABLE_ABS.FLASH");
		s2_exti_seq(s2_stamp);
		for (int k = 0; k < REPS; k++) {
			spin(8);
			s2_exti_seq(s2_stamp);
			e->v[k] = (uint16_t)(s2_stamp[0] - s2_stamp[1]);
			r->v[k] = (uint16_t)(s2_stamp[2] - s2_stamp[0]);
		}
		EXTI->INTENR = 0;
		flush_series();
	}

	// ---- where does the interrupt come: nops executed between the trigger store and the entry (VTF channels 0 and 1)
	set_entry(M_TABLE_ABS, 0);
	PFIC->VTFIDR[0] = 14;
	PFIC->VTFADDR[0] = (uint32_t)s2_h_mepc_sw | 1;
	PFIC->VTFIDR[1] = 20;
	PFIC->VTFADDR[1] = (uint32_t)s2_h_mepc_exti | 1;
	EXTI->INTENR = 1;
	{
		series_t *a = new_series("SYNC.NOPS.", "SW");
		series_t *b = new_series("SYNC.NOPS.", "EXTI");
		s2_sled_sw(s2_stamp);
		spin(8);
		s2_sled_exti(s2_stamp);
		for (int k = 0; k < REPS; k++) {
			spin(8);
			s2_sled_sw(s2_stamp);
			a->v[k] = (uint16_t)(((uint32_t)s2_stamp[0] - (uint32_t)s2_sled_sw_nop) / 4);
			spin(8);
			s2_sled_exti(s2_stamp);
			b->v[k] = (uint16_t)(((uint32_t)s2_stamp[0] - (uint32_t)s2_sled_exti_nop) / 4);
		}
		EXTI->INTENR = 0;
		PFIC->VTFADDR[0] = 0;
		PFIC->VTFADDR[1] = 0;
		flush_series();
	}

	printf("CAL done\n");
	for (;;) {}
}
