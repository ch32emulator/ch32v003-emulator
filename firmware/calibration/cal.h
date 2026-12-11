#ifndef CAL_H
#define CAL_H
#include <stdint.h>

#ifdef CH32V00x
/* build for the CH32V00x family (core V2C, M21): MUL.C32 case, LATENCY 2 at 48 MHz */
#define CAL_FW_VERSION "1.1.0"
#else
#define CAL_FW_VERSION "1.0.1"
#endif
#define CAL_FORMAT "CAL v1"

/* Capture area written by startup.S */
#define CAPTURE_BASE ((volatile uint32_t *)0x20000780u)

typedef struct {
	volatile uint32_t count; /* number of exceptions since cleared */
	volatile uint32_t cause;
	volatile uint32_t epc;
	volatile uint32_t tval;
} hw_trap_t;
extern volatile hw_trap_t hw_trap;

/* hwcheck.c */
void hwcheck_run(void);
void hwcheck_reset_state(void);
uint32_t hwcheck_after_sysreset(void);

#endif
