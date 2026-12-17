#ifndef POKELINK_SIO_H
#define POKELINK_SIO_H

#include <mgba/internal/gba/sio.h>

enum PokelinkTransferPhase {
	POKELINK_IDLE,
	POKELINK_AWAITING_PEER,
	POKELINK_COMPLETING
};

struct PokelinkSio {
	struct GBASIODriver driver;
	enum PokelinkTransferPhase phase;
	unsigned role;
	uint16_t words[2];
	unsigned baud;
	uint32_t completed;
};

bool PokelinkSioAttach(struct PokelinkSio* link, struct GBASIO* sio, unsigned role);
void PokelinkSioDetach(struct PokelinkSio* link);
int PokelinkSioOutgoing(const struct PokelinkSio* link);
int PokelinkSioAccept(struct PokelinkSio* link, unsigned word, unsigned baud);
bool PokelinkSioReply(struct PokelinkSio* link, unsigned word);

#endif
