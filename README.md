# Pinch Strings

Pinch with both hands in front of a camera, pull apart, and let go. A string stays on screen where you released it.

## Demo

![Pinching strings into the air and plucking them, with each note shown above its string](docs/demo.webp)

## Run it

Double-click `start.bat`, then allow camera access. It needs Python, a browser and an internet connection (the hand tracking model loads from the web). Video is processed in your browser and is not uploaded.

## Use it

- Each end sticks where that hand lets go, so you can pin one end and keep moving the other.
- Pinch a stuck end to pick it up again. Pulling a string longer tightens it, but a shorter string is always higher pitched than a longer one.
- Pluck or strum strings with open fingers, several at a time if you like.
- Click anywhere once to turn on sound: browsers keep pages silent until then. Where you pluck a string and how far you pull it change its tone and loudness.
- Six guitar pedals sit below the picture: compressor, overdrive, chorus, tremolo, delay and reverb. Click a pedal's name, or press `1` to `6`, to switch it on or off.
- Plucking a string shows its note and frequency, worked out from its length, tension and weight. Pull an end while it rings and the note changes.
- String flexibility starts at real nylon. Move it left for stiffer, tighter strings or right for softer, looser ones.
- Wipe an open hand quickly across the screen, left or right, to clear everything. `Z` brings the strings back.
- Pick any attached camera from the Camera menu.
- Pinches missed? Move Pinch sensitivity right. Strings starting by accident? Move it left.
- Thin lines follow every finger joint, and a dot marks each fingertip that can play a string. Curled fingers have no dot and pass through strings.
- A ring appears as thumb and index finger come together, and fills in when it sees a pinch. A dashed ring means the thumb is hidden, so a new pinch can't be seen.
- Right after playing a string, hold a pinch still for about a third of a second. This keeps plucks that brush the thumb from counting as pinches.
- More light helps: it reduces motion blur, which is the main cause of tracking errors.
- Keys: `Z` undo, `C` clear, `S` save picture.

## Files

- `web/logic.js`: finger tracking, pinch detection, string physics and wipe detection. Timing and distance settings are at the top.
- `web/string-voice.js`: the sound of a plucked string, worked out sample by sample.
- `web/pedals.js`: the six pedals. `web/sound.js` joins strings, guitar body, pedals and volume.
- `web/app.js`: camera, hand tracking model, drawing, controls.
- `serve.py`: local web server, reachable only from this computer.
- Tests: with the app running, open http://localhost:8765/tests.html

## The strings

They behave like the clear nylon high E string of a classical guitar, 0.711 mm thick, with the screen height standing for its 0.648 m length. A string that long is tuned to about E4 (330 Hz).

- Stiffness and density come from measurements of nylon harp strings by [Lynch-Aird and Woodhouse (2017)](https://pmc.ncbi.nlm.nih.gov/articles/PMC5459001/). The stress-strain curve is worked out from their Young's modulus formula, in which nylon stiffens as it is pulled.
- Poisson's ratio (0.39) is from [Goodfellow](https://www.goodfellow.com/usa/copolymer-nylon-6-66-filament-group), for a similar nylon.
- Three things are not real: vibration is slowed down so you can see it, fingers pull harder than on a guitar so the bend is visible, and the ends let out more string when pulled apart. Stretching one fixed piece would raise its pitch as it got longer.

## Credits

- [MediaPipe Hand Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker/web_js) (Apache 2.0) finds the hands.
- The string sound uses the Karplus-Strong method (1983).
- The One Euro filter (Casiez, Roussel and Vogel, 2012) steadies them.
- The idea of drawing by pinching in a browser follows projects like [Air Draw](https://github.com/radhika-verma06/Air_Draw). No code was copied from it.
