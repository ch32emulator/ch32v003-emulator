#ifndef _FUNCONFIG_H
#define _FUNCONFIG_H
// E4 of the core probe (M16): 48 MHz, SysTick in HCLK cycles, the startup of ch32fun, no output.
#define FUNCONF_SYSTEM_CORE_CLOCK 48000000
#define FUNCONF_USE_PLL 1
#define FUNCONF_SYSTICK_USE_HCLK 1
#endif
