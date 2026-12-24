# Air Penalty

Kick the air and score on the screen. The camera sees your leg, the ball flies at the goal, and a goalkeeper tries to save it.

**Play it: https://air-penalty.vercel.app**

It runs in the browser: plain HTML, CSS and JavaScript, no build step. Body tracking is MediaPipe Pose Landmarker.

## Play

1. Open the page in Chrome, Edge or Safari. Press **Turn on the camera** and choose **Allow**.
2. Stand 2 to 3 metres back. The picture on the start screen shows what the camera sees. A green frame means it sees you from head to feet.
3. Raise one hand to start. Kick towards a target. You have 60 seconds.

No camera? Press **Play with mouse** (or touch) and click the targets.

| Key | What it does |
| --- | --- |
| Space | start |
| D | body tracking test, press again for a small debug view while you play, press again for off |
| K, L | goalkeeper on or off, level easy, normal or hard |
| + and − | kicks are not noticed: press +. Kicks happen by themselves: press − |
| C | camera on, or next camera |
| M, F, Esc | sound, full screen, back |

## Kicks or body not found?

Press **Test body tracking**. It shows your body points, the picture speed, the light and why the last movement was no kick.

- Head and feet must both be in the picture. Step back or tilt the camera.
- The game makes a dark picture brighter by itself, but a lamp in front of you is still better.
- Small kicks count too, when the other foot stands still and the foot comes back to its place.
- **Save report** writes the last 30 seconds as numbers to a file, without any picture. It helps to find the reason.

## Run it on your computer

Camera access needs `https://` or `localhost`, so opening `index.html` with a double-click does not work.

```
npx serve
```

Then open the address it prints.

## Change it

| What | Where |
| --- | --- |
| Round time, prizes, target time, how much the ball helps you | top of `js/game.js` |
| Goalkeeper speed for each level | `SKILL` in `js/keeper.js` |
| How high and fast a foot must move to count as a kick | `RULES` in `js/kicks.js` |
| Colours and text size | top of `style.css` |

`?seconds=90` in the address makes the round longer. `?engine=cpu` makes body tracking use the processor and not the graphics card.

## Update the live site

Push to the `main` branch. Vercel puts the new version online by itself.

## Files

| File | What it does |
| --- | --- |
| `js/main.js` | page, buttons, keys and the game loop |
| `js/game.js` | the rules: targets, ball, points, clock |
| `js/keeper.js` | the goalkeeper: how he thinks, moves and looks |
| `js/kicks.js` | finds a kick in the body points |
| `js/tracker.js`, `js/pose-worker.js`, `js/pose.js` | camera and MediaPipe, in a background worker |
| `js/scene.js` | draws the stadium, ball, net and targets |
| `js/debug.js` | the body tracking test |
| `js/sound.js` | sounds |
| `vercel.json` | security and cache settings for Vercel |

## Privacy

The camera picture stays in the browser. Nothing is recorded or uploaded. The security settings in `vercel.json` stop the page from sending anything to another server, and MediaPipe's usage statistics are switched off in `js/pose.js`.

## Credits

- Body tracking: [MediaPipe Tasks Vision](https://www.npmjs.com/package/@mediapipe/tasks-vision) 1.5.0 and the BlazePose model by Google, Apache License 2.0 (see `vendor/mediapipe-1.5.0`).
- Font: Barlow Condensed, SIL Open Font License (see `assets/fonts/LICENSE.txt`).
