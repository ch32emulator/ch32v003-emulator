#ifndef _FUNCONFIG_H
#define _FUNCONFIG_H

// RCC, SysTick and MCO probe (M16): output through the debug module (minichlink terminal), 48 MHz, SysTick in HCLK cycles.
#define FUNCONF_USE_DEBUGPRINTF 1
#define FUNCONF_SYSTEM_CORE_CLOCK 48000000
#define FUNCONF_USE_PLL 1
#define FUNCONF_ENABLE_HPE 0
#define FUNCONF_DEBUG_HARDFAULT 0
#define FUNCONF_SYSTICK_USE_HCLK 1
#define FUNCONF_OVERRIDE_STARTUP 1

#endif
