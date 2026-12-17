// Shared parts of the probes whose cases are lists of steps (usart.h, adc.h): names of cases, exact waits, writes of any value, scans of a parameter.
#ifndef PROBE_STEPS_H
#define PROBE_STEPS_H
#include "probe.h"

/* name of a case with a number behind it */
static char nm_[28];
__attribute__((unused)) static const char *nm(const char *s, int v) {
	int n = 0, d = 1;
	while (*s) nm_[n++] = *s++;
	while (d * 10 <= v) d *= 10;
	for (; d; d /= 10) nm_[n++] = (char)('0' + v / d % 10);
	nm_[n] = 0;
	return nm_;
}
__attribute__((unused)) static const char *cat(const char *a, const char *b) {
	int n = 0;
	while (*a) nm_[n++] = *a++;
	while ((nm_[n] = *b++)) n++;
	return nm_;
}

// ------------------------------------------------------------------------------------------------ sequences
/* wait exactly n cycles: a loop of 4 m - 1 cycles and nops */
__attribute__((unused)) static void j_wait(int n) {
	while (n >= 11) {
		int m = (n + 1) / 4;
		if (m > 2047) m = 2047;
		j_loop(m);
		n -= 4 * m - 1;
	}
	j_n(n);
}
/* write: the first five different values have registers, the others are loaded into tp right before (2 cycles more) */
__attribute__((unused)) static void j_wv(volatile void *a, uint32_t v) {
	int k = 0;
	while (k < nval_ && val_[k] != v) k++;
	if (v == 0 || k < 5) { j_w(a, v); return; }
	op_(((v + 0x800) & 0xfffff000) | 4u << 7 | 0x37);
	op_((v & 0xfff) << 20 | 4u << 15 | 4u << 7 | 0x13);
	int off, b = base_((uint32_t)a, &off);
	uint32_t o = (uint32_t)off & 0xfff;
	op_((o >> 5) << 25 | 4u << 20 | (uint32_t)b << 15 | 2u << 12 | (o & 31) << 7 | 0x23);
}

// ------------------------------------------------------------------------------------------------ scans
/* A scan of a parameter: printed are the first value and every change as parameter=value[/value…]. With a step > 1 the scan is coarse and only the
 * step with a change is looked at one by one (the cases at slow rates, where nothing changes twice within a step). */
static int chg_max = 99, scan_step = 4, nofine; /* changes printed at most; the step; the step stays coarse (analog edges) */
__attribute__((unused)) static void cont(void) { if (len_ > 190) { E(); S(PROBE_NAME " +"); } }
static uint32_t key_[3];
static int nkey_;
__attribute__((unused)) static void scan(const char *what, void (*get)(int), int from, int to) {
	uint32_t last[3] = { ~0u, ~0u, ~0u };
	int left = chg_max, fine = 0;
	id(what);
	for (int v = from; v < to && left >= 0;) {
		get(v);
		int ch = 0;
		for (int i = 0; i < nkey_; i++) ch |= key_[i] != last[i];
		if (ch && v != from && scan_step > 1 && !fine && !nofine) { fine = scan_step; v -= scan_step - 1; continue; }
		if (ch) {
			left--;
			if (v != from) C(' ');
			D(v);
			for (int i = 0; i < nkey_; i++) { C(i ? '/' : '='); H(key_[i]); last[i] = key_[i]; }
			cont();
		}
		if (fine && --fine) v++; else v += scan_step;
	}
	E();
}
#endif
