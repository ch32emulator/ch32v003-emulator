// Wake-up latency (cycles from the interrupt request to the handler) against the length of the sleep. docs/PROGRAMATOR.md
#include "ch32fun.h"
#include <stdio.h>
extern uint32_t wp_seq(uint32_t, uint32_t), tim_seq(uint32_t, uint32_t);
extern const char wp_handler[], tim_handler[];
static void hz(int k) {
	RCC->CFGR0 &= ~RCC_SW; while (RCC->CFGR0 & RCC_SWS) {}
	FLASH->ACTLR = 1;
	RCC->CFGR0 = (RCC->CFGR0 & ~RCC_HPRE) | (k == 2 ? RCC_HPRE_DIV3 : RCC_HPRE_DIV1);
	if (!k) { RCC->CFGR0 |= RCC_SW_PLL; while ((RCC->CFGR0 & RCC_SWS) != 8) {} }
}
static uint16_t v[60];
static void sweep(int k, uint32_t from, uint32_t step, int n) {
	NVIC->VTFIDR[0] = 12; NVIC->VTFADDR[0] = (uint32_t)wp_handler | 1;
	hz(k); for (int i = 0; i < n; i++) v[i] = (uint16_t)wp_seq(from + step * i, 0); hz(0);
	printf("systick %dMHz from %lu step %lu:", k == 0 ? 48 : k == 1 ? 24 : 8, from, step); for (int i = 0; i < n; i++) printf(" %u", v[i]); printf("\n");
}
int main() {
	SystemInit(); Delay_Ms(50);
	SysTick->CTLR = 5;
	NVIC_EnableIRQ(SysTick_IRQn);
	sweep(0, 100, 100, 50); sweep(0, 5100, 100, 30);
	sweep(1, 100, 50, 50); sweep(2, 50, 25, 50);
	RCC->AHBPCENR &= ~RCC_AHBPeriph_SRAM; sweep(0, 2000, 500, 8); RCC->AHBPCENR |= RCC_AHBPeriph_SRAM;
	printf("^ SRAMEN=0\n");
	RCC->CTLR |= RCC_HSION; NVIC_DisableIRQ(SysTick_IRQn);
	// the same with TIM2 as the source
	RCC->APB1PCENR |= RCC_APB1Periph_TIM2;
	TIM2->PSC = 0; TIM2->DMAINTENR = 1; NVIC->VTFIDR[0] = TIM2_IRQn; NVIC->VTFADDR[0] = (uint32_t)tim_handler | 1;
	for (int busy = 1; busy >= 0; busy--) {
		for (int i = 0; i < 30; i++) { NVIC_DisableIRQ(TIM2_IRQn); TIM2->ATRLR = 500 + 250 * i; TIM2->SWEVGR = 1; for (volatile int d = 0; d < 20; d++) {} TIM2->INTFR = 0; NVIC_ClearPendingIRQ(TIM2_IRQn); NVIC_EnableIRQ(TIM2_IRQn); v[i] = (uint16_t)(tim_seq(0, busy) - (500 + 250 * i)); }
		printf("tim2 48MHz %s from 500 step 250:", busy ? "busy" : "wfi"); for (int i = 0; i < 30; i++) printf(" %u", v[i]); printf("\n");
	}
	NVIC_DisableIRQ(TIM2_IRQn);
	// PLL off, and a second sleep right after the first: does the grid restart?
	NVIC->VTFIDR[0] = 12; NVIC->VTFADDR[0] = (uint32_t)wp_handler | 1; NVIC_EnableIRQ(SysTick_IRQn);
	for (int i = 0; i < 12; i++) v[i] = (uint16_t)wp_seq(4000, 0);
	printf("12 sleeps of 4000 back to back:"); for (int i = 0; i < 12; i++) printf(" %u", v[i]); printf("\n");
	hz(1); RCC->CTLR &= ~RCC_PLLON; for (int i = 0; i < 12; i++) v[i] = (uint16_t)wp_seq(1000 + 100 * i, 0);
	RCC->CTLR |= RCC_PLLON; while (!(RCC->CTLR & RCC_PLLRDY)) {} hz(0);
	printf("24MHz PLL off from 1000 step 100:"); for (int i = 0; i < 12; i++) printf(" %u", v[i]); printf("\n");
	// HSI trim +8: does the grid follow the HSI (same number of cycles)?
	RCC->CTLR = (RCC->CTLR & ~0xf8u) | (24u << 3); Delay_Ms(2);
	sweep(0, 2000, 100, 30);
	RCC->CTLR = (RCC->CTLR & ~0xf8u) | (16u << 3); Delay_Ms(2);
	printf("^ HSITRIM=24\nsweep done\n"); while (1) {}
}
