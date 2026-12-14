// What DMA1 and the DMA requests of the timers DO on the CH32V003 (M16, assumption A-026). Behaviour only, no timing: every step is
// followed by a long wait, so the chip and the emulator print the same lines. Pins are not driven.
#include "ch32fun.h"
#include <stdio.h>

static volatile uint16_t src[8] = { 0xa0, 0xa1, 0xa2, 0xa3, 0xa4, 0xa5, 0xa6, 0xa7 };
static volatile uint16_t dst[8];

#define P2M (DMA_CFGR1_PINC | DMA_CFGR1_MINC | DMA_CFGR1_PSIZE_0 | DMA_CFGR1_MSIZE_0)
#define M2M (P2M | DMA_CFGR1_MEM2MEM)
#define EN DMA_CFGR1_EN

static void wait(void) { Delay_Us(50); }

static void channel_off(DMA_Channel_TypeDef *c) {
	c->CFGR = 0;
	DMA1->INTFCR = 0x0fffffff;
}

/* count and addresses are written with the channel off, then the channel is enabled */
static void channel_on(DMA_Channel_TypeDef *c, int count, uint32_t cfg) {
	channel_off(c);
	for (int i = 0; i < 8; i++) dst[i] = 0;
	c->PADDR = (uint32_t)src;
	c->MADDR = (uint32_t)dst;
	c->CNTR = count;
	c->CFGR = cfg | EN;
	wait();
}

static void show(const char *id, const char *step, DMA_Channel_TypeDef *c) {
	int n = 8;
	while (n > 0 && dst[n - 1] == 0) n--;
	printf("DMAPROBE %s %s en=%u cntr=%u dst=", id, step, (unsigned)(c->CFGR & EN), (unsigned)c->CNTR);
	for (int i = 0; i < n; i++) printf("%s%x", i ? "," : "", dst[i]);
	printf("\n");
}

/* the peripheral reset of RCC: the timer forgets everything, including a request it may hold */
static void timers_reset(void) {
	RCC->APB1PRSTR |= RCC_TIM2RST;
	RCC->APB1PRSTR &= ~RCC_TIM2RST;
	RCC->APB2PRSTR |= RCC_TIM1RST;
	RCC->APB2PRSTR &= ~RCC_TIM1RST;
}

static void ug(TIM_TypeDef *t) { t->SWEVGR = TIM_UG; wait(); }

/* registers of a finished channel and what a new enable does without a new count */
static void done_cases(void) {
	DMA_Channel_TypeDef *c = DMA1_Channel2;
	channel_on(c, 4, M2M);
	show("done", "finished", c);
	c->CFGR = M2M; wait();
	show("done", "disabled", c);
	for (int i = 0; i < 8; i++) dst[i] = 0;
	DMA1->INTFCR = 0x0fffffff;
	c->CFGR = M2M | EN; wait();
	show("done", "enabled-again", c);
	printf("DMAPROBE done enabled-again intfr=%03x\n", (unsigned)DMA1->INTFR);
	c->CFGR = M2M;
	c->CNTR = 2; wait();
	show("done", "count-written-off", c);
	c->CFGR = M2M | EN; wait();
	show("done", "enabled-with-new-count", c);
	/* count written while the finished channel stays enabled (A-026) */
	channel_on(c, 2, M2M);
	for (int i = 0; i < 8; i++) dst[i] = 0;
	c->CNTR = 3; wait();
	show("done", "count-written-on-m2m", c);
	channel_off(c);
}

/* a channel requested by the update of TIM2, one request at a time */
static void partial_cases(void) {
	DMA_Channel_TypeDef *c = DMA1_Channel2;
	timers_reset();
	TIM2->DMAINTENR = TIM_UDE;
	channel_on(c, 8, P2M);
	ug(TIM2); ug(TIM2); ug(TIM2);
	show("partial", "after-3", c);
	c->CNTR = 6; wait();
	show("partial", "count-written-on", c);
	c->CFGR = P2M; wait();
	show("partial", "disabled", c);
	c->CFGR = P2M | EN; wait();
	show("partial", "enabled-again", c);
	ug(TIM2);
	show("partial", "one-more", c);
	/* finished channel, count written while enabled (examples/tim1_capture_dma does that with an empty channel) */
	channel_on(c, 2, P2M);
	ug(TIM2); ug(TIM2);
	show("refill", "finished", c);
	c->CNTR = 3; wait();
	show("refill", "count-written-on", c);
	ug(TIM2);
	show("refill", "one-request", c);
	channel_off(c);
	timers_reset();
	TIM2->DMAINTENR = TIM_UDE;
	channel_on(c, 0, P2M);
	show("empty", "enabled", c);
	c->CNTR = 3; wait();
	show("empty", "count-written-on", c);
	ug(TIM2);
	show("empty", "one-request", c);
	channel_off(c);
}

/* writes to a channel that stays enabled: count, addresses, and what the circular mode reloads */
static void enabled_write_cases(void) {
	DMA_Channel_TypeDef *c = DMA1_Channel2;
	timers_reset();
	TIM2->DMAINTENR = TIM_UDE;
	/* does a new count move the pointers back to the base? */
	channel_on(c, 8, P2M);
	ug(TIM2); ug(TIM2); ug(TIM2);
	c->CNTR = 6; wait();
	for (int i = 0; i < 8; i++) dst[i] = 0;
	ug(TIM2);
	show("on", "count-then-request", c);
	/* address writes while enabled */
	channel_on(c, 8, P2M);
	ug(TIM2);
	c->MADDR = (uint32_t)&dst[4];
	c->PADDR = (uint32_t)&src[2]; wait();
	printf("DMAPROBE on address-written maddr=+%u paddr=+%u\n", (unsigned)(c->MADDR - (uint32_t)dst), (unsigned)(c->PADDR - (uint32_t)src));
	ug(TIM2);
	show("on", "address-written-then-request", c);
	/* circular: the count written while enabled, and after a disable in the middle */
	channel_on(c, 4, P2M | DMA_CFGR1_CIRC);
	ug(TIM2); ug(TIM2);
	c->CNTR = 3; wait();
	ug(TIM2); ug(TIM2); ug(TIM2);
	show("circ", "count-written-on", c);
	channel_on(c, 4, P2M | DMA_CFGR1_CIRC);
	ug(TIM2);
	c->CFGR = P2M | DMA_CFGR1_CIRC; wait();
	c->CFGR = P2M | DMA_CFGR1_CIRC | EN; wait();
	ug(TIM2); ug(TIM2); ug(TIM2);
	show("circ", "disabled-in-the-middle", c);
	channel_off(c);
}

/* the events of latch_cases: the software update, and a real compare match of channel 1 (one pulse of 100 ticks) */
static void event_ug(TIM_TypeDef *t) { t->SWEVGR = TIM_UG; wait(); }
static void event_cc1g(TIM_TypeDef *t) { t->SWEVGR = TIM_CC1G; wait(); }
static void event_cc2g(TIM_TypeDef *t) { t->SWEVGR = TIM_CC2G; wait(); }
static void event_tg(TIM_TypeDef *t) { t->SWEVGR = TIM_TG; wait(); }
/* channel 1 as an input (CC1S = 01, capture enabled): CC1G is a software capture */
static void event_cc1g_capture(TIM_TypeDef *t) {
	t->CHCTLR1 = TIM_CC1S_0;
	t->CCER = TIM_CC1E;
	t->SWEVGR = TIM_CC1G;
	wait();
}
/* the flags a software event sets (the interrupt follows the flag) */
static void flag_case(const char *id, TIM_TypeDef *t, void (*event)(TIM_TypeDef *)) {
	timers_reset();
	event(t);
	printf("DMAPROBE %s flags intfr=%04x\n", id, (unsigned)t->INTFR);
}
/* what decides whether CC1G of an output channel does anything: the channel enable, the output mode, the running counter */
static void event_cc1g_out_en(TIM_TypeDef *t) { t->CCER = TIM_CC1E; t->SWEVGR = TIM_CC1G; wait(); }
static void event_cc1g_out_active(TIM_TypeDef *t) { t->CHCTLR1 = TIM_OC1M_0; t->SWEVGR = TIM_CC1G; wait(); }
/* the counter runs, the compare values are out of its reach within the wait (no real match) */
static void far_compare(TIM_TypeDef *t) { t->ATRLR = 0xffff; t->CH1CVR = t->CH2CVR = t->CH3CVR = t->CH4CVR = 0x8000; }
static void event_cc1g_running(TIM_TypeDef *t) { far_compare(t); t->CTLR1 = TIM_CEN; t->SWEVGR = TIM_CC1G; wait(); t->CTLR1 = 0; }
static void event_tg_running(TIM_TypeDef *t) { far_compare(t); t->CTLR1 = TIM_CEN; t->SWEVGR = TIM_TG; wait(); t->CTLR1 = 0; }
static void event_none_running(TIM_TypeDef *t) { far_compare(t); t->CTLR1 = TIM_CEN; wait(); t->CTLR1 = 0; }
/* the event with the counter stopped, then the counter started: is it carried out late? */
static void event_cc1g_then_cen(TIM_TypeDef *t) { far_compare(t); t->SWEVGR = TIM_CC1G; wait(); t->CTLR1 = TIM_CEN; wait(); t->CTLR1 = 0; }
static void event_tg_then_cen(TIM_TypeDef *t) { far_compare(t); t->SWEVGR = TIM_TG; wait(); t->CTLR1 = TIM_CEN; wait(); t->CTLR1 = 0; }
/* flags and the DMA request of one software event (request enabled before the event, the channel after it) */
static void sw_case(const char *id, TIM_TypeDef *t, DMA_Channel_TypeDef *c, uint16_t de, void (*event)(TIM_TypeDef *)) {
	timers_reset(); channel_off(c);
	t->DMAINTENR = de;
	event(t);
	unsigned f = t->INTFR;
	channel_on(c, 8, P2M);
	printf("DMAPROBE %s sw intfr=%04x cntr=%u\n", id, f, (unsigned)c->CNTR);
	timers_reset(); channel_off(c);
}
static void event_match(TIM_TypeDef *t) {
	t->PSC = 0;
	t->ATRLR = 100;
	t->CH1CVR = 10;
	t->CTLR1 = TIM_OPM | TIM_CEN;
	wait();
}

/* the ADC requests once per conversion */
static void adc_cases(void) {
	DMA_Channel_TypeDef *c = DMA1_Channel1;
	RCC->APB2PCENR |= RCC_APB2Periph_ADC1;
	RCC->APB2PRSTR |= RCC_APB2Periph_ADC1;
	RCC->APB2PRSTR &= ~RCC_APB2Periph_ADC1;
	ADC1->RSQR1 = 0;
	ADC1->RSQR3 = 8;
	ADC1->SAMPTR2 = 7 << (3 * 8);
	ADC1->CTLR2 = ADC_ADON | ADC_EXTSEL | ADC_DMA;
	channel_off(c);
	ADC1->CTLR2 |= ADC_SWSTART; wait();
	channel_on(c, 8, P2M);
	printf("DMAPROBE adc conversion-before-channel cntr=%u\n", (unsigned)c->CNTR);
	channel_off(c);
	ADC1->CTLR2 = ADC_ADON | ADC_EXTSEL;
	(void)ADC1->RDATAR;
	ADC1->CTLR2 |= ADC_SWSTART; wait();
	ADC1->CTLR2 |= ADC_DMA; wait();
	channel_on(c, 8, P2M);
	printf("DMAPROBE adc conversion-before-dma-bit cntr=%u\n", (unsigned)c->CNTR);
	channel_off(c);
	/* does reading the result, or the peripheral reset, forget a pending request? */
	ADC1->CTLR2 |= ADC_SWSTART; wait();
	(void)ADC1->RDATAR;
	channel_on(c, 8, P2M);
	printf("DMAPROBE adc result-read-before-channel cntr=%u\n", (unsigned)c->CNTR);
	channel_off(c);
	/* the same value written again (only ADON "changes"): a conversion, TRM 9.3.3 */
	ADC1->CTLR2 = ADC_ADON | ADC_EXTSEL | ADC_DMA; wait();
	channel_on(c, 8, P2M);
	ADC1->CTLR2 = ADC_ADON | ADC_EXTSEL | ADC_DMA; wait();
	printf("DMAPROBE adc adon-rewritten cntr=%u\n", (unsigned)c->CNTR);
	channel_off(c);
	ADC1->CTLR2 |= ADC_SWSTART; wait();
	RCC->APB2PRSTR |= RCC_APB2Periph_ADC1;
	RCC->APB2PRSTR &= ~RCC_APB2Periph_ADC1;
	ADC1->CTLR2 = ADC_ADON | ADC_EXTSEL | ADC_DMA;
	channel_on(c, 8, P2M);
	printf("DMAPROBE adc reset-before-channel cntr=%u\n", (unsigned)c->CNTR);
	channel_off(c);
}

/* whether a request that nobody served is remembered; `de` is the DMA enable bit */
static void latch_cases(const char *id, TIM_TypeDef *t, DMA_Channel_TypeDef *c, uint16_t de, void (*event)(TIM_TypeDef *)) {
	/* no event: enabling the request alone transfers nothing */
	timers_reset(); channel_off(c);
	channel_on(c, 8, P2M);
	t->DMAINTENR = de; wait();
	show(id, "no-event", c);

	/* event while the request is disabled, the flag cleared, then enabled */
	timers_reset(); channel_off(c);
	event(t);
	t->INTFR = 0;
	channel_on(c, 8, P2M);
	show(id, "event-off.before-enable", c);
	t->DMAINTENR = de; wait();
	show(id, "event-off.enabled", c);

	/* two such events: one request or two */
	timers_reset(); channel_off(c);
	event(t);
	event(t);
	channel_on(c, 8, P2M);
	t->DMAINTENR = de; wait();
	show(id, "two-events-off.enabled", c);

	/* event with the request enabled while the channel is off, the request then disabled */
	timers_reset(); channel_off(c);
	t->DMAINTENR = de;
	event(t);
	channel_on(c, 8, P2M);
	show(id, "event-on.channel-enabled", c);
	timers_reset(); channel_off(c);
	t->DMAINTENR = de;
	event(t);
	t->DMAINTENR = 0; wait();
	channel_on(c, 8, P2M);
	show(id, "event-on-disabled.channel-enabled", c);
	t->DMAINTENR = de; wait();
	show(id, "event-on-disabled.enabled", c);

	/* two events nobody serves: one request or two */
	timers_reset(); channel_off(c);
	t->DMAINTENR = de;
	event(t);
	event(t);
	channel_on(c, 8, P2M);
	show(id, "two-events-on.channel-enabled", c);

	/* a request beyond the end of the transfer, the channel set up anew */
	timers_reset(); channel_off(c);
	t->DMAINTENR = de;
	channel_on(c, 1, P2M);
	event(t);
	event(t);
	show(id, "beyond-end.finished", c);
	t->DMAINTENR = 0;
	channel_on(c, 8, P2M);
	show(id, "beyond-end.channel-enabled", c);
	t->DMAINTENR = de; wait();
	show(id, "beyond-end.enabled", c);

	/* a served request does not come again */
	timers_reset(); channel_off(c);
	t->DMAINTENR = de;
	channel_on(c, 8, P2M);
	event(t);
	t->DMAINTENR = 0; wait();
	t->DMAINTENR = de; wait();
	show(id, "served.re-enabled", c);

	/* does the peripheral reset of the timer forget a pending request? */
	timers_reset(); channel_off(c);
	t->DMAINTENR = de;
	event(t);
	timers_reset();
	channel_on(c, 8, P2M);
	t->DMAINTENR = de; wait();
	show(id, "timer-reset.enabled", c);

	timers_reset();
	channel_off(c);
}

int main(void) {
	SystemInit();
	RCC->AHBPCENR |= RCC_AHBPeriph_DMA1;
	RCC->APB1PCENR |= RCC_APB1Periph_TIM2;
	RCC->APB2PCENR |= RCC_APB2Periph_TIM1;
	Delay_Ms(20);
	printf("DMAPROBE uid=%08x%08x\n", (unsigned)ESIG->UNIID1, (unsigned)ESIG->UNIID2);
	done_cases();
	partial_cases();
	enabled_write_cases();
	latch_cases("tim2-up", TIM2, DMA1_Channel2, TIM_UDE, event_ug);
	latch_cases("tim1-up", TIM1, DMA1_Channel5, TIM_UDE, event_ug);
	latch_cases("tim2-cc1g", TIM2, DMA1_Channel5, TIM_CC1DE, event_cc1g);
	latch_cases("tim2-cc1", TIM2, DMA1_Channel5, TIM_CC1DE, event_match);
	latch_cases("tim1-cc1", TIM1, DMA1_Channel2, TIM_CC1DE, event_match);
	latch_cases("tim1-cc1g", TIM1, DMA1_Channel2, TIM_CC1DE, event_cc1g);
	latch_cases("tim2-cc2g", TIM2, DMA1_Channel7, TIM_CC2DE, event_cc2g);
	latch_cases("tim2-cc1g-capture", TIM2, DMA1_Channel5, TIM_CC1DE, event_cc1g_capture);
	latch_cases("tim1-tg", TIM1, DMA1_Channel4, TIM_TDE, event_tg);
	flag_case("tim2-cc1g", TIM2, event_cc1g);
	flag_case("tim1-cc1g", TIM1, event_cc1g);
	flag_case("tim2-cc2g", TIM2, event_cc2g);
	flag_case("tim2-cc1g-capture", TIM2, event_cc1g_capture);
	flag_case("tim1-tg", TIM1, event_tg);
	sw_case("tim2-cc1g-out-en", TIM2, DMA1_Channel5, TIM_CC1DE, event_cc1g_out_en);
	sw_case("tim2-cc1g-out-active", TIM2, DMA1_Channel5, TIM_CC1DE, event_cc1g_out_active);
	sw_case("tim2-cc1g-running", TIM2, DMA1_Channel5, TIM_CC1DE, event_cc1g_running);
	sw_case("tim1-cc1g-out-en", TIM1, DMA1_Channel2, TIM_CC1DE, event_cc1g_out_en);
	sw_case("tim1-cc1g-running", TIM1, DMA1_Channel2, TIM_CC1DE, event_cc1g_running);
	sw_case("tim1-tg-running", TIM1, DMA1_Channel4, TIM_TDE, event_tg_running);
	sw_case("tim2-none-running", TIM2, DMA1_Channel5, TIM_CC1DE, event_none_running);
	sw_case("tim1-none-running", TIM1, DMA1_Channel4, TIM_TDE, event_none_running);
	sw_case("tim2-cc1g-then-cen", TIM2, DMA1_Channel5, TIM_CC1DE, event_cc1g_then_cen);
	sw_case("tim1-cc1g-then-cen", TIM1, DMA1_Channel2, TIM_CC1DE, event_cc1g_then_cen);
	sw_case("tim1-tg-then-cen", TIM1, DMA1_Channel4, TIM_TDE, event_tg_then_cen);
	sw_case("tim1-tg", TIM1, DMA1_Channel4, TIM_TDE, event_tg);
	adc_cases();
	printf("DMAPROBE.END\n");
	while (1) {}
}
