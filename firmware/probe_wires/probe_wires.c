// Check of the wiring of the two boards (docs/PRUZKUM-PERIFERII.md 9, "Propojení desek", step 0). The same image runs on both boards at once;
// the role comes from the UID (board A: UNIID1 0xe8f1abcd). Nothing is driven hard: the pins of the wires are inputs with a weak pull, only
// the I2C lines PC1 and PC2 (5.1 kOhm pull-ups on board A) are pulled low by an open-drain output. Wire k joins pin PA[k] of board A
// with PB[k] of board B (wires 2 to 8 of the table).
//
// Phases (300 ms each, sampled in the middle):
//   0: both boards pull every pin down: PC1 and PC2 read 1 only through the pull-ups, the others 0
//   1: both pull up: all 1
//   2..8:   board A drives pin k high and the others low (weak), board B floats and reads: expect only bit k
//   9..15:  board A pin k low, the others high: expect all bits but k
//   16..22, 23..29: the same with board B driving and board A reading
// Output: "WIRES <phase> <role> <bits of the 7 wires, wire 2 first>", then "WIRES.END".
#include "ch32fun.h"
#include <stdio.h>

#define NW 7
// port 0 = GPIOC, 1 = GPIOD
static const uint8_t PORT_A[NW] = { 1, 1, 0, 0, 0, 0, 0 };
static const uint8_t PIN_A[NW]  = { 5, 6, 1, 2, 5, 6, 7 };
static const uint8_t PORT_B[NW] = { 1, 1, 0, 0, 0, 0, 0 };
static const uint8_t PIN_B[NW]  = { 6, 5, 1, 2, 5, 6, 7 };
#define NPHASE 30

static const uint8_t *port, *pin;
static uint8_t result[NPHASE];

static GPIO_TypeDef *gp(int k) { return port[k] ? GPIOD : GPIOC; }
static int i2c(int k) { return port[k] == 0 && (pin[k] == 1 || pin[k] == 2); }

// mode: 0 float, 1 weak low (open drain on PC1, PC2), 2 weak high, 3 pull-down on every pin
static void set(int k, int mode)
{
	GPIO_TypeDef *g = gp(k);
	int p = pin[k];
	uint32_t cfg = 0x4; // floating input (TRM 7.2: MODE 00, CNF 01)
	if (mode == 3) { g->BCR = 1u << p; cfg = 0x8; }
	else if (mode == 1 && i2c(k)) { g->BCR = 1u << p; cfg = 0x6; } // open-drain output low, 2 MHz (MODE 10, CNF 01)
	else if (mode == 1) { g->BCR = 1u << p; cfg = 0x8; } // input with pull-down (CNF 10, OUTDR 0)
	else if (mode == 2 && i2c(k)) cfg = 0x4; // released: the pull-up of board A
	else if (mode == 2) { g->BSHR = 1u << p; cfg = 0x8; } // input with pull-up (CNF 10, OUTDR 1)
	g->CFGLR = (g->CFGLR & ~(0xfu << (4 * p))) | (cfg << (4 * p));
}

static int get(int k) { return (gp(k)->INDR >> pin[k]) & 1; }
static uint8_t readAll(void) { uint8_t v = 0; for (int k = 0; k < NW; k++) v |= get(k) << k; return v; }

int main()
{
	SystemInit();
	RCC->APB2PCENR |= RCC_APB2Periph_GPIOC | RCC_APB2Periph_GPIOD;
	int roleA = *(volatile uint32_t *)0x1FFFF7E8 == 0xe8f1abcd;
	port = roleA ? PORT_A : PORT_B;
	pin = roleA ? PIN_A : PIN_B;
	for (int k = 0; k < NW; k++) set(k, 0);
	Delay_Ms(1500);
	printf("WIRES start %c\n", roleA ? 'A' : 'B');

	// start: B pulls PC2 (wire 5, index 3) low when ready, A answers with PC1 (wire 4, index 2) low; both start from there
	int synced = 0;
	if (roleA) {
		for (int t = 0; t < 30000 && !synced; t++) { if (!get(3)) synced = 1; else Delay_Ms(1); }
		set(2, 1);
		Delay_Ms(50);
		set(2, 0);
	} else {
		set(3, 1);
		for (int t = 0; t < 3000000 && !synced; t++) { if (!get(2)) synced = 1; else Delay_Us(10); }
		set(3, 0);
	}
	Delay_Ms(200);

	for (int ph = 0; ph < NPHASE; ph++) {
		int drv = ph < 2 ? -1 : (ph < 16 ? 0 : 1); // -1 both, 0 A drives, 1 B drives
		int me = roleA ? 0 : 1;
		int q = ph < 2 ? 0 : (ph - 2) % 14;
		for (int k = 0; k < NW; k++) {
			int mode;
			if (ph == 0) mode = 3;
			else if (ph == 1) mode = 2;
			else if (drv != me) mode = 0;
			else if (q < 7) mode = k == q ? 2 : 1;
			else mode = k == q - 7 ? 1 : 2;
			set(k, mode);
		}
		Delay_Ms(150);
		result[ph] = readAll();
		Delay_Ms(150);
	}
	for (int k = 0; k < NW; k++) set(k, 0);

	printf("WIRES sync %d\n", synced);
	for (int ph = 0; ph < NPHASE; ph++) {
		printf("WIRES %d %c ", ph, roleA ? 'A' : 'B');
		for (int k = 0; k < NW; k++) putchar('0' + ((result[ph] >> k) & 1));
		putchar('\n');
	}
	printf("WIRES.END\n");
	while (1) {}
}
