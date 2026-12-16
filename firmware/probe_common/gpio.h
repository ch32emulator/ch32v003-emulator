// Shared parts of the probes of the GPIO, AFIO and EXTI (docs/PRUZKUM-PERIFERII.md 4): levels of a pin seen by the ADC, a pin that is an input and driven all the
// same (PD4 by the operational amplifier), outputs of the timers with a forced level, flags of EXTI.
#ifndef PROBE_GPIO_H
#define PROBE_GPIO_H
#define PROBE_NAME "GPIOPROBE"
/* a0 reaches AFIO and EXTI, a1 TIM2, a2 the ports */
#define SEQ_A0 EXTI_BASE
#define SEQ_A0_LOW AFIO_BASE
#define SEQ_A0_SIZE 0x400
#define SEQ_MAX 120
#define SEQ_INPLACE
#include "steps.h"

#define R32(a) (*(volatile uint32_t *)(a))
#define REG(b, o) R32((uint32_t)(b) + (o))
#define IOP(p) (4u << ((p) >> 4)) /* the bit of the port in APB2PCENR and APB2PRSTR */
#define CLKS (RCC_APB2Periph_TIM1 | RCC_APB2Periph_GPIOA | RCC_APB2Periph_GPIOC | RCC_APB2Periph_GPIOD | RCC_APB2Periph_AFIO)
#define OD_ 0x7
#define AFOD_ 0xf
static void SP(void) { C(' '); }
static void HS(uint32_t v) { H(v); C(' '); }

// ------------------------------------------------------------------------------------------------ the level of a pin without its port: the ADC
static const uint8_t ain_[8] = { PA_(2), PA_(1), PC_(4), PD_(2), PD_(3), PD_(5), PD_(6), PD_(4) };
__attribute__((unused)) static void adc_on(void) {
	RCC->CFGR0 = (RCC->CFGR0 & ~(31u << 11)) | 5u << 11;
	RCC->APB2PCENR |= RCC_APB2Periph_ADC1;
	ADC1->CTLR1 = 1u << 25;
	ADC1->SAMPTR2 = 0x09249249u * 2;
	ADC1->RSQR1 = 0;
	ADC1->CTLR2 = ADC_ADON;
	Delay_Us(10);
	ADC1->CTLR2 = ADC_ADON | 7 << 17 | ADC_EXTTRIG;
}
static uint32_t raw_;
/* 0, 1 or m (neither); the code of the ADC stays in raw_ */
__attribute__((unused)) static char lv(int p) {
	int k = 0;
	while (k < 7 && ain_[k] != p) k++;
	ADC1->RSQR3 = (uint32_t)k;
	ADC1->CTLR2 |= ADC_SWSTART;
	while (!(ADC1->STATR & ADC_EOC)) {}
	uint32_t v = raw_ = ADC1->RDATAR;
	return v < 200 ? '0' : v > 820 ? '1' : 'm';
}
/* INDR and the ADC */
__attribute__((unused)) static void both(int p) { C((char)('0' + get(p))); C(lv(p)); SP(); }

// ------------------------------------------------------------------------------------------------ PD4 driven from inside whatever its mode is
/* The amplifier compares PA2 (+) with PA1 (-). Never together with PD4 as a GPIO output. */
__attribute__((unused)) static void opa_lv(int l) { GPIOA->BSHR = l ? 0x20004 : 0x40002; Delay_Us(5); }
__attribute__((unused)) static void opa_on(int l) {
	pin(PA_(1), OUT_); pin(PA_(2), OUT_);
	EXTEN->EXTEN_CTR = (EXTEN->EXTEN_CTR & ~(7u << 16)) | 1u << 16;
	opa_lv(l);
}
__attribute__((unused)) static void opa_off(void) { EXTEN->EXTEN_CTR &= ~(7u << 16); }

// ------------------------------------------------------------------------------------------------ timers as sources of a level
__attribute__((unused)) static void tim_on(TIM_TypeDef *t) { t->ATRLR = 0xffff; t->CTLR1 = 1; if (t == TIM1) t->BDTR = TIM_MOE; }
/* the forced level l of channel ch (1 to 4) */
__attribute__((unused)) static void frc(TIM_TypeDef *t, int ch, int l) {
	volatile uint16_t *m = ch < 3 ? &t->CHCTLR1 : &t->CHCTLR2;
	int s = ch & 1 ? 4 : 12;
	*m = (uint16_t)((*m & ~(7u << s)) | (uint32_t)(l ? 5 : 4) << s);
	Delay_Us(1);
}

// ------------------------------------------------------------------------------------------------ EXTI
static void ex_off(void) { EXTI->INTENR = EXTI->EVENR = EXTI->RTENR = EXTI->FTENR = 0; EXTI->INTFR = 0x3ff; }
/* line n from the port with the code c */
static void ex_map(int n, int c_) { AFIO->EXTICR = (AFIO->EXTICR & ~(3u << 2 * n)) | (uint32_t)c_ << 2 * n; }
static void ex_on(uint32_t m, int rise, int fall) { EXTI->RTENR = rise ? m : 0; EXTI->FTENR = fall ? m : 0; EXTI->INTENR = m; EXTI->INTFR = 0x3ff; }

__attribute__((unused)) static void g_start(void) {
	probe_start();
	adc_on();
}
#endif
