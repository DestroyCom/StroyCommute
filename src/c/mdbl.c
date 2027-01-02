#include <pebble.h>

int main(void) {
  Window *w = window_create();
  window_stack_push(w, true);

  // Sizes (bytes) are fixed: past 32 KB in total the engine never grows
  // them, so they must cover the app's peak. The slot heap holds every JS
  // object and function: 32 KB stopped being enough at startup once the
  // traffic alerts were added ("Slot allocation: failed in fixed size
  // heap", seen in the SDK 4.44 emulator). The app RAM is 128 KB in all,
  // shared with the UI library and the AppMessage buffers (see `input` /
  // `output` in src/embeddedjs/main.js) -- and the C heap left over is what
  // loading the code needs: fxMapArchive mallocs tables that grow with the
  // code. At 48 KB of slots the app stopped at launch with "fxMapArchive
  // failed" once the code reached ~31 KB; 42 KB leaves room for both
  // (checked in the emery and gabbro emulators, startup and every screen).
  // Growing the watch code further means re-checking both failure modes.
  // Last balanced with 8 long trips, 12 alerts and quick presses (emery and
  // gabbro emulators, SDK 4.44): slots run out first, so 2 KB more for them,
  // taken from the chunks, where 28 KB is enough and 24 KB isn't. About 2 KB
  // of C heap is left.
  // What costs most (emery emulator, SDK 4.44): a Piu Text takes over 1 KB
  // of chunks, a top-level function 6 slots (9 if not an arrow function), a
  // stop or an alert about 15 slots plus its strings.
  //
  // Firmware-managed defaults (chunk/slot/stack left at 0) exhaust the
  // chunk heap on real hardware -- confirmed via `fxAbort memory full`
  // ("Chunk allocation: failed for N bytes") after saving tracked stops in
  // config. A prior attempt that set only .chunk/.slot (leaving .stack at
  // 0) failed to even launch the app, suggesting .stack must be set
  // explicitly alongside chunk/slot rather than left to derive from
  // whatever's left over. These values match another real Alloy/Pebble
  // project (camr0/SimpleRoundWatchFace) that hit the identical crash.
  ModdableCreationRecord cr = {
    .recordSize = sizeof(cr),
    .stack = 6144,
    .slot = 43008,
    .chunk = 29696,
#ifdef PBL_DEBUG
    // Built with `pebble build --debug`: enable the xsbug JavaScript debugger.
    .flags = kModdableCreationFlagDebug,
#endif
  };
  moddable_createMachine(&cr);

  window_destroy(w);
}
