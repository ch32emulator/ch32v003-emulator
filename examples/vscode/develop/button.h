// A button between PD3 and ground (the board has a pull-up on the pin)
#ifndef BUTTON_H
#define BUTTON_H

void button_init( void );

// Call every millisecond: 1 once for every press, debounced
int button_pressed( void );

#endif
