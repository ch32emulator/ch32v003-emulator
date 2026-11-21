#ifndef CAL_H
#define CAL_H
#include <stdint.h>

#define CAL_FW_VERSION "1.0.0"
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
