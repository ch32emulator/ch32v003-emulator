#ifndef _FUNCONFIG_H
#define _FUNCONFIG_H

// Calibration stage 4 (ZADANI.md §5.11.3). printf goes through the debug module (minichlink terminal), 48 MHz.
// Interrupt entry modes and HPE are switched at run time (mtvec, INTSYSCR, PFIC), not by compile-time options.
#define FUNCONF_USE_DEBUGPRINTF 1
#define FUNCONF_SYSTEM_CORE_CLOCK 48000000
#define FUNCONF_USE_PLL 1
#define FUNCONF_ENABLE_HPE 0
#define FUNCONF_DEBUG_HARDFAULT 0

#endif
