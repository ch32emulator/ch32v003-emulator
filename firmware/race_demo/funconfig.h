#ifndef _FUNCONFIG_H
#define _FUNCONFIG_H

// Firmwares for boards with several chips (ZADANI.md §13, M8). Text goes to the debug printf only when a debugger
// is attached (profile dev); the results are always left in global variables (profile standalone: `--expect` reads symbols).
#define FUNCONF_USE_DEBUGPRINTF 1

#endif
