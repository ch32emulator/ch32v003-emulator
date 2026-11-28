#ifndef _FUNCONFIG_H
#define _FUNCONFIG_H

#define FUNCONF_USE_DEBUGPRINTF 1
// Startup enables nesting and the hardware prologue/epilogue: INTSYSCR = 0x0b, mstatus = 0x1888 (ch32fun.c:1147–1150).
// The handlers are written in assembly (naked, `mret`): upstream GCC does not know interrupt("WCH-Interrupt-fast").
#define FUNCONF_ENABLE_HPE 1

#endif
