// Calibration firmware, stage 1 (ZADANI.md §5.11.3). Runs the same on the real chip
// and in the emulator.
//
// Method: SysTick runs from HCLK (STCLK = 1). cal_call (cases.S) reads CNT, calls a
// measured block, reads CNT again. Every case is measured for N = 1, 8, 64 units; the
// fixed overhead is measured by the EMPTY case. Each measurement is repeated REPS times
// (min / median / max). Results are kept in SRAM and printed after a whole group has
// been measured, so printf (debug module traffic) cannot disturb the measurements.
#include "ch32fun.h"
#include "cal.h"
#include <stdio.h>

#ifndef CH32FUN_COMMIT
#define CH32FUN_COMMIT "unknown"
#endif

#ifdef CH32V00x
#define CAL_TARGET " target=CH32V00x" /* tells the importer which timing table the protocol belongs to (M21) */
#else
#define CAL_TARGET ""
#endif

#define REPS 9
#define NUNITS 64
#define RAM_BUF_BYTES 272

extern uint32_t cal_call(uint32_t entry, const uint32_t *regs);
extern void cal_flush(void);

#define BLK(name) extern const char name[]
BLK(blk_empty); BLK(blk_alu_c16); BLK(blk_alu_c32); BLK(blk_alu_c32m); BLK(blk_shift_c32);
BLK(blk_upper_c32); BLK(blk_csr_c32); BLK(blk_fence_c32); BLK(blk_br_nt_c32); BLK(blk_br_t_c32);
BLK(blk_br_t_c16); BLK(blk_jal_c32); BLK(blk_jal_c16); BLK(blk_jalr_pair);
BLK(blk_ld_sram_w8); BLK(blk_ld_sram_w16); BLK(blk_ld_sram_w32); BLK(blk_ld_sram_w32c);
BLK(blk_st_sram_w8); BLK(blk_st_sram_w16); BLK(blk_st_sram_w32); BLK(blk_st_sram_w32c);
BLK(blk_ld_flash_w8); BLK(blk_ld_flash_w16); BLK(blk_ld_flash_w32); BLK(blk_ld_flash_w32c);
BLK(blk_ld_gpio_w32); BLK(blk_st_gpio_w32); BLK(blk_st_gpio_w32c); BLK(blk_st_gpio_w8);
BLK(blk_ld_systick_w32); BLK(blk_ld_systick_w16); BLK(blk_ld_systick_w8); BLK(blk_st_systick_w32);
#ifdef CH32V00x
BLK(blk_mul_c32);
#endif

enum { F_COLD = 1 };

typedef struct {
	const char *id;
	const char *blk;
	uint8_t unit;  /* bytes per unit (0 = EMPTY) */
	uint8_t first; /* offset of the first unit inside the block (2 for the misaligned variant) */
	uint8_t flags;
} cal_case_t;

// Case IDs are stable (ZADANI.md §5.11.3); the timing-table derivation in docs/TIMING.md refers to them.
static const cal_case_t cases[] = {
	{ "EMPTY",               blk_empty,           0, 0, 0 },
	{ "ALU.C16",             blk_alu_c16,         2, 0, 0 },
	{ "ALU.C32",             blk_alu_c32,         4, 0, 0 },
	{ "ALU.C32.MISALIGNED",  blk_alu_c32m,        4, 2, 0 },
	{ "ALU.C16.COLD",        blk_alu_c16,         2, 0, F_COLD },
	{ "ALU.C32.COLD",        blk_alu_c32,         4, 0, F_COLD },
#ifdef CH32V00x
	{ "MUL.C32",             blk_mul_c32,         4, 0, 0 },
#endif
	{ "SHIFT.C32",           blk_shift_c32,       4, 0, 0 },
	{ "UPPER.C32",           blk_upper_c32,       4, 0, 0 },
	{ "CSR.C32",             blk_csr_c32,         4, 0, 0 },
	{ "FENCE.C32",           blk_fence_c32,       4, 0, 0 },
	{ "BRANCH.NT.C32",       blk_br_nt_c32,       4, 0, 0 },
	{ "BRANCH.T.C32",        blk_br_t_c32,        4, 0, 0 },
	{ "BRANCH.T.C16",        blk_br_t_c16,        2, 0, 0 },
	{ "JAL.C32",             blk_jal_c32,         4, 0, 0 },
	{ "JAL.C16",             blk_jal_c16,         2, 0, 0 },
	{ "JALR.PAIR.C32",       blk_jalr_pair,       8, 0, 0 },
	{ "LOAD.SRAM.W8",        blk_ld_sram_w8,      4, 0, 0 },
	{ "LOAD.SRAM.W16",       blk_ld_sram_w16,     4, 0, 0 },
	{ "LOAD.SRAM.W32",       blk_ld_sram_w32,     4, 0, 0 },
	{ "LOAD.SRAM.W32.C16",   blk_ld_sram_w32c,    2, 0, 0 },
	{ "STORE.SRAM.W8",       blk_st_sram_w8,      4, 0, 0 },
	{ "STORE.SRAM.W16",      blk_st_sram_w16,     4, 0, 0 },
	{ "STORE.SRAM.W32",      blk_st_sram_w32,     4, 0, 0 },
	{ "STORE.SRAM.W32.C16",  blk_st_sram_w32c,    2, 0, 0 },
	{ "LOAD.FLASH.W8",       blk_ld_flash_w8,     4, 0, 0 },
	{ "LOAD.FLASH.W16",      blk_ld_flash_w16,    4, 0, 0 },
	{ "LOAD.FLASH.W32",      blk_ld_flash_w32,    4, 0, 0 },
	{ "LOAD.FLASH.W32.C16",  blk_ld_flash_w32c,   2, 0, 0 },
	{ "LOAD.GPIO.W32",       blk_ld_gpio_w32,     4, 0, 0 },
	{ "STORE.GPIO.W32",      blk_st_gpio_w32,     4, 0, 0 },
	{ "STORE.GPIO.W32.C16",  blk_st_gpio_w32c,    2, 0, 0 },
	{ "STORE.GPIO.W8",       blk_st_gpio_w8,      4, 0, 0 },
	{ "LOAD.SYSTICK.W32",    blk_ld_systick_w32,  4, 0, 0 },
	{ "LOAD.SYSTICK.W16",    blk_ld_systick_w16,  4, 0, 0 },
	{ "LOAD.SYSTICK.W8",     blk_ld_systick_w8,   4, 0, 0 },
	{ "STORE.SYSTICK.W32",   blk_st_systick_w32,  4, 0, 0 },
};
#define NCASES (sizeof(cases) / sizeof(cases[0]))

static const uint16_t NS[3] = { 1, 8, 64 };

/* Constants read by the LOAD.FLASH cases. */
static const uint32_t flash_const[4] __attribute__((aligned(4))) = { 0x12345678u, 0x9abcdef0u, 0x0badf00du, 0xc0ffee11u };
static volatile uint32_t sram_scratch[4] __attribute__((aligned(4)));
static uint8_t ram_buf[RAM_BUF_BYTES] __attribute__((aligned(4)));
static uint16_t res[NCASES][3][3]; /* [case][N index][min, median, max] */

static uint32_t block_bytes(const cal_case_t *c) {
	return c->first + NUNITS * c->unit + 4; /* units + ret (c.jr or jalr) + slack */
}

static void measure_group(int in_ram) {
	uint32_t regs[3];
	regs[0] = (uint32_t)&sram_scratch[0];
	regs[1] = (uint32_t)&flash_const[0];
	regs[2] = (uint32_t)GPIOD;
	for (unsigned ci = 0; ci < NCASES; ci++) {
		const cal_case_t *c = &cases[ci];
		for (int ni = 0; ni < 3; ni++) {
			uint16_t n = NS[ni];
			const char *base = c->blk;
			uint32_t entry = (uint32_t)base + (c->unit ? c->first + (uint32_t)(NUNITS - n) * c->unit : 0);
			if (in_ram) {
				uint32_t sz = block_bytes(c);
				uint32_t skip = 0; /* bytes of the block start that are not copied */
				if (sz > RAM_BUF_BYTES) {
					/* JALR.PAIR does not fit: its TAIL is copied, so only the small N are measured from SRAM */
					skip = sz - RAM_BUF_BYTES;
					sz = RAM_BUF_BYTES;
					if (entry - (uint32_t)c->blk < skip) { res[ci][ni][0] = res[ci][ni][1] = res[ci][ni][2] = 0xffff; continue; }
				}
				for (uint32_t i = 0; i < sz; i++) ram_buf[i] = ((const uint8_t *)c->blk)[skip + i];
				entry = (uint32_t)ram_buf + (entry - (uint32_t)c->blk - skip);
			}
			uint32_t s[REPS];
			if (!(c->flags & F_COLD)) cal_call(entry, regs); /* warm-up */
			for (int r = 0; r < REPS; r++) {
				if (c->flags & F_COLD) cal_flush();
				s[r] = cal_call(entry, regs);
			}
			for (int i = 1; i < REPS; i++) { /* insertion sort */
				uint32_t v = s[i];
				int j = i - 1;
				while (j >= 0 && s[j] > v) { s[j + 1] = s[j]; j--; }
				s[j + 1] = v;
			}
			res[ci][ni][0] = (uint16_t)s[0];
			res[ci][ni][1] = (uint16_t)s[REPS / 2];
			res[ci][ni][2] = (uint16_t)s[REPS - 1];
		}
	}
}

static void print_group(const char *config) {
	for (unsigned ci = 0; ci < NCASES; ci++)
		for (int ni = 0; ni < 3; ni++)
			printf("CAL %s %s n=%d min=%d med=%d max=%d\n", cases[ci].id, config, NS[ni],
			       res[ci][ni][0], res[ci][ni][1], res[ci][ni][2]);
}

// ---- clock configurations (ZADANI.md §5.11.3): HCLK = SYSCLK, SysTick counts HCLK ----
#ifdef CH32V00x
#define FULL_SPEED_LATENCY FLASH_ACTLR_LATENCY_2 /* ch32fun: LATENCY_2 above 25 MHz (RM CH32V00x 18.3.1) */
#else
#define FULL_SPEED_LATENCY FLASH_ACTLR_LATENCY_1
#endif
static void set_48mhz(uint32_t latency) {
	FLASH->ACTLR = latency; /* latency first when speeding up */
	RCC->CTLR |= RCC_PLLON;
	while (!(RCC->CTLR & RCC_PLLRDY)) {}
	RCC->CFGR0 = (RCC->CFGR0 & ~3u) | RCC_SW_PLL;
	while ((RCC->CFGR0 & RCC_SWS) != 0x08) {}
}
static void set_24mhz(uint32_t latency) {
	RCC->CFGR0 = (RCC->CFGR0 & ~3u) | RCC_SW_HSI;
	while ((RCC->CFGR0 & RCC_SWS) != 0x00) {}
	FLASH->ACTLR = latency; /* latency after slowing down */
}

int main(void) {
	SystemInit();
	RCC->APB2PCENR |= RCC_IOPDEN | RCC_IOPAEN | RCC_IOPCEN; /* GPIOD (measured), A and C for completeness */
	SysTick->CMP = 0xffffffffu;
	SysTick->CNT = 0;
	SysTick->CTLR = 5; /* STE | STCLK: count HCLK */

	if (hwcheck_after_sysreset()) { /* second boot of HWCHECK.RESET_STATE */
		for (;;) {}
	}

	printf(CAL_FORMAT " uid=%08x%08x%08x flash=%d fw=" CAL_FW_VERSION " ch32fun=" CH32FUN_COMMIT CAL_TARGET "\n",
	       (unsigned)ESIG->UNIID1, (unsigned)ESIG->UNIID2, (unsigned)ESIG->UNIID3, (int)ESIG->FLACAP);

	hwcheck_run();

	static const struct { const char *name; int mhz; uint32_t latency; } cfgs[] = {
#ifdef CH32V00x
		{ "48M.ACTLR2", 48, FLASH_ACTLR_LATENCY_2 },
#else
		{ "48M.ACTLR1", 48, FLASH_ACTLR_LATENCY_1 },
#endif
		{ "24M.ACTLR0", 24, FLASH_ACTLR_LATENCY_0 },
		{ "24M.ACTLR1", 24, FLASH_ACTLR_LATENCY_1 },
	};
	for (unsigned k = 0; k < sizeof(cfgs) / sizeof(cfgs[0]); k++) {
		for (int in_ram = 0; in_ram < 2; in_ram++) {
			char config[24];
			snprintf(config, sizeof(config), "%s.%s", cfgs[k].name, in_ram ? "RAM" : "FLASH");
			if (cfgs[k].mhz == 48) set_48mhz(cfgs[k].latency);
			else set_24mhz(cfgs[k].latency);
			measure_group(in_ram);
			set_48mhz(FULL_SPEED_LATENCY); /* print at full speed, outside any measurement */
			print_group(config);
		}
	}
	set_48mhz(FULL_SPEED_LATENCY);
	printf("CAL done\n");

	hwcheck_reset_state(); /* prints the power-on capture, then triggers SYSRESET */
	for (;;) {}
}
