/* Included in the pinned mGBA WASM shim, after the core declaration. */
#include "pokelink-sio.c"

static struct PokelinkSio pokelinkLink;
static uint32_t pokelinkClockOrigin;

EXPORT int pokelink_sio_attach(unsigned role) {
	if (!core || core->platform(core) != mPLATFORM_GBA) return 0;
	struct GBA* gba = core->board;
	if (!PokelinkSioAttach(&pokelinkLink, &gba->sio, role)) return 0;
	pokelinkClockOrigin = mTimingCurrentTime(&gba->timing);
	return 1;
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

EXPORT uint32_t pokelink_sio_clock(void) {
	struct GBA* gba = core->board;
	return (uint32_t) mTimingCurrentTime(&gba->timing) - pokelinkClockOrigin;
}

static void yieldCableClock(struct mTiming* timing, void* context, uint32_t cyclesLate) {
	UNUSED(timing);
	UNUSED(cyclesLate);
	GBAInterrupt(context);
}

EXPORT void pokelink_sio_advance(uint32_t target) {
	struct GBASIO* sio = pokelinkLink.driver.p;
	if (!sio) return;
	struct GBA* gba = sio->p;
	struct mTimingEvent limit = {
		.context = gba, .name = "Pokelink clock limit", .priority = 0xF0,
		.callback = yieldCableClock,
	};
	while (pokelinkLink.phase != POKELINK_AWAITING_PEER) {
		int32_t remaining = target - pokelink_sio_clock();
		if (remaining <= 0) return;
		mTimingSchedule(&gba->timing, &limit, remaining);
		core->runLoop(core);
		mTimingDeschedule(&gba->timing, &limit);
	}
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
