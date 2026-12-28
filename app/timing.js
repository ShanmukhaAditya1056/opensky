// Opt-in times for finding the slow part of a request, printed to the terminal
// with OPENSKY_TIMING=1. Only fixed stage names, action types and milliseconds
// are printed, never words, pictures, names or places. Nothing is saved.
function make(
  on = process.env.OPENSKY_TIMING === "1",
  now = () => performance.now(),
  print = console.log,
) {
  let began, last;
  return {
    on,
    // A request begins here. A later call moves the start.
    start() {
      if (on) began = last = now();
    },
    mark(stage) {
      if (!on || began === undefined) return;
      const at = now();
      print(
        `[timing] ${stage}: +${Math.round(at - last)} ms, ${Math.round(at - began)} ms total`,
      );
      last = at;
    },
  };
}
module.exports = { make, timing: make() };
