// HPE and nesting test (ZADANI.md §5.9, §13): two interrupt levels with priorities, registers restored by the hardware
// epilogue, order of service. The handlers are in handlers.S. Output through the debug printf.
//
//   case A  SW (low) priority 0x80, SysTick (high) 0x00: SysTick preempts SW      → order 1 2 3
//   case B  SW 0x80, SysTick 0xC0 (same preemption bit 7): no preemption           → order 1 3 2
//   case C  SW 0x40, SysTick 0x80: the pending interrupt is less urgent            → order 1 3 2
//   case D  SW 0x00, SysTick 0x80, ITHRESDR = 0x40: SysTick (≥ threshold) is masked  → order 1 3 | 2 (2 once the threshold is lifted)
#include "ch32fun.h"
#include <stdio.h>

volatile uint32_t hpe_log[16];
volatile uint32_t hpe_log_n;

extern uint32_t hpe_regs_test(void);

static void run_case(const char *name, uint8_t sw_prio, uint8_t tick_prio, uint8_t threshold)
{
	hpe_log_n = 0;
	PFIC->IPRIOR[14] = sw_prio;
	PFIC->IPRIOR[12] = tick_prio;
	PFIC->ITHRESDR = threshold;
	PFIC->IENR[0] = (1 << 12) | (1 << 14);
	SysTick->CTLR = SYSTICK_CTLR_SWIE; // the software interrupt is taken right after this store
	uint32_t before = hpe_log_n;
	// a SysTick request that was masked by the threshold is served once the threshold is lifted
	PFIC->ITHRESDR = 0;
	printf("%s:", name);
	for (uint32_t i = 0; i < hpe_log_n; i++) printf("%s%lu", i == before ? " | " : " ", (unsigned long)hpe_log[i]);
	printf("\n");
}

int main()
{
	SystemInit();
	Delay_Ms(10);
	printf("hpe_test intsyscr=%lx\n", (unsigned long)__get_INTSYSCR());

	PFIC->IPRIOR[14] = 0x80;
	PFIC->IPRIOR[12] = 0x00;
	PFIC->IENR[0] = (1 << 12) | (1 << 14);
	printf("regs bad=%lu\n", (unsigned long)hpe_regs_test());
	hpe_log_n = 0;

	run_case("A", 0x80, 0x00, 0x00);
	run_case("B", 0x80, 0xC0, 0x00);
	run_case("C", 0x40, 0x80, 0x00);
	run_case("D", 0x00, 0x80, 0x40);
	printf("done\n");
	while (1) {}
}
