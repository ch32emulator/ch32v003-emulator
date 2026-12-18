// The core of the chip (M16): docs/PRUZKUM-PERIFERII.md 8, groups A (instructions, -DPART=1), B (exceptions and accesses outside the memory, -DPART=2) and C (PFIC, -DPART=3).
// Output: COREPROBE <case> <values>, hexadecimal. A case runs as code in the SRAM through the harness of core.h: x1 to x15 hold known values, the code ends with an ecall, and the exception that
// ends it (the ecall or another one) gives mcause and mepc. Offsets of mepc are printed relative to the start of the code.
#define CODE_WORDS 32
#include "../probe_common/core.h"
#define MIE1() asm volatile(".option arch, +zicsr\n csrsi mstatus, 8" ::: "memory")
#define MIE0() asm volatile(".option arch, +zicsr\n csrci mstatus, 8" ::: "memory")

/* known registers: addresses in the scratch area, 16 bytes apart, so that a load or a store with any offset of a compressed instruction stays in it */
#if PART == 1
#define SCR_WORDS 128
#else
#define SCR_WORDS 64
#endif
static uint32_t scr[SCR_WORDS] __attribute__((aligned(64)));
__attribute__((unused)) static void scr_init(void) { uint32_t v = 0x5a5a0000u; for (int i = 0; i < SCR_WORDS; i++) scr[i] = (v += 0x9e3779b9u); }
static uint32_t x0_[16]; /* the registers a case starts with */
static void regs_init(void) { for (int i = 1; i < 16; i++) TR->x[i] = x0_[i] = (uint32_t)scr + 0x40 + 16 * (uint32_t)i; }
/* a case with interrupts: gp and the stack as the C code needs them */
__attribute__((unused)) static void abi_regs(void) { uint32_t gp; asm volatile("mv %0, gp" : "=r"(gp)); TR->x[2] = x0_[2] = (uint32_t)&scr[SCR_WORDS]; TR->x[3] = x0_[3] = gp; }
static uint32_t hash_(uint32_t h, uint32_t v) { return ((h << 7) | (h >> 25)) + v; }
/* the registers and the scratch area behind a case */
__attribute__((unused)) static uint32_t effect(void) {
	uint32_t h = 2166136261u;
	for (int i = 1; i < 16; i++) h = hash_(h, TR->x[i]);
	for (int i = 0; i < SCR_WORDS; i++) h = hash_(h, scr[i]);
	return h;
}
/* registers that changed (bit i: x_i) against regs_init */
__attribute__((unused)) static uint32_t changed(void) { uint32_t m = 0; for (int i = 1; i < 16; i++) if (TR->x[i] != x0_[i]) m |= 1u << i; return m; }

/* landing pads: every register holds the address of its own ecall, so mepc tells which register a jump took */
static uint32_t pads[34];
__attribute__((unused)) static void pads_on(void) { for (int i = 0; i < 34; i++) pads[i] = ECALL; for (int i = 1; i < 16; i++) TR->x[i] = x0_[i] = (uint32_t)&pads[i]; }

#if PART == 1
// ------------------------------------------------------------------------------------------------ A1: every 16-bit code
/* jumps and branches are not run in the sweep (they get a selection, a1.jump), nor c.ebreak (B3) and c.jr x0 */
static int skip16(uint32_t c) {
	uint32_t q = c & 3, f3 = c >> 13;
	if (q == 1 && (f3 == 1 || f3 >= 5)) return 1;
	if (q == 2 && f3 == 4 && ((c >> 2) & 31) == 0) return 1; /* c.jr, c.jalr, c.ebreak, c.jr x0 */
	return 0;
}
static uint32_t odd_[48];
static void a1(void) {
	uint32_t n_ill = 0, n_nop = 0, n_ran = 0, n_odd = 0;
	scr_init(); regs_init();
	const uint32_t e0 = effect();
	for (uint32_t b = 0; b < 256; b++) {
		uint32_t ill[8] = { 0 }, nop[8] = { 0 }, h = 2166136261u, all = 0;
		for (uint32_t i = 0; i < 256; i++) {
			uint32_t c = b << 8 | i;
			if ((c & 3) == 3 || skip16(c)) continue;
			all++;
			code16[0] = (uint16_t)c; code16[1] = (uint16_t)ECALL; code16[2] = (uint16_t)(ECALL >> 16);
			scr_init(); regs_init();
			int32_t off;
			uint32_t cause = run((uint32_t)code, 0, &off);
			if (cause == 2 && off == 0) { ill[i >> 5] |= 1u << (i & 31); n_ill++; continue; }
			if (cause != 11 || off != 2) { if (n_odd < sizeof(odd_) / 4) odd_[n_odd] = c << 16 | (cause & 0xff) << 8 | ((uint32_t)off & 0xff); n_odd++; continue; }
			n_ran++;
			if (changed() == 0 && effect() == e0) { nop[i >> 5] |= 1u << (i & 31); n_nop++; continue; }
			h = hash_(h, c); h = hash_(h, effect());
		}
		/* blocks that are all legal and do something print only their hash */
		id("a1"); H(b); C(' ');
		uint32_t ni = 0, nn = 0;
		for (int w = 0; w < 8; w++) { for (uint32_t m = ill[w]; m; m &= m - 1) ni++; for (uint32_t m = nop[w]; m; m &= m - 1) nn++; }
		if (ni == 0) C('-'); else if (ni == all) C('*'); else for (int w = 0; w < 8; w++) { H(ill[w]); if (w < 7) C(','); }
		C(' ');
		if (nn == 0) C('-'); else for (int w = 0; w < 8; w++) { H(nop[w]); if (w < 7) C(','); }
		C(' '); H(h); E();
	}
	/* codes that neither ran nor were illegal: code, cause, offset of mepc */
	id("a1.odd"); for (uint32_t k = 0; k < n_odd && k < sizeof(odd_) / 4; k++) { H(odd_[k]); C(' '); if (len_ > 190) { E(); id("a1.odd"); } } E();
	id("a1.count"); H(n_ill); C(' '); H(n_nop); C(' '); H(n_ran); C(' '); H(n_odd); E();
}
static void jumps(void) {
	for (uint32_t k = 0; k < 64; k++) { /* c.jr / c.jalr rs1 = 0 … 31 (bit 5 of k: c.jalr), 8 to a line */
		uint32_t rs = k & 31;
		if ((rs & 7) == 0) { S(PROBE_NAME); S(k & 32 ? " a1.jalr" : " a1.jr"); C((char)('0' + (rs >> 3))); C(' '); }
		if (rs == 0) { C('-'); C(' '); continue; } /* c.jr x0: a1.j, c.ebreak: B3 */
		pads_on(); code16[0] = (uint16_t)(0x8002 | (k & 32) << 7 | rs << 7); code16[1] = (uint16_t)ECALL; code16[2] = 0;
		uint32_t s0 = CAP->starts; HOOK = HOOK_ZERO; TR->cause = 0xffff; int32_t off; uint32_t cause = run((uint32_t)code, 0, &off); HOOK = 0;
		if (CAP->starts != s0) C('z'); /* jumped to 0 */
		else {
			int32_t pad = (int32_t)(TR->epc - (uint32_t)pads);
			H(cause); C(':'); if (cause == 11 && pad >= 0 && pad < 136) { C('p'); D(pad / 4); } else D(off);
			if (k & 32) { C(':'); uint32_t l = TR->x[1]; if (l == (uint32_t)code + 2) C('l'); else if (l == x0_[1]) C('-'); else H(l); }
		}
		C(' ');
		if ((rs & 7) == 7) E();
	}
	/* c.j, c.jal +6 (behind two illegal parcels), c.beqz and c.bnez with x8 = 0 and x8 ≠ 0; c.jr x0 */
	static const uint16_t js[] = { 0xa019, 0x2019, 0xc019, 0xe019, 0xc019, 0xe019, 0x8002 };
	id("a1.j");
	for (unsigned k = 0; k < sizeof(js) / 2; k++) {
		pads_on(); if (k == 4 || k == 5) TR->x[8] = 0;
		code16[0] = js[k]; code16[1] = 0; code16[2] = 0; code16[3] = (uint16_t)ECALL; code16[4] = 0; code16[5] = (uint16_t)ECALL; code16[6] = 0;
		uint32_t s0 = CAP->starts; HOOK = HOOK_ZERO; TR->cause = 0xffff; int32_t off; uint32_t cause = run((uint32_t)code, 0, &off); HOOK = 0;
		if (CAP->starts != s0) { S("z "); continue; }
		H(cause); C(':'); D(off); if (k == 1) { C(':'); uint32_t l = TR->x[1]; if (l == (uint32_t)code + 2) C('l'); else H(l); }
		C(' ');
	}
	E();
}

// ------------------------------------------------------------------------------------------------ A2: 32-bit codes, one of each opcode, funct3 and funct7
static const uint8_t f7s[] = { 0x00, 0x01, 0x20, 0x7f };
static void a2(void) {
	for (uint32_t op = 3; op < 128; op += 4) {
		uint32_t h = 2166136261u;
		id("a2"); H(op); C(' ');
		if (op == 0x63 || op == 0x67 || op == 0x6f || op == 0x73) { C('-'); E(); continue; } /* branches, jumps, SYSTEM: a3 */
		int mem = op == 0x03 || op == 0x07 || op == 0x23 || op == 0x27; /* the offset of a load or a store has funct7 in it: only 0 and -1 stay in the scratch area */
		static char odd[120]; int no = 0;
		for (uint32_t f3 = 0; f3 < 8; f3++) {
			for (unsigned k = 0; k < sizeof(f7s); k++) {
				if (mem && (k == 1 || k == 2)) { C('-'); continue; }
				uint32_t ins = (uint32_t)f7s[k] << 25 | 12u << 20 | 11u << 15 | f3 << 12 | 10u << 7 | op;
				code[0] = ins; code[1] = ECALL; code[2] = ECALL;
				scr_init(); regs_init();
				int32_t off; uint32_t cause = run((uint32_t)code, 0, &off);
				if (cause == 2 && off == 0) C('x');
				else if (cause == 11 && off == 4) { C('.'); h = hash_(h, ins); h = hash_(h, effect()); }
				else { C('?'); if (no < 100) { odd[no++] = (char)('0' + f3); odd[no++] = (char)('0' + k); odd[no++] = ':'; odd[no++] = (char)(cause < 10 ? '0' + cause : 'a' + cause - 10); odd[no++] = ':'; odd[no++] = (char)('0' + (off & 15)); odd[no++] = ' '; } }
			}
			if (f3 < 7) C('/');
		}
		C(' '); H(h);
		if (no) { C(' '); for (int i = 0; i < no; i++) C(odd[i]); }
		E();
	}
}

// ------------------------------------------------------------------------------------------------ A3: SYSTEM
/* mepc and dpc point at landing pads before the instruction, so that a return through either shows */
static volatile uint32_t ticks_;
void SysTick_Handler(void) __attribute__((interrupt));
void SysTick_Handler(void) { SysTick->CTLR = 5; SysTick->SR = 0; ticks_++; }
static void a3(void) {
	static const uint32_t ins[] = { 0x7b200073, 0x10200073, 0x00200073, 0x12000073, 0x12b00073, 0x10500073, 0x105002f3, 0x10530073, 0x10560073, 0x302002f3, 0x30230073, 0x000002f3, 0x00030073, 0x10000073, 0x30500073, 0x20200073 };
	for (unsigned k = 0; k < sizeof(ins) / 4; k++) {
		id("a3"); H(ins[k]); C(' ');
		pads_on(); abi_regs(); /* the SysTick handler stacks in the scratch area */
		/* csrw mepc, x9; csrw dpc, x10; the instruction; ecall */
		code[0] = 0x34149073; code[1] = 0x7b151073; code[2] = ins[k]; code[3] = ECALL;
		/* a wfi sleeps until the SysTick 4000 cycles later: MIE = 1 inside the code */
		SysTick->SR = 0; NVIC->IPRR[0] = 1u << 12; NVIC->IENR[0] = 1u << 12; SysTick->CMP = SysTick->CNT + 4000; SysTick->CTLR = 7; ticks_ = 0;
		uint32_t t = now(); int32_t off; uint32_t cause = run((uint32_t)code, 1, &off); t = now() - t; SysTick->CTLR = 5;
		int32_t pad = (int32_t)(TR->epc - (uint32_t)pads);
		H(cause); C(':'); if (pad >= 0 && pad < 136) { C('p'); D(pad / 4); } else D(off); C(':'); D((int)ticks_); C(':'); C(t > 3500 ? 's' : '-'); C(':'); H(changed()); E();
	}
	SysTick->CTLR = 5; NVIC->IRER[0] = 1u << 12;
}

// ------------------------------------------------------------------------------------------------ A5: CSRs
static const uint32_t pat[] = { ~0u, 0, 0x55555555, 0xaaaaaaaa };
#define HOLD(n, name) do { uint32_t o_ = CSRR(n); id(name); for (int i = 0; i < 4; i++) { CSRW(n, pat[i]); H(CSRR(n)); C(' '); } CSRW(n, o_); E(); } while (0)
static void a5(void) {
	HOLD(0x341, "a5.mepc"); HOLD(0x342, "a5.mcause"); HOLD(0x340, "a5.mscratch"); HOLD(0x343, "a5.mtval"); HOLD(0x7c0, "a5.dbgmcu");
	HOLD(0x7b1, "a5.dpc"); HOLD(0x7b2, "a5.dscratch0"); HOLD(0x7b3, "a5.dscratch1");
	/* dcsr: only its own value is written back */
	{ uint32_t o = CSRR(0x7b0); id("a5.dcsr"); H(o); CSRW(0x7b0, o); C(' '); H(CSRR(0x7b0)); E(); }
	/* read-only CSRs written with their own value: csrr x10, csr; csrw csr, x10; ecall */
	static const uint16_t ro[] = { 0xf11, 0xf12, 0xf13, 0xf14, 0x301, 0xc00, 0xc01, 0xc02, 0xb00, 0x7a0, 0x3a0, 0x3b0, 0x304, 0x344, 0xfff, 0x800 };
	id("a5.ro");
	for (unsigned k = 0; k < sizeof(ro) / 2; k++) {
		regs_init(); code[0] = (uint32_t)ro[k] << 20 | 2u << 12 | 10u << 7 | 0x73; code[1] = (uint32_t)ro[k] << 20 | 10u << 15 | 1u << 12 | 0x73; code[2] = ECALL;
		int32_t off; uint32_t cause = run((uint32_t)code, 0, &off);
		H(ro[k]); C(':'); H(cause); C(':'); D(off); C(':'); H(TR->x[10]); C(' ');
		if (len_ > 180) { E(); id("a5.ro"); }
	}
	E();
}

int main(void) {
	for (volatile uint32_t i = 0; i < 600000; i++) {} /* about 3 s at 8 MHz: the programmer gets hold of the chip */
	probe_start();
	id("start"); H(CAP->mtvec); C(' '); H(CAP->mstatus); C(' '); H(CAP->intsyscr); C(' '); H(CAP->dbgmcu); C(' '); H(CAP->dcsr); C(' '); H(CAP->exten); E();
	a5();
	a3();
	jumps();
	a2();
	uint32_t t = now(); a1(); t = now() - t;
	id("val.a1.ms"); D((int)(t / 48000)); E();
	S(PROBE_NAME ".END"); E();
	while (1) {}
}
#endif

#if PART == 2
// ------------------------------------------------------------------------------------------------ A4: a store into the code right ahead
/* six nops, the store (sw, sh or sb into the target), an extra instruction (variants 3 to 5), k fillers, the target, ecall. old: addi x14, x14, 1, new: addi x15, x15, 1 (or c.addi). The
 * result: o the old one ran, n the new one */
static char a4_one(int var, int k) {
	int n = 0; /* half words */
	for (int i = 0; i < 6; i++) { code16[n++] = 0x13; code16[n++] = 0; }
	int st = n; n += 2;
	if (var == 3) { code16[n++] = 0x000f; code16[n++] = 0x0ff0; } /* fence */
	if (var == 4) { code16[n++] = 0x100f; code16[n++] = 0x0000; } /* fence.i */
	if (var == 5) { code16[n++] = 0x006f; code16[n++] = 0x0040; } /* j .+4 */
	int c16 = var == 1 || var == 2;
	for (int i = 0; i < k; i++) { if (c16) code16[n++] = 0x0685; else { code16[n++] = 0x8693; code16[n++] = 0x0016; } } /* c.addi x13, 1 / addi x13, x13, 1 */
	int t = n;
	uint32_t nw;
	if (var == 1) { code16[n++] = 0x0705; nw = 0x0785; } /* c.addi x14, 1 → c.addi x15, 1 */
	else { code16[n++] = 0x0713; code16[n++] = 0x0017; nw = var == 6 ? 0x93 : 0x8793; } /* addi x14, x14, 1 → addi x15, x15, 1 (low half); sb: addi x15, x14, 1 */
	code16[n++] = (uint16_t)ECALL; code16[n++] = 0;
	uint32_t off = 2u * (uint32_t)t, f3 = var == 0 || var >= 3 ? (var == 6 ? 0 : 2) : 1; /* sw, sh, sb */
	if (var == 0 || var == 3 || var == 4 || var == 5) nw = 0x00178793;
	/* sw/sh/sb x12, off(x11) */
	uint32_t ins = (off >> 5) << 25 | 12u << 20 | 11u << 15 | f3 << 12 | (off & 31) << 7 | 0x23;
	code16[st] = (uint16_t)ins; code16[st + 1] = (uint16_t)(ins >> 16);
	regs_init(); TR->x[11] = x0_[11] = (uint32_t)code; TR->x[12] = x0_[12] = nw;
	int32_t o; uint32_t cause = run((uint32_t)code, 0, &o);
	if (cause != 11) return '?';
	uint32_t m = changed() & (3u << 14);
	return m == 1u << 14 ? 'o' : m == 1u << 15 ? 'n' : '?';
}
static void p_a4(int k) {
	(void)k;
	/* k = 0 … 7 fillers, one hex digit each: 0 old, 1 new, f neither; the first digit is k = 0 */
	for (int v = 0; v < 7; v++) { nln("a4", v); uint32_t w = 0; for (int i = 0; i < 8; i++) { char r_ = a4_one(v, i); w = w << 4 | (r_ == 'o' ? 0xa : r_ == 'n' ? 1 : 15); } put(w); }
}

// ------------------------------------------------------------------------------------------------ B1, B2: code where none is
/* jalr x1, 0(x10); ecall: what mcause, mepc and the link say behind a jump to `to` */
static void jump_to(uint32_t to) {
	pads_on(); TR->x[2] = x0_[2] = (uint32_t)&scr[SCR_WORDS - 4]; TR->x[10] = x0_[10] = to;
	code[0] = 0x000500e7; code[1] = ECALL;
	uint32_t s0 = CAP->starts; HOOK = HOOK_ZERO; TR->cause = 0xffff; int32_t o; uint32_t cause = run((uint32_t)code, 0, &o); HOOK = 0;
	if (CAP->starts != s0) { put(0xa0a0a0a0); return; } /* came to 0 */
	put(cause); put(TR->epc); put(TR->x[1] == (uint32_t)code + 4 ? 0x11 : TR->x[1]); put(changed() & ~2u);
}
static void p_b1(int k) {
	(void)k;
	nl("b1.ram0"); uint32_t keep0 = *(volatile uint32_t *)0x20000000; *(volatile uint32_t *)0x20000000 = ECALL; jump_to(0x20000800); *(volatile uint32_t *)0x20000000 = keep0;
	nl("b1.flash"); jump_to(0x00004000); nl("b1.flash8"); jump_to(0x08004000);
	nl("b1.void"); jump_to(0x50000000);
	nl("b1.tim2"); TIM2->CH1CVR = 0x0073; TIM2->CH2CVR = 0; jump_to((uint32_t)&TIM2->CH1CVR);
	nl("b1.systick"); jump_to(0xe000f000);
	/* the system flash: the first c.jr ra (ret) */
	nl("b1.sys"); uint32_t a = 0x1ffff000; while (a < 0x1ffff780 && *(volatile uint16_t *)a != 0x8082) a += 2;
	put(a); if (a < 0x1ffff780) jump_to(a);
	nl("b1.ob"); jump_to(0x1ffff800);
}
static void p_b2(int k) {
	(void)k;
	/* the last half word of the flash: addi x15, x?, imm from the half word behind it */
	FLASH->KEYR = FLASH_KEY1; FLASH->KEYR = FLASH_KEY2; FLASH->CTLR = CR_PG_Set; *(volatile uint16_t *)0x08003ffe = 0x0793; while (FLASH->STATR & FLASH_STATR_BSY) {} FLASH->CTLR = FLASH_CTLR_LOCK;
	nl("b2.flash"); put(*(volatile uint16_t *)0x08003ffe); jump_to(0x00003ffe); put(TR->x[15]);
	nl("b2.flash8"); jump_to(0x08003ffe); put(TR->x[15]);
	/* the last half word of the SRAM, 0x50 at the start of the SRAM: x15 = 5 when the fetch wraps */
	nl("b2.ram"); volatile uint32_t *z = (volatile uint32_t *)0x20000000; volatile uint16_t *e = (volatile uint16_t *)0x200007fe; uint32_t keep0 = *z; uint16_t keepe = *e;
	*z = 0x00000050; *e = 0x0793; jump_to(0x200007fe); *z = keep0; *e = keepe; put(TR->x[15]);
}

// ------------------------------------------------------------------------------------------------ B3: ebreak
static void p_b3(int k) {
	(void)k;
	CSRW(0x7c0, 0); /* a halt in the debug mode would not stop the guard */
	static const uint32_t eb[] = { 0x00100073, 0x9002, 0x001002f3, 0x00130073 };
	nl("b3"); for (int i = 0; i < 4; i++) { regs_init(); code[0] = eb[i]; code[1] = ECALL; code[2] = ECALL; int32_t o; put(run((uint32_t)code, 0, &o)); put((uint32_t)o); }
}

// ------------------------------------------------------------------------------------------------ B4: data outside the memory
static const uint32_t far_[] = { 0x00004000, 0x00004004, 0x0000fffc, 0x08004000, 0x0800fffc, 0x0fffffff & ~3u, 0x1fffe000, 0x1ffff780, 0x1ffff7c0, 0x1ffff840, 0x1ffffffc,
	0x20000800, 0x20000804, 0x20001000, 0x2000fffc, 0x30000000, 0x40000400, 0x40004400, 0x40010c00, 0x40012000, 0x40015000, 0x40020400, 0x40021400, 0x40022400, 0x40023400, 0x40023c00,
	0x40030000, 0x5ffffffc, 0x60000000, 0xa0000000, 0xe0000000, 0xe0001000, 0xe000d000, 0xe000e800, 0xe000f100, 0xe0010000, 0xe00ffffc, 0xf0000000, 0xfffffffc,
	/* where the faults end */
	0x00010000, 0x00100000, 0x07fffffc, 0x10000000, 0x1fff0000, 0x1ffff000, 0x1ffff7e0, 0x1ffff800, 0x20010000, 0x20100000, 0x2ffffffc, 0x30000004, 0x3ffffffc, 0x4ffffffc, 0x7ffffffc,
	0x80000000, 0xbffffffc, 0xc0000000, 0xdffffffc, 0xe00000fc, 0xe0000100, 0xe0000ffc, 0xe000e000, 0xe000effc, 0xe000f000, 0xe000fffc, 0xe0100000, 0xeffffffc };
/* lw x10, 0(x11) (or lh, lbu); ecall */
static void ld_(uint32_t a, uint32_t f3) {
	regs_init(); TR->x[11] = x0_[11] = a; code[0] = 11u << 15 | f3 << 12 | 10u << 7 | 0x03; code[1] = ECALL;
	int32_t o; uint32_t cause = run((uint32_t)code, 0, &o); put(cause == 11 ? TR->x[10] : TAGE | cause << 8 | (uint32_t)(o & 0xff));
}
static void store(uint32_t a, uint32_t v) {
	regs_init(); TR->x[11] = x0_[11] = a; TR->x[12] = x0_[12] = v; code[0] = 12u << 20 | 11u << 15 | 2u << 12 | 0x23; code[1] = 11u << 15 | 2u << 12 | 10u << 7 | 0x03; code[2] = ECALL;
	int32_t o; uint32_t cause = run((uint32_t)code, 0, &o); put(cause == 11 ? TR->x[10] : TAGE | cause << 8 | (uint32_t)(o & 0xff));
}
static void p_b4(int k) {
	if (k < 4) for (unsigned i = 17 * (unsigned)k; i < sizeof(far_) / 4 && i < 17 * (unsigned)k + 17; i++) { nln("b4", (int)i); put(far_[i]); ld_(far_[i], 2); }
	if (k == 4) { nl("b4.sysend"); for (uint32_t a = 0x1ffff780; a < 0x1ffff800; a += 4) ld_(a, 2); } /* behind the system flash, up to the option bytes */
	if (k == 5) {
		nl("b4.narrow"); ld_(0x50000000, 1); ld_(0x50000002, 5); ld_(0x20000802, 5); ld_(0x20000801, 4); ld_(0x00004001, 4);
		nl("b4.mirror"); ld_(0x20000000, 2); ld_(0x00000000, 2); ld_(0x08000000, 2);
		nl("b4.store"); store(0x50000000, 0x12345678); store(0x60000000, 0x12345678); store(0x30000000, 0x12345678); store(0xa0000000, 0x12345678); put(FLASH->STATR);
		store(0x08004000, 0x12345678); put(FLASH->STATR);
		store(0x20000800, 0x12345678); store(0x00004000, 0x12345678); store(0xe0001000, 0x12345678);
	}
}

// ------------------------------------------------------------------------------------------------ B5: an exception before mtvec is set
static void p_b5(int k) {
	K->x[4] = CAP->starts; HOOK = HOOK_ILLEGAL; TR->cause = 0xffff; TR->epc = 0;
	if (k == 1) { CSRW(mtvec, 0x3); } /* mtvec as the reset leaves it? */
	soft_reset();
}
static void p_b5w(int k) { (void)k; K->x[4] = CAP->starts; HOOK = HOOK_ILLEGAL; TR->cause = 0xffff; TR->epc = 0; while (1) {} } /* the IWDG resets */

static void q_b5(int k) { nln("b5", k); put(CAP->mcause); put(CAP->mepc - (uint32_t)&handle_reset); put(CAP->mtvec); put(CAP->starts - K->x[4]); put(TR->cause); put(TR->epc - (uint32_t)&handle_reset); }

// ------------------------------------------------------------------------------------------------ B6: an exception in an interrupt handler and the other way round
static volatile uint8_t marks[24];
static volatile int nm_, exc_act;
static void mark(uint32_t c) { if (nm_ < 24) marks[nm_++] = (uint8_t)c; }
#define SWI (1u << 14)
static void swi(void) { NVIC->IPSR[0] = SWI; }
void SW_Handler(void) __attribute__((interrupt));
void SW_Handler(void) {
	mark('I'); mark('0' + (NVIC->GISR & 0xff));
	if (exc_act == 1) asm volatile("ecall");
	mark('i');
}
void Exc_Handler(void) __attribute__((interrupt));
void Exc_Handler(void) {
	uint32_t c = CSRR(mcause), e = CSRR(mepc);
	mark('E'); mark('0' + (NVIC->GISR & 0xff)); mark(c < 10 ? '0' + c : 'a' + c - 10);
	if (exc_act == 2) { swi(); for (volatile int i = 0; i < 10; i++) {} }
	mark('e');
	CSRW(mepc, e + ((*(volatile uint16_t *)e & 3) == 3 ? 4 : 2));
}
static void show_marks(void) { uint32_t w = 0; int j = 0; for (int i = 0; i < nm_; i++) { w = w << 8 | marks[i]; if (++j == 4) { put(w); w = 0; j = 0; } } if (j) put(w); }
static void p_b6(int k) {
	nln("b6", k);
	TR->x[0] = 1; NVIC->IENR[0] = SWI; NVIC->IPRIOR[14] = 0x80;
	CSRW(0x804, k & 1 ? 2 : 0); /* INESTEN */
	nm_ = 0; exc_act = k < 2 ? 1 : 2;
	if (k < 4) {
		asm volatile("csrsi mstatus, 8");
		if (k < 2) { swi(); for (volatile int i = 0; i < 10; i++) {} }
		else asm volatile("ecall");
		mark('m');
	} else { /* both at once: the request d instructions before the ecall */
		exc_act = 0;
		for (int d = 0; d < 6; d++) {
			asm volatile("csrsi mstatus, 8");
			volatile uint32_t *ip = &NVIC->IPSR[0];
			mark('0' + d);
			switch (d) {
			case 0: asm volatile("sw %1, 0(%0)\n ecall" : : "r"(ip), "r"(SWI) : "memory"); break;
			case 1: asm volatile("sw %1, 0(%0)\n nop\n ecall" : : "r"(ip), "r"(SWI) : "memory"); break;
			case 2: asm volatile("sw %1, 0(%0)\n nop\n nop\n ecall" : : "r"(ip), "r"(SWI) : "memory"); break;
			case 3: asm volatile("sw %1, 0(%0)\n nop\n nop\n nop\n ecall" : : "r"(ip), "r"(SWI) : "memory"); break;
			case 4: asm volatile("sw %1, 0(%0)\n nop\n nop\n nop\n nop\n ecall" : : "r"(ip), "r"(SWI) : "memory"); break;
			case 5: asm volatile("sw %1, 0(%0)\n nop\n nop\n nop\n nop\n nop\n nop\n nop\n nop\n ecall" : : "r"(ip), "r"(SWI) : "memory"); break;
			}
			for (volatile int i = 0; i < 10; i++) {}
			asm volatile("csrci mstatus, 8");
		}
	}
	asm volatile("csrci mstatus, 8");
	show_marks(); TR->x[0] = 0;
}

// ------------------------------------------------------------------------------------------------ B7: HPE with a bad stack pointer
/* the handler of the SWI through VTF 0: it counts and returns; HPE saved x1, x5 to x7, x10 to x15 */
void hpe_isr(void) __attribute__((naked));
static volatile uint32_t hsp;
void hpe_isr(void) { asm volatile(".option push\n .option norelax\n lui t0, %%hi(%0)\n lw t1, %%lo(%0)(t0)\n addi t1, t1, 1\n sw t1, %%lo(%0)(t0)\n lui t0, %%hi(%1)\n sw sp, %%lo(%1)(t0)\n li a0, 0x5a\n li x1, 0x5b\n mret\n .option pop" : : "i"(&nm_), "i"(&hsp)); }
static void p_b7(int k) {
	static const uint32_t sps[] = { 0, 2, 0x20000810, 0x30000000, 0x20000004, 0 };
	nln("b7", k); hsp = 0;
	uint32_t base = (uint32_t)&scr[SCR_WORDS - 8], sp = k == 0 || k == 5 ? base : k == 1 ? base + 2 : sps[k];
	for (int i = 0; i < SCR_WORDS; i++) scr[i] = 0xdead0000u | (uint32_t)i;
	NVIC->VTFIDR[0] = 14; NVIC->VTFADDR[0] = (uint32_t)hpe_isr | 1; NVIC->IENR[0] = SWI; nm_ = 0;
	regs_init(); abi_regs(); TR->x[2] = x0_[2] = sp; TR->x[11] = x0_[11] = (uint32_t)&NVIC->IPSR[0]; TR->x[12] = x0_[12] = SWI; TR->x[13] = x0_[13] = (uint32_t)&scr[16];
	for (int i = 0; i < 8; i++) code[1 + i] = 0x13;
	code[0] = 12u << 20 | 11u << 15 | 2u << 12 | 0x23; code[9] = 0x00068113; code[10] = ECALL; /* sw x12, 0(x11); 8 nops; mv sp, x13; ecall */
	CSRW(0x804, k == 5 ? 5 : 1);
	int32_t o; uint32_t cause = run((uint32_t)code, 1, &o);
	CSRW(0x804, 0); NVIC->VTFADDR[0] = 0;
	put(cause); put((uint32_t)o); put((uint32_t)nm_); put(changed() & ~(1u << 2)); put(sp - hsp);
	static const uint8_t hr[] = { 1, 5, 6, 7, 10, 11, 12, 13, 14, 15 };
	nln("b7.regs", k); for (int i = 0; i < 10; i++) put(TR->x[hr[i]] == x0_[hr[i]] ? 0x11 : TR->x[hr[i]]);
	if (k == 0 || k == 1 || k == 5) { nln("b7.frame", k); for (int i = 1; i <= 12; i++) put(*(volatile uint32_t *)((sp & ~3u) - 4 * (uint32_t)i)); }
}

static const phase_t ph[] = {
	{ p_a4, 0, 1, 20, ANY }, { p_b1, 0, 1, 20, ANY }, { p_b2, 0, 1, 20, ANY }, { p_b3, 0, 1, 20, ANY }, { p_b4, 0, 6, 20, ANY },
	{ p_b5, q_b5, 2, 0, SOFT }, { p_b5w, q_b5, 1, 5, IW }, { p_b6, 0, 6, 20, ANY }, { p_b7, 0, 6, 20, ANY },
};
#ifdef ONLY
int main(void) { phases(ph + ONLY, 1); }
#else
int main(void) { phases(ph, sizeof(ph) / sizeof(ph[0])); }
#endif
#endif

#if PART == 3
// ------------------------------------------------------------------------------------------------ the handlers of group C
#define SWI (1u << 14)
#define STK (1u << 12)
static volatile uint8_t marks[32];
static volatile int nm_;
static volatile uint32_t act_sw, act_st, act_nmi, act_exc, epc_st, epc_sw, gis[4];
static void mark(uint32_t c) { if (nm_ < 32) marks[nm_++] = (uint8_t)c; }
static void mark_gisr(void) { mark('0' + (NVIC->GISR & 0xf)); }
static void show_marks(void) { uint32_t w = 0; int j = 0; for (int i = 0; i < nm_; i++) { w = w << 8 | marks[i]; if (++j == 4) { put(w); w = 0; j = 0; } } if (j) put(w); nm_ = 0; }
static void act(uint32_t a) {
	switch (a) {
	case 1: NVIC->IPSR[0] = 1u << 2; break; /* NMI */
	case 2: NVIC->IPSR[0] = 1u << 3; break; /* EXC */
	case 3: asm volatile("ecall"); break;
	case 4: NVIC->IPSR[0] = STK; break;
	case 5: NVIC->IPSR[0] = SWI; break;
	case 6: gis[0] = NVIC->GISR; gis[1] = NVIC->IACTR[0]; gis[2] = NVIC->IACTR[1]; break;
	case 7: NVIC->IPRIOR[14] = 0x00; NVIC->IPSR[0] = STK; break; /* C7: its own priority up, then the SysTick (0x40) */
	case 8: asm volatile("wfi"); break;
	}
	for (volatile int i = 0; i < 6; i++) {}
}
void SW_Handler(void) __attribute__((interrupt));
/* each action runs once */
void SW_Handler(void) { uint32_t a = act_sw; act_sw = 0; epc_sw = CSRR(mepc); mark('I'); mark_gisr(); act(a); mark('i'); }
void SysTick_Handler(void) __attribute__((interrupt));
void SysTick_Handler(void) { uint32_t a = act_st; act_st = 0; epc_st = CSRR(mepc); SysTick->CTLR &= ~2u; SysTick->SR = 0; mark('S'); mark_gisr(); act(a); mark('s'); }
void NMI_Handler(void) __attribute__((interrupt));
void NMI_Handler(void) { uint32_t a = act_nmi, c = CSRR(mcause); act_nmi = 0; mark('N'); mark_gisr(); mark(c >> 31 ? 'i' : 'x'); mark('0' + (c & 0xf)); act(a); mark('n'); }
void Exc_Handler(void) __attribute__((interrupt));
void Exc_Handler(void) {
	uint32_t a = act_exc, c = CSRR(mcause), e = CSRR(mepc);
	act_exc = 0;
	mark('E'); mark_gisr(); mark(c >> 31 ? 'i' : 'x'); mark(c & 0xf ? 'a' + (c & 0xf) : '0');
	act(a);
	mark('e');
	if (!(c >> 31)) CSRW(mepc, e + ((*(volatile uint16_t *)e & 3) == 3 ? 4 : 2));
}
/* a clean PFIC for a case: nothing enabled but the two of the probe, no priorities, no threshold, no nesting */
static void pfic_clean(void) {
	MIE0();
	for (int i = 0; i < 8; i++) { NVIC->IRER[i] = ~0u; NVIC->IPRR[i] = ~0u; }
	for (int i = 0; i < 64; i++) ((volatile uint32_t *)NVIC->IPRIOR)[i] = 0;
	NVIC->ITHRESDR = 0; NVIC->VTFADDR[0] = NVIC->VTFADDR[1] = 0; NVIC->SCTLR = 0; CSRW(0x804, 0);
	SysTick->CTLR = 5; SysTick->SR = 0; nm_ = 0; act_sw = act_st = act_nmi = act_exc = 0; TR->x[0] = 1;
}
static void on(uint32_t m) { NVIC->IENR[0] = m; }
static void wait_(void) { for (volatile int i = 0; i < 20; i++) {} }

// ------------------------------------------------------------------------------------------------ C1, C2: registers
static void p_c1(int k) {
	(void)k; pfic_clean();
	nl("c1.isr");
	for (int i = 0; i < 8; i++) NVIC->IENR[i] = ~0u;
	for (int i = 0; i < 8; i++) put(NVIC->ISR[i]);
	for (int i = 0; i < 8; i++) NVIC->IRER[i] = ~0u;
	for (int i = 0; i < 2; i++) put(NVIC->ISR[i]);
	nl("c1.ipr"); NVIC->IPSR[0] = ~0xcu;
	for (int i = 1; i < 8; i++) NVIC->IPSR[i] = ~0u;
	for (int i = 0; i < 8; i++) put(NVIC->IPR[i]);
	put(NVIC->GISR);
	for (int i = 0; i < 8; i++) NVIC->IPRR[i] = ~0u;
	for (int i = 0; i < 2; i++) put(NVIC->IPR[i]);
	put(NVIC->GISR);
	nl("c1.iprior");
	for (int i = 0; i < 64; i++) ((volatile uint32_t *)NVIC->IPRIOR)[i] = ~0u;
	for (int i = 0; i < 12; i++) put(((volatile uint32_t *)NVIC->IPRIOR)[i]);
	put(((volatile uint32_t *)NVIC->IPRIOR)[63]);
	for (int i = 0; i < 64; i++) ((volatile uint32_t *)NVIC->IPRIOR)[i] = 0;
	nl("c1.ithresdr"); NVIC->ITHRESDR = ~0u; put(NVIC->ITHRESDR); NVIC->ITHRESDR = 0x55; put(NVIC->ITHRESDR); NVIC->ITHRESDR = 0;
	nl("c1.vtf"); *(volatile uint32_t *)NVIC->VTFIDR = ~0u; put(*(volatile uint32_t *)NVIC->VTFIDR);
	for (int i = 0; i < 4; i++) { NVIC->VTFADDR[i] = 0xfffffffe; put(NVIC->VTFADDR[i]); NVIC->VTFADDR[i] = 0; }
	*(volatile uint32_t *)NVIC->VTFIDR = 0;
	nl("c1.sctlr"); NVIC->SCTLR = 0x1e; put(NVIC->SCTLR); NVIC->SCTLR = 0; put(NVIC->SCTLR);
	nl("c1.cfgr"); put(NVIC->CFGR); put(*(volatile uint32_t *)0xe000e044); put(*(volatile uint32_t *)0xe000e054); put(*(volatile uint32_t *)0xe000e058); put(*(volatile uint32_t *)0xe000ed14);
	/* C2: what the write-only registers read, writes of a byte and a half word */
	nl("c2.read"); on(STK | SWI); NVIC->IPSR[0] = 1u << 22; put(NVIC->IENR[0]); put(NVIC->IRER[0]); put(NVIC->IPSR[0]); put(NVIC->IPRR[0]); put(NVIC->ISR[0]); put(NVIC->IPR[0]);
	pfic_clean();
	nl("c2.byte"); ((volatile uint8_t *)NVIC->IENR)[1] = 0x50; put(NVIC->ISR[0]); ((volatile uint8_t *)NVIC->IRER)[1] = 0x10; put(NVIC->ISR[0]);
	((volatile uint16_t *)NVIC->IPSR)[1] = 0x40; put(NVIC->IPR[0]); ((volatile uint16_t *)NVIC->IPRR)[1] = 0x40; put(NVIC->IPR[0]);
	((volatile uint8_t *)&NVIC->ITHRESDR)[0] = 0x80; put(NVIC->ITHRESDR); ((volatile uint8_t *)&NVIC->ITHRESDR)[1] = 0x40; put(NVIC->ITHRESDR); NVIC->ITHRESDR = 0;
	((volatile uint16_t *)NVIC->IPRIOR)[7] = 0xc040; put(((volatile uint32_t *)NVIC->IPRIOR)[3]); ((volatile uint32_t *)NVIC->IPRIOR)[3] = 0;
	((volatile uint8_t *)&NVIC->SCTLR)[0] = 0x10; put(NVIC->SCTLR); NVIC->SCTLR = 0;
	pfic_clean(); TR->x[0] = 0;
}

// ------------------------------------------------------------------------------------------------ C3, C4: where the PFIC counts, NMI and EXC
static void p_c3(int k) {
	pfic_clean(); nln("c3", k);
	on(STK | SWI); NVIC->IPRIOR[12] = 0x80; NVIC->IPRIOR[14] = 0x00;
	switch (k) {
	case 0: act_sw = 6; MIE1(); act(5); break;                                   /* in an interrupt handler */
	case 1: act_exc = 6; MIE1(); act(3); break;                                  /* in an exception handler */
	case 2: CSRW(0x804, 2); act_st = 5; act_sw = 6; MIE1(); act(4); break;       /* at level 2 */
	case 3: NVIC->IRER[0] = SWI; act(5); gis[0] = NVIC->GISR; gis[1] = NVIC->IPR[0]; NVIC->IPRR[0] = SWI; break; /* pending, not enabled */
	}
	MIE0(); show_marks(); put(gis[0]); put(gis[1]); put(gis[2]);
	pfic_clean(); TR->x[0] = 0;
}
static void p_c4(int k) {
	pfic_clean(); nln("c4", k);
	on(STK | SWI); NVIC->IPRIOR[12] = 0x80; NVIC->IPRIOR[14] = 0x00;
	uint32_t w = (uint32_t)(k & 1) + 1; /* 1 NMI, 2 EXC */
	switch (k >> 1) {
	case 0: act(w); mark('m'); MIE1(); wait_(); mark('M'); break;                /* MIE = 0, then 1 */
	case 1: act_sw = w; MIE1(); act(5); break;                                   /* in an interrupt handler */
	case 2: act_exc = w; MIE1(); act(3); break;                                  /* in an exception handler */
	case 3: CSRW(0x804, 2); act_st = 5; act_sw = w; MIE1(); act(4); break;       /* at level 2 */
	}
	MIE0(); put(NVIC->IPR[0]); show_marks(); NVIC->IPRR[0] = 0xc;
	pfic_clean(); TR->x[0] = 0;
}

// ------------------------------------------------------------------------------------------------ C5: the threshold
static void p_c5(int k) {
	pfic_clean();
	if (k == 0) {
		nl("c5.matrix"); on(SWI);
		uint32_t m = 0;
		for (int t = 0; t < 4; t++) for (int p = 0; p < 4; p++) {
			NVIC->IPRIOR[14] = (uint8_t)(p << 6); NVIC->ITHRESDR = (uint32_t)t << 6; nm_ = 0;
			MIE1(); act(5); MIE0();
			m = m << 1 | (nm_ != 0); NVIC->IPRR[0] = SWI; NVIC->ITHRESDR = 0;
		}
		put(m);
		/* a nested interrupt under the threshold: the SysTick handler (0x80) pends the SWI (0x40), threshold 0x40 */
		nl("c5.nested"); CSRW(0x804, 2); on(STK | SWI); NVIC->IPRIOR[12] = 0x80; NVIC->IPRIOR[14] = 0x40; NVIC->ITHRESDR = 0x40; act_st = 5; nm_ = 0;
		MIE1(); act(4); MIE0(); NVIC->ITHRESDR = 0; MIE1(); wait_(); MIE0(); show_marks();
	} else {
		/* a wfi with the SWI pending under the threshold; the SysTick (0x00) wakes 1 ms later */
		nln("c5.wfi", k);
		on(STK | SWI); NVIC->IPRIOR[14] = 0x80; NVIC->IPRIOR[12] = 0x00; NVIC->ITHRESDR = k == 1 ? 0x40 : 0; if (k == 3) NVIC->IRER[0] = SWI;
		act(5); SysTick->SR = 0; SysTick->CMP = SysTick->CNT + 48000; SysTick->CTLR = 7;
		uint32_t t = now(); MIE1(); asm volatile("wfi"); t = now() - t; MIE0(); NVIC->ITHRESDR = 0; MIE1(); wait_(); MIE0();
		put(t > 40000 ? 0x51 : t > 1000 ? 0x50 : 0); show_marks();
	}
	pfic_clean(); TR->x[0] = 0;
}

// ------------------------------------------------------------------------------------------------ C6: switching interrupts off while the SysTick fires
/* code: sw x0, 8(x11) (CNT = 0); 8 nops; the instruction that switches off; 16 x addi x13, x13, 1; ecall. CMP = d: the SysTick handler takes mepc */
static void p_c6(int k) {
	static const char *const nm6[] = { "c6.mie", "c6.irer", "c6.stie", "c6.thr", "c6.on" };
	pfic_clean(); nl(nm6[k]);
	on(STK); NVIC->IPRIOR[12] = 0x80;
	static const uint32_t off_[] = { 0x30047073, 0x00c62023, 0x00e5a023, 0x00c62023, 0x30046073 }; /* csrci mstatus, 8; sw x12, 0(x12+…); sw x14, 0(x11); sw x12, …; csrsi mstatus, 8 */
	for (int d = 0; d < 28; d++) {
		int n = 0;
		code[n++] = 0x0005a423; /* sw x0, 8(x11) */
		for (int i = 0; i < 8; i++) code[n++] = 0x13;
		int at = n;
		code[n++] = off_[k];
		for (int i = 0; i < 16; i++) code[n++] = 0x00168693;
		code[n++] = ECALL;
		regs_init(); abi_regs();
		TR->x[11] = x0_[11] = (uint32_t)&SysTick->CTLR; TR->x[14] = x0_[14] = 5;
		if (k == 1) { TR->x[12] = x0_[12] = (uint32_t)&NVIC->IRER[0]; code[at] = 0x00f62023; TR->x[15] = x0_[15] = STK; } /* sw x15, 0(x12) */
		if (k == 3) { TR->x[12] = x0_[12] = (uint32_t)&NVIC->ITHRESDR; code[at] = 0x00f62023; TR->x[15] = x0_[15] = 0x40; } /* sw x15, 0(x12) */
		on(STK); SysTick->SR = 0; NVIC->IPRR[0] = STK; SysTick->CMP = (uint32_t)d + 4; SysTick->CNT = 0x80000000u; SysTick->CTLR = 7;
		epc_st = 0;
		int32_t o; uint32_t cause = run((uint32_t)code, k != 4, &o);
		SysTick->CTLR = 5; NVIC->ITHRESDR = 0;
		/* the instruction it interrupted, counted from the switch: 0 = the switch itself did not run yet; - none */
		if (cause != 11) C('?');
		put(epc_st ? (epc_st - (uint32_t)&code[at]) / 4 + 0x100 : 0xff);
	}
	pfic_clean(); TR->x[0] = 0;
}

// ------------------------------------------------------------------------------------------------ C7: priority changed in a handler, late arrival, tail-chaining
static volatile uint32_t a0_st, x1_st;
void st_naked(void) __attribute__((naked));
void st_naked(void) { asm volatile(".option push\n .option norelax\n lui t0, %%hi(%0)\n sw a0, %%lo(%0)(t0)\n lui t0, %%hi(%1)\n sw x1, %%lo(%1)(t0)\n lui t0, 0xe000f\n sw x0, 4(t0)\n li t1, 5\n sw t1, 0(t0)\n mret\n .option pop" : : "i"(&a0_st), "i"(&x1_st)); }
void sw_naked(void) __attribute__((naked));
void sw_naked(void) { asm volatile("li a0, 0x2222\n li x1, 0x3333\n mret"); }
static void p_c7(int k) {
	pfic_clean(); nln("c7", k);
	on(STK | SWI);
	if (k == 0) { /* the SWI (0x80) raises its own priority to 0x00 and pends the SysTick (0x40) */
		CSRW(0x804, 2); NVIC->IPRIOR[14] = 0x80; NVIC->IPRIOR[12] = 0x40; act_sw = 7; MIE1(); act(5); MIE0(); show_marks();
	} else if (k == 1 || k == 2) { /* tail-chaining with HPE: the SWI handler leaves a0 = 0x2222, x1 = 0x3333; what does the SysTick handler find? 2: without HPE */
		NVIC->IPRIOR[14] = 0x00; NVIC->IPRIOR[12] = 0x80;
		NVIC->VTFIDR[0] = 14; NVIC->VTFADDR[0] = (uint32_t)sw_naked | 1; NVIC->VTFIDR[1] = 12; NVIC->VTFADDR[1] = (uint32_t)st_naked | 1;
		CSRW(0x804, k == 1 ? 1 : 0); a0_st = x1_st = 0;
		/* both pending, then MIE = 1 with a0 = 0x1111, x1 = 0x4444 */
		regs_init(); abi_regs(); TR->x[10] = x0_[10] = 0x1111; TR->x[1] = x0_[1] = 0x4444; TR->x[11] = x0_[11] = (uint32_t)&NVIC->IPSR[0]; TR->x[12] = x0_[12] = STK | SWI;
		code[0] = 12u << 20 | 11u << 15 | 2u << 12 | 0x23; for (int i = 1; i < 9; i++) code[i] = 0x13; code[9] = ECALL;
		if (k == 2) { TR->x[1] = x0_[1] = (uint32_t)&scr[4]; } /* without HPE the naked handler clobbers x1 and a0: no matter */
		int32_t o; uint32_t cause = run((uint32_t)code, 1, &o);
		CSRW(0x804, 0); NVIC->VTFADDR[0] = NVIC->VTFADDR[1] = 0;
		put(cause); put(a0_st); put(x1_st); put(TR->x[10]); put(TR->x[1]);
	} else { /* late arrival: the SysTick (0x80) fires at d, the SWI (0x00) is pended 6 instructions after CNT = 0 */
		NVIC->IPRIOR[14] = 0x00; NVIC->IPRIOR[12] = 0x80; act_st = 0; act_sw = 0; CSRW(0x804, k == 3 ? 2 : 0);
		for (int d = 0; d < 16; d++) {
			int n = 0;
			code[n++] = 0x0005a423; /* sw x0, 8(x11) */
			for (int i = 0; i < 6; i++) code[n++] = 0x13;
			code[n++] = 0x00f62023; /* sw x15, 0(x12): IPSR = SWI */
			for (int i = 0; i < 12; i++) code[n++] = 0x13;
			code[n++] = ECALL;
			regs_init(); abi_regs(); TR->x[11] = x0_[11] = (uint32_t)&SysTick->CTLR; TR->x[12] = x0_[12] = (uint32_t)&NVIC->IPSR[0]; TR->x[15] = x0_[15] = SWI;
			SysTick->SR = 0; NVIC->IPRR[0] = STK | SWI; SysTick->CMP = (uint32_t)d + 2; SysTick->CNT = 0x80000000u; SysTick->CTLR = 7; nm_ = 0; epc_st = epc_sw = 0;
			int32_t o; run((uint32_t)code, 1, &o); SysTick->CTLR = 5;
			/* the order of the handlers and where each interrupted (in the code: its word, else 0xff) */
			uint32_t w = 0; for (int i = 0; i < nm_ && i < 4; i++) w = w << 8 | marks[i];
			uint32_t es = epc_st - (uint32_t)code, ei = epc_sw - (uint32_t)code;
			put(w); put((es < 128 ? es / 4 : 0xff) << 8 | (ei < 128 ? ei / 4 : 0xff));
		}
	}
	pfic_clean(); TR->x[0] = 0;
}

// ------------------------------------------------------------------------------------------------ C8: the event register behind an interrupt, an exception, an mret
#define WFE_ (1u << 3)
#define SEV_ (1u << 5)
static void p_c8(int k) {
	static const char *const nm8[] = { "c8.none", "c8.irq", "c8.exc", "c8.mret", "c8.pend", "c8.sev", "c8.inside" };
	pfic_clean(); nl(nm8[k]);
	on(STK | SWI);
	NVIC->SCTLR = WFE_ | SEV_; asm volatile("wfi"); NVIC->SCTLR = WFE_; /* the event register is empty now */
	switch (k) {
	case 1: MIE1(); act(5); MIE0(); break;
	case 2: act(3); break;
	case 3: asm volatile(".option arch, +zicsr\n la t0, 1f\n csrw mepc, t0\n li t0, 0x1800\n csrw mstatus, t0\n mret\n 1:" ::: "t0"); break;
	case 4: act(5); NVIC->IPRR[0] = SWI; break; /* pending without MIE, cleared */
	case 5: NVIC->SCTLR = WFE_ | SEV_; NVIC->SCTLR = WFE_; break; /* control: an event */
	case 6: { /* a WFE in the SWI handler (INESTEN, the SysTick preempts it 1 ms later): set by the entry? */
		CSRW(0x804, 2); NVIC->IPRIOR[14] = 0x80; NVIC->IPRIOR[12] = 0x00; act_sw = 8;
		SysTick->SR = 0; SysTick->CMP = SysTick->CNT + 48000; SysTick->CTLR = 7;
		uint32_t t = now(); MIE1(); act(5); MIE0(); t = now() - t; SysTick->CTLR = 5; NVIC->SCTLR = 0;
		put(t > 40000 ? 0x51 : t > 1000 ? 0x50 : 0); show_marks(); pfic_clean(); TR->x[0] = 0; return; }
	}
	SysTick->SR = 0; SysTick->CMP = SysTick->CNT + 48000; SysTick->CTLR = 7;
	uint32_t t = now(); MIE1(); asm volatile("wfi"); t = now() - t; MIE0(); SysTick->CTLR = 5; NVIC->SCTLR = 0;
	put(t > 40000 ? 0x51 : t > 1000 ? 0x50 : 0); show_marks();
	pfic_clean(); TR->x[0] = 0;
}

// ------------------------------------------------------------------------------------------------ C9: wfi in a handler; under the guard
static void p_c9(int k) {
	pfic_clean(); nln("c9", k);
	on(STK | SWI); NVIC->IPRIOR[14] = 0x80;
	NVIC->IPRIOR[12] = k == 0 ? 0x80 : k == 1 ? 0xc0 : 0x00; CSRW(0x804, k == 0 ? 0 : 2);
	K->x[0] = 1; act_sw = 8;
	SysTick->SR = 0; SysTick->CMP = SysTick->CNT + 48000; SysTick->CTLR = 7;
	uint32_t t = now(); MIE1(); act(5); MIE0(); t = now() - t; K->x[0] = 2;
	put(t > 40000 ? 0x51 : t > 1000 ? 0x50 : 0); show_marks();
	pfic_clean(); TR->x[0] = 0;
}
static void q_c9(int k) { if (K->x[0] == 1) { nln("c9", k); put(0xdead); } }

// ------------------------------------------------------------------------------------------------ C10: VTF
extern void InterruptVector_(void) __asm__("InterruptVector");
static volatile uint32_t vtf_hit;
void vtf_a(void) __attribute__((interrupt));
void vtf_a(void) { vtf_hit = vtf_hit << 4 | 0xa; }
void vtf_b(void) __attribute__((interrupt));
void vtf_b(void) { vtf_hit = vtf_hit << 4 | 0xb; }
static void p_c10(int k) {
	pfic_clean(); nln("c10", k); vtf_hit = 0;
	on(SWI);
	switch (k) {
	case 0: NVIC->VTFIDR[0] = 3; NVIC->VTFADDR[0] = (uint32_t)vtf_a | 1; act(3); act(2); break;       /* the exception number: an ecall and EXC */
	case 1: { /* twice the same number: stubs at 0x20 (channel 0), 0x40 (channel 1) and their OR 0x60 of a 128-byte block in the scratch area each store their mark */
		uint32_t *st = (uint32_t *)(((uint32_t)scr + 127) & ~127u), a = (uint32_t)&vtf_hit;
		for (int i = 0; i < 4; i++) {
			uint32_t *q = st + 8 * i;
			q[0] = 0x34029073;                                                  /* csrw mscratch, t0 */
			q[1] = 0x7b231073;                                                  /* csrw dscratch0, t1 */
			q[2] = ((a + 0x800) & 0xfffff000) | 6u << 7 | 0x37;                 /* lui t1, %hi(vtf_hit) */
			q[3] = (0xa0u + (uint32_t)i) << 20 | 5u << 7 | 0x13;                /* li t0, 0xa0 + i */
			q[4] = ((a & 0xfe0) << 20) | 5u << 20 | 6u << 15 | 2u << 12 | (a & 0x1f) << 7 | 0x23; /* sw t0, %lo(vtf_hit)(t1) */
			q[5] = 0x340022f3;                                                  /* csrr t0, mscratch */
			q[6] = 0x7b202373;                                                  /* csrr t1, dscratch0 */
			q[7] = 0x30200073;                                                  /* mret */
		}
		NVIC->VTFIDR[0] = 14; NVIC->VTFADDR[0] = (uint32_t)(st + 8) | 1; NVIC->VTFIDR[1] = 14; NVIC->VTFADDR[1] = (uint32_t)(st + 16) | 1;
		asm volatile("fence" ::: "memory"); MIE1(); act(5); MIE0(); break; }
	case 2: NVIC->VTFIDR[2] = 14; NVIC->VTFADDR[2] = (uint32_t)vtf_a | 1; MIE1(); act(5); MIE0(); break; /* channel 2 */
	case 3: NVIC->VTFIDR[0] = 2; NVIC->VTFADDR[0] = (uint32_t)vtf_a | 1; act(1); break;                /* NMI */
	case 4: { /* mtvec = 0: run through the harness, a jump to 0 comes back */
		NVIC->VTFIDR[0] = 14; NVIC->VTFADDR[0] = (uint32_t)vtf_a | 1;
		regs_init(); abi_regs(); TR->x[11] = x0_[11] = (uint32_t)&NVIC->IPSR[0]; TR->x[12] = x0_[12] = SWI; TR->x[13] = x0_[13] = CSRR(mtvec);
		code[0] = 0x30501073; code[1] = 12u << 20 | 11u << 15 | 2u << 12 | 0x23; for (int i = 2; i < 10; i++) code[i] = 0x13; code[10] = 0x30569073; code[11] = ECALL; /* csrw mtvec, x0; sw; nops; csrw mtvec, x13 */
		TR->x[0] = 0; uint32_t s0 = CAP->starts; HOOK = HOOK_ZERO; int32_t o; uint32_t cause = run((uint32_t)code, 1, &o); HOOK = 0; CSRW(mtvec, (uint32_t)InterruptVector_ | 3);
		put(CAP->starts != s0 ? 0x2e : cause); break; }
	}
	MIE0(); put(vtf_hit); show_marks(); put(NVIC->IPR[0]);
	*(volatile uint32_t *)NVIC->VTFIDR = 0; for (int i = 0; i < 4; i++) NVIC->VTFADDR[i] = 0;
	pfic_clean(); TR->x[0] = 0;
}

// ------------------------------------------------------------------------------------------------ C11: PFIC_CFGR with KEY1 and KEY2 (and the reserved bits of SCTLR)
static void p_c11(int k) {
	pfic_clean(); nln("c11", k);
	on(STK | SWI); NVIC->IPRIOR[14] = 0x40; NVIC->ITHRESDR = 0xc0;
	MIE1();
	if (k < 14) NVIC->CFGR = (k < 7 ? 0xfa05u : 0xbcafu) << 16 | 1u << (k % 7);
	else NVIC->SCTLR = 0x7fffffc0; /* the reserved bits */
	wait_(); MIE0();
	put(NVIC->ISR[0]); put(NVIC->IPR[0]); put(NVIC->IPRIOR[14]); put(NVIC->ITHRESDR); put(NVIC->SCTLR); show_marks();
	pfic_clean(); TR->x[0] = 0;
}

static const phase_t ph[] = {
	{ p_c1, 0, 1, 20, ANY }, { p_c3, 0, 4, 20, ANY }, { p_c4, 0, 8, 20, ANY }, { p_c5, 0, 4, 20, ANY }, { p_c6, 0, 5, 20, ANY }, { p_c7, 0, 5, 20, ANY },
	{ p_c8, 0, 7, 20, ANY }, { p_c9, q_c9, 3, 10, ANY | IW }, { p_c10, 0, 5, 20, ANY }, { p_c11, 0, 15, 20, ANY | SOFT },
};
#ifdef ONLY
int main(void) { phases(ph + ONLY, 1); }
#else
int main(void) { phases(ph, sizeof(ph) / sizeof(ph[0])); }
#endif
#endif
