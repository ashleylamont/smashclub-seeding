# Run a club night

To undo an accidental lock or remove an event, see [resetting and deleting plans](plan-recovery.md).

The planner at **Admin → Event planner** saves the night's roster, seed snapshot, divisions and pools. New plans default to **Nemesis**, which runs pools and final brackets in the app. Choose **Challonge** when the brackets will be managed externally. Existing plans and imported tournament history keep their current mode.

## Prepare the plan

Use **Night preview** to compare formats before committing the draw. Adjust the headcount, stations and set timing to see approximate station timelines, a run sheet and pool/bracket layouts. See [previewing a tournament night](tournament-projection.md) for the assumptions and CSV export.

1. **Add attendance.** Paste one entrant per line. Parsing strips list markers and whitespace but does not create player records.
2. **Resolve names.** Select the correct player for each line or create a missing player. Candidate similarity is a review aid, not an automatic identity decision. A corrected spelling applies to this event unless **Remember spelling** creates a lasting alias.
3. **Freeze seeds and divisions.** The planner snapshots the current ranking and fills Upper and Lower, respecting explicit division choices. Review unranked entrants before freezing. Later rating changes do not reorder the saved draw.
4. **Build pools.** The planner stripes entrants across pools, balancing sizes around the selected target (normally four; divisions can have three- to five-player pools). Review allocations and publish the event when attendees should see it.

The plan and its step live in the URL, so an organiser can resume it on another device. Once external brackets are attached or play has begun, roster and seed changes have safeguards; use the attendance controls for late arrivals and withdrawals. [Station waves](pool-station-flow.md), [pool sheets](pool-floor-sheets.md) and [permanent station QR signs](station-signs.md) cover venue setup.

Nemesis also supports fixed-pair **2v2 doubles**, open round robins, and open pools with finals. Choose a structure for the entrant count; doubles counts teams rather than people. See [doubles and tournament structures](doubles.md) for pairing, availability, seeding, and result handling.

## Nemesis path

Open **Run event** from the planner. Set up stations and pool queues, assign TOs, and control which pools can play. TOs can start matches, save live game counts, record results and correct scores. An in-progress score does not become a rating result. Signed-in attendees can report under the event policy; guests use a revocable QR pass. The public **Event night** hub lists published events and provides pools, queues and results without requiring a login. See [event desk and displays](event-night-refinements.md) and [guest reporting and corrections](guest-event-night.md).

### Feature a set in Crowd Picks

For a published Nemesis singles event using shared dispatch, open **Broadcast** and choose a ready or called pairing at an eligible reserved station. Select **Open Crowd Picks** before play starts. Feature one set at a time. Starting the set or receiving a report closes picks. For a full round, enable automatic picks in **Event setup**.

### Play Crowd Picks

Sign in and open **Event Night → Crowd Picks**. Pick the winner of any open set you’re watching. You can’t pick your own set. **Change pick** lets you choose the other player or toggle a boost until play starts. **Next unpicked match** skips your own sets and saved choices.

A correct pick earns 1 point. An upset earns 2 if the winner started at 35% or less in the opening forecast. The forecast moves as people pick, but both point values stay fixed. A miss scores zero.

With a linked player profile you start with 3 boosts. Switch on **Boost ×2** to double one pick’s score. That uses one boost even if you miss. Removing it before play starts restores it. A withdrawn set or forfeit also restores it.

- Play a set to earn a boost, win or lose. Byes and forfeits don’t count.
- Every 3 correct standard picks earn another boost. They don’t need to be consecutive.
- Standard picks stay available even with zero boosts.

**Event points** ranks linked players by their score on completed public picks. Ties share a place. Scores and boosts reset each event. Tournaments locked before this change keep their original scoring for the whole night.

The **Crowd Picks leaderboard** ranks players with a linked profile as soon as their first public pick settles. It uses their latest 12 settled picks and gives short streaks less weight. Profiles show the rank and actual correct pick count. Unresolved and void picks do not count. Picks are public under a player name or spectator alias. Boost counts stay private.

### Create pool finals

With seeding based on pool place and Whole-History Rating (WHR), you can start ready finals while other pools are still playing. Open **Standings / draw**.

1. Choose **Preview finals** to see which brackets are ready and which pool places are still unresolved.
2. If a bracket is waiting, review pending scores that affect its qualifying places. If a tie leaves one of those places unresolved, have an event administrator use **Confirm pool orders in planner** to record a ruling.
3. Review the seed order, then choose **Create ready finals** and confirm. The first bracket created in a division fixes that division's eligible pool rosters. Preview again as more brackets become ready.

In **Open pools and finals** and **Upper / Lower pools and finals**, the top half of active entrants in each pool, rounded up, qualify for championship, with at least two where available. **Round robin and playoffs** uses the configured **Playoff entrants** count. Leave it blank to include everyone. Entrants outside the cut enter consolation when it is enabled. Byes advance automatically and confirmed results advance winners.

If an earlier rolling draw already reserved its final brackets, **Preview finals** shows **Finals already created**, the saved brackets, and their current qualifiers. Older whole-event draws wait for the full field. [Native finals and seeding](native-live-api.md#combined-pool-place-and-whr-seeding)

### Publish native results

Complete all required matches and pool orders, and resolve pending score submissions. In **Standings / draw**, choose **Finalize native results** and confirm. This ends live scoring and publishes the night's played sets to club history and ratings. Retrying finalization does not duplicate results. Byes, forfeits and no-contests do not count as played games.

## Challonge path

The handoff step provides seed-ordered participant lists, pool cards and a settings checklist for the four external brackets: Upper and Lower championship and consolation. Create them in Challonge, then attach each slug to its plan slot. Keep all four on the same event date, which groups them as one club night for results and rating chronology. Upper and Lower are competitive divisions; neither should be marked as a rookie bracket.

Sync registered tournaments under **Admin → Tournaments**. Results mode defaults to **Auto**, which includes eligible group and final matches. Use **Final stage only** when group matches should not count. Byes, forfeits and excluded matches are ignored. Completed recent imports receive periodic refreshes for corrections; older events can be resynced manually. Attached external brackets can use local queues and station controls, with external score delivery explicitly gated by `CHALLONGE_SCORE_WRITES` and credentials.

If a completed external event diverged from its saved plan, use [historical event adoption](historical-event-adoption.md) to preview and associate the actual imported brackets without rewriting scores.

## Results and analysis

The tournaments list groups brackets from the same event date. Event pages show division standings, eligible pool and bracket records, and recaps. Player profiles show match stages and rating history. **Admin → Breakthroughs** compares actual wins with expectations based on earlier nights; unfinished events are marked provisional. An event's public board and overlay show live operations, while the saved plan remains the record of intended seeds and pool assignments.


Choose **Preview results PNG** on a completed bracket or division, or under confirmed pool standings on the event board. Bracket and division graphics include places through eighth and everyone tied at the cutoff. Pool graphics show the confirmed places for that pool. The PNG uses the same artwork as the preview. The standard image is 1920 × 1080. Larger fields extend the layout and may be scaled to fit browser image limits. The SVG download keeps the same places in a scalable list.

The landscape graphic gives the winner a taller panel and places the remaining finishers beside it. Nemesis draws this composition with its canvas exporter. Nemesis automatically includes available fighter portraits for each member’s current profile main or selected character. When a portrait is unavailable, Nemesis uses original artwork based on the public tag. Character labels default to each member's current profile choice when available and may differ from the fighter used in a match. Organisers and admins can change a label or choose a portrait file they have permission to use. The browser uses the local file only in the current preview and download. Closing the preview clears these choices. [Top8er 2023 design reference](https://www.top8er.com/)

In **Customize graphic**, choose **Load character artwork** to select several PNG, JPEG or WebP files at once. Name each image with the character’s roster slug, for example `mario.png` or `mr-game-and-watch.webp`. The pack supplies artwork for each member’s current profile main or the character selected for this export. An individual portrait takes priority. Choose **No character label** to skip the character pack and bundled portrait for that member. An individual portrait can still appear. Missing or unreadable local artwork uses the bundled portrait where available, then the tag artwork. Use files you have permission to include in exports. Each file can be up to 5 MB and 4096 pixels per side, with a 120 MB total for the pack. The files stay in this browser and are cleared when you close the preview.

### Fighter artwork credits

Fighter artwork © Nintendo and respective rights holders. The preview and downloaded PNG carry this credit when the graphic includes bundled fighter artwork. The images come from the full portraits in `smash-ultimate-assets` 0.1.1, distributed by Marc Rudkowski. The npm metadata lists ISC, the tarball contains an Apache 2.0 license file, and the package README attributes the underlying artwork to Nintendo. [Pinned npm package](https://www.npmjs.com/package/smash-ultimate-assets/v/0.1.1) · [Source repository](https://github.com/marcrd/smash-ultimate-assets)

This version covers 75 roster choices. It lacks full portraits for Banjo & Kazooie, Byleth, Charizard, Hero, Ivysaur, Joker, Kazuya, Min Min, Mythra, Pyra, Sephiroth, Sora, Squirtle, Steve and Terry. Local packs and individual portraits can fill those slots. The separate character head icons use Nintendo artwork sourced through SmashWiki. [Head icon sources](../apps/web/public/characters/README.md)
