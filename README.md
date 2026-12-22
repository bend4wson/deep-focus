# FlowMaster

A web audio player for long stretches of desk work. It plays instrumental music with crossfades, reminds you to take breaks, and can run a blind test on whether rhythmic pulses in the sound do anything for you.

Plain HTML, CSS and JavaScript modules. No framework, no runtime dependencies, no build step. Settings and test results stay in your browser; only a group with friends uses a server.

## Run it

```sh
npm start   # http://127.0.0.1:4173, with the production headers
npm test
```

Space starts, pauses and resumes. N skips. F marks a favourite, which then comes up sooner; the Favourites button lists them, plays one now, or plays only those. M turns the music off or on while the session carries on.

The track list is `public/tracks.json`. A track's `file` is either a path relative to the site or a URL on the audio host named in `public/js/tracks.js`. To host audio elsewhere, change that constant and `media-src` in `vercel.json` together. The host must send `Access-Control-Allow-Origin`.

## Modes

- **Focus** plays steady electronic tracks, adding calmer ones after ten minutes.
- **Energy** plays drum and bass. Pulses start off, because the drums already are a fast, steady pulse.
- **Reading and writing** plays only the calm tracks, more quietly.

What a mode plays is set in `public/js/modes.js`.

## Tasks, activity and friends

Break your work into up to 20 small tasks and tick them off. Finished sessions are listed under **My account** with the time focused, the tasks finished and how many friends were there. You can add a line on what you got done. Without an account the list stays in this browser.

**With friends** makes a private group with an invite link. Everyone in it sees each other's name, tasks and whether they are focusing, and hears the same music at the same moment, with shared breaks. The music needs no server: each player works out the playlist from the session's start time and a shared seed (`public/js/group.js`).

A group lives in a Firebase Realtime Database on the free plan, in Belgium. Sign-in is anonymous. The key in `public/js/config.js` only names the project; `database.rules.json` decides who may do what, and `node scripts/check-rules.mjs` tests those rules against the real database. Leaving a group deletes your entry. Groups can no longer be read 30 days after someone last joined.

**Spotify** is an optional source for solo sessions. The page only tells your own Spotify app to play, pause and skip, so you need Premium and an open Spotify app; pulses, noise and fades do not apply. It stays hidden until `spotifyClient` in `public/js/config.js` holds the Client ID of an app from Spotify's developer dashboard. Its redirect address must be the site's address with the final slash. Spotify allows the owner plus five people, each added there by hand.

**Accounts** are optional. Signing in with Google keeps your activity on all your devices and lets friends see your public sessions. You choose a username that nobody else has, in any mix of upper and lower case; changing it frees the old one. `names/` holds who has which, and the rules make a claim and its name change together or not at all. New sessions are public unless you switch that off in settings, and each can be changed on its own. Public means the friends you added through a friend link, nobody else. The full history sits in `activity/`, which only you can read; public sessions are copied to `feed/`, which your friends can read. Deleting your account erases both. `scripts/check-accounts.mjs` attacks these rules on a local Firebase.

To run your own: create a Firebase project with a Realtime Database, run `firebase deploy --only auth,database`, and put your values in `public/js/config.js`, plus your database's address in the Content-Security-Policy in `vercel.json`. For accounts, also switch on Google sign-in with your site as an authorised redirect address, and set `googleClient`.

A reload does not lose your place. The session comes back paused, at the same track and position, because browsers allow no sound before a tap.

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
