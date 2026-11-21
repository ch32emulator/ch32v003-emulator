#ifndef _FUNCONFIG_H
#define _FUNCONFIG_H

// Calibration / verification firmware (ZADANI.md §5.11.3).
// printf goes through the debug module (minichlink terminal), 48 MHz after SystemInit.
#define FUNCONF_USE_DEBUGPRINTF 1
#define FUNCONF_SYSTEM_CORE_CLOCK 48000000
#define FUNCONF_USE_PLL 1
#define FUNCONF_ENABLE_HPE 0
// Own reset handler and vector table (startup.S) so that the register file on the
// very first instruction after reset can be captured (HWCHECK.RESET_STATE).
#define FUNCONF_OVERRIDE_STARTUP 1
#define FUNCONF_DEBUG_HARDFAULT 0

#endif
