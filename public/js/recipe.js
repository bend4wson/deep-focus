// Every number the research informs, in one place.
// Evidence: strong, moderate, weak, or "design" (our own choice, not a finding).

const table = {
  crossfadeSeconds: [10, 'design', 'Long enough that a track change does not pull attention.'],
  preloadSeconds: [40, 'design', 'Fetch the next track well before the crossfade needs it.'],
  skipFadeSeconds: [2, 'design', 'A quick, soft change when you press next.'],
  pauseFadeSeconds: [0.3, 'design', 'No click and no jolt on pause.'],
  breakResumeFadeSeconds: [8, 'design', 'Music returns gently after a break.'],
  windDownSeconds: [60, 'design', 'Lets a phrase finish before a break or the end.'],
  loadPatienceSeconds: [6, 'design', 'How long a track may take to start before another is tried. Grows with each failure.'],
  retryMaxSeconds: [30, 'design', 'While offline, try again at least this often.'],
  sleepGapSeconds: [90, 'design', 'A longer silence means sleep or a stall, not focus.'],

  quietAfterSeconds: [600, 'design', 'Open with a clear pulse, admit sparse tracks once settled.'],
  favouriteWeight: [4, 'moderate', 'Music you like is linked to less mind-wandering. How much sooner it plays is our choice.'],
  bpmStepScale: [8, 'design', 'Small tempo steps are less noticeable.'],

  breakEveryMinutes: [60, 'moderate', 'Short breaks reduce fatigue; the exact interval is not established.'],
  shortBreakMinutes: [5, 'moderate', 'Brief breaks help vigour and fatigue.'],
  longBreakMinutes: [15, 'design', 'A longer rest now and then across a long day.'],
  longBreakEvery: [3, 'design', 'Every third break is the long one.'],

  pulseTargetHz: [16, 'weak', 'One 2024 study, authors employed by a music company, mostly helped people with more ADHD symptoms.'],
  comparisonHz: [8, 'design', 'A second rate to compare against in the blind test.'],
  pulseLowHz: [200, 'weak', 'Modulate only the low-middle band, as the 2024 study did.'],
  pulseHighHz: [1000, 'weak', 'Upper edge of the modulated band.'],
  pulseDepth: [0.5, 'weak', 'Medium depth.'],
  pulseDepthMin: [0.25, 'design', 'Below this it is barely there.'],
  pulseDepthMax: [0.75, 'design', 'Above this it becomes distracting.'],

  noiseBelowMusicDb: [12, 'moderate', 'Noise helps some ADHD traits and slightly harms others, so it stays low and off by default.'],
  noiseLoopSeconds: [30, 'design', 'Long enough not to sound like a loop.'],
  musicReferenceDb: [-19, 'design', 'Loudness the bundled tracks are normalised to.'],
  readingQuieterDb: [6, 'moderate', 'Background sound competes with reading, so play it lower.'],

  xpPerMinute: [1, 'design', 'Time focused is what counts most.'],
  xpPerTask: [10, 'design', 'Reporting progress on a goal is linked to reaching it. The number of points is our choice.'],
  minutesPerPaidTask: [10, 'design', 'Tasks cannot be split up to earn more.'],

  settleMinutes: [90, 'design', 'How long the water takes to go still.'],
  trialPerCondition: [35, 'design', 'Differences under about half a point will still look like chance.'],
  trialMinMinutes: [20, 'design', 'Shorter sessions say too little to rate.'],
};

export const evidence = Object.freeze(
  Object.fromEntries(Object.entries(table).map(([key, [, level, why]]) => [key, Object.freeze({ level, why })])),
);

export const recipe = Object.freeze(
  Object.fromEntries(Object.entries(table).map(([key, [value]]) => [key, value])),
);
