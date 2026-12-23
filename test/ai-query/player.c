inherit "/base";
#include "rules.h"

int priority() { return 2; }
int deadline() {
    /* 倒地 🕒 */ return recovery_deadline(START_TIME) + clock_tick();
}
int rank() { return priority(); }
mixed dispatch(object target, string method) {
    return call_other(target, method);
}
