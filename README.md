# Pinch Strings

Pinch with both hands in front of a camera, pull apart, and let go. A string stays on screen where you released it.

## Run it

Double-click `start.bat`, then allow camera access. It needs Python, a browser and an internet connection (the hand tracking model loads from the web). Video is processed in your browser and is not uploaded.

## Use it

- Each end sticks where that hand lets go, so you can pin one end and keep moving the other.
- Pick any attached camera from the Camera menu.
- Pinches missed? Move Pinch sensitivity right. Strings starting by accident? Move it left.
- Keys: `Z` undo, `C` clear, `S` save picture.

## Files

- `web/logic.js`: pinch detection and string rules. Timing and distance settings are at the top.
- `web/app.js`: camera, hand tracking model, drawing, controls.
- `serve.py`: local web server, reachable only from this computer.
- Tests: with the app running, open http://localhost:8765/tests.html

## Credits

- [MediaPipe Hand Landmarker](https://developers.google.com/edge/mediapipe/solutions/vision/hand_landmarker/web_js) (Apache 2.0) finds the hands.
- The One Euro filter (Casiez, Roussel and Vogel, 2012) steadies them.
- The idea of drawing by pinching in a browser follows projects like [Air Draw](https://github.com/radhika-verma06/Air_Draw). No code was copied from it.
