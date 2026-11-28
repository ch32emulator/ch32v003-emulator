// Pin-to-pin latency of the EXTI interrupt: a rising edge on PD3 makes the handler raise PC1 (the measurement of
// examples/exti_pin_change_isr/README.md, whose handler this is). Variants (compile-time):
//   LAT_RAM = 0 / 1   handler in flash (.text) / in SRAM (.srodata)
//   LAT_HPE = 0 / 1   INTSYSCR = 0 / 3 (hardware prologue/epilogue + nesting)
//   LAT_IRQ = 1       a compiler-generated `interrupt` handler (GCC prologue) instead of a naked one
// The naked handlers contain exactly the instructions the compiler generates for the body of the example.
#include "ch32fun.h"

#ifndef LAT_RAM
#define LAT_RAM 0
#endif
#ifndef LAT_HPE
#define LAT_HPE 0
#endif
#ifndef LAT_IRQ
#define LAT_IRQ 0
#endif

#if LAT_RAM
#define SEC __attribute__((section(".srodata")))
#else
#define SEC __attribute__((section(".text")))
#endif

void EXTI7_0_IRQHandler(void) SEC;
#if LAT_IRQ
void EXTI7_0_IRQHandler(void) __attribute__((interrupt));
void EXTI7_0_IRQHandler(void)
{
	funDigitalWrite(PC1, FUN_HIGH);
	funDigitalWrite(PC1, FUN_LOW);
	EXTI->INTFR = EXTI_Line3;
}
#else
void EXTI7_0_IRQHandler(void) __attribute__((naked));
void EXTI7_0_IRQHandler(void)
{
	asm volatile(
		"li a4, 2\n"
		"lui a5, 0x40011\n"
		"sw a4, 16(a5)\n"      // GPIOC->BSHR = 1 << 1: PC1 high (this store is what the measurement sees)
		"lui a4, 0x20\n"
		"sw a4, 16(a5)\n"      // GPIOC->BSHR = 1 << 17: PC1 low
		"lui a5, 0x40010\n"
		"addi a5, a5, 1024\n"
		"li a4, 8\n"
		"sw a4, 20(a5)\n"      // EXTI->INTFR = EXTI_Line3
		"mret\n");
}
#endif

int main()
{
	SystemInit();
	RCC->APB2PCENR = RCC_APB2Periph_GPIOD | RCC_APB2Periph_GPIOC | RCC_APB2Periph_AFIO;
	funPinMode(PD3, GPIO_CFGLR_IN_FLOAT);
	funPinMode(PC1, GPIO_CFGLR_OUT_10Mhz_PP);
	AFIO->EXTICR = AFIO_EXTICR_EXTI3_PD;
	EXTI->INTENR = EXTI_INTENR_MR3;
	EXTI->RTENR = EXTI_RTENR_TR3;
	NVIC_EnableIRQ(EXTI7_0_IRQn);
#if LAT_HPE
	asm volatile(ADD_ARCH_ZICSR "csrw 0x804, %0" : : "r"(3));
#endif
	while (1) asm volatile("nop");
}
