/* Included in the pinned mGBA WASM shim, after the core declaration. */
#include "pokelink-sio.c"

static struct PokelinkSio pokelinkLink;

EXPORT int pokelink_sio_attach(unsigned role) {
	if (!core || core->platform(core) != mPLATFORM_GBA) return 0;
	struct GBA* gba = core->board;
	return PokelinkSioAttach(&pokelinkLink, &gba->sio, role);
}

EXPORT void pokelink_sio_detach(void) {
	PokelinkSioDetach(&pokelinkLink);
}

EXPORT int pokelink_sio_outgoing(void) {
	return PokelinkSioOutgoing(&pokelinkLink);
}

EXPORT int pokelink_sio_accept(unsigned word, unsigned baud) {
	return PokelinkSioAccept(&pokelinkLink, word, baud);
}

EXPORT int pokelink_sio_reply(unsigned word) {
	return PokelinkSioReply(&pokelinkLink, word);
}

EXPORT unsigned pokelink_sio_completed(void) {
	return pokelinkLink.completed;
}

static bool pokelinkRunFrame(void) {
	if (!pokelinkLink.driver.p) {
		core->runFrame(core);
		return true;
	}
	const uint32_t frame = core->frameCounter(core);
	for (unsigned slice = 0; slice < 4096 && pokelinkLink.phase != POKELINK_AWAITING_PEER; ++slice) {
		core->runLoop(core);
		if (core->frameCounter(core) != frame) return true;
	}
	return false;
}
