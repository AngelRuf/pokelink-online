#include "pokelink-sio.h"
#include <mgba/internal/gba/gba.h>
#include <mgba/internal/gba/io.h>

static struct PokelinkSio* linkFromDriver(struct GBASIODriver* driver) {
	return (struct PokelinkSio*) driver;
}

static bool handlesMode(struct GBASIODriver* driver, enum GBASIOMode mode) {
	UNUSED(driver);
	return mode == GBA_SIO_MULTI;
}

static int deviceId(struct GBASIODriver* driver) {
	return (int) linkFromDriver(driver)->role;
}

static int connectedDevices(struct GBASIODriver* driver) {
	return driver->p->mode == GBA_SIO_MULTI;
}

static void cancelTransfer(struct PokelinkSio* link) {
	struct GBASIO* sio = link->driver.p;
	if (link->phase != POKELINK_IDLE) {
		mTimingDeschedule(&sio->p->timing, &sio->completeEvent);
		if (sio->mode == GBA_SIO_MULTI) {
			sio->siocnt = GBASIOMultiplayerFillError(GBASIOMultiplayerClearBusy(sio->siocnt));
			sio->rcnt = GBASIORegisterRCNTFillSc(sio->rcnt);
		}
	}
	link->phase = POKELINK_IDLE;
}

static void reset(struct GBASIODriver* driver) {
	struct PokelinkSio* link = linkFromDriver(driver);
	cancelTransfer(link);
	link->completed = 0;
}

static void deinit(struct GBASIODriver* driver) {
	cancelTransfer(linkFromDriver(driver));
	driver->p = NULL;
}

static void setMode(struct GBASIODriver* driver, enum GBASIOMode mode) {
	if (mode != GBA_SIO_MULTI) cancelTransfer(linkFromDriver(driver));
}

static uint16_t writeSio(struct GBASIODriver* driver, uint16_t value) {
	struct PokelinkSio* link = linkFromDriver(driver);
	if (link->phase == POKELINK_AWAITING_PEER) link->baud = GBASIOMultiplayerGetBaud(value);
	return GBASIOMultiplayerFillReady(value);
}

static uint16_t localWord(const struct GBASIO* sio) {
	return sio->p->memory.io[GBA_REG(SIOMLT_SEND)];
}

static bool start(struct GBASIODriver* driver) {
	struct PokelinkSio* link = linkFromDriver(driver);
	if (driver->p->mode != GBA_SIO_MULTI) return true;
	if (link->role != 0 || link->phase != POKELINK_IDLE) return false;
	link->words[0] = localWord(driver->p);
	link->baud = GBASIOMultiplayerGetBaud(driver->p->siocnt);
	link->phase = POKELINK_AWAITING_PEER;
	GBAInterrupt(driver->p->p);
	return false;
}

static void finish(struct GBASIODriver* driver, uint16_t data[4]) {
	struct PokelinkSio* link = linkFromDriver(driver);
	data[0] = data[1] = data[2] = data[3] = 0xFFFF;
	if (link->phase == POKELINK_COMPLETING) {
		data[0] = link->words[0];
		data[1] = link->words[1];
		link->phase = POKELINK_IDLE;
		++link->completed;
	}
}

static void scheduleCompletion(struct PokelinkSio* link) {
	struct GBASIO* sio = link->driver.p;
	uint16_t settings = GBASIOMultiplayerSetBaud(sio->siocnt, link->baud);
	link->phase = POKELINK_COMPLETING;
	mTimingDeschedule(&sio->p->timing, &sio->completeEvent);
	mTimingSchedule(&sio->p->timing, &sio->completeEvent,
		GBASIOTransferCycles(GBA_SIO_MULTI, settings, 1));
}

bool PokelinkSioAttach(struct PokelinkSio* link, struct GBASIO* sio, unsigned role) {
	if (!sio || sio->driver || role > 1) return false;
	*link = (struct PokelinkSio) {
		.driver = {
			.deinit = deinit, .reset = reset, .setMode = setMode,
			.handlesMode = handlesMode, .connectedDevices = connectedDevices,
			.deviceId = deviceId, .writeSIOCNT = writeSio,
			.start = start, .finishMultiplayer = finish,
		},
		.role = role,
	};
	GBASIOSetDriver(sio, &link->driver);
	if (sio->mode == GBA_SIO_MULTI) {
		sio->siocnt = GBASIOMultiplayerSetId(sio->siocnt, role);
		sio->siocnt = GBASIOMultiplayerSetSlave(sio->siocnt, role);
		sio->siocnt = GBASIOMultiplayerFillReady(sio->siocnt);
		sio->rcnt = GBASIORegisterRCNTSetSi(sio->rcnt, role);
	}
	return true;
}

void PokelinkSioDetach(struct PokelinkSio* link) {
	struct GBASIO* sio = link->driver.p;
	if (!sio) return;
	GBASIOSetDriver(sio, NULL);
	if (sio->mode == GBA_SIO_MULTI) {
		sio->siocnt = GBASIOMultiplayerClearReady(sio->siocnt);
		sio->siocnt = GBASIOMultiplayerClearId(sio->siocnt);
		sio->siocnt = GBASIOMultiplayerFillSlave(sio->siocnt);
		sio->rcnt = GBASIORegisterRCNTClearSi(sio->rcnt);
	}
}

int PokelinkSioOutgoing(const struct PokelinkSio* link) {
	if (!link->driver.p || link->phase != POKELINK_AWAITING_PEER) return -1;
	return (int) ((link->baud << 16) | link->words[0]);
}

int PokelinkSioAccept(struct PokelinkSio* link, unsigned word, unsigned baud) {
	struct GBASIO* sio = link->driver.p;
	if (!sio || link->role != 1 || link->phase != POKELINK_IDLE ||
		sio->mode != GBA_SIO_MULTI || word > 0xFFFF || baud > 3) return -1;

	link->words[0] = (uint16_t) word;
	link->words[1] = localWord(sio);
	link->baud = baud;

	sio->p->memory.io[GBA_REG(SIOMULTI0)] = 0xFFFF;
	sio->p->memory.io[GBA_REG(SIOMULTI1)] = 0xFFFF;
	sio->p->memory.io[GBA_REG(SIOMULTI2)] = 0xFFFF;
	sio->p->memory.io[GBA_REG(SIOMULTI3)] = 0xFFFF;
	sio->rcnt = GBASIORegisterRCNTClearSc(sio->rcnt);
	sio->siocnt = GBASIOMultiplayerFillBusy(sio->siocnt);
	scheduleCompletion(link);
	return link->words[1];
}

bool PokelinkSioReply(struct PokelinkSio* link, unsigned word) {
	if (!link->driver.p || link->phase != POKELINK_AWAITING_PEER || word > 0xFFFF) return false;
	link->words[1] = (uint16_t) word;
	scheduleCompletion(link);
	return true;
}
