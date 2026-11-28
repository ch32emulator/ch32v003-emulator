// Verification part of stage 2 (ZADANI.md §5.11.3, §11): assumptions about interrupts that the manual does not settle.
// Every line `HWCHECK <id> <item> <result>` belongs to one record of docs/ASSUMPTIONS.md; the same firmware runs in the emulator.
//   HWCHECK.HPE_FRAME   A-034  what the hardware prologue writes to the 12 words at SP .. SP+44 (mepc? the unspecified words?)
//   HWCHECK.NEST        A-035  order of service of two nested interrupts (preemption bit, same bit, INESTEN off)
//   HWCHECK.EXTI        A-036  which edges / software triggers set INTFR (INTENR / EVENR / SWIEVR)
//   HWCHECK.EXTI_LEVEL  A-036  does a flag that is not cleared request the interrupt again after mret?
//   HWCHECK.SWIE        manual 4.2: is SWIE a level (the software interrupt repeats until it is cleared)?
//   HWCHECK.WFE         A-037  WFE with SETEVENT / WFITOWFE (ch32fun __WFE), SEVONPEND
#include "ch32fun.h"
#include "cal2.h"
#include <stdio.h>

static void spin(int n) {
	for (volatile int i = 0; i < n; i++) {}
}

static void vtf(int ch, int irq, void (*h)(void)) {
	PFIC->VTFIDR[ch] = (uint8_t)irq;
	PFIC->VTFADDR[ch] = (uint32_t)h | 1;
}
static void vtf_off(void) {
	PFIC->VTFADDR[0] = 0;
	PFIC->VTFADDR[1] = 0;
}

static void hpe_frame(void) {
	static uint32_t frame[13];
	s2_set_intsyscr(3);
	vtf(0, 14, s2_h_frame);
	PFIC->IENR[0] = 1u << 14;
	s2_frame_test(frame);
	s2_set_intsyscr(0);
	vtf_off();
	for (int i = 0; i < 12; i++) printf("HWCHECK HWCHECK.HPE_FRAME sp+%d=%08x\n", i * 4, (unsigned)frame[i]);
	printf("HWCHECK HWCHECK.HPE_FRAME sp_in_handler=%08x\n", (unsigned)frame[12]);
}

static void nest_case(const char *name, uint8_t sw_prio, uint8_t tick_prio, uint32_t intsyscr) {
	s2_set_intsyscr(intsyscr);
	vtf(0, 14, s2_h_nest_outer);
	vtf(1, 12, s2_h_nest_inner);
	PFIC->IPRIOR[14] = sw_prio;
	PFIC->IPRIOR[12] = tick_prio;
	PFIC->IENR[0] = (1u << 12) | (1u << 14);
	s2_log_n = 0;
	SysTick->CTLR = 5 | SYSTICK_CTLR_SWIE; /* the software interrupt is taken right after this store */
	spin(20);
	SysTick->CTLR = 5;
	printf("HWCHECK HWCHECK.NEST %s intsyscr=%x:", name, (unsigned)intsyscr);
	for (uint32_t i = 0; i < s2_log_n && i < 8; i++) printf(" %u", (unsigned)s2_log[i]);
	printf("\n");
	PFIC->IRER[0] = (1u << 12) | (1u << 14);
	PFIC->IPRR[0] = (1u << 12) | (1u << 14);
	vtf_off();
	s2_set_intsyscr(0);
}

static void exti_flags(void) {
	GPIOD->CFGLR = (GPIOD->CFGLR & ~0xfu) | (GPIO_Speed_10MHz | GPIO_CNF_OUT_PP);
	GPIOD->BSHR = 1u << 16;
	AFIO->EXTICR = 3u;
	EXTI->RTENR = 1;
	EXTI->FTENR = 0;
	EXTI->SWIEVR = 0;
	struct { const char *what; uint32_t inten, even; } c[] = {
		{ "rising-INTENR0-EVENR0", 0, 0 },
		{ "rising-INTENR1", 1, 0 },
		{ "rising-EVENR1-only", 0, 1 },
	};
	for (unsigned k = 0; k < sizeof(c) / sizeof(c[0]); k++) {
		EXTI->INTENR = c[k].inten;
		EXTI->EVENR = c[k].even;
		EXTI->INTFR = 0x3ff;
		GPIOD->BSHR = 1;
		spin(8);
		printf("HWCHECK HWCHECK.EXTI %s intfr=%03x\n", c[k].what, (unsigned)EXTI->INTFR);
		GPIOD->BSHR = 1u << 16;
		spin(8);
		EXTI->INTFR = 0x3ff;
	}
	// a software trigger with and without the enable bit; SWIEVR after the flag is cleared
	EXTI->INTENR = 0;
	EXTI->EVENR = 0;
	EXTI->SWIEVR = 1;
	spin(4);
	printf("HWCHECK HWCHECK.EXTI swievr-INTENR0 intfr=%03x swievr=%03x\n", (unsigned)EXTI->INTFR, (unsigned)EXTI->SWIEVR);
	EXTI->SWIEVR = 0;
	EXTI->INTFR = 0x3ff;
	EXTI->INTENR = 1;
	EXTI->SWIEVR = 1;
	spin(4);
	printf("HWCHECK HWCHECK.EXTI swievr-INTENR1 intfr=%03x swievr=%03x\n", (unsigned)EXTI->INTFR, (unsigned)EXTI->SWIEVR);
	EXTI->INTFR = 1;
	printf("HWCHECK HWCHECK.EXTI after-clear intfr=%03x swievr=%03x\n", (unsigned)EXTI->INTFR, (unsigned)EXTI->SWIEVR);
	EXTI->SWIEVR = 0;
	EXTI->INTENR = 0;
	EXTI->RTENR = 0;
}

static void exti_level(void) {
	// the handler counts and does NOT clear INTFR: is the interrupt requested again after mret?
	vtf(0, 20, s2_h_noack_exti);
	AFIO->EXTICR = 3u;
	EXTI->RTENR = 1;
	EXTI->INTENR = 1;
	PFIC->IENR[0] = 1u << 20;
	s2_count = 0;
	GPIOD->BSHR = 1;
	spin(100);
	EXTI->INTENR = 0; /* stops the requests */
	uint32_t n = s2_count;
	PFIC->IRER[0] = 1u << 20;
	PFIC->IPRR[0] = 1u << 20;
	EXTI->INTFR = 0x3ff;
	EXTI->RTENR = 0;
	GPIOD->BSHR = 1u << 16;
	vtf_off();
	printf("HWCHECK HWCHECK.EXTI_LEVEL no-ack entries=%u (capped at 5)\n", (unsigned)n);
}

static void swie_level(void) {
	vtf(0, 14, s2_h_noack_sw);
	PFIC->IENR[0] = 1u << 14;
	s2_count = 0;
	SysTick->CTLR = 5 | SYSTICK_CTLR_SWIE;
	spin(100);
	SysTick->CTLR = 5;
	uint32_t n = s2_count;
	PFIC->IRER[0] = 1u << 14;
	PFIC->IPRR[0] = 1u << 14;
	vtf_off();
	printf("HWCHECK HWCHECK.SWIE no-clear entries=%u (capped at 5)\n", (unsigned)n);
}

static void wfe(void) {
	// ch32fun __WFE: SETEVENT + WFITOWFE, then two wfi; the first returns at once, the second sleeps until an event.
	// The wake-up event here: a SysTick interrupt that is NOT enabled in the PFIC, with SEVONPEND.
	PFIC->SCTLR = 0;
	uint32_t t = PFIC->SCTLR;
	PFIC->SCTLR |= (1 << 3) | (1 << 5);
	PFIC->SCTLR = (PFIC->SCTLR & ~(1u << 5)) | (t & (1u << 5));
	uint32_t before = SysTick->CNT;
	asm volatile("wfi");
	uint32_t first = SysTick->CNT - before;
	PFIC->SCTLR |= 1u << 4; /* SEVONPEND */
	SysTick->CMP = SysTick->CNT + 2000;
	SysTick->SR = 0;
	SysTick->CTLR = 7; /* STIE, but the interrupt is not enabled in the PFIC */
	before = SysTick->CNT;
	asm volatile("wfi");
	uint32_t second = SysTick->CNT - before;
	SysTick->CTLR = 5;
	PFIC->SCTLR = 0;
	PFIC->IPRR[0] = 1u << 12;
	printf("HWCHECK HWCHECK.WFE first-wfi-cycles=%s second-wfi-cycles=%s\n", first < 50 ? "<50" : ">=50", second > 1900 && second < 2300 ? "2000±" : "other");
}

void hwcheck2_run(void) {
	PFIC->IENR[0] = 0;
	hpe_frame();
	nest_case("A-preempt", 0x80, 0x00, 3);
	nest_case("B-samebit", 0xc0, 0x80, 3);
	nest_case("C-noINESTEN", 0x80, 0x00, 0);
	exti_flags();
	exti_level();
	swie_level();
	wfe();
	printf("HWCHECK done2\n");
}
