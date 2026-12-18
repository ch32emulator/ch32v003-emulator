// Lockup, reset, power-on and the debug module of the chip (M16): docs/PRUZKUM-PERIFERII.md 8, groups D (-DPART=1: lockup and resets, -DPART=2: the cold start, results in the flash)
// and E (-DPART=3: the host and the registers of the debug module). What runs while the programmer holds the core (E4) is firmware/probe_core_e4.
// Output as in probe_core_a: COREPROBE <case> <values>, hexadecimal, lines val.… decimal. EXTEN_CTR is written only with its bit 6 changed (P19 a).
#define CODE_WORDS 8
#include "../probe_common/core.h"

#define MIE1() asm volatile(".option arch, +zicsr\n csrsi mstatus, 8" ::: "memory")
#define MIE0() asm volatile(".option arch, +zicsr\n csrci mstatus, 8" ::: "memory")
#define EXT (*(volatile uint32_t *)0x40023800)
/* LKUPEN on or off, the other bits as they read (P19 a) */
__attribute__((unused)) static void lkupen(int on) { uint32_t v = EXT; EXT = on ? v | 0x40 : v & ~0x40u; }

#if PART == 1
// ------------------------------------------------------------------------------------------------ D1, D2: lockup
/* K->x[4]: entries of the exception handler (they outlive the reset), x[5]: it raises an exception itself, x[6]: starts before the case */
void Exc_Handler(void) __attribute__((interrupt));
void Exc_Handler(void) {
	K->x[4]++;
	if (K->x[5]) asm volatile(".word 0");
	uint32_t e = CSRR(mepc);
	CSRW(mepc, e + ((*(volatile uint16_t *)e & 3) == 3 ? 4 : 2));
}
void SW_Handler(void) __attribute__((interrupt));
void SW_Handler(void) { asm volatile("ecall"); }
static uint32_t keep0c;
static void p_lock(int k) {
	int case_ = k % 6;
	K->x[4] = 0; K->x[5] = 0; K->x[6] = CAP->starts;
	if (k >= 6) lkupen(0); /* D2 */
	TR->x[0] = 1;
	switch (case_) {
	case 0: K->x[5] = 1; asm volatile("ecall"); break;                                           /* an exception in the exception handler */
	case 1: K->x[5] = 1; NVIC->IENR[0] = 1u << 14; MIE1(); NVIC->IPSR[0] = 1u << 14; break;       /* the same, the first one in an interrupt handler */
	case 2: case 3: {                                                                            /* the vector of the exceptions points at nothing: 0x4000 (fault), 0x50000000 (reads 0) */
		volatile uint32_t *v = (volatile uint32_t *)0x2000000c; keep0c = *v; *v = case_ == 2 ? 0x00004000 : 0x50000000;
		CSRW(mtvec, 0x20000003); asm volatile(".word 0"); break; }
	case 4: CSRW(mtvec, 0x00004000); asm volatile(".word 0"); break;                              /* mtvec itself points at nothing */
	case 5: K->x[5] = 0; asm volatile("ecall"); asm volatile("ecall"); K->x[5] = 7; break;      /* control: two exceptions, no lockup */
	}
	for (volatile uint32_t i = 0; i < 3000000; i++) {} /* the guard ends it, when nothing else does */
}
static void q_lock(int k) { nln("d1", k); put(CAP->rst); put(CAP->exten); put(K->x[4]); put(CAP->mcause); put(CAP->mepc); put(CAP->starts - K->x[6]); put(K->x[5]); }

// ------------------------------------------------------------------------------------------------ D3: registers and CSRs behind a reset; D4: what runs behind the write of SYSRESET; D5: DMDATA
static const uint32_t tab_[16] = { 0, 0xa0010001, 0xa0020002, 0xa0030003, 0xa0040004, 0xa0050005, 0xa0060006, 0xa0070007, 0xa0080008, 0xa0090009, 0xa00a000a, 0xa00b000b, 0xa00c000c, 0, 0, 0 };
static uint32_t tab[16];
/* x1 to x15 from tab, then sw x15, 0(x14); x13 counts and x12 receives what comes behind it */
__attribute__((noreturn, noinline)) static void regs_and(uint32_t trigger, uint32_t value, int count) {
	for (int i = 0; i < 16; i++) tab[i] = tab_[i];
	tab[12] = (uint32_t)&K->x[4]; tab[13] = 0; tab[14] = trigger; tab[15] = value;
	if (count)
		asm volatile("mv x5, %0\n lw x1, 4(x5)\n lw x2, 8(x5)\n lw x3, 12(x5)\n lw x4, 16(x5)\n lw x6, 24(x5)\n lw x7, 28(x5)\n lw x8, 32(x5)\n lw x9, 36(x5)\n lw x10, 40(x5)\n lw x11, 44(x5)\n lw x12, 48(x5)\n"
		             " lw x13, 52(x5)\n lw x14, 56(x5)\n lw x15, 60(x5)\n lw x5, 20(x5)\n sw x15, 0(x14)\n"
		             " addi x13, x13, 1\n sw x13, 0(x12)\n addi x13, x13, 1\n sw x13, 4(x12)\n addi x13, x13, 1\n sw x13, 8(x12)\n addi x13, x13, 1\n sw x13, 12(x12)\n"
		             " addi x13, x13, 1\n sw x13, 16(x12)\n addi x13, x13, 1\n sw x13, 20(x12)\n addi x13, x13, 1\n sw x13, 24(x12)\n addi x13, x13, 1\n sw x13, 28(x12)\n 1: j 1b" : : "r"(tab) : "memory");
	else
		asm volatile("mv x5, %0\n lw x1, 4(x5)\n lw x2, 8(x5)\n lw x3, 12(x5)\n lw x4, 16(x5)\n lw x6, 24(x5)\n lw x7, 28(x5)\n lw x8, 32(x5)\n lw x9, 36(x5)\n lw x10, 40(x5)\n lw x11, 44(x5)\n lw x12, 48(x5)\n"
		             " lw x13, 52(x5)\n lw x14, 56(x5)\n lw x15, 60(x5)\n lw x5, 20(x5)\n sw x15, 0(x14)\n 1: j 1b" : : "r"(tab) : "memory");
	while (1) {}
}
static void csrs_set(void) { CSRW(mscratch, 0x5ca7c4a1); CSRW(mepc, 0x1234567a); CSRW(mcause, 0x80000033); CSRW(0x7c0, 0x12345678); CSRW(0x7b1, 0x2468ace0); CSRW(0x7b3, 0x13579bdf); CSRW(0x804, 2); }
static void p_regs(int k) {
	csrs_set();
	switch (k) {
	case 0: regs_and((uint32_t)&NVIC->CFGR, 0xbeef0080, 0);
	case 1: regs_and((uint32_t)&NVIC->SCTLR, 0x80000000, 0);
	}
}
static void p_regs_iw(int k) { (void)k; csrs_set(); regs_and((uint32_t)&tab[1], 0, 0); } /* a harmless store, then the IWDG */
/* the lockup with the registers of tab: mtvec at nothing, then an illegal instruction */
__attribute__((noreturn, noinline)) static void regs_lock(void) {
	for (int i = 0; i < 16; i++) tab[i] = tab_[i];
	CSRW(mtvec, 0x00004000);
	asm volatile("mv x5, %0\n lw x1, 4(x5)\n lw x2, 8(x5)\n lw x3, 12(x5)\n lw x4, 16(x5)\n lw x6, 24(x5)\n lw x7, 28(x5)\n lw x8, 32(x5)\n lw x9, 36(x5)\n lw x10, 40(x5)\n lw x11, 44(x5)\n lw x12, 48(x5)\n"
	             " lw x13, 52(x5)\n lw x14, 56(x5)\n lw x15, 60(x5)\n lw x5, 20(x5)\n .word 0\n 1: j 1b" : : "r"(tab) : "memory");
	while (1) {}
}
static void p_regs3(int k) { (void)k; csrs_set(); regs_lock(); }
static void q_regs(int k) {
	nln("d3", k); for (int i = 0; i < 15; i++) put(CAP->x[i] == tab_[i + 1] ? 0x11 : CAP->x[i]);
	nln("d3.csr", k); put(CAP->rst); put(CAP->mstatus); put(CAP->mtvec); put(CAP->mscratch); put(CAP->mepc); put(CAP->mcause); put(CAP->intsyscr); put(CAP->dbgmcu); put(CAP->dcsr); put(CAP->dpc); put(CAP->exten);
	put(CSRR(0x7b3));
}
static void q_regs_iw(int k) { q_regs(k + 2); }
static void q_regs_lock(int k) { q_regs(k + 3); }
/* D4: 0 SYSRESET through CFGR, 1 through SCTLR, 2 with the SWI pending (MIE = 1) */
void SysTick_Handler(void) __attribute__((interrupt));
void SysTick_Handler(void) { K->x[3] = 0x77; SysTick->CTLR = 5; SysTick->SR = 0; }
static void p_after(int k) {
	for (int i = 4; i < 12; i++) K->x[i] = 0;
	if (k == 2) { NVIC->IENR[0] = 1u << 12; SysTick->SR = 0; SysTick->CMP = SysTick->CNT + 30; SysTick->CTLR = 7; MIE1(); }
	regs_and(k == 1 ? (uint32_t)&NVIC->SCTLR : (uint32_t)&NVIC->CFGR, k == 1 ? 0x80000000 : 0xbeef0080, 1);
}
static void q_after(int k) { nln("d4", k); put(CAP->x[12]); for (int i = 4; i < 12; i++) put(K->x[i]); put(K->x[3]); }
/* D5: DMDATA1 through a reset (0: software, 1: IWDG) */
static void p_dm(int k) { (void)k; flush(); Delay_Ms(5); *DMDATA1 = 0x1234abcd; soft_reset(); }
static void p_dm_iw(int k) { (void)k; flush(); Delay_Ms(5); *DMDATA1 = 0x1234abcd; while (1) {} }
static void q_dm(int k) { nln("d5", k); put(CAP->dm0); put(CAP->dm1); *DMDATA1 = 0; }
static void q_dm_iw(int k) { q_dm(k + 1); }

static const phase_t ph[] = {
	{ p_lock, q_lock, 12, 10, LOCK | ANY }, { p_regs, q_regs, 2, 0, SOFT }, { p_regs_iw, q_regs_iw, 1, 2, IW }, { p_regs3, q_regs_lock, 1, 10, LOCK | ANY },
	{ p_after, q_after, 3, 10, SOFT }, { p_dm, q_dm, 1, 0, SOFT }, { p_dm_iw, q_dm_iw, 1, 2, IW },
};
int main(void) { phases(ph, sizeof(ph) / sizeof(ph[0])); }
#endif

#if PART == 2
// ------------------------------------------------------------------------------------------------ D6: the cold start
/* Each start without a programmer writes one record of 48 words into the flash (3 pages from 0x08003800 on, 5 records); a start with the programmer prints them. */
#define REC0 0x08003800u
#define RECW 48
static void prog16(volatile uint16_t *a, uint16_t v) { *a = v; while (FLASH->STATR & FLASH_STATR_BSY) {} }
static int records(void) { int n = 0; while (n < 5 && *(volatile uint32_t *)(REC0 + 4 * RECW * (uint32_t)n) != 0xffffffff) n++; return n; }
/* what the SRAM held before the probe touched it: 0x20000200 to 0x200004ff (the stack and the variables are elsewhere) */
static void ram_look(uint32_t *o) {
	uint32_t h = 0, ones = 0;
	for (volatile uint32_t *p = (volatile uint32_t *)0x20000200; p < (volatile uint32_t *)0x20000500; p++) { uint32_t v = *p; h = ((h << 7) | (h >> 25)) + v; for (; v; v &= v - 1) ones++; }
	o[0] = h; o[1] = ones; o[2] = *(volatile uint32_t *)0x20000200; o[3] = *(volatile uint32_t *)0x20000300; o[4] = *(volatile uint32_t *)0x20000400; o[5] = *(volatile uint32_t *)0x200004fc;
}
static uint32_t eb(uint32_t ins) {
	TR->x[0] = 0; code[0] = ins; code[1] = ECALL; code[2] = ECALL;
	for (int i = 1; i < 16; i++) TR->x[i] = 0x20000100;
	int32_t o; uint32_t c = run((uint32_t)code, 0, &o); return c << 8 | ((uint32_t)o & 0xff);
}
int main(void) {
	uint32_t r[RECW], cold = *DMSTATUS_SENTINEL != 0;
	ram_look(&r[33]);
	for (int i = 0; i < 31; i++) r[i] = ((volatile uint32_t *)CAP)[i]; /* x1 to x15, the CSRs, RSTSCKR, EXTEN_CTR, DMDATA0/1, GISR, SysTick */
	r[31] = *DMSTATUS_SENTINEL; r[32] = CSRR(0x7c0);
	SystemInit();
	r[39] = eb(0x00100073); r[40] = eb(0x9002); /* B3 without the programmer */
	r[41] = RCC->CTLR; r[42] = RCC->CFGR0; r[43] = FLASH->ACTLR; r[44] = SysTick->CMP; r[45] = SysTick->CTLR; r[46] = NVIC->ISR[0]; r[47] = cold;
	if (cold) {
		int n = records();
		if (n < 5) {
			FLASH->KEYR = FLASH_KEY1; FLASH->KEYR = FLASH_KEY2; FLASH->CTLR = CR_PG_Set;
			volatile uint16_t *a = (volatile uint16_t *)(REC0 + 4 * RECW * (uint32_t)n);
			for (int i = 0; i < RECW; i++) { prog16(a + 2 * i, (uint16_t)r[i]); prog16(a + 2 * i + 1, (uint16_t)(r[i] >> 16)); }
			FLASH->CTLR = FLASH_CTLR_LOCK;
		}
		while (1) {}
	}
	for (volatile uint32_t i = 0; i < 300000; i++) {}
	probe_start();
	static const char *const nm_[] = { "x", "csr", "regs", "ram", "more" };
	static const uint8_t from[] = { 0, 15, 24, 33, 39, RECW };
	for (int n = -1; n < records(); n++) {
		const volatile uint32_t *q = n < 0 ? r : (const volatile uint32_t *)(REC0 + 4 * RECW * (uint32_t)n);
		for (int g = 0; g < 5; g++) {
			S(PROBE_NAME " d6."); S(n < 0 ? "attached" : "cold"); if (n >= 0) D(n); C('.'); S(nm_[g]); C(' ');
			for (int i = from[g]; i < from[g + 1]; i++) { H(q[i]); C(' '); }
			E();
		}
	}
	S(PROBE_NAME ".END"); E();
	while (1) {}
}
#endif

#if PART == 3
// ------------------------------------------------------------------------------------------------ E1, E2: the host and the registers of the debug module
int main(void) {
	for (volatile uint32_t i = 0; i < 600000; i++) {}
	probe_start();
	id("start"); H(CAP->dbgmcu); C(' '); H(CAP->dcsr); C(' '); H(CAP->dm0); C(' '); H(CAP->dm1); E();
	/* E1: from the write of DMDATA0 = 0x84 (the status of poll_input) to its acknowledgement, 100 times; the time in µs */
	uint32_t mn = ~0u, mx = 0, sum = 0, b[8] = { 0 };
	for (int i = 0; i < 100; i++) {
		flush(); Delay_Ms(3);
		uint32_t t = now(), d;
		*DMDATA0 = 0x84;
		while ((*DMDATA0 & 0x80) && now() - t < 48u * 200000) {}
		d = (now() - t) / 48;
		if (d < mn) mn = d;
		if (d > mx) mx = d;
		sum += d; b[d < 250 ? 0 : d < 500 ? 1 : d < 1000 ? 2 : d < 2000 ? 3 : d < 4000 ? 4 : d < 8000 ? 5 : d < 16000 ? 6 : 7]++;
	}
	id("val.e1.us"); D((int)mn); C(' '); D((int)(sum / 100)); C(' '); D((int)mx); E();
	id("val.e1.hist"); for (int i = 0; i < 8; i++) { D((int)b[i]); C(' '); } E();
	/* E2: DMDATA1 written by bytes and half words; the other addresses of the module */
	flush(); Delay_Ms(3);
	volatile uint32_t *d1 = DMDATA1;
	uint32_t v[6];
	*d1 = 0; ((volatile uint8_t *)d1)[2] = 0x5a; v[0] = *d1; ((volatile uint16_t *)d1)[0] = 0xbeef; v[1] = *d1; ((volatile uint8_t *)d1)[3] = 0x12; v[2] = *d1;
	v[3] = ((volatile uint8_t *)d1)[1]; v[4] = ((volatile uint16_t *)d1)[1]; *d1 = 0; v[5] = *DMSTATUS_SENTINEL;
	id("e2.dmdata1"); for (int i = 0; i < 6; i++) { H(v[i]); C(' '); } E();
	for (uint32_t a = 0xe0000000; a < 0xe0000100; a += 0x40) { id("e2.scan"); H(a); C(' '); for (uint32_t o = 0; o < 0x40; o += 4) { H(*(volatile uint32_t *)(a + o)); C(' '); } E(); }
	id("e3.dbgmcu"); H(CSRR(0x7c0)); E();
	S(PROBE_NAME ".END"); E();
	while (1) {}
}
#endif
