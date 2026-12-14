# Main stage capture desk

Use one capture desk per station. An assigned TO or admin runs it in a desktop browser on the machine receiving the game. The overlay can run signed out in a different browser or as an OBS Browser Source. It needs no OBS connection.

For an off-air check, use the [seeded broadcast rehearsal checklist](broadcast-rehearsal.md).

## Before going on air

1. In a published native event, open **Broadcast**, select the named station and choose **Open capture desk**. Keep the desk visible and the machine awake. Start the reader before the first stock loss. Automatic start looks for three matching stock icons on each side. If it misses the opening, use the manual start below.
2. Under **Browser source**, choose whether to leave space for the player camera. **Float scores over gameplay** puts a smaller translucent scoreboard inside the picture on landscape displays. It also moves results below the picture and uses the sidebar for ladder standings when available. **Copy link** gives you the public output URL. If you already have a custom station overlay, keep its layout and add `capture=1` and `presentation=event` to its query string.
3. In OBS, add the public link as a Browser Source at 1920 × 1080 above the game and camera. Fit the two feeds into the transparent openings. A plain browser preview may show white or black where the feeds will go. The camera opening and the optional full-screen reaction scene are separate.
4. Choose a source below. Check for a clean, uncropped 16:9 picture of three-stock singles with distinct player colours. A recording with an existing scoreboard or a letterboxed feed may hide what the reader needs.
5. Call the match to this station. Turn on **Send stats to overlay** when ready. The preview can run by itself beforehand.

## Choose one input

- **Tab or window** shares a clean game window or tab. Share audio in the browser picker if you want it in local recordings. Keep the overlay out of the input to avoid a loop.
- **Capture card or virtual camera** takes video only. If OBS already owns the card, use a clean source projector window or a virtual camera showing only the game.
- **OBS Studio** connects to OBS on the same computer. In OBS, open **Tools → WebSocket Server Settings**, enable the server on port 4455 with password authentication and enter that password in the desk. Select the clean game input and start capture. The desk requests JPEG previews at up to five frames per second without audio. If the browser blocks the connection, switch to a tab or window. The public link stays the same.
- **Rehearsal file** plays a local video in a supporting browser. Use this to inspect the detector or recorder privately. It cannot publish stats, award games or operate OBS.

### Local video with OBS controls

For smoother video, start **Capture card or virtual camera** or **Tab or window**. If OBS already uses the card, select a virtual camera fixed to the clean game source or share a windowed projector of that source. Avoid Program output, which changes when OBS cuts to a reaction.

Expand **OBS scenes and replays** below **Stop capture**, connect with the local WebSocket password and set up the reaction scene or replay saving. Choose **Enable OBS controls**. The browser keeps the original video track for clips and preview. Only detection samples a few frames per second. **Disconnect OBS** leaves the feed running. Stopping the input also disconnects OBS.

### Let OBS save clips

1. Enable **Replay Buffer** in OBS output settings and set the length and recording folder in OBS. Check the program mix, including audio. Leave **Local recording** stopped to avoid running two browser encoders.
2. Connect **OBS scenes and replays** with your local video input, turn on **Save wins with OBS Replay Buffer** and select the gameplay scene. **Include highlights** adds moments such as stock losses and big hits. Nearby highlights share a ten-second cooldown. Wins are always eligible.
3. If the buffer is idle, press **Start OBS Replay Buffer**. Choose **Enable OBS controls**. With the gameplay scene on air, press **Save OBS replay now** and check the file in OBS’s folder. The desk counts accepted requests. Check the file itself for audio and smooth playback.
4. The desk requests replays only on the selected gameplay scene. Disconnecting leaves OBS’s buffer running. Stop it in OBS when finished.

**Download timestamps** appears near the preview after the first moment, even with both recorders off. The text file includes local time, UTC, elapsed time since the current video input started, station and detected or manually marked moment. Each input restart resets elapsed time. Use clock times to line up a separate stream or OBS recording. The list includes missed or skipped saves and may contain player names. It stays in this tab across reloads when session storage is available. Download before closing the tab.

## Running a set

**Auto** follows each station and shows intermission between sets. **Gameplay** and **Intermission** override that behaviour until you choose **Auto** again. The change reaches all event-following overlays on their next refresh. An explicit source override takes precedence. The gameplay QR requires a valid guest invitation, permission to show it on the overlay and the source’s QR option. Intermission can fall back to the public event page.

If the preview shows play but says **Waiting for game**, select **Start game manually** under the active pairing. Use **Swap sides** to put the two event players in screen order. Check the suggested remaining stocks against the game or set them yourself, then choose **Start tracking**. The desk samples the first stock icon on each side, so both must be visible on a clean feed. It clears remembered tags and leaves the live score unchanged. Turn on **Send stats to overlay** and confirm sides before counting wins. Game tags do not need to match event names.

If pausing hides the HUD, leave the capture running. **Tracking paused** resumes automatically when the same icons and counts return on both sides. A new intro clears that memory. If a stock changed while the HUD was hidden, use **Start game manually** once the icons are visible. If tracking is running with the wrong counts, use **Correct stocks → Save stocks**. This recalibrates the icons without changing the score.

Check the line under the preview. **Game HUD detected** means both player bars are readable. **Tracking by stock icons** can still read damage and intermediate losses, but cannot award the final point without both player bars. Use **Correct live score** if necessary. If the bars are not detected, try red and blue controller slots and check that the source fills the frame.

Check the players from left to right, **Swap sides** if necessary and confirm. With two distinct stable player tags, **Confirm sides & remember tags** lets the desk recognize them again in either order during this pairing. Only use this when the tags follow the players. If you use generic controller labels, confirm the sides each game. The reader checks each side’s remaining stock icons independently, even after a manual start. Expand **Fighters** to override either portrait for this game. Ambiguous reads fall back to the player's profile main. Neither action edits player profiles.

**Count game wins** is optional for each pairing. A detected win with verified sides can add one game to the live score. A finish zoom alone awards nothing. Check the score after any interruption, correction or uncertain side change. Use **Correct live score** and **Save live score** to adjust either player in screen order. A skipped point pauses counting. If you forgot to confirm sides, verify the winner and choose **Confirm win for [name]**. The shortcut expires if the live score or sides change. If the name is wrong, correct the score manually. If the score already includes that game, choose **Score is correct**. Re-enable counting for the next game. **Finish match** opens the existing TO form with the live score filled in. Review it and choose **Confirm result** to record the set. Crowd picks appear only after a settled, played result.

With OBS connected, under **After a win** choose **Player camera** or **Game + camera · 50/50**. Select **Gameplay scene** and a separate existing OBS scene with the chosen layout. For 50/50, arrange the game and camera sources side by side in that second scene and select it under **Split-screen scene**. Scene names are up to you. There is no second browser URL or automatic overlay on that scene. Use **Show split screen for 4s** to test it from gameplay. After a detected win, the desk switches from gameplay to the selected camera scene for four seconds when the game HUD clears or after 3.2 seconds, whichever comes first. A new game or an explicit intermission cancels the reaction. Finishing the set on another laptop leaves a pending reaction intact. The capture overlay uses the official set winner and score even without crowd picks or a final video packet. It yields to manual scene changes. Always check the scene on air after a disconnect. Rehearse both options off air on the actual machine first.

## Recording and recovery

To save highlights on the computer running Capture desk, open **Local recording** and select **Highlights**.

1. Click **Choose folder**, choose a writable folder on this device and grant write access. If the button is missing, use a desktop browser with folder access or download clips individually.
2. Leave **Auto-save highlights** on and click **Start recording**. **Keep clip** also saves a manual highlight. Highlights use overlapping 18-second windows and two encoders.
3. Wait for the saved status before closing the tab. Open **Review** to play the video from disk. **Remove from tab** leaves the file intact. Download any edited captions or JSON notes separately.
4. Stop recording to change the destination or select **Use tab only**. Choose the folder again after reloading the page.

Disk saves release the clip’s share of the 256 MiB tab budget. If a write fails, download that clip from the tab before leaving. **Full set** and recordings without a folder stay in the tab until downloaded. Try **Full set** if the two encoders affect gameplay capture. Use the OBS Replay Buffer for full-quality clips when the input is an OBS preview.

Video, tag templates and the OBS password stay on the operator machine. The desk sends game observations and fighter slugs to the published station. The overlay drops missing telemetry after 3.5 seconds and keeps the normal scoreboard. If the feed fails, turn off stats or stop capture and score manually. Reconnect before the next game, check the sides and re-enable counting if wanted.
