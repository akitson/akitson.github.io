# y u ψ

A mobile web app that listens for sighs and answers them with a mindful breath.

Live at **https://akitson.github.io/claudeapps/yupsi/**

## How it works

Open it, tap **start session**, and leave the page open. The microphone stays
on and the background waves move with whatever the room is doing. When the app
hears a sigh it interrupts with a mindfulness moment, then goes back to
listening. **end session** at the bottom stops the microphone.

Audio is analysed frame by frame in the browser and thrown away. Nothing is
recorded, stored, or sent anywhere.

### The mindfulness moments

One of three, chosen at random, never the same one twice in a row:

| Moment | What happens |
| --- | --- |
| `audio` | Breath sounds to follow, with an orb that swells and settles in time |
| `figure` | An illustrated person breathing in and out, with `breathe in / hold / breathe out` cues |
| `words` | *why waste your breath on a sigh when you can take a mindful breath?* |

All of them run a 4s in, 1s hold, 6s out, 1s rest cycle, twice.

### Sigh detection

`js/sigh-detector.js`. Each ~40 ms frame is reduced to four features, and
frames above an adaptive noise floor are gathered into a candidate event that
gets scored when it ends:

- **level** — dB against a noise floor that falls fast and rises slowly, so the
  app adapts to a room without a long sigh raising the floor out from under
  itself.
- **spectral flatness** — breath is noise-like, a voice is harmonic. This is
  what stops talking, humming and music from triggering it.
- **spectral centroid** and **low-frequency ratio** — thumps, bumps and rumble
  are almost all low end; breath is not.
- **envelope shape** — a sigh swells early and trails off, so the peak has to
  land in the front of the event and the tail has to be quieter than the middle.

Duration (0.55–3.2 s) and loudness are hard gates; the rest are weighted into a
score the candidate has to beat. The **listening sensitivity** control on the
menu moves both the onset threshold and that score. After a detection there is
a six-second cooldown, and detection pauses entirely while a moment plays.

`echoCancellation`, `noiseSuppression` and `autoGainControl` are all requested
off — the browser's noise suppression treats a breath as noise and removes it.

### Using a real breath recording

The breath sounds are synthesised (filtered noise with a swept band-pass and a
breath-shaped envelope), so the app ships with no audio binaries. To use a real
recording instead, drop an MP3 at `claudeapps/yupsi/assets/breath.mp3`. It is picked up
automatically if it loads, and ignored if it doesn't. Match the timing above
(two cycles, ~24 s) so it stays in step with the on-screen cues.

### Tuning it for your room

Add `?debug` to the URL and every candidate the detector considers is logged to
the console with its score and features, whether it fired or not:

```
[y u psi] candidate {sigh: true, score: "1.00", ms: 1568, flatness: "0.58",
                     centroidHz: 2418, lowRatio: "0.02", decay: "0.25"}
```

If real sighs are being missed, raise the sensitivity; if the room is setting it
off, lower it. `?debug` also puts `window.yupsi` in scope
(`detector`, `waves`, `moments`, `runMoment`) so a moment can be triggered by
hand: `yupsi.runMoment('figure')`.

## Deployment

`.github/workflows/pages.yml` publishes the whole repository to GitHub Pages on
every push to `master`, so this app and the pages already at the root are served
from the same site. The app lives under `claudeapps/`, well away from the files
at the root, and every path inside it is relative, so the folder can be moved
again without touching the code. The workflow uses `actions/configure-pages` with
`enablement: true`, which switches the Pages source to GitHub Actions on the
first run — no settings change needed.

## Notes

- Needs HTTPS (GitHub Pages is fine) and a microphone permission grant.
- Uses the Screen Wake Lock API where available so the screen doesn't sleep
  during a session.
- Installable to the home screen; a network-first service worker keeps it
  working offline without ever serving a stale deploy.
- Mobile browsers suspend audio in backgrounded tabs, so detection only runs
  while the page is actually on screen.

## Layout

```
claudeapps/yupsi/
  index.html              menu, session and moment overlay markup
  styles.css
  js/app.js               screens, session lifecycle, wake lock
  js/sigh-detector.js     microphone analysis and scoring
  js/waves.js             the listening animation
  js/moments.js           the three moments and the breath synth
  sw.js                   offline support
  manifest.webmanifest
  assets/                 optional breath.mp3
```
