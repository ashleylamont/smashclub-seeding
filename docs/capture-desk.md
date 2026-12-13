# Main stage capture desk

Use one capture desk per station. An assigned TO or admin runs it in a desktop browser on the machine receiving the game. The overlay can run signed out in a different browser or as an OBS Browser Source. It needs no OBS connection.

For an off-air check, use the [seeded broadcast rehearsal checklist](broadcast-rehearsal.md).

## Before going on air

1. In a published native event, open **Broadcast**, select the named station and choose **Open capture desk**. Keep the desk visible and the machine awake. Start the reader before the first stock loss. It needs to see both players on three stocks at once.
2. Under **Browser source**, choose whether to leave space for the player camera. **Float scores over gameplay** puts a smaller translucent scoreboard inside the picture on landscape displays. It also moves results below the picture and uses the sidebar for ladder standings when available. **Copy link** gives you the public output URL. If you already have a custom station overlay, keep its layout and add `capture=1` and `presentation=event` to its query string.
3. In OBS, add the public link as a Browser Source at 1920 × 1080 above the game and camera. Fit the two feeds into the transparent openings. A plain browser preview may show white or black where the feeds will go. The camera opening and the optional full-screen reaction scene are separate.
4. Choose a source below. Check for a clean, uncropped 16:9 picture of three-stock singles with the usual red and blue HUD. A recording with an existing scoreboard or a letterboxed feed may hide what the reader needs.
5. Call the match to this station. Turn on **Send stats to overlay** when ready. The preview can run by itself beforehand.

## Choose one input

- **Tab or window** shares a clean game window or tab. Share audio in the browser picker if you want it in local recordings. Keep the overlay out of the input to avoid a loop.
- **Capture card or virtual camera** takes video only. If OBS already owns the card, use a clean source projector window or a virtual camera showing only the game.
- **OBS Studio** connects to OBS on the same computer. In OBS, open **Tools → WebSocket Server Settings**, enable the server on port 4455 with password authentication and enter that password in the desk. Select the clean game input and start capture. The desk requests JPEG previews at up to five frames per second without audio. If the browser blocks the connection, switch to a tab or window. The public link stays the same.
- **Rehearsal file** plays a local video in a supporting browser. Use this to inspect the detector or recorder privately. It cannot publish stats, award games or operate OBS.

## Running a set

**Auto** follows each station and shows intermission between sets. **Gameplay** and **Intermission** override that behaviour until you choose **Auto** again. The change reaches all event-following overlays on their next refresh. An explicit source override takes precedence. The gameplay QR requires a valid guest invitation, permission to show it on the overlay and the source’s QR option. Intermission can fall back to the public event page.

Check the players from left to right, **Swap sides** if necessary and confirm. With two distinct stable player tags, **Confirm sides & remember tags** lets the desk recognize them again in either order during this pairing. Only use this when the tags follow the players. If you use generic controller labels, confirm the sides each game. Expand **Fighters** to override either portrait for this game. Ambiguous reads fall back to the player's profile main. Neither action edits player profiles.

**Count game wins** is optional for each pairing. A detected win with verified sides can add one game to the live score. A finish zoom alone awards nothing. Check the score after any interruption, correction or uncertain side change. Use **Correct live score** and **Save live score** to adjust either player in screen order. A skipped point pauses counting. Check the score or choose **Score is correct**, then re-enable counting. **Finish match** opens the existing TO form with the live score filled in. Review it and choose **Confirm result** to record the set. Crowd picks appear only after a settled, played result.

With OBS connected, you can enable **Save wins** if the Replay Buffer is running. Under **After a win** choose **Player camera** or **Game + camera · 50/50**. Select your gameplay scene and a separate existing OBS scene with the chosen layout. When a win registers and the game HUD clears, the desk can switch from the selected gameplay scene to the reaction scene for four seconds. It yields to manual scene changes. Always check the scene on air after a disconnect. Rehearse both options off air on the actual machine first.

## Recording and recovery

Choose **Highlights** or **Full set**, then **Start recording**. Highlights use overlapping 18-second windows and two encoders. Try Full set if recording affects gameplay capture. Edit marker text in **Review** and download the video, captions or JSON notes before leaving the page. The 256 MiB recording budget is local to the tab. Use the OBS Replay Buffer for full-quality clips when the input is an OBS preview.

Video, tag templates and the OBS password stay on the operator machine. The desk sends game observations and fighter slugs to the published station. The overlay drops missing telemetry after 3.5 seconds and keeps the normal scoreboard. If the feed fails, turn off stats or stop capture and score manually. Reconnect before the next game, check the sides and re-enable counting if wanted.
