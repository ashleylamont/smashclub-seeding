# Main stage rehearsal

Run this off air on the computer that runs OBS. The sandbox has 36 practice players, a live round-three set on Main stage at 0–0, guest reporting and projected brackets of eight. Test the match as often as you like before choosing **Finish match**.

## Start the sandbox

From this checkout with Docker running, use the following commands. Once the new sandbox image is published, you can use the [published image](development.md#laptop-practice-sandbox) instead.

```sh
docker build --target sandbox -f deploy/Dockerfile -t nemesis:rehearsal .
docker run --rm -p 127.0.0.1:3310:3310 nemesis:rehearsal
```

Alternatively, in a prepared checkout on Linux or WSL, run these commands.

```sh
pnpm --filter @smashclub/web build
PORT=3310 BROADCAST_REHEARSAL=1 WEB_DIST_DIR="$PWD/apps/web/dist" pnpm dev:harness
```

Keep the terminal open. Wait for the rehearsal links. Use **Administrator** with the prefilled password. Bookmark these shortcuts so they still work after a restart.

- [OBS desk](http://127.0.0.1:3310/api/rehearsal/obs) or [browser desk](http://127.0.0.1:3310/api/rehearsal/desk)
- [Passive overlay](http://127.0.0.1:3310/api/rehearsal/overlay)
- [Player page](http://127.0.0.1:3310/api/rehearsal/event)

## Set up OBS once

1. In your **Gameplay** scene, add the capture card. Put a Browser Source above it, 1920 × 1080, using `http://127.0.0.1:3310/api/rehearsal/overlay`. Fit the game into the large opening and the player camera into the small one. Blank openings in a normal browser are expected.
2. Create a second scene called **Split**. Add the existing clean game source and player camera. Place each in a 960 × 1080 half of the canvas. Preserve the game aspect ratio by centring it at 960 × 540 if needed. Crop the camera as desired. Check the audio meters for doubling. Leave the browser overlay out of this scene.
3. In OBS, enable the WebSocket server under **Tools → WebSocket Server Settings**, port 4455, with a password. Put **Gameplay** on Program. In the OBS desk connect with that password and select the clean capture card as **Game input**.
4. Choose **After a win → Game + camera · 50/50**, then select **Gameplay** and **Split** for the two scenes. For a full-screen shot choose **Player camera** and a camera-only scene instead. Nemesis switches between scenes you create in OBS. The browser source never receives the camera feed.

## Off-air checks

- [ ] Click **Start OBS capture**. Use **Show split screen for 4s**. The scene should return to Gameplay by itself. Try **End shot** and a manual switch in OBS. A manual switch should stay put.
- [ ] Try **Intermission**, **Gameplay**, then **Auto**. Allow a few seconds per change. These buttons affect all event-following overlays. Check bracket groups and the QR. On loopback a phone cannot open the laptop’s local address.
- [ ] Before the first stock is lost, start three-stock singles on a clean 16:9 feed. Turn on **Send stats to overlay**. Match the desk’s left and right names to the red and blue HUDs. Use **Swap sides** if needed. Choose **Confirm sides** and enable **Count game wins**. Only remember tags if both follow the players.
- [ ] Play out one game. Check damage and stocks. Once the game HUD clears, the split should appear for four seconds. The live score should change once, and the match should remain open. Recheck sides on the next game.
- [ ] Try **Correct live score**, adjust either side and **Save live score**. Verify the overlay. If counting paused, check the score and enable counting again. A TO reviews **Finish match → Confirm result** only when the set is over.
- [ ] Optional clip check. Choose **Highlights → Start recording**, wait a few seconds, click **Keep clip**, then stop. Open **Review**, add a note and download the clip and captions. OBS preview clips are silent. For full-quality replays, start the Replay Buffer in OBS and enable **Save wins** before starting capture.

## If something goes wrong

- **No OBS connection** — Open the browser desk, choose **Tab or window** and share a clean game projector or gameplay tab. Use fullscreen video without player controls over the HUD. Keep the same overlay. Switch camera scenes manually in OBS.
- **Wrong fighter or uncertain tags** — Correct the portrait in **Fighters**. Confirm sides manually each game. The roster names come from the seeded pairing. The desk learns the visible tags only after confirmation. The clip’s names do not replace the roster.
- **Need a clean restart** — Download any recordings. Stop and restart the sandbox, reopen the shortcuts, refresh the Browser Source and check that the score is 0–0. All practice edits reset. For a real event, replace the rehearsal link with the URL from that event’s capture desk.
