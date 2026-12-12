#ifndef CAL2_H
#define CAL2_H
#include <stdint.h>

#define CAL2_FW_VERSION "2.1.0"
#define CAL2_FORMAT "CAL v1"

/* Registers used by the measured sequences (stage2.S):
 *   t0 = SysTick base, t2 = &stamp (stamp[0] = CNT in the handler, stamp[1] = before, stamp[2] = after). */
extern volatile uint32_t s2_stamp[8];
extern void InterruptVector(void);

/* stage2.S: measured sequences */
extern void s2_sw_seq(volatile uint32_t *stamp);
extern void s2_exti_seq(volatile uint32_t *stamp);
extern void s2_loop_alu(volatile uint32_t *stamp);
extern void s2_loop_load(volatile uint32_t *stamp);
extern void s2_loop_store(volatile uint32_t *stamp);
extern void s2_loop_jump(volatile uint32_t *stamp);
extern void s2_wfi_wait(volatile uint32_t *stamp);
extern void s2_sled_sw(volatile uint32_t *stamp), s2_sled_exti(volatile uint32_t *stamp);
extern const char s2_sled_sw_nop[], s2_sled_exti_nop[];
extern void s2_h_mepc_sw(void), s2_h_mepc_exti(void);
extern uint32_t s2_indr_k(unsigned k);
extern void s2_set_intsyscr(uint32_t v);
extern void s2_set_mtvec(uint32_t v);

/* handlers (flash copies; the RAM copy is made from s2_h_sw .. s2_h_sw_end) */
extern const char s2_h_sw[], s2_h_sw_end[], s2_h_sw_al[];
extern const char s2_table_insn[];

extern uint32_t (*const s2_indr_fn[7])(void);
extern uint32_t s2_frame_test(uint32_t *frame);
extern void s2_h_nest_outer(void), s2_h_nest_inner(void), s2_h_frame(void), s2_h_noack_exti(void), s2_h_noack_sw(void);
extern void s2_h_nf_outer(void), s2_h_nf_inner(void), s2_miscmem(void);
extern uint32_t s2_ecall_top(void), s2_mtval(uint32_t write), s2_mtvec(uint32_t write);
extern volatile uint32_t s2_nf[18];
extern volatile uint32_t s2_log[8], s2_log_n, s2_count;

/* hwcheck2.c */
void hwcheck2_run(void);

#endif
