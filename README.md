# Air Penalty

Kick the air and score on the screen. The camera sees your leg, the ball flies at the goal, and a goalkeeper tries to save it. A soft kick gives a slow ball, a hard kick a fast one. With music you kick on the beat, like in a rhythm game.

**Play it: https://air-penalty.vercel.app**

It runs in the browser: plain HTML, CSS and JavaScript, no build step. Body tracking is MediaPipe Pose Landmarker.

## Play

1. Open the page in Chrome, Edge or Safari. Press **Turn on the camera** and choose **Allow**.
2. Stand 2 to 3 metres back. The picture on the start screen shows what the camera sees. A green frame means it sees you from head to feet.
3. Raise one hand to start. A ring closes around every target. Kick towards the target when the ring touches it: that is the beat. A round is one song, 60 seconds.

No camera? Press **Play with mouse** (or touch) and click the targets.

| Key | What it does |
| --- | --- |
| Space | start |
| D | body tracking test, press again for a small debug view while you play, press again for off |
| B | music: Overdrive, Hyperspeed, Neon Rush, Night Drift or off |
| K, L | goalkeeper on or off, level easy, normal or hard. On easy very soft kicks count too |
| + and − | kicks are not noticed: press +. Kicks happen by themselves: press − |
| C | camera on, or next camera |
| M, F, Esc | sound, full screen, back |

## The kick

| Your foot | The ball |
| --- | --- |
| slow and soft, about 1 m/s | about 50 km/h |
| 2.5 m/s | about 70 km/h |
| 4 m/s | about 90 km/h |
| 6 m/s | about 110 km/h |
| 7.5 m/s and faster | about 120 km/h |

- Nobody has to kick hard. Stand on one foot and swing the other one forward, about as far as your own foot is long. That is enough.
- A leg that trembles, or a normal step, should not give a ball. Because soft kicks count, it can still happen now and then. If it happens often, press **−** or choose level hard.
- Children and older players: choose **Level: easy**. Then even softer kicks count, and the goalkeeper is slower. Hold on to a chair or to somebody if you do not stand safely.
- The ball goes where you kick: to the left, to the right or straight ahead.
- A soft shot gives the goalkeeper more time. A hard one next to the post is difficult for him.
- It flies like a real ball: it drops, it bends a little, it comes back from the post, and the net catches it.

## Music and beat

| Your kick | Points | |
| --- | --- | --- |
| PERFECT | 10 | up to 0.10 seconds off the beat |
| GREAT | 7 | up to 0.20 seconds |
| EARLY or LATE | 4 | up to 0.5 seconds. Off the beat the goalkeeper can save it |

- Kick to the side of the target. A ball to the other side misses it.
- Hits in a row raise the multiplier: x2 after 3, x3 after 4 more, x4 after 5 more. A miss takes one step away. Gold stars count double.
- The better you play, the more of the song you hear. After a miss it sounds like under water for a moment.
- Every camera is a little late. The game measures how much while you play, and takes it off.
- Music off: targets come at any time, and you kick when you like.
- On a slow computer the light beams switch off by themselves, so the game stays smooth.

The songs are electronic, for a rhythm game: Overdrive (electro), Hyperspeed (drum and bass), Neon Rush (EDM) and Night Drift (phonk). They were made only for this game, note by note with a program. There are no samples and no melodies of others in them.

## Kicks or body not found?

Press **Test body tracking**. It shows your body points, the picture speed, the light and why the last movement was no kick.

- Head and feet must both be in the picture. Step back or tilt the camera.
- The game makes a dark picture brighter by itself, but a lamp in front of you is still better.
- Stand still on one foot and swing the other one to the front, past its place. The test shows how far it went and how far it must go. A slow foot must go a little further than a quick one. If a good kick still does not count, press **+**.
- A webcam at the height of your chest or higher sees soft kicks much better than one near the floor.
- **Save report** writes the last 30 seconds as numbers to a file, without any picture. It helps to find the reason.

## On a big touch panel with a webcam

1. Put the webcam in the middle of the panel, on top of it or below it. Tilt it until the frame on the start screen is green.
2. Wrong camera? Press **Other camera**. The browser remembers it.
3. Stand 2.5 to 3 metres back and hold one hand next to your head. Or press **Start** and walk back: the countdown waits until the camera sees you from head to feet.

- From the top of a panel the camera looks down, and a kicking foot goes down in the picture and not up. The game knows both. It can not see the height of such a kick, so it chooses the height itself.
- Some Android panels turn the picture of a webcam on its side. The game turns it upright after one second. If it does not, press **Turn picture** in the body tracking test.
- Still a problem? Open **Test body tracking** and take a photo of the whole screen. The line at the top names the camera and the browser.

## Run it on your computer

Camera access needs `https://` or `localhost`, so opening `index.html` with a double-click does not work.

```
npx serve
```

Then open the address it prints.

## Change it

| What | Where |
| --- | --- |
| Prizes, round time without music, target time, how much the ball helps you | top of `js/game.js` |
| When to kick in a song, points, how exact PERFECT is | top of `js/beat.js` |
| Songs: add one, or change the order | `SONGS` in `js/music.js` |
| Goalkeeper speed for each level | `SKILL` in `js/keeper.js` |
| How far and how fast a foot must go to count as a kick | `WAY` and `RULES.LEAST` in `js/kicks.js`: bigger numbers need stronger kicks |
| How much softer a kick may be on each level | `SOFTER` in `js/main.js` |
| How high a quick foot must be, and the rules for a camera that looks down | `RULES` and `ABOVE` in `js/kicks.js` |
| Speed of soft and hard shots | `SOFT` and `HARD` at the top of `js/ball.js` |
| Colours and text size | top of `style.css` |

`?seconds=30` in the address makes a round shorter, and without music `?seconds=90` makes it longer. Body tracking runs on the processor when it is fast enough, so the graphics card has time to draw the game. `?engine=gpu` or `?engine=cpu` decides it by hand.

## Update the live site

Push to the `main` branch. Vercel puts the new version online by itself.

## Files

| File | What it does |
| --- | --- |
| `js/main.js` | page, buttons, keys and the game loop |
| `js/game.js` | the rules: targets, shots, points, clock |
| `js/ball.js` | how the ball flies, rolls and bounces |
| `js/beat.js` | the rules with music: when targets come, PERFECT, multiplier |
| `js/music.js` | the songs, and a clock that knows which beat you hear |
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
- Songs and sounds: made for this game.
