# Deep focus

A web audio player for long stretches of desk work. It plays instrumental music with crossfades, reminds you to take breaks, and can run a blind test on whether rhythmic pulses in the sound do anything for you.

Plain HTML, CSS and JavaScript modules. No framework, no runtime dependencies, no build step. Settings and test results stay in your browser.

## Run it

```sh
npm start   # http://127.0.0.1:4173, with the production headers
npm test
```

Space starts, pauses and resumes. N skips. F marks a favourite, which then comes up sooner. M mutes.

The track list is `public/tracks.json`. A track's `file` is either a path relative to the site or a URL on the audio host named in `public/js/tracks.js`. To host audio elsewhere, change that constant and `media-src` in `vercel.json` together. The host must send `Access-Control-Allow-Origin`.

## Modes

- **Focus** plays steady electronic tracks, adding calmer ones after ten minutes.
- **Energy** plays drum and bass. Pulses start off, because the drums already are a fast, steady pulse.
- **Reading and writing** plays only the calm tracks, more quietly.

What a mode plays is set in `public/js/modes.js`.

## On an iPhone

In Safari, tap Share, then Add to Home Screen. It opens full screen, and play, pause and next appear on the lock screen and in Control Centre. The page asks iOS to treat it as a music player so that it should keep going with the screen off. That has not been confirmed on every iOS version.

## The recipe and its evidence

Every number lives in `public/js/recipe.js`. Nothing here is proven for sessions of 4 to 8 hours.

| Choice | What the research says | Evidence | Source |
|---|---|---|---|
| No lyrics | Lyrics hurt reading and memory | Strong | [Souza and Leal Barbosa 2023](https://doi.org/10.5334/joc.273), [Vasilev et al. 2018](https://doi.org/10.1177/1745691617747398) |
| Steady instrumentals you like | Preferred background music raised arousal and reduced mind-wandering in students | Moderate | [Kiss and Linnell 2021](https://doi.org/10.1007/s00426-020-01400-6) |
| Fast music only in its own mode | Fast, loud instrumental music hurt reading comprehension in a study of 25 people, so Energy is for hands-on or routine work | Weak | [Thompson et al. 2011](https://doi.org/10.1177/0305735611400173) |
| A break every 60 minutes, 5 minutes long (15 every third) | Short breaks reduce fatigue. The interval is our choice | Moderate | [Albulescu et al. 2022](https://doi.org/10.1371/journal.pone.0272460) |
| Pulses near 16 Hz in 200 Hz to 1 kHz | One study, with authors employed by Brain.fm. Benefit mainly for people with more ADHD symptoms | Weak | [Woods et al. 2024](https://doi.org/10.1038/s42003-024-07026-3) |
| Pink noise off by default, 12 dB under the music | Helps ADHD traits a little, slightly harms others | Moderate | [Nigg et al. 2024](https://doi.org/10.1016/j.jaac.2023.12.014) |

Keep the volume at a comfortable conversation level. With epilepsy, ask a doctor before using pulses. Stop if you get a headache or ringing ears.

## Blind test

Each session silently gets no pulses, 8 Hz or 16 Hz, in shuffled blocks of three. After at least 20 focused minutes you rate your focus, count your drifts and guess the version. Results stay hidden until there are 35 sessions of each, or until you end the test. Progress is shown as one total, because per-version counts would give the assignment away.

## Credits and licences

The code is under the [MIT licence](LICENSE).

The music is not covered by it. Each track keeps its own Creative Commons licence, listed in `public/tracks.json` and in the player under Settings, then Credits. Each was loudness adjusted, trimmed and re-encoded. Some licences require sharing alike or forbid commercial use.

[Bricolage Grotesque](https://github.com/ateliertriay/bricolage) is under the [SIL Open Font License](public/fonts/OFL.txt).
