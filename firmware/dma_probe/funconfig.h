#ifndef _FUNCONFIG_H
#define _FUNCONFIG_H

// DMA behaviour probe (M16): printf through the debug module (minichlink terminal), 48 MHz.
#define FUNCONF_USE_DEBUGPRINTF 1
#define FUNCONF_SYSTEM_CORE_CLOCK 48000000
#define FUNCONF_USE_PLL 1
#define FUNCONF_ENABLE_HPE 0
#define FUNCONF_DEBUG_HARDFAULT 0

#endif
